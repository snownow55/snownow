const japanDate = new Intl.DateTimeFormat("ja-JP", {
  timeZone: "Asia/Tokyo",
  month: "numeric",
  day: "numeric",
  hour: "2-digit",
  minute: "2-digit",
  hourCycle: "h23",
});

const englishDate = new Intl.DateTimeFormat("en", {
  timeZone: "Asia/Tokyo", month: "short", day: "numeric", hour: "2-digit", minute: "2-digit", hourCycle: "h23",
});
const englishRelative = new Intl.RelativeTimeFormat("en");

// Always derive the absolute timestamp from the stored post, never from now.
export function formatPostDate(createdAt: string, locale: "ja" | "en" = "ja"): string {
  const date = new Date(createdAt);
  if (!createdAt || !Number.isFinite(date.getTime())) return "―";
  if (locale === "en") return englishDate.format(date);
  const parts = Object.fromEntries(japanDate.formatToParts(date).map(({ type, value }) => [type, value]));
  return `${parts.month}月${parts.day}日 ${parts.hour}:${parts.minute}`;
}

export function formatPostAge(createdAt: string, now = Date.now(), locale: "ja" | "en" = "ja"): string {
  const timestamp = Date.parse(createdAt);
  if (!createdAt || !Number.isFinite(timestamp) || !Number.isFinite(now)) return "―";
  const minutes = Math.max(0, Math.floor((now - timestamp) / 60000));
  if (locale === "en") {
    if (minutes < 1) return "Just now";
    if (minutes < 60) return englishRelative.format(-minutes, "minute");
    if (minutes < 1440) return englishRelative.format(-Math.floor(minutes / 60), "hour");
    return englishRelative.format(-Math.floor(minutes / 1440), "day");
  }
  if (minutes < 1) return "たった今";
  if (minutes < 60) return `${minutes}分前`;
  const hours = Math.floor(minutes / 60);
  return hours < 24 ? `${hours}時間前` : `${Math.floor(hours / 24)}日前`;
}

const JST_OFFSET = 9 * 60 * 60 * 1000;
export const POST_DAY_MS = 24 * 60 * 60 * 1000;

// Asia/Tokyo uses UTC+09:00 without daylight saving time.
export function japanPostDayStart(now = Date.now()): number {
  return Math.floor((now + JST_OFFSET) / POST_DAY_MS) * POST_DAY_MS - JST_OFFSET;
}
