import assert from "node:assert/strict";
import { test } from "node:test";
import { collectProductionHp, productionHpConfiguration } from "../scripts/collect-official-hp-production.ts";
import type { CollectionStore } from "../lib/official-collector.ts";

const mountUrl = "https://suntec.yubari-mountracey.com/weather_traffic_test/";
const kokusaiUrl = "https://www.sapporo-kokusai.jp/";
const bankeiUrl = "https://www.bankei.co.jp/";
const kurodakeUrl = "https://www.rinyu.co.jp/kurodake/";
const env = {
  OFFICIAL_HP_PRODUCTION_APPROVED: "true",
  OFFICIAL_SUPABASE_URL: "https://rtgqyctqjfoercdymssd.supabase.co",
  OFFICIAL_SUPABASE_SERVICE_KEY: "sb_secret_fixture",
  OFFICIAL_APPROVED_SOURCES: JSON.stringify({ 3: mountUrl }),
};
const fetched = new Date("2026-12-06T09:35:00Z");

test("production HP rejects development, disabled approval, multiple sources and Kokusai source 1", () => {
  assert.throws(() => productionHpConfiguration({ ...env, OFFICIAL_HP_PRODUCTION_APPROVED: "false" }, "mount-racey"), /NOT_APPROVED/);
  assert.throws(() => productionHpConfiguration({ ...env, OFFICIAL_SUPABASE_URL: "https://viidjrhaoxcvunbfdbni.supabase.co/" }, "mount-racey"), /PROJECT_MISMATCH/);
  assert.throws(() => productionHpConfiguration({ ...env, OFFICIAL_APPROVED_SOURCES: JSON.stringify({ 1: mountUrl }) }, "mount-racey"), /SINGLE_SOURCE/);
  assert.throws(() => productionHpConfiguration({ ...env, OFFICIAL_APPROVED_SOURCES: JSON.stringify({ 3: mountUrl, 2: kurodakeUrl }) }, "mount-racey"), /SINGLE_SOURCE/);
  assert.throws(() => productionHpConfiguration(env, "kurodake"), /SINGLE_SOURCE/);
  assert.throws(() => productionHpConfiguration({ ...env, OFFICIAL_APPROVED_SOURCES: JSON.stringify({ 2: mountUrl }) }, "mount-racey"), /SINGLE_SOURCE/);
});

const sources = { "mount-racey": [3, mountUrl], kurodake: [2, kurodakeUrl], kokusai: [1, kokusaiUrl], bankei: [7, bankeiUrl] } as const;

async function exercise(facility: keyof typeof sources, body: string, resortId?: number, status = 200) {
  const [sourceId, url] = sources[facility];
  const config = productionHpConfiguration({ ...env, OFFICIAL_APPROVED_SOURCES: JSON.stringify({ [sourceId]: url }) }, facility);
  const rows: Parameters<CollectionStore["store"]>[1][] = [];
  let calls = 0;
  const result = await collectProductionHp(config, {
    async loadSource() {
      return { id: sourceId, resort_id: resortId ?? config.target.resortId, resort_name: config.adapter.resortName,
        source_url: url, adapter_key: config.target.key, enabled: true, access_permission: "allowed", publication_permission: "allowed" };
    },
    async store(_, row) { rows.push(row); return "saved"; },
  }, { now: () => fetched, request: async address => {
    assert.equal(address, url);
    calls++;
    return new Response(body, { status, headers: { "content-type": "text/html" } });
  } });
  return { result, rows, calls };
}

test("only the production Mount Racey master can store current official data", async () => {
  const html = '<table class="lift-cond"><caption>2026-12-06 18:14 現在</caption><tr><th>気温</th><td>−2℃</td></tr><tr><th>積雪量</th><td>35 cm</td></tr></table>';
  const current = await exercise("mount-racey", html);
  assert.equal(current.result.result, "saved");
  assert.equal(current.rows[0].snow_depth_cm, 35);
  assert.equal(current.rows[0].temperature_c, -2);
  assert.equal(current.rows[0].new_snow_cm, null);
  assert.equal(current.rows[0].official_snow_quality, null);
  assert.equal((await exercise("mount-racey", html, 11)).calls, 0);
  const prior = await exercise("mount-racey", html.replace("2026-12-06", "2026-12-05"));
  assert.equal(prior.result.result, "withheld");
  assert.deepEqual(prior.rows, []);
});

