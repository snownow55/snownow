import { test } from "node:test";
import assert from "node:assert/strict";
import { collectOfficialConditions, type CollectionStore } from "../lib/official-collector.ts";
import { facilityAdapter } from "../lib/official-facility-adapters.ts";

const now = () => new Date("2026-11-21T01:00:00Z");
const date = "2026/11/21 08:00";
const field = (name: string, value: string) => "<dt>" + name + "</dt><dd>" + value + "</dd>";
const html = (heading: string, body: string, when = date) =>
  "<h2>" + heading + "</h2><p>観測日時：" + when + "</p><dl>" + body + "</dl>";

async function ingest(key: string, body: string | object, override: Record<string, unknown> = {}, clock = now) {
  const adapter = facilityAdapter(key);
  assert.ok(adapter);
  const source = {
    id: 1, resort_id: 46, resort_name: adapter.resortName, source_url: adapter.url,
    adapter_key: key, enabled: true, access_permission: "allowed", publication_permission: "allowed",
    ...override,
  } as Awaited<ReturnType<CollectionStore["loadSource"]>>;
  const rows: Parameters<CollectionStore["store"]>[1][] = [];
  let calls = 0;
  const store: CollectionStore = {
    loadSource: async () => source,
    async store(_, row) { rows.push(row); return "saved"; },
  };
  const results = await collectOfficialConditions([{ id: 1, url: adapter.url }], store, {
    now: clock,
    request: async (url, options) => {
      calls++;
      assert.equal(url, adapter.url);
      assert.equal(options?.redirect, "error");
      if (typeof body === "object") return Response.json(body);
      return new Response(body, { headers: { "content-type": adapter.format === "html" ? "text/html" : "application/rss+xml" } });
    },
  });
  return { row: rows[0], results, calls };
}

test("fixed HTML profile only takes documented fields for each facility", async () => {
  const all = field("24時間降雪量", "0 cm") + field("積雪量", "80cm") + field("気温", "−3℃")
    + field("雪質", "圧雪") + field("累計降雪量", "600cm");
  for (const [key, heading, snow, depth] of [
    ["teine-html", "ゲレンデレポート", 0, 80],
    ["kiroro-html", "ゲレンデ情報", 0, 80], ["onze-html", "本日の営業情報", null, 80],
    ["tomamu-html", "スキー場営業情報", 0, 80],
  ] as const) {
    const { row } = await ingest(key, html(heading, all));
    assert.equal(row.status, "success", key);
    assert.equal(row.new_snow_cm, snow, key);
    assert.equal(row.snow_depth_cm, depth, key);
    assert.equal(row.temperature_c, -3, key);
    assert.equal(row.observed_at, "2026-11-20T23:00:00.000Z", key);
  }
});

test("HTML keeps dated zero, masks residual zero, and never fills summit by mixing stations or sections", async () => {
  const station = "<h3>山頂</h3>" + field("24時間降雪量", "0 cm") + field("気温", "-4℃")
    + "<h3>山麓</h3>" + field("積雪量", "45cm") + field("気温", "1℃");
  const current = await ingest("kiroro-html", html("ゲレンデ情報", station));
  assert.deepEqual([current.row.location_kind, current.row.new_snow_cm, current.row.snow_depth_cm], ["summit", 0, null]);
  const old = await ingest("kiroro-html", html("ゲレンデ情報", station, "2026/04/05 08:00"));
  assert.deepEqual([old.row.status, old.row.new_snow_cm], ["stale", null]);
  const undated = await ingest("kiroro-html", html("ゲレンデ情報", station, "11/21 08:00"));
  assert.deepEqual([undated.row.status, undated.row.new_snow_cm], ["missing", null]);
  const boundary = await ingest("teine-html", html("ゲレンデレポート", field("24時間降雪量", "—"))
    + "<h2>別施設の予報</h2>" + field("気温", "7℃"));
  assert.equal(boundary.row.status, "missing");
  const conflict = await ingest("tomamu-html", html("ゲレンデコンディション",
    "<h3>山頂</h3><p>更新日時：2026/11/20 08:00</p>" + field("24時間降雪量", "0cm")));
  assert.equal(conflict.row.status, "missing");
});

