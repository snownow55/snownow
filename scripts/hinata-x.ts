// For an approved server-side schedule only. Do not call from a page request.
import type { CollectionStore } from "../lib/official-collector.ts";
import {
  japanDate,
  mayFetchOfficialSource,
  mayPublishOfficialSource,
  type OfficialCondition,
} from "../lib/official-conditions.ts";

const profile = "https://x.com/hinata_ski";
const id = /^[1-9][0-9]{0,18}$/;
const heading =
  /^(?:新雪量?|積雪(?:量|深)?|総積雪量?|気温|雪質)(?:\s|[:=]|(?=[+\d-]))/;
type Post = {
  id: string;
  author_id: string;
  created_at: string;
  text: string;
  withheld?: unknown;
  referenced_tweets?: unknown[];
};

export function parseHinataTimeline(
  body: unknown,
  approvedId: string,
  checked: Date,
): OfficialCondition | null {
  const data = body as {
    meta?: { result_count?: number };
    data?: Post[];
    errors?: unknown;
  };
  const posts = data?.data ?? [];
  if (
    !id.test(approvedId) ||
    data?.errors ||
    !Array.isArray(posts) ||
    posts.length > 5 ||
    posts.length !== data?.meta?.result_count
  )
    throw new Error("Invalid timeline");
  const day = japanDate(checked);
  const bulletins = [];
  for (const post of posts) {
    if (
      !post ||
      typeof post.id !== "string" ||
      !id.test(post.id) ||
      post.author_id !== approvedId ||
      typeof post.text !== "string" ||
      typeof post.created_at !== "string"
    )
      throw new Error("Unexpected X post");
    if (post.withheld || post.referenced_tweets?.length) continue;
    const published = new Date(post.created_at);
    if (
      !Number.isFinite(+published) ||
      published > checked ||
      japanDate(published) !== day
    )
      continue;
    const text = post.text.normalize("NFKC").replace(/[−‐]/g, "-");
    const rows = text
      .split(/[\n、,]/)
      .map((s) => s.trim().replace(/^[■●◆・]\s*/, ""));
    // Dated weather line, e.g. month/day, weekday, weather, signed temperature, depth.
    for (const row of [...rows]) {
      const weather = /^\d{1,2}\/\d{1,2}(?:\([月火水木金土日]\))?\s+[^\d+\-\s]+\s+([+\-]?\d{1,2}(?:\.\d+)?\s*°C)\s+(積雪(?:量|深)?\s*[:=]?\s*\d+(?:\.\d+)?\s*cm)$/i.exec(row);
      if (weather) rows.push("気温 " + weather[1], weather[2]);
    }
    if (!rows.some((r) => heading.test(r) || /^24時間降雪/.test(r))) continue;
    const dates = [
      ...text.matchAll(
        /(?<![0-9/.-])(?:(\d{4})[年/.-])?(\d{1,2})[月/](\d{1,2})(?:日|(?!\d))/g,
      ),
    ];
    if (
      dates.some(
        ([, y, m, d]) =>
          (y ?? day.slice(0, 4)) +
            "-" +
            m.padStart(2, "0") +
            "-" +
            d.padStart(2, "0") !==
          day,
      ) ||
      (!dates.length && !/(?:^|\n)\s*(?:本日|今日)/.test(text)) ||
      /明日|昨日の|予報|予想|昨年|\d{4}[-.]\d{1,2}[-.]\d{1,2}/.test(text)
    )
      continue;
    bulletins.push({ rows, published, post, text });
  }
  const latest = bulletins.sort(
    (a, b) =>
      +b.published - +a.published ||
      (BigInt(b.post.id) > BigInt(a.post.id) ? 1 : -1),
  )[0];
  if (!latest) return null;
  // Never combine numbers across posts, including corrections.
  function field(label: RegExp) {
    const matches = latest.rows.filter((r) => label.test(r));
    return matches.length === 1
      ? matches[0].replace(label, "").replace(/^\s*[:=]?\s*/, "")
      : "";
  }
  function amount(label: RegExp, unit: RegExp, min: number, max: number) {
    const match = field(label).match(unit);
    if (!match) return null;
    const value = Number(match[1]);
    return value >= min && value <= max ? value : null;
  }
  const cm = /^([+]?\d{1,4}(?:\.\d+)?)\s*cm$/i;
  const snow_depth_cm = amount(/^(?:総積雪量?|積雪(?:量|深)?)/, cm, 0, 3000);
  const fresh = amount(/^新雪量?/, cm, 0, 1000);
  const daily = amount(/^24時間降雪量?/, cm, 0, 1000);
  const new_snow_cm = fresh ?? daily;
  const temperature_c = amount(
    /^気温/,
    /^([+-]?\d{1,2}(?:\.\d+)?)\s*(?:°C|度)$/i,
    -90,
    65,
  );
  const value = field(/^雪質/);
  const official_snow_quality =
    /^[ぁ-んァ-ヶー一-龯・/]{1,24}$/.test(value) &&
    !/未発表|不明|未定|なし|未測定/.test(value) &&
    /雪|パウダー|ザラメ|バーン/.test(value)
      ? value.replaceAll("/", "／")
      : null;
  if (
    [snow_depth_cm, new_snow_cm, temperature_c, official_snow_quality].every(
      (v) => v === null,
    )
  )
    return null;
  const times = [
    ...latest.text.matchAll(
      /(?<!\d)(\d{1,2})(?::(\d{2})|時(?:(\d{1,2})分)?)\s*現在/g,
    ),
  ];
  let observed_at = null;
  if (times.length === 1 && !/午後|午前/.test(latest.text)) {
    const [, h, m, minute] = times[0];
    const at =
      day +
      "T" +
      h.padStart(2, "0") +
      ":" +
      (m ?? minute ?? "00").padStart(2, "0") +
      ":00+09:00";
    if (Date.parse(at) <= +latest.published) observed_at = at;
  }
  return {
    resort_id: 36,
    status: "success",
    observation_date: day,
    observed_at,
    published_at: latest.published.toISOString(),
    fetched_at: checked.toISOString(),
    location_kind: "unspecified",
    location_name: "観測地点未発表",
    source_url: "https://x.com/hinata_ski/status/" + latest.post.id,
    snowfall_period: fresh === null && daily !== null ? "24時間" : null,
    new_snow_cm,
    snow_depth_cm,
    temperature_c,
    official_snow_quality,
  };
}