test("Kurodake accepts current seasonal snow with an observation time and no publication time", async () => {
  const html = '<h2>本日の運行状況</h2><div>2026年12月6日</div><div>07:00更新</div><h3>天気情報</h3><div>気温：−6℃</div><h3>季節情報</h3><p class="txt">2026/12/6 7時現在<BR>積雪：225㎝<BR>雪質：パウダー</p>';
  for (const source of [html, html.replace("07:00更新", "")]) {
    const current = await exercise("kurodake", source);
    assert.equal(current.result.result, "saved");
    assert.equal(current.rows[0].observed_at, "2026-12-05T22:00:00.000Z");
    assert.equal(current.rows[0].published_at, null);
    assert.equal(current.rows[0].snow_depth_cm, 225);
    assert.equal(current.rows[0].official_snow_quality, "パウダー");
  }
  assert.equal((await exercise("kurodake", html)).rows[0].temperature_c, -6);
  assert.equal((await exercise("kurodake", html.replace("07:00更新", "09:00更新"))).rows[0].temperature_c, null);

  const undatedWithPublication = html.replace("2026/12/6 7時現在", "7時現在<BR>発表日時：2026/12/6 07:05");
  assert.equal((await exercise("kurodake", undatedWithPublication)).rows[0].snow_depth_cm, null);

  for (const stamp of ["2026/12/5 7時現在", "7時現在", "2026/12/6 23時現在"]) {
    const outdated = html.replace("2026/12/6 7時現在", stamp);
    const weatherOnly = await exercise("kurodake", outdated);
    assert.equal(weatherOnly.rows[0].temperature_c, -6);
    assert.equal(weatherOnly.rows[0].snow_depth_cm, null);
    assert.equal(weatherOnly.rows[0].official_snow_quality, null);
    const noCurrentTimestamp = await exercise("kurodake", outdated.replace("07:00更新", ""));
    assert.equal(noCurrentTimestamp.result.result, "withheld");
    assert.deepEqual(noCurrentTimestamp.rows, []);
  }
});

test("Kokusai's existing source preserves its value and does not store an undated or previous-day report", async () => {
  const config = productionHpConfiguration({ ...env, OFFICIAL_HP_USE_SHARED_ALLOWLIST: "true",
    OFFICIAL_APPROVED_SOURCES: JSON.stringify({ 1: kokusaiUrl }) }, "kokusai");
  assert.equal(config.target.sourceId, 1);
  assert.throws(() => productionHpConfiguration({ ...env, OFFICIAL_HP_USE_SHARED_ALLOWLIST: "true" }, "kokusai"), /SINGLE_SOURCE/);
  const report = '<section id="toprealtime"><p>2026年12月6日7時現在</p><p>−6℃</p><p>TEMPERATURE</p><p>気温</p></section>';
  const current = await exercise("kokusai", report);
  assert.equal(current.result.result, "saved");
  assert.equal(current.rows[0].temperature_c, -6);
  for (const html of [report.replace("6日", "5日"), "<html></html>"]) {
    const previous = await exercise("kokusai", html);
    assert.equal(previous.result.result, "withheld");
    assert.deepEqual(previous.rows, []);
  }
  const unavailable = await exercise("kokusai", "<html></html>", undefined, 503);
  assert.deepEqual(unavailable.result, { id: 1, result: "acquisition_error", failure: "http" });
});

test("Bankei reports that an independent reading is pending until both usable values exist", async () => {
  const report = '<div class="slope_information"><ul><li>気温</li><li>−4℃</li>%DEPTH%</ul><p>発表日時：2026/12/6 7:00</p></div>';
  const partial = await exercise("bankei", report.replace("%DEPTH%", ""));
  assert.deepEqual(partial.result, { id: 7, result: "saved", bankeiFieldsPending: true });
  assert.equal(partial.rows[0].snow_depth_cm, null);
  const complete = await exercise("bankei", report.replace("%DEPTH%", "<li>積雪</li><li>0cm</li>"));
  assert.deepEqual(complete.result, { id: 7, result: "saved" });
  assert.equal(complete.rows[0].snow_depth_cm, 0);
});

