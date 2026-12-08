import type { SupabaseClient } from "@supabase/supabase-js";
import type { Resort } from "./resort-master";
import { japanPostDayStart, POST_DAY_MS } from "./post-date.ts";

export type LatestSnowPost = {
  id: number;
  resort: string;
  area: string;
  snow_type: string;
  snowfall: string;
  roughness: string;
  crowd: string;
  comment: string;
  created_at: string;
  updated_at?: string | null;
};
export type ResortPostSummary = { latest: LatestSnowPost | null; count: number };
export const POSTS_ERROR = "投稿情報を取得できませんでした。";
const columns = "id,resort,area,snow_type,snowfall,roughness,crowd,comment,created_at,updated_at";

function parsePost(value: unknown, name: string): LatestSnowPost {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error(POSTS_ERROR);
  const row = value as Record<string, unknown>;
  if (!Number.isSafeInteger(row.id) || (row.id as number) <= 0 || row.resort !== name
    || ["area", "snow_type", "snowfall", "roughness", "crowd", "comment", "created_at"].some((key) => typeof row[key] !== "string")
    || !Number.isFinite(Date.parse(row.created_at as string))) throw new Error(POSTS_ERROR);
  return row as LatestSnowPost;
}

// Read only the selected region's resorts. A global post limit must never hide a
// resort's latest post; exact counts also preserve the existing card count.
export async function loadResortPostSummaries(
  client: Pick<SupabaseClient, "from"> | null,
  resorts: readonly Resort[],
  signal?: AbortSignal,
  dayStart = japanPostDayStart(),
): Promise<Map<string, ResortPostSummary>> {
  if (!client) throw new Error(POSTS_ERROR);
  const entries = await Promise.all(resorts.map(async (resort) => {
    let query = client.from("snow_posts").select(columns, { count: "exact" })
      .eq("resort", resort.name)
      .gte("created_at", new Date(dayStart).toISOString())
      .lt("created_at", new Date(dayStart + POST_DAY_MS).toISOString())
      .order("created_at", { ascending: false })
      .order("id", { ascending: false }).limit(1);
    if (signal) query = query.abortSignal(signal);
    const { data, error, count } = await query;
    if (error || !Array.isArray(data) || data.length > 1 || count === null
      || !Number.isSafeInteger(count) || count < 0 || (count === 0) !== (data.length === 0)) {
      throw new Error(POSTS_ERROR);
    }
    return [resort.name, { latest: data.length ? parsePost(data[0], resort.name) : null, count }] as const;
  }));
  return new Map(entries);
}

export async function loadFollowedResortPostSummaries(
  client: Pick<SupabaseClient, "rpc"> | null,
  resorts: readonly Resort[],
  signal: AbortSignal,
  dayStart: number,
): Promise<Map<string, ResortPostSummary>> {
  if (!client) throw new Error(POSTS_ERROR);
  const batches = Array.from({ length: Math.ceil(resorts.length / 100) }, (_, index) =>
    resorts.slice(index * 100, (index + 1) * 100));
  const responses = await Promise.all(batches.map((batch) => client.rpc("followed_snow_post_summaries", {
    p_resort_ids: batch.map((resort) => resort.id),
    p_day_start: new Date(dayStart).toISOString(),
  }).abortSignal(signal)));
  const names = new Set(resorts.map((resort) => resort.name));
  const summaries = new Map<string, ResortPostSummary>();
  for (const { data, error } of responses) {
    if (error || !Array.isArray(data)) throw new Error(POSTS_ERROR);
    for (const row of data) {
      if (!names.has(row?.resort) || summaries.has(row.resort)
        || !Number.isSafeInteger(row.post_count) || row.post_count <= 0) throw new Error(POSTS_ERROR);
      summaries.set(row.resort, { latest: parsePost(row.latest, row.resort), count: row.post_count });
    }
  }
  return summaries;
}
