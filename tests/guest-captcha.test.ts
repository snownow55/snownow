import test from "node:test";
import assert from "node:assert/strict";
import { verifyGuestCaptcha } from "../lib/guest-captcha.ts";

test("guest-only verification binds sitekey, token and exact host, fails closed", async () => {
  const check = (send: typeof fetch) => verifyGuestCaptcha("single-use", "site", "secret", "example.test", send);
  const ok = { success: true, hostname: "example.test" };
  assert.equal(await check(async (url, init) => {
    assert.equal(url, "https://api.hcaptcha.com/siteverify");
    assert.equal(init?.method, "POST");
    assert.deepEqual(Object.fromEntries(init?.body as URLSearchParams), { secret: "secret", response: "single-use", sitekey: "site" });
    return Response.json(ok);
  }), true);
  for (const invalid of [{}, { ...ok, success: false }, { ...ok, hostname: "fake.example.test" }])
    assert.equal(await check(async () => Response.json(invalid)), false);
  assert.equal(await check(async () => Response.json(ok, { status: 503 })), false);
  assert.equal(await check(async () => { throw new Error("timeout"); }), false);
});