test("Furano JSON keeps station measurements independent and never dates using the operating announcement", async () => {
  const observed_at = "2026-11-21T08:00:00+09:00";
  const base = { name: "山麓", snowbase: "90cm", temperature: "2℃", observed_at };
  const summit = { name: "山頂", last_snowfall: "0", snowbase: "", temperature: "-7", observed_at };
  const { row } = await ingest("furano-json", { info: { data: "11/28 オープン予定" }, weathers: [base, summit] });
  assert.deepEqual([row.location_name, row.new_snow_cm, row.snow_depth_cm, row.temperature_c], ["山頂", 0, null, -7]);
  const undated = await ingest("furano-json", { info: { data: "2026-11-21" }, weathers: [{ ...summit, observed_at: undefined }] });
  assert.equal(undated.row.status, "missing");
});

test("both RSS profiles require matching article and publication dates, and preserve the same-origin permalink", async () => {
  for (const [key, snow, temp] of [["kitanaganuma-rss", "昨夜から約30cmの新雪", null], ["horotachi-rss", "昨日からの降雪0cm。気温：+2℃", 2]] as const) {
    const adapter = facilityAdapter(key)!;
    const article = new URL("/posts/test-snow", adapter.url).href;
    const rss = (date: string, stamp: string, link = article) => "<rss><channel><item><guid>test</guid>" +
      "<link>" + link + "</link><pubDate>" + stamp + "</pubDate><title>積雪情報 " + date +
      "</title><description><![CDATA[<p>" + snow + "</p>]]></description></item></channel></rss>";
    const { row } = await ingest(key, rss("2026年11月21日", "Fri, 20 Nov 2026 23:00:00 GMT"));
    assert.equal(row.status, "success");
    assert.equal(row.new_snow_cm, temp === null ? 30 : 0);
    assert.equal(row.temperature_c, temp);
    assert.equal(row.reference_url, article);
    assert.equal(row.source_url, adapter.url);
    assert.equal((await ingest(key, rss("2026年11月20日", "Fri, 20 Nov 2026 23:00:00 GMT"))).row.status, "missing");
    assert.equal((await ingest(key, rss("2026年11月20日", "Thu, 19 Nov 2026 23:00:00 GMT"))).row.status, "stale");
    assert.equal((await ingest(key, rss("2026年11月21日", "Fri, 20 Nov 2026 23:00:00 GMT", "https://other.invalid/story"))).row.status, "missing");
  }
});

test("the worker skips wrong facility, URL or either missing permission before HTTP", async () => {
  for (const source of [
    { resort_name: "キロロ" }, { source_url: "https://fixture.invalid/" },
    { access_permission: "unconfirmed" }, { publication_permission: "denied" },
  ]) {
    const result = await ingest("teine-html", "", source);
    assert.equal(result.calls, 0);
    assert.equal(result.results[0].result, "skipped");
  }
  assert.equal(facilityAdapter("wakan-html"), undefined);
});

