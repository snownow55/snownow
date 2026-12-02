import { collectOfficialConditions, type CollectionStore } from "./official-collector.ts";
import { japanDate } from "./official-conditions.ts";

export const xSlots = ["07:35", "08:15", "08:45"] as const;
type Slot = typeof xSlots[number];
type Source = { resortId: number; hpSourceId: number; hpUrl: string };
export type XClaim = { user_id: string; day: string; slot: Slot; claimed_at: string; previous_at?: string | null; revoked_through?: string | null };
export type XReading = {
  post_id: string; published_at: string; value_cm: number;
  field: "new_snow_cm"; period: "昨日から";
};
export type XStore = {
  claim(source: Source): Promise<XClaim | null>;
  finish(source: Source, claim: XClaim, reading: XReading | null): Promise<void>;
};
const idPattern = /^[1-9][0-9]{0,18}$/;
const label = /^昨日からの(?:降雪|新雪)量?\s*[:：]/m;
const amount = /^昨日からの(?:降雪|新雪)量?\s*[:：]\s*(\d{1,4}(?:\.\d{1,2})?)\s*cm\s*$/im;

export function parseXTimeline(body: unknown, claim: XClaim, now: Date): XReading | null {
  const envelope = body as { data?: unknown; meta?: { result_count?: number }; errors?: unknown } | null;
  if (!envelope || typeof envelope !== "object" || envelope.errors ||
    !Number.isInteger(envelope.meta?.result_count) ||
    (envelope.data !== undefined && !Array.isArray(envelope.data))) throw new Error("INVALID_X_RESPONSE");
  const posts = envelope.data ?? [];
  if (!Array.isArray(posts) || posts.length > 5 || posts.length !== envelope.meta?.result_count) throw new Error("INVALID_X_RESPONSE");
  const eligible: { id: string; published: Date; text: string }[] = [];
  for (const post of posts) {
    if (!post || typeof post.id !== "string" || !idPattern.test(post.id)
      || typeof post.text !== "string" || typeof post.created_at !== "string"
      || (post.author_id !== undefined && post.author_id !== claim.user_id)) throw new Error("INVALID_X_POST");
    if (post.withheld || post.referenced_tweets?.some((reference: { type: string }) => reference.type !== "quoted")) continue;
    const published = new Date(post.created_at);
    if (!Number.isFinite(published.getTime()) || published > now || japanDate(published) !== claim.day) continue;
    const text = post.text.normalize("NFKC");
    if (!label.test(text)) continue;
    // A dated bulletin (or explicit "本日") binds the period to the JST day of publication.
    const dates = [...text.matchAll(/(?:^|[^\d/])(?:(\d{4})[年/.-])?(\d{1,2})[月/](\d{1,2})(?:日|\b)/gm)];
    if (dates.some(([, y, m, d]) => (y ?? claim.day.slice(0, 4)) + "-" + m.padStart(2,"0") + "-" + d.padStart(2,"0") !== claim.day)
      || (!dates.length && !/(?:^|\n)\s*本日(?:の|\s|[：:])/.test(text))) continue;
    eligible.push({ id: post.id, published, text });
  }
  eligible.sort((a,b) => b.published.getTime() - a.published.getTime()
    || (BigInt(b.id) > BigInt(a.id) ? 1 : -1));
  const newest = eligible[0];
  if (!newest || (claim.previous_at && newest.published.getTime() < Date.parse(claim.previous_at))
    || (claim.revoked_through && newest.published.getTime() <= Date.parse(claim.revoked_through))) return null;
  // If the newer bulletin withdraws the number, never fall back to the older post.
  const matches = newest.text.split(/\r?\n/).filter(line => label.test(line));
  const value = matches.length === 1 ? amount.exec(matches[0]) : null;
  if (!value || Number(value[1]) > 1000) return null;
  return { post_id: newest.id, published_at: newest.published.toISOString(), value_cm: Number(value[1]), field: "new_snow_cm", period: "昨日から" };
}

export async function requestXReading(claim: XClaim, bearer: string, request: typeof fetch, now: () => Date) {
  if (!idPattern.test(claim.user_id)) throw new Error("INVALID_X_ACCOUNT");
  const endpoint = new URL("https://api.x.com/2/users/" + claim.user_id + "/tweets");
  endpoint.search = new URLSearchParams({
    start_time: new Date(claim.day + "T00:00:00+09:00").toISOString(),
    max_results: "5", exclude: "replies,retweets", "post.fields": "created_at,text,withheld",
  }).toString();
  const reply = await request(endpoint, {
    redirect: "error", cache: "no-store", signal: AbortSignal.timeout(8000),
    headers: { Authorization: "Bearer " + bearer, Accept: "application/json" },
  });
  if (!reply.ok || !reply.headers.get("content-type")?.includes("application/json") || !reply.body) throw new Error("X_REQUEST_FAILED");
  const reader = reply.body.getReader();
  const chunks: Uint8Array[] = [];
  let bytes = 0;
  try {
    while (true) {
      const chunk = await reader.read();
      if (chunk.done) break;
      bytes += chunk.value.byteLength;
      if (bytes > 128 * 1024) throw new Error("X_RESPONSE_TOO_LARGE");
      chunks.push(chunk.value);
    }
  } finally {
    void reader.cancel().catch(() => {});
    reader.releaseLock();
  }
  return parseXTimeline(JSON.parse(Buffer.concat(chunks).toString("utf8")), claim, now());
}

export async function collectWithX(
  source: Source, hpStore: CollectionStore, xStore: XStore,
  { hpRequest, xRequest, bearer, now = () => new Date() }: {
    hpRequest: typeof fetch; xRequest: typeof fetch; bearer: string; now?: () => Date;
  },
) {
  const eligibility = { fill: false };
  const results = await collectOfficialConditions([{ id: source.hpSourceId, url: source.hpUrl }], {
    loadSource: async id => {
      const row = await hpStore.loadSource(id);
      return row?.resort_id === source.resortId ? row : null;
    },
    async store(row, observation) {
      const result = await hpStore.store(row, observation);
      eligibility.fill = ["saved", "duplicate"].includes(result) &&
        ["success", "missing"].includes(observation.status) && observation.observation_date === japanDate(now()) &&
        observation.new_snow_cm === null;
      return result;
    },
  }, { request: hpRequest, now });
  const hp = results[0];
  if (!eligibility.fill) return { hp, x: "not_needed_or_hp_unconfirmed" as const };
  const claim = await xStore.claim(source);
  if (!claim) return { hp, x: "not_eligible_or_slot_used" as const };
  let reading: XReading | null;
  try {
    reading = await requestXReading(claim, bearer, xRequest, now);
  } catch {
    await xStore.finish(source, claim, null);
    return { hp, x: "request_failed" as const };
  }
  await xStore.finish(source, claim, reading);
  return { hp, x: reading ? "saved" as const : "not_confirmed" as const };
}
