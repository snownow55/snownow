import type { Locale } from "./locale.ts";
import { translate, type MessageKey } from "./messages.ts";

// Only known snow descriptions may use the UI dictionary. An unfamiliar
// description (including a mixed phrase) is displayed verbatim as published.
const qualities: ReadonlySet<string> = new Set([
  "パウダー", "パウダースノー", "粉雪", "新雪", "圧雪", "圧雪／粉雪", "乾雪", "乾燥雪", "サラ雪", "湿り雪", "湿雪",
  "硬雪", "硬めの圧雪", "アイスバーン", "ザラメ", "ザラメ雪", "ざらめ雪",
  "シャバ雪・べちゃ雪", "みぞれ・雨",
] satisfies MessageKey[]);

export function officialQualityLabel(locale: Locale, raw: string) {
  return qualities.has(raw) ? translate(locale, raw) : raw;
}