test("Sapporo Kokusai uses only the dated realtime cards and preserves the sole reported location", async () => {
  const card = (value: string, label: string, japanese: string) =>
    "<div><p>" + value + "</p><div><p>" + label + "</p><p>" + japanese + "</p></div></div>";
  const sample = (stamp: string, snow: string) => '<section id="toprealtime"><p>' + stamp + "</p>"
    + card(snow, "SNOWFALL", "昨晩からの降雪") + card("9m", "TOTAL SNOW ACCUMULATION", "総降雪量")
    + card("65cm", "SNOW ACCUMULATION", "山頂積雪") + card("-2.5°c", "TEMPERATURE", "気温")
    + card("圧雪", "SNOW CONDITIONS", "雪質") + "</section>"
    + card("999cm", "SNOWFALL", "昨晩からの降雪");
  const { row } = await ingest("sapporo-kokusai-html", sample("2026年11月21日09時 現在", "0<span>cm</span>"));
  assert.deepEqual([row.new_snow_cm, row.snow_depth_cm, row.temperature_c, row.official_snow_quality], [0, 65, -2.5, "圧雪"]);
  assert.equal(row.snowfall_period, "昨晩から");
  assert.equal(row.published_at, "2026-11-21T00:00:00.000Z");
  assert.equal(row.observed_at, null);
  assert.equal(row.location_kind, "unspecified");
  assert.match(row.location_name, /積雪は山頂/);
  assert.equal((await ingest("sapporo-kokusai-html", sample("2026年11月21日09時 現在", "－"))).row.new_snow_cm, null);
  assert.equal((await ingest("sapporo-kokusai-html", sample("2026年11月20日09時 現在", "0cm"))).row.status, "stale");
  assert.equal((await ingest("sapporo-kokusai-html", sample("11月21日09時 現在", "0cm"))).row.status, "missing");
});

function kurodakePage(day: string, update: string, observation: string, fields: string) {
  return '<h2>本日の運行状況</h2><div>' + day + '</div><div>' + update + '更新</div>'
    + '<h3>運行状況</h3><p>8:00</p><h3>天気情報</h3><span>温度</span>\n<span>−9<span>℃</span></span>'
    + '<h3>季節情報</h3><p class="txt">' + observation + '<BR>' + fields + '</p>'
    + '<div class="note"><p class="txt">新雪：99cm</p></div><h2>別情報</h2>';
}

test("Kurodake does not mix yesterday's snow with the current operating update or use unscoped snowfall", async () => {
  const { row } = await ingest("kurodake-html", kurodakePage(
    "2026年11月21日（土）", "07:20", "2026/11/20 9時現在", "積雪：160㎝<BR>雪質：湿雪",
  ));
  assert.equal(row.status, "success");
  assert.deepEqual([row.temperature_c, row.snow_depth_cm, row.official_snow_quality, row.new_snow_cm], [-9, null, null, null]);
  assert.equal(row.published_at, "2026-11-20T22:20:00.000Z");
  assert.equal(row.observed_at, null);
});

test("Kurodake keeps the dated snow notice, preserves measured zero, and rejects future or old data", async () => {
  const current = (snow: string) => kurodakePage("2026年11月21日", "07:20", "2026/11/21 9時現在", "積雪：160㎝<BR>雪質：湿雪" + snow);
  const { row } = await ingest("kurodake-html", current(""));
  assert.deepEqual([row.status, row.new_snow_cm, row.snow_depth_cm, row.official_snow_quality, row.temperature_c], ["success", null, 160, "湿雪", null]);
  assert.equal(row.observed_at, "2026-11-21T00:00:00.000Z");
  assert.equal(row.published_at, null);
  const zero = (await ingest("kurodake-html", current("<BR>24時間降雪量：0cm"))).row;
  assert.deepEqual([zero.new_snow_cm, zero.snowfall_period], [0, "24時間"]);
  const same = (await ingest("kurodake-html", current("").replace("07:20更新", "09:00更新"))).row;
  assert.deepEqual([same.snow_depth_cm, same.temperature_c, same.published_at], [160, -9, null]);
  const stale = (await ingest("kurodake-html", current("").replaceAll("11月21日", "11月20日").replace("11/21", "11/20"))).row;
  assert.deepEqual([stale.status, stale.snow_depth_cm], ["stale", null]);
  const future = (await ingest("kurodake-html", current("").replaceAll("11月21日", "11月22日").replace("11/21", "11/22"))).row;
  assert.deepEqual([future.status, future.snow_depth_cm], ["missing", null]);
});