export async function fetchHinataTimeline(
  approvedId: string,
  bearer: string,
  day: string,
  request: typeof fetch,
  now: () => Date,
) {
  if (!id.test(approvedId) || !bearer || day !== japanDate(now()))
    throw new Error("Invalid X claim");
  const endpoint = new URL(
    "https://api.x.com/2/users/" + approvedId + "/tweets",
  );
  endpoint.search = new URLSearchParams({
    start_time: new Date(day + "T00:00:00+09:00").toISOString(),
    max_results: "5",
    exclude: "replies,retweets",
    "tweet.fields": "author_id,created_at,text,withheld,referenced_tweets",
  }).toString();
  const response = await request(endpoint, {
    redirect: "error",
    cache: "no-store",
    signal: AbortSignal.timeout(8000),
    headers: { Authorization: "Bearer " + bearer, Accept: "application/json" },
  });
  console.log("X_HTTP",response.status);
  if (
    !response.ok ||
    !response.headers.get("content-type")?.includes("application/json") ||
    !response.body
  )
    throw new Error("X unavailable");
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let bytes = 0;
  try {
    for (;;) {
      const item = await reader.read();
      if (item.done) break;
      bytes += item.value.length;
      if (bytes > 131072) throw new Error("Oversized timeline");
      chunks.push(item.value);
    }
  } finally {
    void reader.cancel().catch(() => {});
    reader.releaseLock();
  }
  const checked = now();
  if (japanDate(checked) !== day) return null;
  const payload=JSON.parse(Buffer.concat(chunks).toString("utf8"));
  console.log("X_POST_COUNT", Array.isArray(payload.data)?payload.data.length:0);
  if(process.env.SLOT==="2027-01-01/hinata/diagnose"){
    for(const p of payload.data??[]){
      if(p.author_id!==approvedId || p.withheld)continue;
      const text=String(p.text).normalize("NFKC").replace(/https?:\S+/g,"");
      console.log("X_BULLETIN",JSON.stringify({id:String(p.id).match(/^\d+$/)?.[0],time:p.created_at,ref:!!p.referenced_tweets?.length,
        flags:text.match(/明日|昨日の|予報|予想|昨年|本日|今日/g),
        lines:text.split("\n").filter(l=>/\d|気温|積雪|雪質|降雪|新雪/.test(l)).map(l=>l.replace(/[a-zA-Z]{4,}|\d{6,}/g,"_").slice(0,80)).slice(0,12)}));
    }
  }
  return parseHinataTimeline(
    payload,
    approvedId,
    checked,
  );
}

// The caller must reserve one approved slot before any billable read.
// Only a fixed, verified numeric author ID is eligible. No scraped fallback.
export async function collectHinata(
  store: CollectionStore,
  sourceId: number,
  approvedId: string,
  bearer: string,
  reserve: (day: string) => Promise<boolean>,
  request: typeof fetch,
  now: () => Date,
) {
  const source = await store.loadSource(sourceId);
  if (
    !source ||
    source.id !== sourceId ||
    source.resort_id !== 36 ||
    source.resort_name !== "士別日向スキー場" ||
    source.adapter_key !== "hinata-x" ||
    source.source_url !== profile ||
    !mayFetchOfficialSource(source) ||
    !mayPublishOfficialSource(source) ||
    !id.test(approvedId) ||
    !bearer
  )
    return "disabled";
  const day = japanDate(now());
  if (!(await reserve(day))) return "skipped";
  const row = await fetchHinataTimeline(approvedId, bearer, day, request, now);
  if (!row || !row.fetched_at || row.observation_date !== day)
    return "withheld";
  // Existing RPC permits per-entry reference_url only for designated RSS
  // sources. Keep the municipality's profile URL as the public attribution.
  return store.store(source, {
    ...row,
    source_id: sourceId,
    source_url: profile,
    location_kind: "unspecified",
    location_name: "観測地点未発表",
    fetched_at: row.fetched_at,
    observation_date: day,
    failure_code: null,
  });
}
