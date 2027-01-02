import assert from "node:assert/strict";
import { test } from "node:test";
import {
  parseKurodakeOperations,
  currentOperations,
} from "../lib/lift-operations.ts";
import {
  collectHinata,
  parseHinataTimeline,
  fetchHinataTimeline,
} from "../scripts/hinata-x.ts";

const at = new Date("2026-12-18T09:00:00+09:00");
function html(rope: string, lift: string) {
  return `<h2>本日の運行状況</h2><div class="day">2026年12月18日（金）</div><div class="time">7:00更新</div>
  <h3>運行状況</h3><div class="op-unit">
  <div class="ropeway"><div class="name">ロープウェイ</div><div class="status">${rope}</div></div>
  <div class="lift"><div class="name">リフト</div><div class="status">${lift}</div></div>
  </div><h3>天気情報</h3><div class="wind"><span>風速</span><span>15<span>m/s</span></span></div>
  <div class="note">12:20便は運休</div>`;
}

test("Kurodake isolates current ropeway and lift panels, wind, partial operation and resumption", () => {
  const stopped = parseKurodakeOperations(
    html("強風のため運休<BR>CLOSED", "一部運休"),
    at,
  )!;
  assert.equal(stopped.windMs, 15);
  assert.deepEqual(
    stopped.lines.map((s) => [s.kind, s.state, s.reason]),
    [
      ["ropeway", "suspended", "wind"],
      ["lift", "partial", null],
    ],
  );
  assert.equal(stopped.updatedAt, "2026-12-18T07:00:00+09:00");
  const open = parseKurodakeOperations(
    html("運行再開<BR>OPEN", "運行<BR>OPEN").replace("15<span>", "0<span>"),
    at,
  )!;
  assert.equal(open.windMs, 0);
  assert.deepEqual(
    open.lines.map((s) => s.state),
    ["open", "open"],
  );
  assert.equal(currentOperations(open, new Date(+at + 20 * 60000)), false);
  for (const b of [
    html("運行", "運行").replace("18日", "17日"),
    html("運行", "運行").replace("7:00", "10:00"),
    html("運行", "運行").repeat(2),
  ])
    assert.equal(parseKurodakeOperations(b, at), null);
});

const post = {
  id: "123",
  author_id: "456",
  created_at: "2026-12-17T23:00:00Z",
  text: "12月18日 7時現在\n新雪量：0cm\n積雪：３０㎝\n気温：−5.5℃\n雪質：湿雪",
};
const body = { data: [post], meta: { result_count: 1 } };
function parse(text: string) {
  return parseHinataTimeline({ ...body, data: [{ ...post, text }] }, "456", at);
}
test("Hinata distinguishes explicit zero, new snow, depth, post and observation times", () => {
  const r = parse(post.text)!;
  assert.equal(r.new_snow_cm, 0);
  assert.equal(r.snow_depth_cm, 30);
  assert.equal(r.temperature_c, -5.5);
  assert.equal(r.official_snow_quality, "湿雪");
  assert.equal(r.observed_at, "2026-12-18T07:00:00+09:00");
  assert.equal(r.published_at, "2026-12-17T23:00:00.000Z");
  assert.equal(r.source_url, "https://x.com/hinata_ski/status/123");
  const partial = parse(
    "本日の雪情報\n積雪：10cm\n新雪：—\n24時間降雪量：20cm\n雪質：不明",
  )!;
  assert.equal(partial.new_snow_cm, 20);
  assert.equal(partial.snowfall_period, "24時間");
  assert.equal(partial.observed_at, null);
  assert.equal(partial.official_snow_quality, null);
});
test("Hinata rejects stale, undated, forecast, withheld, different authors and withdrawals", () => {
  for (const t of [
    "12月17日",
    "2025/12/18",
    "予報 12月18日",
    "今朝",
    "本日 12/17",
  ])
    assert.equal(parse(t + "\n気温：-5℃"), null);
  for (const extra of [
    { created_at: "2026-12-17T02:00:00Z" },
    { withheld: {} },
    { referenced_tweets: [{}] },
  ])
    assert.equal(
      parseHinataTimeline(
        { ...body, data: [{ ...post, ...extra }] },
        "456",
        at,
      ),
      null,
    );
  assert.throws(() => parseHinataTimeline(body, "999", at));
  assert.equal(
    parseHinataTimeline(
      {
        data: [post, { ...post, id: "234", text: "本日訂正\n積雪量：未発表" }],
        meta: { result_count: 2 },
      },
      "456",
      at,
    ),
    null,
  );
});
test("Hinata uses one official same-day timeline request and accepts no redirect", async () => {
  let count = 0;
  const result = await fetchHinataTimeline(
    "456",
    "fixture",
    "2026-12-18",
    async (url, init) => {
      count++;
      assert.equal(init?.redirect, "error");
      assert.equal(
        new URL(String(url)).searchParams.get("start_time"),
        "2026-12-17T15:00:00.000Z",
      );
      return Response.json(body);
    },
    () => at,
  );
  assert.equal(result?.snow_depth_cm, 30);
  assert.equal(count, 1);
});

test("Hinata checks source, permission and budget before a paid read and stores only official fields", async () => {
  const source = {
    id: 99,
    resort_id: 36,
    adapter_key: "hinata-x",
    resort_name: "士別日向スキー場",
    source_url: "https://x.com/hinata_ski",
    enabled: true,
    access_permission: "allowed",
    publication_permission: "allowed",
  } as const;
  let calls = 0,
    writes = 0;
  const run = (enabled: boolean, budget: boolean) =>
    collectHinata(
      {
        async loadSource() {
          return { ...source, enabled };
        },
        async store(_, entry) {
          assert.equal(entry.source_url, source.source_url);
          assert.equal(entry.temperature_c, -5.5);
          assert.equal(entry.new_snow_cm, 0);
          assert.ok(!("text" in entry));
          assert.ok(!entry.reference_url);
          writes++;
          return "saved";
        },
      },
      99,
      "456",
      "fixture",
      async () => budget,
      async () => {
        calls++;
        return Response.json(body);
      },
      () => at,
    );
  assert.equal(await run(false, true), "disabled");
  assert.equal(await run(true, false), "skipped");
  assert.equal(await run(true, true), "saved");
  assert.equal(calls, 1);
  assert.equal(writes, 1);
});

test("Hinata dated inline weather and explicit 24h zero", () => {
  const row = parse("12/18(金) 曇 ＋1℃ 積雪25cm\n24時間降雪0cm")!;
  assert.deepEqual([row.temperature_c,row.snow_depth_cm,row.new_snow_cm,row.snowfall_period,row.observed_at,row.official_snow_quality],[1,25,0,"24時間",null,null]);
});

test("Hinata weather joined to weekday does not turn 48-hour snowfall into fresh snow", () => {
  const row = parse("12/18(金)雪 −6℃ 積雪120cm\n48時間降雪40cm");
  assert.deepEqual([row?.temperature_c,row?.snow_depth_cm,row?.new_snow_cm,row?.snowfall_period],[-6,120,null,null]);
});

test("Hinata only reads a standalone dated header above an outlook", () => {
  const h = "12/18(金)雪 −6°C 積雪120cm";
  const row = parse(h+"\n48時間降雪40cm\n午後は混雑予想\n新雪20cm");
  assert.deepEqual([row?.temperature_c,row?.snow_depth_cm,row?.new_snow_cm],[-6,120,null]);
  for (const t of ["予想\n"+h,h+"\n訂正\n予想",h.replace("雪 ","雪予想 "),"本日予想\n気温 -6℃"])
    assert.equal(parse(t),null);
});
