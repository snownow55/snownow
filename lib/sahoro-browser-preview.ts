import { japanDate } from "./official-conditions.ts";

export const sahoroOfficialUrl = "https://sahoro-resort.com/winter/ski/course-info";
export const sahoroFields = ["temperatureC", "baseSnowDepthCm", "summitSnowDepthCm"] as const;
type Field = typeof sahoroFields[number];
type Values = Record<Field, number | null>;
export type SahoroSample = { checkedAt: string; sourceUrl: typeof sahoroOfficialUrl } & Values;

function numeric(text: string, kind: "temperature" | "depth"): number | null {
  const normalized = text.normalize("NFKC").trim().replaceAll("−", "-");
  const match = kind === "temperature"
    ? /^気温\s*[:：]?\s*([+-]?\d{1,2}(?:\.\d+)?)\s*°C$/i.exec(normalized)
    : /^(\d{1,4}(?:\.\d+)?)\s*cm$/i.exec(normalized);
  if (!match) return null;
  const value = Number(match[1]);
  return kind === "temperature" ? value >= -90 && value <= 65 ? value : null : value <= 3000 ? value : null;
}

export function readSahoroVisibleValues(temperature: string[], tables: { labels: string[]; cells: string[][] }[]): Values {
  const temperatures = new Set(temperature.map(text => numeric(text, "temperature")).filter(value => value !== null));
  const depths = { baseSnowDepthCm: new Set<number>(), summitSnowDepthCm: new Set<number>() };
  for (const { labels, cells } of tables) {
    if (labels.length !== 2 || cells.length !== 2 || labels.some((label, i) =>
      !((i === 0 ? /^(?:山麓|Piedmont|Base)$/i : /^(?:山頂|Peak|Summit)$/i).test(label.normalize("NFKC").replace(/[【】\[\]]/g, "").trim())))) continue;
    for (const [i, field] of (["baseSnowDepthCm", "summitSnowDepthCm"] as const).entries()) {
      if (cells[i].length !== 1) continue;
      const value = numeric(cells[i][0], "depth");
      if (value !== null) depths[field].add(value);
    }
  }
  const single = (set: Set<number>) => set.size === 1 ? [...set][0] : null;
  return { temperatureC: single(temperatures), baseSnowDepthCm: single(depths.baseSnowDepthCm), summitSnowDepthCm: single(depths.summitSnowDepthCm) };
}

export function compareSahoroSamples(current: SahoroSample, earlier: readonly SahoroSample[]) {
  const now = new Date(current.checkedAt);
  if (!Number.isFinite(now.getTime()) || current.sourceUrl !== sahoroOfficialUrl) throw new Error("Invalid Sahoro sample");
  const today = japanDate(now);
  const previousDay = japanDate(new Date(now.getTime() - 86_400_000));
  const samples = earlier.flatMap(sample => {
    const at = new Date(sample.checkedAt);
    return sample.sourceUrl === current.sourceUrl && Number.isFinite(at.getTime()) && at < now
      ? [{ sample, at, day: japanDate(at) }] : [];
  }).sort((a,b) => b.at.getTime() - a.at.getTime());

  const fields = Object.fromEntries(sahoroFields.map(field => {
    const value = current[field];
    const usable = (sample: SahoroSample) => typeof sample[field] === "number" && Number.isFinite(sample[field]);
    const previous = samples.find(entry => entry.day === previousDay && usable(entry.sample));
    const sameDayChange = samples.find(entry => entry.day === today && usable(entry.sample) && entry.sample[field] !== value);
    // Across-midnight changes provide a baseline, but do not establish the current date.
    const accepted = usable(current) && !!sameDayChange && (previous === undefined || previous.sample[field] !== value);
    return [field, { value: accepted ? value : null, previousDayValue: previous?.sample[field] ?? null,
      changedSinceCheck: accepted ? sameDayChange.sample.checkedAt : null }];
  }));
  return { sourceUrl: sahoroOfficialUrl, officialWebsiteCheckedAt: current.checkedAt, observedAt: null,
    publishedAt: null, fields };
}