test("Kurodake reads a labeled since-yesterday snowfall and independently dated publication", async () => {
  const page = (observation: string, snowfall: string) => kurodakePage(
    "2026年11月21日", "07:20", observation, "発表日時：2026/11/21 09:05<BR>昨日からの降雪：" + snowfall,
  );
  const current = (await ingest("kurodake-html", page("2026/11/21 9時現在", "0㎝"))).row;
  assert.deepEqual([current.new_snow_cm, current.snowfall_period, current.published_at, current.observed_at],
    [0, "昨日から", "2026-11-21T00:05:00.000Z", "2026-11-21T00:00:00.000Z"]);
  const old = (await ingest("kurodake-html", page("2026/11/20 9時現在", "12cm"))).row;
  assert.deepEqual([old.temperature_c, old.new_snow_cm], [-9, null]);
  const omitted = (await ingest("kurodake-html", page("2026/11/21 9時現在", "未発表"))).row;
  assert.equal(omitted.new_snow_cm, null);
  const malformed = (await ingest("kurodake-html", page("2026/11/21 99時現在", "12cm"))).row;
  assert.equal(malformed.new_snow_cm, null);
});

test("Nayoro accepts same-day winter readings before lifts open and withholds ambiguous zeros", async () => {
  const panel = (when: string, open: string, snow: string, temp = "-9") =>
    '<h2>Condition</h2><p class="date">' + when + '</p><div><span>' + temp +
    '</span>&#8451;</div><div>TOTAL<br>COURSE<br>OPEN</div><div><span>' + open +
    '</span>/13</div><div>SNOW<br>LAST<br>24h</div><div><span>' + snow +
    '</span>cm</div><div class="link_livecam"></div><h2>Other</h2><p>100 cm</p>';
  const key = "nayoro-piyashiri-html";
  const clock = () => new Date("2026-12-12T00:10:00Z");
  const check = (body: string) => ingest(key, body, {}, clock);
  const morning = () => new Date("2026-12-11T23:25:00Z");
  const beforeOpen = (body: string) => ingest(key, body, {}, morning);
  const beforeOpenPartial = (await beforeOpen(panel("2026.12.12 08:14", "0", "0"))).row;
  assert.deepEqual([beforeOpenPartial.status, beforeOpenPartial.new_snow_cm, beforeOpenPartial.temperature_c],
    ["success", null, -9]);
  const beforeOpenSnow = (await beforeOpen(panel("2026.12.12 08:14", "0", "12", "0"))).row;
  assert.deepEqual([beforeOpenSnow.status, beforeOpenSnow.new_snow_cm, beforeOpenSnow.temperature_c],
    ["success", 12, 0]);
  const noCourseCount = (await beforeOpen(panel("2026.12.12 08:14", "—", "12"))).row;
  assert.equal(noCourseCount.new_snow_cm, 12);
  const beforeSeason = await ingest(key, panel("2026.12.11 08:14", "0", "5"), {},
    () => new Date("2026-12-10T23:25:00Z"));
  assert.equal(beforeSeason.row.status, "missing");
  const current = await check(panel("2026.12.12 08:14", "2", "0"));
  assert.deepEqual([current.row.status, current.row.new_snow_cm, current.row.snowfall_period,
    current.row.snow_depth_cm, current.row.temperature_c, current.row.location_name],
    ["success", 0, "24時間", null, -9, "観測地点未発表"]);
  assert.equal(current.row.published_at, "2026-12-11T23:14:00.000Z");
  assert.equal(current.row.observed_at, null);
  const missingSnow = await check(panel("2026.12.12 08:14", "2", "—"));
  assert.equal(missingSnow.row.new_snow_cm, null);
  assert.equal(missingSnow.row.temperature_c, -9);
  for (const source of [panel("2026.12.12 08:14", "0", "0", "0"), panel("2026.12.11 08:14", "2", "10"),
    panel("12.12 08:14", "2", "0"), panel("2026.12.12 09:20", "2", "10"), panel("2026.12.12 08:99", "2", "10")]) {
    const { row } = await check(source);
    assert.deepEqual([row.status, row.new_snow_cm, row.temperature_c], ["missing", null, null]);
  }
});

