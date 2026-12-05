import { japanDate } from "./official-conditions.ts";

/** Source inspection only. The panel does not establish a snowfall period or observation time. */
export function inspectMountRaceySnowfall(html: string, fetchedAt: Date) {
  const clean = html.replace(/<(script|style|template)\b[^>]*>[\s\S]*?<\/\1\s*>|<!--[\s\S]*?-->/gi, "");
  const panels = [...clean.matchAll(/<h3\b[^>]*>\s*Snowfall \(cm\)\s*<\/h3\s*>\s*<p\b[^>]*>\s*(\d{4}-\d{2}-\d{2})[ \t]+(\d{2}:\d{2})\s*<\/p\s*>\s*<p\b[^>]*>\s*<span\b[^>]*>\s*(\d+(?:\.\d+)?)\s*<\/span\s*>\s*cm\s*<\/p\s*>/gi)];
  if (panels.length !== 1 || !Number.isFinite(fetchedAt.getTime())) return null;
  const [, date, clock, value] = panels[0];
  const displayedAt = date + "T" + clock + ":00+09:00";
  const time = new Date(displayedAt);
  const snowfallCm = Number(value);
  if (!Number.isFinite(time.getTime()) || time > fetchedAt || japanDate(time) !== date || !Number.isFinite(snowfallCm)) {
    return null;
  }
  return {
    snowfallCm,
    snowfallPeriod: null,
    displayedAt,
    isCurrentJstDate: date === japanDate(fetchedAt),
  };
}
