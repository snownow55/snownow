import { DurableObject } from "cloudflare:workers";
import { dueSlots, isRefreshSlot, retryAfter, timeZoneOffset } from "./schedule.mjs";
import { githubClient } from "./github.mjs";

const minute = 60_000;
const retention = 7 * 24 * 60 * minute;
const monitorWindow = 45 * minute;
const pending = new Set(["ready", "retry", "sending", "accepted", "running", "reconcile"]);

export default {
  async scheduled(event, env) {
    await env.SCHEDULER.getByName("official-hp").tick(event.scheduledTime);
    if (env.MODE === "shadow") {
      console.log(JSON.stringify({ state: "shadow_tick", cronScheduledAt: event.scheduledTime, checkedAt: Date.now() }));
    }
  },
};

export class Scheduler extends DurableObject {
  constructor(ctx, env) {
    super(ctx, env);
    this.sql = ctx.storage.sql;
    this.sql.exec(`
      CREATE TABLE IF NOT EXISTS slots (
        key TEXT PRIMARY KEY, facility TEXT NOT NULL, workflow TEXT NOT NULL,
        planned INTEGER NOT NULL, deadline INTEGER NOT NULL, wake INTEGER NOT NULL,
        state TEXT NOT NULL, attempts INTEGER NOT NULL DEFAULT 0, run_id INTEGER,
        dispatched INTEGER, started TEXT, completed TEXT, result TEXT
      );
      CREATE INDEX IF NOT EXISTS slots_pending ON slots(state, wake);
    `);
  }

  async tick(scheduledAt) {
    if (this.running) return;
    this.running = true;
    try {
      const now = Date.now();
      const jstDate = new Date(now + timeZoneOffset).toISOString().slice(0, 10);
      const live = this.env.MODE === "live" && jstDate >= (this.env.LIVE_START_DATE ?? "")
        ? new Set([this.env.LIVE_FACILITIES, this.env.LIVE_FACILITIES_ADDITIONAL]
          .flatMap((value) => (value ?? "").split(",")).map((value) => value.trim()).filter(Boolean))
        : new Set();
      for (const slot of dueSlots(now)) {
        const state = live.has(slot.facility) ? "ready" : "shadow";
        // A shadow slot stays shadow even if live mode is enabled later in the same window.
        const changed = this.sql.exec(
          "INSERT OR IGNORE INTO slots (key, facility, workflow, planned, deadline, wake, state) VALUES (?, ?, ?, ?, ?, ?, ?)",
          slot.key, slot.facility, slot.workflow, slot.planned, slot.deadline, now, state,
        ).rowsWritten;
        if (changed) this.log(slot, state, { cronScheduledAt: scheduledAt, cronStartedAt: now });
      }
      this.sql.exec("DELETE FROM slots WHERE planned < ?", now - retention);
      if (!live.size) {
        this.sql.exec("UPDATE slots SET state='disabled' WHERE state IN ('ready','retry')");
        return;
      }
      const client = githubClient(this.env.GITHUB_DISPATCH_TOKEN);
      const slots = this.sql.exec(`
        SELECT * FROM slots WHERE state IN ('ready','retry','sending','accepted','running','reconcile') AND wake <= ?
        ORDER BY CASE WHEN state IN ('ready','retry') THEN 0 ELSE 1 END, wake, planned LIMIT 8
      `, now).toArray();
      for (let index = 0; index < slots.length; index += 4) {
        await Promise.all(slots.slice(index, index + 4).map((slot) => {
          if (["ready", "retry"].includes(slot.state) && !live.has(slot.facility)) {
            this.update(slot, "disabled", now);
            return;
          }
          return this.process(slot, client);
        }));
      }
    } finally {
      this.running = false;
    }
  }

  log(slot, state, extra = {}) {
    console.log(JSON.stringify({ slot: slot.key, facility: slot.facility, plannedAt: slot.planned, state, ...extra }));
  }

  update(slot, state, wake, details = {}) {
    this.sql.exec(
      "UPDATE slots SET state=?, wake=?, run_id=?, started=?, completed=?, result=? WHERE key=?",
      state, wake, details.runId ?? slot.run_id ?? null, details.started ?? slot.started ?? null,
      details.completed ?? slot.completed ?? null, details.result ?? slot.result ?? null, slot.key,
    );
    this.log(slot, state, {
      dispatchAt: details.dispatched ?? slot.dispatched,
      runId: details.runId ?? slot.run_id, startedAt: details.started, completedAt: details.completed,
      result: details.result, reason: details.reason,
    });
  }

  async process(slot, client) {
    const now = Date.now();
    if (slot.state === "ready" || slot.state === "retry") {
      if (now >= slot.deadline || Math.floor((now + timeZoneOffset) / (24 * 60 * minute)) !==
        Math.floor((slot.planned + timeZoneOffset) / (24 * 60 * minute))) {
        this.update(slot, "expired", now);
        return;
      }
      const dayKey = slot.key.slice(0, -5);
      const previous = this.sql.exec(
        "SELECT state, result FROM slots WHERE key >= ? AND key < ?",
        dayKey, slot.key,
      ).toArray();
      if (!isRefreshSlot(slot) && previous.some(({ result }) => result === "saved_or_duplicate")) {
        this.update(slot, "complete", now, { result: "skipped", reason: "today_already_saved" });
        return;
      }
      if (previous.some(({ state }) => pending.has(state))) {
        this.update(slot, slot.state, now + minute, { reason: "awaiting_preceding_result" });
        return;
      }
      await this.dispatch(slot, client, now);
      return;
    }
    if (now >= slot.planned + monitorWindow) {
      this.update(slot, "unverified", now, { reason: "monitor_window_elapsed" });
      return;
    }
    try {
      const run = slot.run_id ? await client.run(slot.run_id) : await client.findRun(slot);
      if (!run) {
        this.update(slot, "reconcile", now + minute);
        return;
      }
      if (run.status !== "completed") {
        this.update(slot, "running", now + minute, { runId: run.id, started: run.run_started_at });
        return;
      }
      const outcome = await client.outcome(run, slot.facility);
      this.update(slot, "complete", now, { ...outcome, runId: run.id });
    } catch {
      this.update(slot, slot.state, now + minute, { reason: "run_lookup_failed" });
    }
  }

  async dispatch(slot, client, now) {
    const attempts = slot.attempts + 1;
    // Persist the intent before the request. A restart reconciles it and never blindly resends it.
    this.sql.exec("UPDATE slots SET state='sending', wake=?, attempts=?, dispatched=? WHERE key=?",
      now + minute, attempts, now, slot.key);
    slot = { ...slot, dispatched: now };
    try {
      const response = await client.dispatch(slot);
      if (response.ok) {
        const receipt = response.status === 204 ? null : await response.json().catch(() => null);
        const runId = receipt?.workflow_run_id;
        this.update(slot, "accepted", now + minute, { runId: Number.isSafeInteger(runId) ? runId : undefined });
      } else if (response.status === 429 || (response.status === 403 && response.headers.has("Retry-After"))) {
        const wake = attempts <= 3 ? retryAfter(response, attempts, now) : slot.deadline;
        this.update(slot, wake < slot.deadline ? "retry" : "failed", wake, { reason: "github_rate_limit" });
      } else if (response.status >= 500 || response.status === 408) {
        this.update(slot, "reconcile", now + minute, { reason: "github_acceptance_unknown" });
      } else {
        this.update(slot, "failed", now, { reason: `github_dispatch_${response.status}` });
      }
    } catch {
      this.update(slot, "reconcile", now + minute, { reason: "github_acceptance_unknown" });
    }
  }
}