test("Sanlaiva accepts only matching, same-day weather panels and ignores camera timestamps", async () => {
  const panel = (when: string, depth = "cm", quality = "湿雪", temp = "-1") =>
    '<div class="whatsnew"><div class="weather"><span><i></i> / ' + temp + '</span>℃</div>' +
    '<div class="cover">積雪量：' + depth + '<br />状　態：' + quality + '</div>' +
    '<div class="koutext">更新：' + when + '</div></div>';
  const check = (body: string) => ingest("sanlaiva-html", body, {},
    () => new Date("2026-12-11T23:25:00Z"));
  const current = panel("2026/12/12 8:10");
  const { row } = await check(current + current);
  assert.deepEqual([row.status, row.temperature_c, row.snow_depth_cm, row.official_snow_quality, row.new_snow_cm],
    ["success", -1, null, "湿雪", null]);
  assert.equal(row.published_at, "2026-12-11T23:10:00.000Z");
  assert.equal(row.observed_at, null);
  const measured = (await check(panel("2026/12/12 8:10", "15cm", "営業準備中"))).row;
  assert.deepEqual([measured.status, measured.snow_depth_cm, measured.official_snow_quality], ["success", 15, null]);
  for (const body of [panel("2026/12/11 11:30") + "<p>2026年12月12日 08:10 現在の映像</p>",
    panel("12/12 8:10"), panel("2026/12/12 8:30"), current + panel("2026/12/12 8:10", "40cm")]) {
    const { row: rejected } = await check(body);
    assert.deepEqual([rejected.status, rejected.temperature_c, rejected.snow_depth_cm, rejected.official_snow_quality],
      ["missing", null, null, null]);
  }
});

test("Kamui scopes the current status band and separates altitude, depth and new snow", async () => {
  const panel = (date: string, stamp: string, fields: string, status = "") =>
    '<section class="today-status-band today-status-band--home"><p class="today-status-band__date">' + date +
    '</p><p class="today-status-band__updated-at">' + stamp + ' 更新</p><p class="today-status-band__open-label">' +
    status + '</p><dl>' + fields + '</dl></section>';
  const current = "2026.12.12";
  const clock = () => new Date("2026-12-11T22:30:00Z");
  const temps = field("山頂", "-9<span>°C</span>") + field("山麓", "-4<span>°C</span>");
  const check = (body: string) => ingest("kamui-html", body, {}, clock);
  const live = (await check(panel(current, current + " 7:00", temps + field("積雪","35cm") + field("新雪","3cm")))).row;
  assert.deepEqual([live.status, live.temperature_c, live.snow_depth_cm, live.new_snow_cm, live.snowfall_period,
    live.location_kind, live.location_name, live.published_at, live.observed_at],
    ["success", -9, 35, 3, null, "unspecified", "気温は山頂・積雪／新雪の地点未発表", "2026-12-11T22:00:00.000Z", null]);
  const overnight = (await check(panel(current, current + " 7:00", field("昨晩からの降雪","5cm")))).row;
  assert.equal(overnight.snowfall_period, "昨晩から");
  const unopened = (await check(panel(current, current + " 7:00", field("山麓","-4℃") +
    field("積雪","0cm") + field("新雪","0cm"), "オープン前"))).row;
  assert.deepEqual([unopened.temperature_c, unopened.location_kind, unopened.snow_depth_cm, unopened.new_snow_cm],
    [-4, "base", null, null]);
  assert.equal((await check(panel(current, "2026.12.11 07:00", temps))).row.status, "missing");
  assert.equal((await check(panel(current, current + " 07:31", temps))).row.status, "missing");
});

