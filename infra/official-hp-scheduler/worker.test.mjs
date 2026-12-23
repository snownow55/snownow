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

const scheduled = Date.parse("2026-12-07T06:45:00+09:00");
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

test("all eight facilities share the early slots and old-day slots stay excluded", () => {
  for (const time of ["06:45", "07:00", "07:15", "07:30"]) {
    const slots = dueSlots(Date.parse(`2026-12-07T${time}:00+09:00`));
    assert.deepEqual(slots.filter(slot => slot.planned === Date.parse(`2026-12-07T${time}:00+09:00`)).map(({ facility }) => facility),
      ["kokusai", "kurodake", "mount-racey", "nayoro-piyashiri", "sanlaiva", "asari", "bankei", "kamui"]);
  }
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
      assert.deepEqual(call.body, { ref: "main", inputs: { facility: "kurodake", slot: "2026-12-07/kurodake/06:45" } });
      if (++sent === 1) return new Response(null, { status: 429, headers: { "Retry-After": "90" } });
      return new Response(null, { status: 204 });
    }
    if (call.url.pathname.endsWith("/runs")) return Response.json({ workflow_runs: [
      { id: 32, display_title: "Official HP 2026-12-07/kurodake/06:45", status: "in_progress", run_started_at: "2026-12-06T21:48:00Z" },
    ] });
    if (call.url.pathname.endsWith("/runs/32")) return Response.json({ id: 32, status: "completed", conclusion: "success" });
    return Response.json({ jobs: [{ conclusion: "success", started_at: "2026-12-06T21:48:00Z", steps: [
      { name: "Collect official HP", completed_at: "2026-12-06T21:49:00Z" },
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
  assert.equal(run.load().started, "2026-12-06T21:48:00Z");
  assert.equal(run.load().completed, "2026-12-06T21:49:00Z");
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
  assert.equal(run.requests[0].body.inputs.slot, "2026-12-08/kurodake/06:45");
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

test("production allowlists dispatch all eight and cap each cron tick", async (t) => {
  const env = {
    MODE: "live", LIVE_FACILITIES: "kokusai,kurodake,mount-racey",
    LIVE_FACILITIES_ADDITIONAL: "nayoro-piyashiri,sanlaiva,bankei,asari,kamui", GITHUB_DISPATCH_TOKEN: "fixture",
  };
  const run = fixture(t, env, (call) => call.method === "POST"
    ? new Response(null, {status: 204}) : Response.json({workflow_runs: []}));
  await run.tick();
  const sent = run.requests.filter(call => call.method === "POST").map(call => call.body.inputs.slot.split("/")[1]);
  assert.deepEqual(sent.sort(), ["asari", "bankei", "kamui", "kokusai", "kurodake", "mount-racey", "nayoro-piyashiri", "sanlaiva"]);
});
test("additional live facilities stay in shadow without the existing live mode", async (t) => {
  const env = { MODE: "shadow", LIVE_FACILITIES_ADDITIONAL: "nayoro-piyashiri,sanlaiva" };
  const run = fixture(t, env, () => assert.fail("shadow attempted GitHub"));
  await run.tick(Date.parse("2026-12-13T07:00:00+09:00"));
  assert.equal(run.requests.length, 0);
});

test("confirmed, withheld, failed, and partial outcomes choose the correct later slots", async (t) => {
  for (const [facility, firstOutcome, expected] of [
    ["asari", "partial", ["06:45", "07:00"]],
    ["asari", "saved", ["06:45"]],
    ["kamui", "saved", ["06:45"]],
    ["kamui", "withheld", ["06:45", "07:00"]],
    ["kamui", "failed", ["06:45", "07:00"]],
    ["bankei", "partial", ["06:45", "07:00"]],
    ["nayoro-piyashiri", "saved", ["06:45", "09:00", "09:30"]],
    ["mount-racey", "saved", ["06:45", "08:15", "09:00", "09:30"]],
    ["kokusai", "withheld", ["06:45", "07:00", "08:15", "09:15"]],
  ]) {
    await t.test(`${facility}: ${firstOutcome}`, async (t) => {
      const sent = [];
      const run = fixture(t, { MODE: "live", LIVE_FACILITIES: facility, GITHUB_DISPATCH_TOKEN: "fixture" }, (call) => {
        if (call.method === "POST") {
          sent.push(call.body.inputs.slot.split("/")[2]);
          return Response.json({workflow_run_id: sent.length});
        }
        const outcome = sent.length === 1 ? firstOutcome : "saved";
        if (call.url.pathname.endsWith("/jobs")) {
          const markers = outcome === "partial" ? ["Official data saved", facility === "asari" ? "Asari quality still pending" : "Bankei readings still pending"]
            : outcome === "withheld" ? ["Official data withheld"] : ["Official data saved"];
          return Response.json({jobs: [{conclusion: "success", steps: markers.map(name => ({name, conclusion: "success"}))}]});
        }
        return Response.json({status: "completed", conclusion: outcome === "failed" ? "failure" : "success"});
      });
      for (const minutes of [0, 15, 30, 45, 60, 75, 90, 105, 120, 135, 150, 165]) {
        await run.tick(scheduled + minutes * minute);
        await run.tick(scheduled + (minutes + 1) * minute);
      }
      assert.deepEqual(sent, expected);
    });
  }
});

test("the next slot starts after a missed cron window but waits for an in-flight acquisition", async (t) => {
  const sent = [];
  let completed = false;
  const run = fixture(t, { MODE: "live", LIVE_FACILITIES: "kamui", GITHUB_DISPATCH_TOKEN: "fixture" }, (call) => {
    if (call.method === "POST") {
      sent.push(call.body.inputs.slot.split("/")[2]);
      return Response.json({workflow_run_id: sent.length});
    }
    if (call.url.pathname.endsWith("/jobs")) {
      return Response.json({jobs: [{conclusion: "success", steps: [{name: "Official data withheld", conclusion: "success"}]}]});
    }
    return Response.json({status: completed ? "completed" : "in_progress", conclusion: "success"});
  });
  await run.tick(scheduled + 15 * minute);
  await run.tick(scheduled + 30 * minute);
  assert.deepEqual(sent, ["07:00"]);
  completed = true;
  await run.tick(scheduled + 31 * minute);
  await run.tick(scheduled + 32 * minute);
  assert.deepEqual(sent, ["07:00", "07:15"]);
});

test("Bankei moves one follow-up to a private same-day baseline without skipping the morning", async (t) => {
  const slots = [];
  const run = fixture(t, { MODE: "live", LIVE_FACILITIES: "bankei", GITHUB_DISPATCH_TOKEN: "fixture" }, call => {
    if (call.method === "POST") {
      slots.push(call.body.inputs.slot);
      return Response.json({workflow_run_id: slots.length});
    }
    if (call.url.pathname.endsWith("/jobs")) return Response.json({jobs: [{conclusion: "success",
      steps: [{name: "Official data withheld", conclusion: "success"}]}]});
    return Response.json({status: "completed", conclusion: "success"});
  });
  const times = ["00:05","06:45","07:00","07:15","07:30","07:45","08:00","08:15","08:30","09:30"];
  for (const time of [...times.slice(0,-1), "09:00", "09:30"]) {
    const at = Date.parse(`2026-12-07T${time}:00+09:00`);
    await run.tick(at);
    await run.tick(at + minute);
  }
  assert.deepEqual(slots, times.map(time => "2026-12-07/bankei/" + time));
});

test("Hinata is isolated to three daily X windows", () => {
  const hits=[];
  for(let i=0;i<1440;i++){
    const at=Date.parse("2026-12-18T00:00:00+09:00")+i*60000;
    for(const slot of dueSlots(at)) if(slot.facility==="hinata"&&slot.planned===at)hits.push(slot.key.slice(-5));
  }
  assert.deepEqual(hits,["07:05","08:05","09:05"]);
});

test("new HP sources dispatch before 07:30 with individual refresh slots", () => {
  const start = Date.parse("2026-12-23T06:45:00+09:00");
  const hits = new Map();
  for(let at=start; at<=start+160*60000; at+=60000) {
    for(const slot of dueSlots(at)) if(slot.planned === at) {
      if (!hits.has(slot.facility)) hits.set(slot.facility, []);
      hits.get(slot.facility).push(slot.key.slice(-5));
    }
  }
  for (const site of ["orofure","moiwa","asahidake","tenguyama"]) {
    assert.ok(hits.get(site)[0]<"07:30");
    assert.ok(hits.get(site).at(-1)>="09:00");
  }
});
