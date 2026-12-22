import test from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const env = {
  VITE_AUTH_E2E_DEV: "true",
  VITE_SUPABASE_PROJECT_REF: "viidjrhaoxcvunbfdbni",
  VITE_SUPABASE_URL: "https://viidjrhaoxcvunbfdbni.supabase.co",
  VITE_API_BASE_URL: "https://snownow-git-feat-guest-post-isolation-snownow2.vercel.app",
  VITE_SUPABASE_PUBLISHABLE_KEY: "sb_publishable_fixture",
  VITE_HCAPTCHA_SITE_KEY: "0c02314c-2740-42b8-9b7c-798e7098b1d6",
};
function check(extra) {
  return spawnSync(process.execPath, [
    fileURLToPath(new URL("./check-auth-e2e-env.mjs", import.meta.url)), "--offline",
  ], { env: { ...env, ...extra } }).status;
}
test("development preflight requires the protected guest Preview and public dev keys", () => {
  assert.equal(check({}), 0);
  for (const invalid of [
    { VITE_API_BASE_URL: "https://snowviking.jp" },
    { VITE_SUPABASE_URL: "https://rtgqyctqjfoercdymssd.supabase.co" },
    { VITE_API_BASE_URL: env.VITE_API_BASE_URL + "?_vercel_share=invalid" },
    { VITE_VERCEL_BYPASS: "invalid" },
    { VITE_SUPABASE_PUBLISHABLE_KEY: "sb_secret_invalid" },
    { VITE_HCAPTCHA_SITE_KEY: "00000000-0000-0000-0000-000000000000" },
    { VITE_AUTH_E2E_DEV: "false" },
  ]) assert.equal(check(invalid), 1);
});