test("Bankei private baseline, early depth change, unchanged values and a same-value dated report", async () => {
  const { productionReportResolver } = await import("../scripts/official-hp-supplements.ts");
  const config = productionHpConfiguration({ ...env, OFFICIAL_APPROVED_SOURCES: JSON.stringify({7:bankeiUrl}) }, "bankei");
  const samples: number[] = [];
  const rows: Parameters<CollectionStore["store"]>[1][] = [];
  const resolver = productionReportResolver({rpc: async (_: string, args: {p_depth: number}) => {
    samples.push(args.p_depth);
    return {data:{temperature_current:false,snow_depth_current:samples.length > 1 && samples[0] !== args.p_depth},error:null};
  }} as never);
  const read = (time: string, depth: number, stamp = "") => collectProductionHp(config, {
    async loadSource() {
      return {id:7,resort_id:14,resort_name:config.adapter.resortName,source_url:bankeiUrl,
        adapter_key:"bankei-html",enabled:true,access_permission:"allowed",publication_permission:"allowed"};
    },
    async store(_, row) { rows.push(row); return "saved"; },
  }, {now:()=>new Date(`2026-12-16T${time}:00+09:00`), resolveReport:resolver,
    request:async()=>new Response(`<div class="slope_information"><ul><li>気温</li><li>-5℃</li><li>積雪</li><li>${depth}cm</li></ul>${stamp}</div><p>リフト 12/16 08:00 現在</p>`,{headers:{"content-type":"text/html"}})});
  assert.deepEqual(await read("00:05",40), {id:7, result:"withheld", baselineOnly:true});
  assert.equal((await read("00:06",40,"<p>更新：2026/12/16 00:01</p>")).result,"withheld");
  assert.equal((await read("06:45",40)).result,"saved");
  assert.equal((await read("06:46",60,"<p>更新：2026/12/15 19:00</p>")).result,"withheld");
  assert.equal(rows.length,1);
  assert.equal((await read("07:00",60)).result,"saved");
  assert.deepEqual(samples,[40]);
  assert.equal(rows[0].temperature_c,-5);
  assert.equal(rows[0].snow_depth_cm,40);
  assert.equal(rows[0].observed_at,null);
  assert.equal((await read("07:15",60,"<p>更新：2026/12/16 07:10</p>")).result,"saved");
  assert.equal(rows[2].published_at != null,true);
  assert.equal(rows[1].temperature_c,-5);
  assert.equal(rows[1].snow_depth_cm,60);
});

test("new production sources pin both IDs and only Otaru permits undated website readings", async () => {
  const shared = { ...env, OFFICIAL_HP_USE_SHARED_ALLOWLIST: "true",
    OFFICIAL_APPROVED_SOURCES: JSON.stringify({1:"https://www.sapporo-kokusai.jp/"}) };
  for (const [facility, resort, id] of [["orofure",47,10],["moiwa",2,11],["asahidake",27,12],["tenguyama",7,13]] as const) {
    const config = productionHpConfiguration(shared, facility);
    assert.equal(config.approval.id, id);
    assert.equal(config.target.resortId, resort);
    const html = '<li class="p-page-top-info-weather-snow-list__item"><span>山頂</span><span>60</span>cm</li>';
    const result = await collectProductionHp(config, {
      loadSource: async () => ({id, resort_id: resort, resort_name: config.adapter.resortName, source_url: config.approval.url,
        access_permission:"allowed", publication_permission:"allowed", enabled:true, adapter_key: config.target.key}),
      store: async (_, row) => {
        assert.equal(facility, "tenguyama");
        assert.equal(row.snow_depth_cm, 60);
        assert.equal(row.observed_at, null);
        return "saved";
      },
    }, {now:()=>fetched,request: async()=>new Response(html,{headers:{"content-type":"text/html"}})});
    assert.equal(result.result, facility === "tenguyama" ? "saved" : "withheld");
  }
});
