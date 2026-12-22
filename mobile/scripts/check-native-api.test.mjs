import test from "node:test";
import assert from "node:assert/strict";
import { checkNativeApi } from "./check-native-api.mjs";

const base = "https://snowviking.jp";
function probe({ denied = 403, enabled = true, cookie = false, ids = [] } = {}) {
  return async (url, init) => {
    assert.equal(init.redirect, "error");
    assert.equal(init.headers.Origin, "capacitor://localhost");
    assert.equal(init.body, undefined);
    if (init.method === "OPTIONS") {
      return new Response(null, {status: 204, headers: {
        "Access-Control-Allow-Origin": init.headers.Origin,
        "Access-Control-Allow-Methods": init.headers["Access-Control-Request-Method"],
      }});
    }
    assert.equal(url, base + "/api/guest/posts");
    assert.equal(init.method, "GET");
    if (!init.headers.Authorization) return new Response(null, {status: denied});
    assert.ok(/^Guest [a-f0-9]{64}$/.test(init.headers.Authorization));
    return Response.json({ enabled, ids, allowed: true }, {
      headers: cookie ? {"Set-Cookie": "fixture=1"} : {},
    });
  };
}

test("native preflight checks guest isolation without submitting a post", async () => {
  await checkNativeApi(base, probe());
  await assert.rejects(checkNativeApi("https://other.invalid", probe()), /origin mismatch/);
  for (const state of [{denied: 200}, {enabled: false}, {cookie: true}, {ids: [1]}]) {
    await assert.rejects(checkNativeApi(base, probe(state)), /Native guest/);
  }
});
