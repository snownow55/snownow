import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import { DatabaseSync } from "node:sqlite";
import { test } from "node:test";
import { dueSlots } from "./schedule.mjs";

const hooks = registerHooks({
  resolve(specifier, context, next) {
    return next(specifier === "cloudflare:workers"
      ? "data:text/javascript,export class DurableObject { constructor(ctx, env) { this.env = env } }"
      : specifier, context);
  },
});
const { Scheduler } = await import("./worker.mjs");
hooks.deregister();

const scheduled = Date.parse("2026-12-07T07:35:00+09:00");
const minute = 60_000;
function fixture(t, env, respond) {
  const db = new DatabaseSync(":memory:");
  t.after(() => db.close());
  let now = scheduled;
  const requests = [];
  t.mock.method(Date, "now", () => now);
  t.mock.method(console, "log", () => {});
  t.mock.method(globalThis, "fetch", async (url, request) => {
    const call = { userAgent: request.headers["User-Agent"], redirect: request.redirect, url: new URL(url), method: request.method ?? "GET", body: request.body && JSON.parse(request.body) };
    requests.push(call);
    return respond(call);
  });
  const scheduler = new Scheduler({
    storage: { sql: { exec(query, ...params) {
      const statement = db.prepare(query);
      return /^\s*SELECT\b/i.test(query)
        ? { toArray: () => statement.all(...params) }
        : { rowsWritten: statement.run(...params).changes };
    } } },
  }, env);
  return {
    requests,
    async tick(time = scheduled) { now = time; await scheduler.tick(time); },
    load: () => db.prepare("SELECT * FROM slots WHERE facility='kurodake'").get(),
  };
}

test("JST schedule includes both facilities at 08:45 and ignores old-day slots", () => {
  const slots = dueSlots(Date.parse("2026-12-07T08:45:00+09:00"));
  assert.deepEqual(slots.map((slot) => slot.key), ["2026-12-07/kurodake/08:45", "2026-12-07/mount-racey/08:45", "2026-12-07/sanlaiva/08:45"]);
  assert.deepEqual(dueSlots(Date.parse("2026-12-07T00:02:00+09:00"),
    [{ facility: "test", workflow: "manual", times: ["23:59"] }]), []);
});

test("shadow records each slot once and cannot dispatch a slot later", async (t) => {
  const env = { MODE: "shadow", LIVE_FACILITIES: "kurodake", GITHUB_DISPATCH_TOKEN: "fixture" };
  const run = fixture(t, env, () => assert.fail("shadow attempted GitHub"));
  await run.tick();
  await run.tick();
  env.MODE = "live";
  await run.tick(scheduled + minute);
  assert.equal(run.load().state, "shadow");
  assert.equal(run.requests.length, 0);
});

test("retries a rejected dispatch and records the GitHub run and collector outcome", async (t) => {
  const env = { MODE: "live", LIVE_FACILITIES: "kurodake", GITHUB_DISPATCH_TOKEN: "fixture" };
  let sent = 0;
  const run = fixture(t, env, (call) => {
    if (call.method === "POST") {
      assert.deepEqual(call.body, { ref: "main", inputs: { facility: "kurodake", slot: "2026-12-07/kurodake/07:35" } });
      if (++sent === 1) return new Response(null, { status: 429, headers: { "Retry-After": "90" } });
      return new Response(null, { status: 204 });
    }
    if (call.url.pathname.endsWith("/runs")) return Response.json({ workflow_runs: [
      { id: 32, display_title: "Official HP 2026-12-07/kurodake/07:35", status: "in_progress", run_started_at: "2026-12-06T22:38:00Z" },
    ] });
    if (call.url.pathname.endsWith("/runs/32")) return Response.json({ id: 32, status: "completed", conclusion: "success" });
    return Response.json({ jobs: [{ conclusion: "success", started_at: "2026-12-06T22:38:00Z", steps: [
      { name: "Collect official HP", completed_at: "2026-12-06T22:39:00Z" },
      { name: "Official data saved", conclusion: "success" },
    ] }] });
  });
  await run.tick();
  await run.tick(scheduled + minute);
  assert.equal(sent, 1);
  await run.tick(scheduled + 2 * minute);
  await run.tick(scheduled + 3 * minute);
  await run.tick(scheduled + 4 * minute);
  assert.equal(sent, 2);
  assert.equal(run.load().run_id, 32);
  assert.equal(run.load().result, "saved_or_duplicate");
  assert.equal(run.load().dispatched, scheduled + 2 * minute);
  assert.equal(run.load().started, "2026-12-06T22:38:00Z");
  assert.equal(run.load().completed, "2026-12-06T22:39:00Z");
});

test("an ambiguous failure is reconciled without resending", async (t) => {
  const env = { MODE: "live", LIVE_FACILITIES: "kurodake", GITHUB_DISPATCH_TOKEN: "fixture" };
  const run = fixture(t, env, (call) => call.method === "POST"
    ? Promise.reject(new Error("timeout"))
    : Response.json({ workflow_runs: [] }));
  await run.tick();
  await run.tick(scheduled + minute);
  await run.tick(scheduled + 2 * minute);
  assert.equal(run.load().state, "reconcile");
  assert.equal(run.requests.filter((request) => request.method === "POST").length, 1);
  await run.tick(scheduled + 45 * minute);
  assert.equal(run.load().state, "unverified");
});


