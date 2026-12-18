import { japanDate } from "./official-conditions.ts";

export type LiftState = "open" | "suspended" | "partial" | "standby" | "closed";
export type LiftReading = {
  kind: "ropeway" | "lift";
  state: LiftState;
  reason: "wind" | "weather" | "maintenance" | "snow" | "other" | null;
};
export type Operations = {
  source: string;
  updatedAt: string;
  checkedAt: string;
  windMs: number | null;
  lines: LiftReading[];
};
export const kurodakeSource = "https://www.rinyu.co.jp/kurodake/";
export function currentOperations(info: Operations, now: Date) {
  const check = Date.parse(info.checkedAt);
  const update = new Date(info.updatedAt);
  return (
    Number.isFinite(check) &&
    update.getTime() <= check &&
    check <= now.getTime() &&
    now.getTime() - check < 20 * 60_000 &&
    japanDate(update) === japanDate(now)
  );
}

function single(html: string, regex: RegExp) {
  const matches = [...html.matchAll(regex)];
  return matches.length === 1 ? matches[0][1].trim() : "";
}

function liftReading(
  kind: LiftReading["kind"],
  box: string,
): LiftReading | null {
  const text = single(
    box,
    /<div\b[^>]*class=["']status["'][^>]*>([\s\S]*?)<\/div>/gi,
  )
    .replace(/<[^>]+>|\s/g, "")
    .normalize("NFKC")
    .toUpperCase();
  if (!text) return null;
  const jp = text.replace(/(?:CLOSED|OPEN)$/, "");
  let state: LiftState;
  if (/一部運休|一部運行|部分運休/.test(jp)) state = "partial";
  else if (/運休|運行停止|運行中止|運転見合わせ/.test(jp) || text === "CLOSED")
    state = "suspended";
  else if (/終了|休業/.test(jp)) state = "closed";
  else if (/待機|準備|見合わ|確認中/.test(jp)) state = "standby";
  else if (/^(?:通常)?(?:運行|運転)中?$|^運行再開$/.test(jp) || text === "OPEN")
    state = "open";
  else return null;
  if (
    (state === "open" && text.endsWith("CLOSED")) ||
    (state === "suspended" && text.endsWith("OPEN"))
  )
    return null;
  const reason =
    state === "open"
      ? null
      : /強風|暴風|風速/.test(jp)
        ? "wind"
        : /天候|悪天|吹雪|視界/.test(jp)
          ? "weather"
          : /整備|点検/.test(jp)
            ? "maintenance"
            : /雪不足|積雪不足/.test(jp)
              ? "snow"
              : /ため|により|に伴/.test(jp)
                ? "other"
                : null;
  return { kind, state, reason };
}

// Only the current status panel. The separate notice can include routine closures.
export function parseKurodakeOperations(
  html: string,
  now: Date,
): Operations | null {
  const clean = html.replace(
    /<(script|style|template)\b[^>]*>[\s\S]*?<\/\1\s*>|<!--[\s\S]*?-->/gi,
    "",
  );
  const sections = clean.split(/<h2\b[^>]*>\s*本日の運行状況\s*<\/h2>/i);
  if (sections.length !== 2) return null;
  const block = sections[1].split(/<h2\b/i)[0];
  const head = block.split(/<h3\b/i)[0];
  const day = single(head, /<div class=["']day["']>([^<]+)<\/div>/gi).match(
    /^(\d{4})年(\d{1,2})月(\d{1,2})日/,
  );
  const time = single(head, /<div class=["']time["']>([^<]+)<\/div>/gi).match(
    /^(\d{1,2}):(\d{2})\s*更新$/,
  );
  if (!day || !time) return null;
  const stamp =
    day[1] + "-" + day[2].padStart(2, "0") + "-" + day[3].padStart(2, "0");
  if (stamp !== japanDate(now)) return null;
  const updatedAt =
    stamp + "T" + time[1].padStart(2, "0") + ":" + time[2] + ":00+09:00";
  const op = single(block, /<div class=["']op-unit["']>([\s\S]*?)(?=<h3\b)/gi);
  const lines: LiftReading[] = [];
  for (const kind of ["ropeway", "lift"] as const) {
    const box = single(
      op,
      new RegExp(
        "<div class=[\"']" +
          kind +
          "[\"']>([\\s\\S]*?)(?=<div class=[\"'](?:ropeway|lift)[\"']>|$)",
        "gi",
      ),
    );
    const name = single(box, /<div class=["']name["']>([^<]+)<\/div>/gi);
    if (name !== (kind === "ropeway" ? "ロープウェイ" : "リフト")) continue;
    const reading = liftReading(kind, box);
    if (reading) lines.push(reading);
  }
  const wind = single(block, /<div class=["']wind["']>([\s\S]*?)<\/div>/gi)
    .replace(/<[^>]*>|\s/g, "")
    .normalize("NFKC")
    .match(/^風速(\d{1,2}(?:\.\d+)?)m\/s$/);
  const result = {
    source: kurodakeSource,
    updatedAt,
    checkedAt: now.toISOString(),
    windMs: wind ? Number(wind[1]) : null,
    lines,
  };
  return (lines.length || wind) && currentOperations(result, now)
    ? result
    : null;
}