test("Kamui keeps official quality verbatim and isolates missing, malformed and stale readings", async () => {
  const check = async (quality: string, stamp = "2026.12.16 07:22") => (await ingest("kamui-html",
    '<section class="today-status-band today-status-band--home"><p class="today-status-band__date">2026.12.16</p>' +
    '<p class="today-status-band__updated-at">' + stamp + ' 更新</p><dl>' +
    field("山頂", "-8°C") + field("積雪", "53cm") + field("新雪", "0cm") + quality +
    '</dl></section>' + field("雪質","湿雪"), {}, () => new Date("2026-12-16T08:00:00+09:00"))).row;
  const baseline = await check("");
  assert.deepEqual([baseline.temperature_c, baseline.snow_depth_cm, baseline.new_snow_cm,
    baseline.official_snow_quality, baseline.status], [-8, 53, 0, null, "success"]);
  for (const value of ["乾雪", "粉雪", "湿雪", "圧雪／粉雪", "パウダースノー"]) {
    const row = await check(field("雪質", "<span>" + value + "</span>"));
    assert.deepEqual(row, {...baseline, official_snow_quality: value});
  }
  for (const value of ["", "未発表", "—", "不明", "乾雪です。", "雪".repeat(101)]) {
    assert.deepEqual(await check(field("雪質", value)), baseline);
  }
  assert.deepEqual(await check(field("雪質","乾雪") + field("雪質","粉雪")), baseline);
  for (const stamp of ["2026.12.15 07:22","2026.12.16 08:01"]) {
    const row = await check(field("雪質","乾雪"), stamp);
    assert.equal(row.status, "missing");
    assert.equal(row.official_snow_quality, null);
  }
});

const weatherRow = (label: string, value: string) => `<tr><th>${label}</th><td>${value}</td></tr>`;
const orofurePanel = (body: string, stamp = "2026年11月21日 AM8:00現在") =>
  `<h1>ゲレンデ情報</h1><p>${stamp}</p><table>${body}</table>`;

test("Orofure scopes readings to the dated table and keeps missing snow separate from zero", async () => {
  const panel = orofurePanel("<tr><td>　気温−6℃</td><td></td></tr>" +
    "<tr><td>　積雪20cm</td></tr><tr><td>　雪質 サラ雪</td></tr>");
  const { row } = await ingest("orofure-html", panel + "<table>" + weatherRow("新雪", "12cm") + "</table>");
  assert.equal(row.observed_at, "2026-11-20T23:00:00.000Z");
  assert.equal(row.temperature_c, -6);
  assert.equal(row.snow_depth_cm, 20);
  assert.equal(row.official_snow_quality, "サラ雪");
  assert.equal(row.new_snow_cm, null);
  const partial = await ingest("orofure-html", orofurePanel(weatherRow("新雪量", "0cm") +
    weatherRow("積雪", "0cm") + weatherRow("雪質", "未発表") + weatherRow("気温", "2")));
  assert.equal(partial.row.new_snow_cm, null);
  assert.equal(partial.row.snow_depth_cm, 0);
  assert.equal(partial.row.temperature_c, null);
  assert.equal(partial.row.official_snow_quality, null);
});

test("Orofure rejects stale, undated, future and ambiguous reports and checks permissions before fetching", async () => {
  const data = weatherRow("積雪", "10cm");
  for (const stamp of ["2026/11/20 08:00", "08:00", "2026/11/21 2:00 pm", "2026/11/21 08:65"]) {
    const { row } = await ingest("orofure-html", orofurePanel(data, stamp));
    assert.equal(row.snow_depth_cm, null);
    assert.notEqual(row.status, "success");
  }
  assert.equal((await ingest("orofure-html", orofurePanel(data + data))).row.status, "missing");
  for (const permission of ["access_permission", "publication_permission"]) {
    assert.equal((await ingest("orofure-html", orofurePanel(data), { [permission]: "unconfirmed" })).calls, 0);
  }
});

test("Sapporo Moiwa uses publication time and reads visible quality rather than an icon", async () => {
  const html = '<div class="course-status"><p class="update"><span>2026.11.21.</span>8:40更新</p>' +
    '<p class="read">積雪</p><p class="parameter en">38<span>cm</span></p>' +
    '<p class="read">気温</p><p class="parameter en">3<span>℃</span></p>' +
    '<p class="read">雪質</p><p class="snow-parameter">硬雪<span><img alt="乾雪"></span></p></div>';
  const { row } = await ingest("sapporo-moiwa-html", html);
  assert.equal(row.published_at, "2026-11-20T23:40:00.000Z");
  assert.equal(row.observed_at, null);
  assert.equal(row.temperature_c, 3);
  assert.equal(row.snow_depth_cm, 38);
  assert.equal(row.official_snow_quality, "硬雪");
  assert.equal(row.new_snow_cm, null);
});

