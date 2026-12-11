import { test } from "node:test";
import assert from "node:assert/strict";
import { collectOfficialConditions, type CollectionStore } from "../lib/official-collector.ts";
import { facilityAdapter, inspectBankeiConditions } from "../lib/official-facility-adapters.ts";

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

test("Bankei separates undated snow depth from data eligible for the morning card", async () => {
  const clock = () => new Date("2026-12-11T00:35:00Z");
  const page = (stamp = "", depth = "35cm") =>
    '<div class="slope_information"><ul><li><p>天候</p><span>曇り</span></li>' +
    '<li><p>気温</p><p>-4℃</p></li><li><p>積雪</p><p>' + depth + '</p></li></ul>' + stamp +
    '</div><section><h2>リフト運行状況</h2><p>更新：2026/12/11 09:34</p></section>';
  const check = (body: string) => ingest("bankei-html", body, {}, clock);
  const actual = inspectBankeiConditions(page(), clock());
  assert.deepEqual(actual, { fetched_at: clock().toISOString(), observation_date: null, observed_at: null,
    published_at: null, weather: "曇り", temperature: { value: -4, unit: "C" }, snow_depth: { value: 35, unit: "cm" } });
  const undated = (await check(page())).row;
  assert.deepEqual([undated.status, undated.temperature_c, undated.snow_depth_cm], ["missing", null, null]);
  const dated = (await check(page("<p>更新：2026/12/11 09:30</p>"))).row;
  assert.deepEqual([dated.status, dated.temperature_c, dated.snow_depth_cm, dated.new_snow_cm, dated.observed_at,
    dated.published_at], ["success", -4, 35, null, null, "2026-12-11T00:30:00.000Z"]);
  const observed = (await check(page("<time>観測日時：2026/12/11 09:29</time>", "0cm"))).row;
  assert.deepEqual([observed.status, observed.snow_depth_cm, observed.published_at, observed.observed_at],
    ["success", 0, null, "2026-12-11T00:29:00.000Z"]);
  for (const stamp of ["更新：2026/12/10 09:30", "更新：2026/12/11 09:40", "更新：12/11 09:30"]) {
    assert.equal((await check(page("<p>" + stamp + "</p>"))).row.status, "missing");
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
