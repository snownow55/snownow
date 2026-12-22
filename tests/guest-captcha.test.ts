import test from "node:test";
import assert from "node:assert/strict";
import { verifyGuestCaptcha } from "../lib/guest-captcha.ts";

test("guest-only verification binds sitekey and token, fails closed", async () => {
  const check = (send: typeof fetch) => verifyGuestCaptcha("single-use", "site", "secret", send);
  const ok = { success: true, hostname: "example.test" };
  assert.equal(await check(async (url, init) => {
    assert.equal(url, "https://api.hcaptcha.com/siteverify");
    assert.equal(init?.method, "POST");
    assert.deepEqual(Object.fromEntries(init?.body as URLSearchParams), { secret: "secret", response: "single-use", sitekey: "site" });
    return Response.json(ok);
  }), true);
  for (const invalid of [{}, { ...ok, success: false }, { success: "true" }])
    assert.equal(await check(async () => Response.json(invalid)), false);
  assert.equal(await check(async () => Response.json(ok, { status: 503 })), false);
  assert.equal(await check(async () => { throw new Error("timeout"); }), false);
});

test("diagnostics distinguish siteverify failures without disclosing raw values", async () => {
  const events: unknown[] = [];
  const check = (send: typeof fetch) => verifyGuestCaptcha("private-token", "site", " secret\n",
    send, (...args) => events.push(args));
  assert.equal(await check(async (_, init) => {
    assert.equal((init?.body as URLSearchParams).get("secret"), "secret");
    return Response.json({ success: false, "error-codes": ["sitekey-secret-mismatch", "private-token"] });
  }), false);
  await check(async () => Response.json({ success: false, "error-codes": ["invalid-input-secret"] }, { status: 400 }));

  await check(async () => new Response("private-token", { status: 502 }));
  await check(async () => { throw new Error("private-token"); });
  assert.deepEqual(events, [
    ["rejected", 200, ["sitekey-secret-mismatch"]], ["http", 400, ["invalid-input-secret"]],
    ["invalid-response", 502, []], ["network", 0, []],
  ]);
});

test("verified sitekey succeeds regardless of hostname telemetry, failed verification never passes", async () => {
  for (const hostname of ["other.example", "not-provided", undefined]) {
    for (const success of [true, false]) {
      const ok = await verifyGuestCaptcha("single-use", "site", "secret", async () =>
        Response.json({ success, hostname }));
      assert.equal(ok, success);
    }
  }
  assert.equal(await verifyGuestCaptcha("single-use", "", "secret", async () =>
    Response.json({ success: true })), false);
});