test("Asahidake keeps Sugatami station distinct from the summit, forecast and weather", async () => {
  const html = "<table><tr><th><p><span>姿見駅の現在の天候（標高1600m）</span></p><p>2026/11/21 9:00 am</p></th></tr>" +
    weatherRow("天候", "雪") + weatherRow("気温", "-8℃") + weatherRow("積雪", "155cm") +
    "</table><table>" + weatherRow("新雪量", "30cm") + "</table>";
  const { row } = await ingest("asahidake-html", html);
  assert.equal(row.observed_at, "2026-11-21T00:00:00.000Z");
  assert.equal(row.location_name, "姿見駅");
  assert.equal(row.temperature_c, -8);
  assert.equal(row.snow_depth_cm, 155);
  assert.equal(row.new_snow_cm, null);
  assert.equal(row.official_snow_quality, null);
  assert.equal((await ingest("asahidake-html", html.replace("姿見駅", "山頂"))).row.status, "missing");
});

test("Otaru separates city weather and two depths without inventing a publication time", async () => {
  const depth = (name: string, value: string) => `<li class="p-page-top-info-weather-snow-list__item"><span>${name}</span><span>${value}</span><span>cm</span></li>`;
  const base = depth("山麓", "50");
  const temp = '<span id="weather-temp">−2</span><span id="weather-temp-unit">℃</span>';
  const {row} = await ingest("tenguyama-html", temp + base + depth("山頂", "60"));
  assert.equal(row.snow_depth_cm, 60);
  assert.match(row.location_name, /積雪山頂・山麓50cm/);
  assert.equal(row.temperature_c, -2);
  assert.equal(row.observed_at, null);
  assert.equal(row.published_at, null);
  const fallback = (await ingest("tenguyama-html", base + depth("山頂", "—"))).row;
  assert.equal(fallback.temperature_c, null);
  assert.equal(fallback.snow_depth_cm, 50);
  assert.match(fallback.location_name, /積雪山麓/);
  assert.equal((await ingest("tenguyama-html", depth("山頂", "0"))).row.snow_depth_cm, 0);
  assert.equal((await ingest("tenguyama-html", "")).row.status, "missing");
});

test("Onze takes dated operating panel, not lift updates or announcements", async () => {
  const panel = '<h2>11月21日の営業情報</h2><time>07時45分更新</time><div class="eigyo_data"><ul>' +
    '<li><div>気温</div><span>-7℃</span></li><li><div>積雪</div><span>60cm</span></li>' +
    '<li><div>雪質</div><span>乾燥雪</span></li></ul></div><time>08時30分更新</time>';
  const {row} = await ingest("onze-html",panel);
  assert.deepEqual([row.temperature_c,row.snow_depth_cm,row.official_snow_quality,row.new_snow_cm,row.published_at],
    [-7,60,"乾燥雪",null,"2026-11-20T22:45:00.000Z"]);
  for(const other of [panel.replace("21日","20日"),panel.replace("07時","12時"),panel+panel])
    assert.notEqual((await ingest("onze-html",other)).row?.status,"success");
});

test("Horotachi RSS keeps yesterday's interval, temperature and published quality", async () => {
  const xml = '<rss><item><guid>1</guid><link>https://www.horotachi-horokanai.com/post/test</link>' +
    '<pubDate>Sat, 21 Nov 2026 00:00:00 GMT</pubDate><title>2026年11月21日</title>' +
    '<description>昨日からの降雪量 10cm 天気 雪 ゲレンデ パウダースノー 気温 −10℃</description></item></rss>';
  const {row} = await ingest("horotachi-rss",xml);
  assert.deepEqual([row.new_snow_cm,row.snowfall_period,row.official_snow_quality,row.temperature_c,row.snow_depth_cm],
    [10,"昨日から","パウダースノー",-10,null]);
});

