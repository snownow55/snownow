import assert from "node:assert/strict";
import { test } from "node:test";
import { collectKurodakeHpTrial } from "../scripts/collect-kurodake-hp-development.ts";
import { kurodakeUrl } from "../scripts/official-kurodake-preflight.ts";
import type { CollectionStore } from "../lib/official-collector.ts";

const source = {
  id: 1, resort_id: 25, resort_name: "大雪山黒岳スキー場", source_url: kurodakeUrl, adapter_key: "kurodake-html",
  enabled: true, access_permission: "allowed", publication_permission: "allowed",
} as const;
const now = () => new Date("2026-11-21T01:00:00Z");

async function trial(day: string, observation: string, enabled = true, update = "07:20更新") {
  const saved: Parameters<CollectionStore["store"]>[1][] = [];
  let calls = 0;
  const result = await collectKurodakeHpTrial(1, 25, {
    async loadSource() { return { ...source, enabled }; },
    async store(_, row) { saved.push(row); return "saved"; },
  }, { now, request: async url => {
    assert.equal(url, kurodakeUrl);
    calls++;
    return new Response(
      `<h2>本日の運行状況</h2><div>${day}</div><div>${update}</div>
       <h3>天気情報</h3><span>温度</span><span>−9℃</span>
       <h3>季節情報</h3><p class="txt">${observation}</p><h2>別情報</h2>`,
      { headers: { "content-type": "text/html" } },
    );
  } });
  return { result, calls, saved };
}

test("the trial saves a current HP reading with a published time", async () => {
  const { result, calls, saved } = await trial("2026年11月21日", "2026/11/20 9時現在<BR>積雪：160cm");
  assert.equal(result.result, "saved");
  assert.equal(calls, 1);
  assert.equal(saved[0]?.published_at, "2026-11-20T22:20:00.000Z");
  assert.equal(saved[0]?.snow_depth_cm, null);
});

test("the trial leaves the DB untouched when there is no publication time, stale data or a disabled source", async () => {
  const missing = await trial("2026年11月21日", "2026/11/21 9時現在<BR>積雪：160cm", true, "");
  assert.equal(missing.result.result, "no_current_observation");
  assert.deepEqual(missing.saved, []);
  const prior = await trial("2026年11月20日", "2026/11/20 9時現在<BR>積雪：160cm");
  assert.equal(prior.result.result, "no_current_observation");
  assert.deepEqual(prior.saved, []);
  const disabled = await trial("2026年11月21日", "", false);
  assert.equal(disabled.calls, 0);
  assert.deepEqual(disabled.saved, []);
});

test("a dated operations bulletin is used when the same-day snow notice lacks a release time", async () => {
  const { result, saved } = await trial("2026年11月21日", "2026/11/21 9時現在<BR>積雪：160cm");
  assert.equal(result.result, "saved");
  assert.equal(saved[0]?.temperature_c, -9);
  assert.equal(saved[0]?.snow_depth_cm, null);
  assert.equal(saved[0]?.published_at, "2026-11-20T22:20:00.000Z");
});