test("the live start date leaves cutover-day slots in shadow", async (t) => {
  const env = { MODE: "live", LIVE_FACILITIES: "kurodake", LIVE_START_DATE: "2026-12-08", GITHUB_DISPATCH_TOKEN: "fixture" };
  const run = fixture(t, env, () => new Response(null, { status: 204 }));
  await run.tick();
  assert.equal(run.load().state, "shadow");
  assert.equal(run.requests.length, 0);
  await run.tick(scheduled + 24 * 60 * minute);
  assert.equal(run.requests.length, 1);
  assert.equal(run.requests[0].body.inputs.slot, "2026-12-08/kurodake/07:35");
});

test("GitHub redirects stop the slot without forwarding credentials or retrying", async (t) => {
  const env = { MODE: "live", LIVE_FACILITIES: "kurodake", GITHUB_DISPATCH_TOKEN: "fixture" };
  const run = fixture(t, env, (call) => {
    assert.equal(call.redirect, "manual");
    assert.equal(call.userAgent, "snow-viking-official-hp-scheduler");
    return new Response(null, { status: 302, headers: { Location: "https://example.test/" } });
  });
  await run.tick();
  await run.tick(scheduled + minute);
  assert.equal(run.requests.length, 1);
  assert.equal(run.load().state, "failed");
});

test("additional Nayoro slots dispatch only after an explicitly withheld result", async (t) => {
  for (const [marker, expected] of [["Official data saved", 1], ["Official data withheld", 2]]) {
    await t.test(marker, async (t) => {
      let sent = 0;
      const run = fixture(t, { MODE: "live", LIVE_FACILITIES: "nayoro-piyashiri", GITHUB_DISPATCH_TOKEN: "fixture" }, (call) => {
        if (call.method === "POST") return Response.json({workflow_run_id: ++sent}, {status: 200});
        if (call.url.pathname.endsWith("/jobs")) return Response.json({ jobs: [{ conclusion: "success", steps: [
          { name: marker, conclusion: "success" },
        ] }] });
        return Response.json({ status: "completed", conclusion: "success" });
      });
      const start = Date.parse("2026-12-07T07:00:00+09:00");
      await run.tick(start);
      await run.tick(start + minute);
      await run.tick(start + 25 * minute);
      assert.equal(sent, expected);
    });
  }
});

test("Git deployment adds the two live facilities while retaining the original allowlist", async (t) => {
  const env = {
    MODE: "live", LIVE_FACILITIES: "kokusai,kurodake,mount-racey",
    LIVE_FACILITIES_ADDITIONAL: "nayoro-piyashiri,sanlaiva", GITHUB_DISPATCH_TOKEN: "fixture",
  };
  const run = fixture(t, env, (call) => call.method === "POST"
    ? new Response(null, {status: 204}) : Response.json({workflow_runs: []}));
  const start = Date.parse("2026-12-13T07:00:00+09:00");
  for (const minutes of [0, 12, 25, 35]) await run.tick(start + minutes * minute);
  const sent = run.requests.filter(call => call.method === "POST").map(call => call.body.inputs.slot.split("/")[1]);
  assert.deepEqual(sent.sort(), ["kokusai", "kurodake", "mount-racey", "nayoro-piyashiri", "sanlaiva"]);
});

test("additional live facilities stay in shadow without the existing live mode", async (t) => {
  const env = { MODE: "shadow", LIVE_FACILITIES_ADDITIONAL: "nayoro-piyashiri,sanlaiva" };
  const run = fixture(t, env, () => assert.fail("shadow attempted GitHub"));
  await run.tick(Date.parse("2026-12-13T07:00:00+09:00"));
  assert.equal(run.requests.length, 0);
});

test("Kamui starts at 07:00 and dispatches another slot only after an unpublished result", async (t) => {
  for (const [marker, expected] of [["Official data saved", 1], ["Official data withheld", 2]]) {
    await t.test(marker, async (t) => {
      const slots = [];
      const run = fixture(t, {
        MODE: "live", LIVE_FACILITIES_ADDITIONAL: "kamui", GITHUB_DISPATCH_TOKEN: "fixture",
      }, (call) => {
        if (call.method === "POST") {
          slots.push(call.body.inputs.slot);
          return Response.json({workflow_run_id: slots.length});
        }
        if (call.url.pathname.endsWith("/jobs")) {
          return Response.json({jobs:[{conclusion:"success",steps:[{name:marker,conclusion:"success"}]}]});
        }
        return Response.json({status:"completed",conclusion:"success"});
      });
      const start = Date.parse("2026-12-13T07:00:00+09:00");
      await run.tick(start);
      await run.tick(start + minute);
      await run.tick(start + 25 * minute);
      assert.deepEqual(slots, ["2026-12-13/kamui/07:00", "2026-12-13/kamui/07:25"].slice(0, expected));
    });
  }
});
