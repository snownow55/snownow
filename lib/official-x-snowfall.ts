import type { SupabaseClient } from "@supabase/supabase-js";
import { japanDate } from "./official-conditions.ts";

export type XSnowfall = {
  resort_id: number; value_cm: number; period: "昨日から"; information_date: string;
  published_at: string; fetched_at: string; expires_at: string; source_url: string;
};
const url = /^https:\/\/x\.com\/[A-Za-z0-9_]{1,15}\/status\/[1-9][0-9]{0,18}$/;

export function isCurrentXSnowfall(row: XSnowfall, now: Date) {
  const times = [row.published_at, row.fetched_at, row.expires_at].map(Date.parse);
  return row.information_date === japanDate(now) && times.every(Number.isFinite)
    && times[0] <= times[1] && times[1] <= now.getTime() && now.getTime() < times[2]
    && times.slice(0, 2).every(time => japanDate(new Date(time)) === row.information_date);
}

export async function loadXSnowfall(client: Pick<SupabaseClient, "from"> | null): Promise<XSnowfall[]> {
  if (!client) return [];
  const { data, error } = await client.from("official_x_snowfall")
    .select("resort_id,value_cm,period,information_date,published_at,fetched_at,expires_at,source_url");
  if (error || !Array.isArray(data)) return [];
  return data.filter((row): row is XSnowfall =>
    Number.isSafeInteger(row.resort_id) && row.resort_id > 0 &&
    typeof row.value_cm === "number" && row.value_cm >= 0 && row.value_cm <= 1000 &&
    row.period === "昨日から" && typeof row.source_url === "string" && url.test(row.source_url) &&
    [row.information_date, row.published_at, row.fetched_at, row.expires_at].every(v => typeof v === "string"));
}
