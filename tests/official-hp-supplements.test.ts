import assert from "node:assert/strict";
import { test } from "node:test";
import { asariReportUrl, productionReportResolver } from "../scripts/official-hp-supplements.ts";
import { facilityAdapter } from "../lib/official-facility-adapters.ts";

const date = "2026-12-12";
const relative = "/hpCCH4LXEfAo/wp-content/uploads/2026/12/20261212074517.pdf";
const link = (url: string) => `<a class="snow-btn" href="${url}">積雪情報</a>`;
test("Asari only resolves a single same-day report link on its approved origin", () => {
  assert.equal(asariReportUrl(link(relative), date), "https://asari-ski.com" + relative);
  for (const candidate of ["https://example.invalid"+relative, relative.replace("20261212", "20261211"),
    relative+"?redirect=1", relative+"#page=1"]) assert.equal(asariReportUrl(link(candidate),date),null);
  assert.equal(asariReportUrl(link(relative)+link(relative),date),null);
});
test("Bankei displays current website values without inventing timestamps", async () => {
  const resolver = productionReportResolver({rpc: async () => ({data:{temperature_current:true,snow_depth_current:false},error:null})} as never);
  const html = '<div class="slope_information"><ul><li><p>天候</p><span>雪</span></li><li><p>気温</p><p>-3℃</p></li><li><p>積雪</p><p>35cm</p></li></ul></div>';
  const at = new Date("2026-12-12T02:25:03Z");
  const adapter = facilityAdapter("bankei-html")!;
  const parsed = adapter.parse(html,at);
  assert.equal(parsed.status,"success");
  const report = await resolver({id:7, adapter_key:"bankei-html"} as never,html,parsed,at);
  assert.equal(report,parsed);
  assert.deepEqual(parsed.temperature,{value:-3,unit:"C"});
  assert.deepEqual(parsed.snow_depth,{value:35,unit:"cm"});
  assert.equal(parsed.observed_at,null);
  assert.equal(parsed.published_at,null);
  assert.match(String(parsed.location_name),/HP確認日/);
  for (const stamp of ["更新：2026/12/11 08:30","12/11現在","2026年12月11日"]) {
    assert.equal(adapter.parse(html.replace("</ul>", "</ul><p>"+stamp+"</p>"),at).observation_date,"2026-12-11");
  }
  assert.equal(adapter.parse(html.replace("35cm","--"),at).snow_depth,null);
  assert.equal(adapter.parse(html.replace("-3℃","--"),at).temperature,null);
});

test("Asari accepts plain and encoded spreadsheet names, never a different date or directory", () => {
  const path = relative.replace("20261212074517.pdf", "ゲレンデ情報20261216.pdf");
  const url = "https://asari-ski.com" + encodeURI(path);
  for (const candidate of [path, url]) assert.equal(asariReportUrl(link(candidate), "2026-12-16"), url);
  for (const candidate of [path.replace("1216", "1215"), path.replace("/12/", "/11/"),
    path.replace("ゲレンデ情報", "別紙"), path.replace("ゲレンデ情報", "%FF"),
    path.replace("ゲレンデ情報", "other%2F"), "https://example.invalid"+path])
    assert.equal(asariReportUrl(link(candidate), "2026-12-16"), null);
});
