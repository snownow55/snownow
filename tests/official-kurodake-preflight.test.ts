import { test } from "node:test";
import assert from "node:assert/strict";
import { kurodakeConfiguration, kurodakeUrl, validateKurodakeResult, validateKurodakeSource } from "../scripts/official-kurodake-preflight.ts";

const production = {
  OFFICIAL_SUPABASE_URL: "https://rtgqyctqjfoercdymssd.supabase.co",
  OFFICIAL_SUPABASE_SERVICE_KEY: "sb_secret_synthetic",
  OFFICIAL_APPROVED_SOURCES: JSON.stringify({ 8: kurodakeUrl }),
};
const source = {
  id: 8, resort_id: 26, resort_name: "大雪山黒岳スキー場", source_url: kurodakeUrl,
  adapter_key: "kurodake-html", enabled: true, access_permission: "allowed", publication_permission: "allowed",
};
test("Kurodake requires its exact project and one source, excluding Kokusai source 1 in production", () => {
  assert.equal(kurodakeConfiguration(production, "production").resortId, 26);
  assert.throws(() => kurodakeConfiguration(production, "development"), /PROJECT_MISMATCH/);
  assert.equal(kurodakeConfiguration({ ...production, OFFICIAL_SUPABASE_URL: "https://viidjrhaoxcvunbfdbni.supabase.co" }, "development").resortId, 25);
  for (const approvals of [{ 1: kurodakeUrl }, { 8: kurodakeUrl, 9: kurodakeUrl }, { 8: kurodakeUrl + "index.html" }]) {
    assert.throws(() => kurodakeConfiguration({ ...production, OFFICIAL_APPROVED_SOURCES: JSON.stringify(approvals) }, "production"), /SINGLE_SOURCE/);
  }
  assert.throws(() => kurodakeConfiguration({ ...production, OFFICIAL_SUPABASE_SERVICE_KEY: "sb_publishable_synthetic" }, "production"), /SERVER_CREDENTIAL/);
});
test("Kurodake preflight rejects disabled or mismatched sources and unsuccessful writes", () => {
  assert.doesNotThrow(() => validateKurodakeSource(source, 8, 26));
  for (const change of [{ resort_id: 25 }, { id: 1 }, { enabled: false }, { publication_permission: "unconfirmed" }, { access_permission: "denied" }, { adapter_key: "sapporo-kokusai-html" }]) {
    assert.throws(() => validateKurodakeSource({ ...source, ...change }, 8, 26), /SOURCE_MISMATCH/);
  }
  assert.deepEqual(validateKurodakeResult([{ id: 8, result: "duplicate" }], 8), { id: 8, result: "duplicate" });
  for (const rows of [[{ id: 1, result: "saved" }], [{ id: 8, result: "saved", failure: "http" }], [{ id: 8, result: "skipped" }]]) {
    assert.throws(() => validateKurodakeResult(rows, 8), /COLLECTION_NOT_ACCEPTED/);
  }
});