test("dated winter panels never reuse yesterday, tomorrow or missing measurements", async () => {
  const today = () => new Date("2027-01-01T03:00:00Z");
  const cases = [
    ["haginoyama", '<div class="flex_weather">1月1日 天候 雪 気温 ８時現在 -1℃ 積雪 35cm 雪質 圧雪<h3>営業時間</h3></div><dt>2027.1.1</dt>',-1,35,"圧雪"],
    ["pirika", "<p>2027年1月1日（金）8:00現在<br>気温：山頂-1.7℃ 山麓-3°C 雪質：湿り雪 積雪：山頂58cm 山麓40cm</p>",-1.7,58,"湿り雪"],
    ["nanae", '<section id="today">UPDATE:2027/01/01 11:40 小雪 30 cm 0 ℃ 5 m/s</section>',0,30,null],
    ["bibai", "<th>本日の営業案内</th>１月１日（金） 雪質 湿雪 積雪量 ５０cm 気温 ー１℃ 営業時間",-1,50,"湿雪"],
  ] as const;
  for(const [site,body,temp,cm,quality] of cases) {
    const key = site + "-html";
    const {row} = await ingest(key,body,{},today);
    assert.deepEqual([row?.temperature_c,row?.snow_depth_cm,row?.official_snow_quality,row?.new_snow_cm],[temp,cm,quality,null]);
    for(const time of ["2027-01-02T02:00Z","2026-12-31T14:59Z"])
      assert.notEqual((await ingest(key,body,{},()=>new Date(time))).row?.status,"success");
  }
  assert.equal((await ingest("pirika-html",cases[1][1].replace("山頂58cm","山頂―"),{},today)).row?.snow_depth_cm,null);
  assert.notEqual((await ingest("haginoyama-html",cases[0][1].replace("2027.","2026."),{},today)).row?.status,"success");
  assert.notEqual((await ingest("nanae-html",cases[2][1],{},()=>new Date("2027-01-01T02:39Z"))).row?.status,"success");
});

test("Onuma accepts unchanged current depth without inventing an observation time", async () => {
  const html = (depth: string, stamp = "") => '<p>2026年12月29日〜2027年3月7日</p><dl class="data-gelande status">' +
    '<dt>現在のスキー場</dt>' + stamp + '<dd><dt>積雪</dt><dd>' + depth + 'cm</dd></dd><dd class="dd__gelande">ゲレンデ状況</dd></dl>';
  const get = async (body: string, date = "2027-01-02") =>
    (await ingest("onuma-html",body,{},()=>new Date(date+"T07:42:00+09:00"))).row;
  for (const date of ["2027-01-01","2027-01-02"]) {
    const row = await get(html("41"),date);
    assert.deepEqual([row?.status,row?.snow_depth_cm,row?.observation_date,row?.observed_at,row?.published_at,row?.new_snow_cm],
      ["success",41,date,null,null,null]);
  }
  assert.equal((await get(html("0","1月2日現在")))?.snow_depth_cm,0);
  for (const body of [html("41","2026年1月2日"),html("41","1/1更新"),html("41","前日"),html("―"),html("41")+html("35")])
    assert.equal((await get(body))?.status,"missing");
});

test("Kita Naganuma reads only the dated morning panel and keeps absent snowfall null", async () => {
  const sample = '<time datetime="2026-11-21">11月21日</time>けさのゲレンデ</h2><dl class="stats">' +
    '<span>積雪</span><b>55cm</b><span>雪質</span><b class="txt">圧雪</b><span>気温</span><b>−7℃</b></dl>';
  const get = async (body:string) => (await ingest("kitanaganuma-html",body)).row;
  const row = await get(sample);
  assert.deepEqual([row?.temperature_c,row?.snow_depth_cm,row?.new_snow_cm,row?.official_snow_quality,row?.observed_at,row?.published_at],
    [-7,55,null,"圧雪",null,null]);
  for(const other of [sample.replace("11-21","11-20"),sample+sample,"<!--"+sample+"-->"])
    assert.equal((await get(other))?.status,"missing");
});
