import { japanDate } from "./official-conditions.ts";

function cleanHtml(html: string) {
  return html.replace(/<(script|style|template)\b[^>]*>[\s\S]*?<\/\1\s*>|<!--[\s\S]*?-->/gi, "");
}

function text(html: string) {
  return html.replace(/<[^>]*>/g, "")
    .replace(/&#(?:8451|x2103);/gi, "℃")
    .replace(/&nbsp;|&#160;/gi, " ")
    .normalize("NFKC").trim();
}

function informationTime(value: string, fetchedAt: Date) {
  const stamp = /^(\d{4}-\d{2}-\d{2})\s+((?:[01]\d|2[0-3]):[0-5]\d)(?:\s+現在)?$/.exec(value);
  if (!stamp || !Number.isFinite(fetchedAt.getTime())) return null;
  const [, date, clock] = stamp;
  const informationAt = date + "T" + clock + ":00+09:00";
  const instant = new Date(informationAt);
  if (!Number.isFinite(instant.getTime()) || instant > fetchedAt || japanDate(instant) !== date) return null;
  return informationAt;
}

function quantity(value: string, unit: "cm" | "C") {
  const raw = value.replace(/−/g, "-");
  const match = unit === "cm" ? /^(\d+(?:\.\d+)?)\s*cm$/i.exec(raw)
    : /^([+-]?\d+(?:\.\d+)?)\s*°\s*C$/i.exec(raw);
  if (!match) return null;
  const number = Number(match[1]);
  return (unit === "cm" ? number >= 0 && number <= 3000 : number >= -90 && number <= 65) ? number : null;
}

function japaneseReport(table: string, fetchedAt: Date) {
  const captions = [...table.matchAll(/<caption\b[^>]*>([\s\S]*?)<\/caption\s*>/gi)];
  if (captions.length !== 1) return null;
  const informationAt = informationTime(text(captions[0][1]), fetchedAt);
  if (!informationAt) return null;
  const rows = [...table.matchAll(/<tr\b[^>]*>([\s\S]*?)<\/tr\s*>/gi)].map(row =>
    [...row[1].matchAll(/<(th|td)\b[^>]*>([\s\S]*?)<\/\1\s*>/gi)]
      .map(cell => ({ heading: cell[1].toLowerCase() === "th", value: text(cell[2]) })),
  );

  function field(label: string) {
    const values = rows.flatMap((row, index) =>
      row.flatMap((cell, column) => {
        if (!cell.heading || cell.value !== label) return [];
        // The Japanese panel carries the same report in desktop and mobile layouts.
        const value = row.every(entry => entry.heading) ? rows[index + 1]?.[column] : row[column + 1];
        return value && !value.heading ? [value.value] : [];
      }),
    );
    return values.length === 1 ? values[0] : "";
  }

  return {
    informationAt,
    temperatureC: quantity(field("気温"), "C"),
    snowDepthCm: quantity(field("積雪量"), "cm"),
  };
}

function englishDepth(html: string, fetchedAt: Date) {
  const panels = [...cleanHtml(html).matchAll(/<h3\b[^>]*>\s*Snowfall \(cm\)\s*<\/h3\s*>\s*<p\b[^>]*>([^<]*)<\/p\s*>\s*<p\b[^>]*>([\s\S]*?)<\/p\s*>/gi)];
  if (panels.length !== 1) return null;
  const informationAt = informationTime(text(panels[0][1]), fetchedAt);
  const snowDepthCm = quantity(text(panels[0][2]), "cm");
  return informationAt && snowDepthCm !== null ? { informationAt, snowDepthCm } : null;
}

/** Offline source preview. The displayed time is not a documented observation or publication time. */
export function inspectMountRaceyConditions(japaneseHtml: string, fetchedAt: Date, englishHtml?: string) {
  const tables = [...cleanHtml(japaneseHtml).matchAll(/<table\b[^>]*\sclass\s*=\s*["'][^"']*\b(?:ski_area_basictable|lift-cond)\b[^"']*["'][^>]*>([\s\S]*?)<\/table\s*>/gi)];
  const reports = tables.map(table => japaneseReport(table[1], fetchedAt)).filter(report => report !== null);
  const report = reports[0];
  if (!report || reports.some(other => other.informationAt !== report.informationAt
      || other.temperatureC !== report.temperatureC || other.snowDepthCm !== report.snowDepthCm)) return null;

  // The Japanese label establishes snow depth. The English widget can fill a missing
  // depth only for the same information timestamp.
  const english = report.snowDepthCm === null && englishHtml ? englishDepth(englishHtml, fetchedAt) : null;
  const snowDepthCm = report.snowDepthCm ?? (english?.informationAt === report.informationAt ? english.snowDepthCm : null);
  if (snowDepthCm === null && report.temperatureC === null) return null;

  return {
    ...report,
    snowDepthCm,
    isCurrentJstDate: report.informationAt.slice(0, 10) === japanDate(fetchedAt),
    newSnowCm: null,
    snowfallPeriod: null,
    snowQuality: null,
  };
}
