import { japanDate } from "./official-conditions.ts";
import { inspectMountRaceyConditions } from "./mount-racey-source-preview.ts";

export type FacilityFormat = "html" | "json" | "rss";
type Field = "new_snow" | "snowfall_24h" | "snow_depth" | "temperature" | "snow_quality";
type Labels = Partial<Record<Field, RegExp>>;
type Adapter = {
  resortName: string;
  url: string;
  format: FacilityFormat;
  parse(body: unknown, fetched: Date): Record<string, unknown>;
};
const labels = {
  snowfall_24h: /^(?:24時間(?:降雪量?|積雪量)|SNOW LAST 24h|24h(?:降雪量?)?)\s*[:：]?\s*/i,
  new_snow: /^(?:昨晩からの(?:山頂)?降雪量?|昨晩からの新雪量?|新雪量?)\s*[:：]?\s*/,
  snow_depth: /^(?:総積雪量?|積雪(?:量|深)?)\s*[:：]?\s*/,
  temperature: /^(?:気温|温度)\s*[:：]?\s*/,
  snow_quality: /^雪質\s*[:：]?\s*/,
};
const station = /^(?:山頂(?:エリア)?|山麓(?:エリア)?|山頂・上部|山麓・下部|TOP|BASE|SUMMIT)$/i;
const jstDate = /(\d{4})\s*(?:[-/.]|年)\s*(\d{1,2})\s*(?:[-/.]|月)\s*(\d{1,2})(?:日)?/;

function decode(text: string) {
  return text.replace(/&(?:amp|lt|gt|quot|apos|nbsp|#39);/g, entity =>
    ({ "&amp;": "&", "&lt;": "<", "&gt;": ">", "&quot;": '"', "&apos;": "'", "&nbsp;": " ", "&#39;": "'" })[entity] ?? entity);
}

function lines(html: string): string[] {
  return decode(html.replace(/<(script|style|template)\b[^>]*>[\s\S]*?<\/\1\s*>/gi, "")
    .replace(/<!--[\s\S]*?-->/g, "")
    .replace(/<\/?(?:td|th|tr|dt|dd|div|p|time|header|section|li|h[1-6]|br)\b[^>]*>/gi, "\n")
    .replace(/<[^>]*>/g, ""))
    .normalize("NFKC").split(/\r?\n/).map(line => line.trim()).filter(Boolean);
}

function dateOn(line: string): string | undefined {
  const match = jstDate.exec(line);
  if (!match) return undefined;
  const [, year, month, day] = match;
  return year + "-" + month.padStart(2, "0") + "-" + day.padStart(2, "0");
}

function dateAndTime(line: string, date: string, allowUndated = false): string | undefined {
  if (!allowUndated && !dateOn(line)) return undefined;
  const time = /(?:午前\s*)?(\d{1,2})(?:[:：](\d{2})|時(?:(\d{1,2})分)?)/.exec(line.replace(jstDate, ""));
  return time ? date + "T" + time[1].padStart(2, "0") + ":" + (time[2] ?? time[3] ?? "0").padStart(2, "0") + ":00+09:00" : undefined;
}

function location(name?: string) {
  if (!name) return {};
  return { location_name: name, location_kind: /山頂|TOP|SUMMIT/i.test(name) ? "summit" : "base" };
}

function measure(raw: unknown, unit: "cm" | "C") {
  if (typeof raw === "number") return { value: raw, unit };
  if (typeof raw !== "string") return null;
  const value = raw.normalize("NFKC").trim().replace(/−/g, "-");
  const pattern = unit === "cm" ? /^([+-]?\d+(?:\.\d+)?)\s*(cm)?$/i : /^([+-]?\d+(?:\.\d+)?)\s*(°C|℃|C)?$/i;
  const match = pattern.exec(value);
  return match ? { value: Number(match[1]), unit } : null;
}

function fixedHtml(heading: RegExp, fields: Labels, period?: string) {
  return (body: unknown, fetched: Date) => {
    if (typeof body !== "string") throw new Error("Expected HTML");
    // Bound extraction at the next unrelated headings, while retaining station headings.
    const all = lines(body.replace(/<h[1-6]\b[^>]*>([\s\S]*?)<\/h[1-6]\s*>/gi, (element, contents: string) => {
      const title = lines(contents).join(" ");
      return heading.test(title) || station.test(title) ? element : "<p>\u0001</p>" + element;
    }));
    const start = all.findIndex(line => heading.test(line));
    const missing = { status: "missing", observation_date: japanDate(fetched) };
    if (start < 0) return missing;
    const end = all.indexOf("\u0001", start + 1);
    const block = all.slice(start, end < 0 ? start + 100 : Math.min(end, start + 100));
    const stationStarts = block.flatMap((line, i) => station.test(line) ? [i] : []);
    const shared = block.slice(0, stationStarts[0] ?? block.length);
    const dateLabel = /^(?:観測(?:日|時刻|日時)?|計測(?:日|日時)?|更新(?:日|時刻|日時)?|発表(?:日|日時)?)/;
    const dates = (rows: string[]) => rows.filter(line => dateLabel.test(line)).map(dateOn).filter(Boolean);
    const stations = stationStarts.map((index, i) => block.slice(index, stationStarts[i + 1] ?? block.length));
    if (!stations.length) stations.push(block);
    stations.sort((a, b) => Number(/山頂|TOP|SUMMIT/i.test(b[0])) - Number(/山頂|TOP|SUMMIT/i.test(a[0])));
    let older: Record<string, unknown> | undefined;
    for (const rows of stations) {
      const datesHere = new Set([...dates(shared), ...dates(rows)]);
      const date = [...datesHere][0];
      if (!date || datesHere.size !== 1) continue;
      const clock = [...rows, ...shared].find(line => dateLabel.test(line) && dateOn(line) === date);
      const at = clock && dateAndTime(clock, date);
      const report: Record<string, unknown> = {
        status: /整備運休|営業準備中|シーズン終了|休場/.test(shared.join(" ")) ? "closed" : "success",
        observation_date: date, ...location(station.test(rows[0]) ? rows[0] : undefined),
        ...(clock?.startsWith("更新") || clock?.startsWith("発表") ? { published_at: at } : { observed_at: at }),
        snowfall_period: period,
      };
      for (const [field, pattern] of Object.entries(fields)) {
        const index = rows.findIndex(line => pattern.test(line));
        if (index < 0) continue;
        const raw = rows[index].replace(pattern, "").trim() || rows[index + 1] || "";
        report[field] = field === "snow_quality" ? (/^[-—–－]+$/.test(raw) ? null : raw)
          : measure(raw, field === "temperature" ? "C" : "cm");
      }
      if (report.status === "closed" || Object.keys(fields).some(field => report[field] != null)) {
        if (date === japanDate(fetched)) return report;
        if (date < japanDate(fetched) && (!older || String(older.observation_date) < date)) older = report;
      }
    }
    return older ?? missing;
  };
}

function sapporoKokusai(body: unknown, fetched: Date) {
  if (typeof body !== "string") throw new Error("Expected HTML");
  const section = /<section\b[^>]*\bid\s*=\s*["']toprealtime["'][^>]*>([\s\S]*?)<\/section\s*>/i
    .exec(body.replace(/<!--[\s\S]*?-->/g, ""))?.[1];
  const rows = section ? lines(section) : [];
  const timestamps = rows.filter(row => /^\d{4}年\d{1,2}月\d{1,2}日\d{1,2}時(?:\d{1,2}分)?\s*現在$/.test(row));
  const stamp = timestamps.length === 1 ? timestamps[0] : "";
  const date = dateOn(stamp);
  const published_at = date && dateAndTime(stamp, date);
  if (!date || !published_at) return { status: "missing", observation_date: japanDate(fetched) };

  function value(english: string, japanese: string) {
    const matches = rows.flatMap((row, i) => row === japanese && rows[i - 1] === english ? [i] : []);
    return matches.length === 1 ? rows[matches[0] - 2] ?? "" : "";
  }
  const quality = value("SNOW CONDITIONS", "雪質");
  const snow_depth = measure(value("SNOW ACCUMULATION", "山頂積雪"), "cm");
  return {
    status: "success", observation_date: date, published_at, snowfall_period: "昨晩から",
    location_kind: "unspecified",
    location_name: snow_depth ? "積雪は山頂・他項目の地点未発表" : "観測地点未発表",
    new_snow: measure(value("SNOWFALL", "昨晩からの降雪"), "cm"),
    snow_depth, temperature: measure(value("TEMPERATURE", "気温"), "C"),
    snow_quality: /^[-−—–－]|^(?:未発表|未取得)$/.test(quality) ? null : quality,
  };
}

function kurodake(body: unknown, fetched: Date) {
  if (typeof body !== "string") throw new Error("Expected HTML");
  const today = japanDate(fetched);
  const missing = { status: "missing", observation_date: today };
  // Ignore scripts, comments and notices outside the official operations block.
  const clean = body.replace(/<(script|style|template)\b[^>]*>[\s\S]*?<\/\1\s*>|<!--[\s\S]*?-->/gi, "");
  const blocks = [...clean.matchAll(/<h2\b[^>]*>([\s\S]*?)<\/h2\s*>/gi)];
  const headers = blocks.filter(match => lines(match[1]).join("") === "本日の運行状況");
  if (headers.length !== 1) return missing;
  const header = headers[0];
  const start = header.index + header[0].length;
  const end = blocks.find(match => match.index > header.index)?.index;
  const block = clean.slice(start, end);
  const parts = block.split(/<h3\b[^>]*>([\s\S]*?)<\/h3\s*>/i);
  function section(title: string) {
    const matches = parts.flatMap((part, index) => index % 2 === 1 && lines(part).join("") === title ? [parts[index + 1]] : []);
    return matches.length === 1 ? matches[0] : "";
  }
  function unique(rows: string[], pattern: RegExp) {
    const matches = rows.filter(row => pattern.test(row));
    return matches.length === 1 ? matches[0] : "";
  }
  function at(stamp: string, day: string) {
    const date = dateOn(day);
    const time = date && dateAndTime(stamp, date, true);
    if (!date || !time || !Number.isFinite(Date.parse(time)) || japanDate(new Date(time)) !== date || new Date(time) > fetched) return null;
    return { date, time };
  }

  const op = lines(parts[0]);
  const update = at(unique(op, /^\d{1,2}:\d{2}\s*更新$/), unique(op, /^\d{4}年\d{1,2}月\d{1,2}日(?:\([^)]*\))?$/));
  const weather = lines(section("天気情報"));
  const temperatures = weather.flatMap((row, i) => /^(?:温度|気温)(?:\s*[:：]|\s*[+−-]?\d|$)/.test(row)
    ? [row.replace(labels.temperature, "") || weather[i + 1] || ""] : []);
  const temperatureValue = temperatures.length === 1 ? temperatures[0] : "";
  const temp = /°C$/i.test(temperatureValue) ? measure(temperatureValue, "C") : null;

  // Snow measurements and their observation time must come from the same seasonal notice.
  // The .note sibling is a free-form operating bulletin, not part of the seasonal section.
  const seasonal = section("季節情報").split(/<div\b[^>]*\bclass\s*=\s*["'][^"']*\bnote\b/i, 1)[0];
  const notice = /<p\b[^>]*\bclass\s*=\s*["'][^"']*\btxt\b[^"']*["'][^>]*>([\s\S]*?)<\/p\s*>/gi;
  const notices = [...seasonal.matchAll(notice)];
  const snow = notices.length === 1 ? lines(notices[0][1]) : [];
  const observationRows = snow.filter(row => /現在$/.test(row));
  const stamp = observationRows.length === 1 && /^\d{4}\/\d{1,2}\/\d{1,2}\s+\d{1,2}(?:時(?:\d{1,2}分)?|:\d{2})\s*現在$/.test(observationRows[0])
    ? observationRows[0] : "";
  const observed = at(stamp, stamp);
  const publicationLabel = /^(?:発表(?:日時)?|更新(?:日時)?)\s*[:：]/;
  const publicationRows = snow.filter(row => publicationLabel.test(row)
    || /^\d{4}(?:\/\d{1,2}\/\d{1,2}|年\d{1,2}月\d{1,2}日)\s+\d{1,2}(?::\d{2}|時(?:\d{1,2}分)?)\s*(?:更新|発表)$/.test(row));
  const publication = publicationRows.length === 1 ? at(publicationRows[0], publicationRows[0]) : null;
  // An explicitly dated observation still controls freshness if the page republished it later.
  const seasonalDate = observed?.date ?? publication?.date;
  const seasonalPublication = publication && publication.date === seasonalDate && (!observed || publication.time >= observed.time)
    ? publication.time : null;
  const field = (label: RegExp) => unique(snow, label).replace(label, "");
  const depth = measure(field(labels.snow_depth), "cm");
  const fresh = measure(field(labels.new_snow), "cm");
  const sinceYesterday = measure(field(/^昨日からの(?:降雪量?|新雪量?)\s*[:：]?\s*(?=[+−-]?\d+.*cm$)/i), "cm");
  const last24 = measure(field(labels.snowfall_24h), "cm");
  const undefinedPeriod = measure(field(/^降雪量?\s*[:：]\s*/), "cm");
  const quality = field(labels.snow_quality);
  const snowQuality = !quality || /^(?:[-−—–]+|未発表|未取得|不明|なし)$/.test(quality) ? null : quality;
  const hasSnow = (observationRows.length ? observed : seasonalPublication) && (depth || sinceYesterday || fresh || last24 || undefinedPeriod || snowQuality);
  const hasWeather = update && temp;
  if (seasonalDate && hasSnow && (!update || !hasWeather || seasonalDate >= update.date)) {
    // One stored observation cannot represent a different weather bulletin's timestamp.
    const sameTimestamp = !!observed && hasWeather && update?.time === observed.time;
    return {
      status: "success", observation_date: seasonalDate, observed_at: observed?.time,
      published_at: seasonalPublication, temperature: sameTimestamp ? temp : null,
      snow_depth: depth, snow_quality: snowQuality, new_snow: sinceYesterday ?? fresh ?? (last24 ? null : undefinedPeriod),
      snowfall_24h: last24, snowfall_period: sinceYesterday ? "昨日から"
        : !fresh && !last24 && undefinedPeriod ? "降雪量（期間未発表）" : null,
    };
  }
  if (update && hasWeather) return {
    status: "success", observation_date: update.date, published_at: update.time, temperature: temp,
  };
  return missing;
}

function record(value: unknown): Record<string, unknown> | undefined {
  return value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : undefined;
}

function furano(body: unknown, fetched: Date) {
  const feed = record(body);
  if (!Array.isArray(feed?.weathers)) throw new Error("Unknown weathers schema");
  for (const name of ["山頂", "山麓"]) {
    const station = feed.weathers.map(record).find(row => row?.name === name);
    if (!station) continue;
    // The operating message in info.data is not observation metadata.
    const observed = typeof station.observed_at === "string" ? station.observed_at : undefined;
    const at = observed && new Date(observed);
    if (!at || !Number.isFinite(at.getTime())) continue;
    const new_snow = measure(station.last_snowfall, "cm");
    const snow_depth = measure(station.snowbase, "cm");
    const temperature = measure(station.temperature, "C");
    if (new_snow || snow_depth || temperature) return {
      status: "success", observation_date: japanDate(at), observed_at: observed, ...location(name),
      new_snow, snow_depth, temperature, snowfall_period: "降雪量（期間未発表）",
    };
  }
  return { status: "missing", observation_date: japanDate(fetched) };
}

function rssField(item: string, tag: string) {
  return new RegExp("<" + tag + "\\b[^>]*>([\\s\\S]*?)</" + tag + "\\s*>", "i")
    .exec(item)?.[1].trim().replace(/^<!\[CDATA\[([\s\S]*)\]\]>$/, "$1") ?? "";
}

function rss(endpoint: string, withTemperature: boolean) {
  return (body: unknown, fetched: Date) => {
    if (typeof body !== "string" || !/<rss\b/i.test(body) || /<!DOCTYPE|<!ENTITY/i.test(body)) throw new Error("Unknown RSS schema");
    const candidates: { timestamp: number; report: Record<string, unknown> }[] = [];
    for (const match of body.matchAll(/<item\b[^>]*>([\s\S]*?)<\/item\s*>/gi)) {
      const item = match[1];
      const pubDate = rssField(item, "pubDate");
      if (!/(?:GMT|UTC|[+-]\d{4})$/i.test(pubDate)) continue;
      const published = new Date(pubDate);
      if (!Number.isFinite(published.getTime()) || published > fetched || !rssField(item, "guid")) continue;
      let link: URL;
      try { link = new URL(decode(rssField(item, "link"))); } catch { continue; }
      if (link.origin !== new URL(endpoint).origin || link.username || link.password || link.hash) continue;
      const date = japanDate(published);
      const content = lines(rssField(item, "content:encoded") || rssField(item, "description")).join(" ");
      const article = lines(rssField(item, "title")).join(" ") + " " + content;
      const fullDate = dateOn(article);
      const short = /(?:^|[^\d])(\d{1,2})月(\d{1,2})日/.exec(article);
      const articleDate = fullDate ?? (short && date.slice(0, 4) + "-" + short[1].padStart(2, "0") + "-" + short[2].padStart(2, "0"));
      if (articleDate !== date) continue;
      if (withTemperature) {
        const fresh = /(昨日から|昨夜から|昨晩から|営業終了後から)(?:の)?(?:新雪|降雪)量?\s*(?:は|が|:)?\s*(約)?\s*(\d+(?:\.\d+)?)\s*cm/i.exec(content);
        const temp = /気温\s*(?:は|:)?\s*([+−-]?\d+(?:\.\d+)?\s*°C)/i.exec(content);
        const quality = /(?:ゲレンデ|雪質)\s*(?:は|:)?\s*(パウダースノー|パウダー|乾雪|粉雪|圧雪|湿雪|ザラメ雪)(?=\s|[。!、]|$)/.exec(content);
        if (!fresh && !temp && !quality) continue;
        candidates.push({timestamp: published.getTime(), report: {
          status: "success", observation_date: date, published_at: published.toISOString(), reference_url: link.href,
          new_snow: fresh ? measure(fresh[3], "cm") : null,
          snowfall_period: fresh ? fresh[1] + (fresh[2] ? "（約）" : "") : null,
          temperature: temp ? measure(temp[1], "C") : null, snow_quality: quality?.[1] ?? null,
        }});
        continue;
      }
      const snow = /(昨夜から|昨晩から|昨日から|営業終了後から)(?:の)?(?:新雪|降雪|雪)?\s*(?:は|が|[:：])?\s*(約)?\s*(\d+(?:\.\d+)?)\s*cm/i.exec(content);
      if (!snow) continue;
      candidates.push({ timestamp: published.getTime(), report: {
        status: "success", observation_date: date, published_at: published.toISOString(), reference_url: link.href,
        new_snow: measure(snow[3], "cm"), snowfall_period: snow[1] + (snow[2] ? "（約）" : ""),
        temperature: null,
      } });
    }
    return candidates.sort((a, b) => b.timestamp - a.timestamp)[0]?.report
      ?? { status: "missing", observation_date: japanDate(fetched) };
  };
}

function html(resortName: string, url: string, heading: RegExp, fields: Labels, period?: string): Adapter {
  return { resortName, url, format: "html", parse: fixedHtml(heading, fields, period) };
}

function kamui(body: unknown, fetched: Date) {
  if (typeof body !== "string") throw new Error("Expected HTML");
  const today = japanDate(fetched);
  const missing = { status: "missing", observation_date: today };
  if (today < "2026-12-12") return missing;

  const clean = body.replace(/<(script|style|template)\b[^>]*>[\s\S]*?<\/\1\s*>|<!--[\s\S]*?-->/gi, "");
  const panels = [...clean.matchAll(/<section\b[^>]*\bclass=["'][^"']*\btoday-status-band--home\b[^"']*["'][^>]*>([\s\S]*?)<\/section>/gi)];
  if (panels.length !== 1) return missing;
  const panel = panels[0][1];

  function tagged(className: string) {
    const matches = [...panel.matchAll(new RegExp(`<p class=["']${className}["'][^>]*>([\\s\\S]*?)</p>`, "gi"))];
    return matches.length === 1 ? lines(matches[0][1]).join(" ") : "";
  }
  const date = dateOn(tagged("today-status-band__date"));
  const update = tagged("today-status-band__updated-at");
  const published_at = date === today && dateOn(update) === date && /更新$/.test(update) ? dateAndTime(update, date) : undefined;
  const time = published_at ? Date.parse(published_at) : NaN;
  if (!Number.isFinite(time) || time > fetched.getTime() || japanDate(new Date(time)) !== today) return missing;

  const values = [...panel.matchAll(/<dt\b[^>]*>([\s\S]*?)<\/dt>\s*<dd\b[^>]*>([\s\S]*?)<\/dd>/gi)]
    .map(([, label, value]) => [lines(label).join(" "), lines(value).join(" "), value]);
  const field = (pattern: RegExp) => {
    const matches = values.filter(([label]) => pattern.test(label));
    return matches.length === 1 ? matches[0] : ["", ""];
  };
  const summit = measure(field(/^山頂$/)[1], "C");
  const base = measure(field(/^山麓$/)[1], "C");
  const temperature = summit ?? base;
  const stationName = summit ? "山頂" : base ? "山麓" : "";
  const preseason = /オープン前|営業準備中/.test(tagged("today-status-band__open-label"));
  const depth = measure(field(/^積雪(?:量)?$/)[1], "cm");
  const [newSnowLabel, rawNewSnow] = field(/^(?:新雪(?:量)?|昨晩からの(?:新雪|降雪)(?:量)?)$/);
  const snow = measure(rawNewSnow, "cm");
  const snow_depth = preseason && depth?.value === 0 ? null : depth;
  const new_snow = preseason && snow?.value === 0 ? null : snow;
  if (!temperature && !snow_depth && !new_snow) return missing;

  // Keep the original short descriptor and separator, not NFKC-normalized text.
  // Ignore prose, placeholders and ambiguous duplicate fields independently.
  const rawQuality = field(/^雪質(?:情報)?[:：]?$/)[2] ?? "";
  const quality = decode(rawQuality.replace(/<[^>]*>/g, "")).trim();
  const term = /^(?:乾雪|乾いた雪|湿雪|湿った雪|粉雪|新雪|圧雪|硬雪|固雪|ざらめ雪|ザラメ雪?|しまり雪|締まり雪|パウダー(?:スノー)?|アイスバーン|シャーベット(?:状)?)$/;
  const snow_quality = !preseason && quality.length <= 50 && !/[\u0000-\u001f\u007f]/.test(quality)
    && quality.split(/[／/・、]/).every(part => term.test(part.trim())) ? quality : null;

  // One observation has one location. The official snow numbers lack a station.
  const mixedLocations = !!(snow_depth || new_snow);
  return {
    status: "success", observation_date: date, published_at, temperature, snow_depth, new_snow, snow_quality,
    snowfall_period: new_snow && newSnowLabel.startsWith("昨晩から") ? "昨晩から" : undefined,
    ...(mixedLocations
      ? { location_name: stationName ? "気温は" + stationName + "・積雪／新雪の地点未発表" : "観測地点未発表" }
      : location(stationName)),
  };
}

function nayoroPiyashiri(body: unknown, fetched: Date) {
  if (typeof body !== "string") throw new Error("Expected HTML");
  const today = japanDate(fetched);
  const missing = { status: "missing", observation_date: today };
  if (today < "2026-12-12") return missing;
  const clean = body.replace(/<(script|style|template)\b[^>]*>[\s\S]*?<\/\1\s*>|<!--[\s\S]*?-->/gi, "");
  const panel = /<h2\b[^>]*>\s*Condition\s*<\/h2>([\s\S]{0,5000}?)(?:<div\b[^>]*class=["']link_livecam["']|<h[1-6]\b|$)/i.exec(clean)?.[1];
  if (!panel) return missing;
  const dates = [...panel.matchAll(/<p\b[^>]*class=["']date["'][^>]*>\s*(\d{4}\.\d{1,2}\.\d{1,2}\s+\d{1,2}:\d{2})\s*<\/p>/gi)];
  const stamp = dates.length === 1 ? dates[0][1] : "";
  const date = dateOn(stamp);
  const published_at = date && dateAndTime(stamp, date);
  if (date !== today || !published_at) return missing;
  const updateTime = Date.parse(published_at);
  if (!Number.isFinite(updateTime) || updateTime > fetched.getTime() || japanDate(new Date(updateTime)) !== today) return missing;

  const rows = lines(panel.replace(/&#(?:8451|x2103);/gi, "℃")).join(" ");
  const open = /\bTOTAL\s+COURSE\s+OPEN\s+(\d+)\s*\/\s*(\d+)\b/i.exec(rows);
  const hasOpenCourse = open !== null && Number(open[1]) > 0 && Number(open[1]) <= Number(open[2]);
  const snow = [...rows.matchAll(/\bSNOW\s+LAST\s+24h\s+([\d]+(?:\.\d+)?)\s*cm\b/gi)];
  const temp = [...rows.matchAll(/(?:^|\s)([+−-]?\d+(?:\.\d+)?)\s*°C(?:\s|$)/gi)];
  const measuredSnow = snow.length === 1 ? measure(snow[0][1], "cm") : null;
  const measuredTemperature = temp.length === 1 ? measure(temp[0][1], "C") : null;
  // The preseason panel shows a default-looking zero snowfall. Until course
  // status confirms operations, only keep a zero temperature if snowfall is positive.
  const snowfall_24h = measuredSnow && (hasOpenCourse || measuredSnow.value > 0) ? measuredSnow : null;
  const temperature = measuredTemperature && (hasOpenCourse || measuredTemperature.value !== 0 || snowfall_24h)
    ? measuredTemperature : null;
  if (!snowfall_24h && !temperature) return missing;
  return { status: "success", observation_date: date, published_at,
    location_name: "観測地点未発表", snowfall_24h, temperature };
}

export function inspectBankeiConditions(body: string, fetched: Date) {
  const clean = body.replace(/<(script|style|template)\b[^>]*>[\s\S]*?<\/\1\s*>|<!--[\s\S]*?-->/gi, "");
  const panels = [...clean.matchAll(/<div\b[^>]*\bclass=["']slope_information["'][^>]*>([\s\S]{0,3000}?<\/ul>(?:\s*<(?:p|time)\b[^>]*>[^<]*<\/(?:p|time)>)*)\s*<\/div>/gi)];
  if (panels.length !== 1) return null;

  const rows = lines(panels[0][1]);
  const value = (label: string) => {
    const matches = rows.flatMap((row, i) => row === label ? [rows[i + 1] ?? ""] : []);
    return matches.length === 1 ? matches[0] : "";
  };
  // Only weather-panel dates count. Never borrow the lift status timestamp.
  const stamps = rows.filter(row => /^(?:観測|更新|発表)|\d{1,2}[/月]\d{1,2}/.test(row) || dateOn(row));
  const stamp = stamps.length === 1 ? stamps[0] : "";
  const short = /(?:^|[^\d])(\d{1,2})[/月](\d{1,2})日?/.exec(stamp);
  const today = japanDate(fetched);
  const md = short && short[1].padStart(2, "0") + "-" + short[2].padStart(2, "0");
  const date = dateOn(stamp) ?? (md && md <= today.slice(5) ? today.slice(0, 5) + md : null);
  const at = date && dateAndTime(stamp, date, true);
  const timestamp = at ? Date.parse(at) : NaN;
  const validTime = Number.isFinite(timestamp) && timestamp <= fetched.getTime() && japanDate(new Date(timestamp)) === date
    ? at : null;
  const validDay = date && date <= today && Number.isFinite(Date.parse(date)) &&
    new Date(date).toISOString().slice(0, 10) === date && (!at || validTime);
  const observed_at = stamp.startsWith("観測") ? validTime : null;
  const published_at = stamp.startsWith("観測") ? null : validTime;
  return {
    fetched_at: fetched.toISOString(),
    observation_date: validDay ? date : null,
    hasDateMarker: stamps.length > 0,
    observed_at,
    published_at,
    weather: /^(?:晴れ?|曇り?|小雨|雨|小雪|雪|吹雪|霧)$/.test(value("天候")) ? value("天候") : null,
    temperature: measure(value("気温"), "C"),
    snow_depth: measure(value("積雪"), "cm"),
  };
}

function bankei(body: unknown, fetched: Date) {
  if (typeof body !== "string") throw new Error("Expected HTML");
  const today = japanDate(fetched);
  const source = inspectBankeiConditions(body, fetched);
  if (!source || (source.hasDateMarker && !source.observation_date) || (!source.temperature && !source.snow_depth)) {
    return { status: "missing", observation_date: today };
  }
  const { observation_date, observed_at, published_at, temperature, snow_depth } = source;
  // The installed iOS client always prints the partition date beside the location.
  // Qualify that date inline. Never synthesize an observation or a publication time.
  const location_name = !observation_date
    ? "観測地点不明（上記はHP確認日・観測／発表日時不明） / Check date only"
    : undefined;
  return { status: "success", observation_date: observation_date ?? today, observed_at, published_at,
    location_name, temperature, snow_depth };
}

function sanlaiva(body: unknown, fetched: Date) {
  if (typeof body !== "string") throw new Error("Expected HTML");
  const today = japanDate(fetched);
  const missing = { status: "missing", observation_date: today };
  if (today < "2026-12-12") return missing;
  const clean = body.replace(/<(script|style|template)\b[^>]*>[\s\S]*?<\/\1\s*>|<!--[\s\S]*?-->/gi, "");
  const panels = clean.split(/<div\b[^>]*\bclass=["']whatsnew["'][^>]*>/i).slice(1);
  // Desktop and mobile show copies of the same report. A mismatch is unsafe.
  const reports = new Map<string, Record<string, unknown>>();
  for (const panel of panels) {
    const match = /^([\s\S]{0,3000}?)<div\b[^>]*\bclass=["']koutext["'][^>]*>([^<]+)<\/div>/i.exec(panel);
    if (!match) return missing;
    const stamp = lines(match[2]).join("");
    const date = dateOn(stamp);
    if (date !== today || !/^更新[:：]\s*\d{4}\/\d{1,2}\/\d{1,2}\s+\d{1,2}:\d{2}$/.test(stamp)) return missing;
    const published_at = dateAndTime(stamp, date);
    const time = published_at ? Date.parse(published_at) : NaN;
    if (!Number.isFinite(time) || time > fetched.getTime() || japanDate(new Date(time)) !== today) return missing;
    const rows = lines(match[1]);
    const value = (pattern: RegExp) => {
      const matches = rows.flatMap(row => {
        const field = pattern.exec(row);
        return field ? [field[1]] : [];
      });
      return matches.length === 1 ? matches[0] : "";
    };
    const temperature = measure(value(/^\/\s*(.+)$/), "C");
    const snow_depth = measure(value(/^積雪量[:：]\s*(.+)$/), "cm");
    const quality = value(/^状\s*態[:：]\s*(.+)$/);
    const snow_quality = /^(?:湿雪|乾雪|粉雪|パウダー(?:スノー)?|新雪|圧雪|硬雪|ザラメ雪|ざらめ雪|アイスバーン)$/.test(quality) ? quality : null;
    if (!temperature && !snow_depth && !snow_quality) return missing;
    const report = { status: "success", observation_date: date, published_at,
      location_name: "観測地点未発表", temperature, snow_depth, snow_quality };
    reports.set(JSON.stringify(report), report);
  }
  return reports.size === 1 ? [...reports.values()][0] : missing;
}

function mountRacey(body: unknown, fetched: Date) {
  if (typeof body !== "string") throw new Error("Expected HTML");
  const report = inspectMountRaceyConditions(body, fetched);
  if (!report) return { status: "missing", observation_date: japanDate(fetched) };
  return {
    status: "success",
    observation_date: report.informationAt.slice(0, 10),
    // The panel labels this "現在". Reuse the observation reference timestamp
    // for freshness and ordering without marking it as an official release time.
    observed_at: report.informationAt,
    snow_depth: report.snowDepthCm === null ? null : { value: report.snowDepthCm, unit: "cm" },
    temperature: report.temperatureC === null ? null : { value: report.temperatureC, unit: "C" },
  };
}

// Parse only dated resort panels. A nearby lift time, blog entry or forecast
// must not date the weather readings. These parsers never enable a source.
function datedPanel(site: "onze" | "orofure" | "moiwa" | "asahidake") {
  return (body: unknown, fetched: Date) => {
    if (typeof body !== "string") throw new Error("Expected HTML");
    const clean = body.replace(/<!--[\s\S]*?-->|<(script|style|template)\b[^>]*>[\s\S]*?<\/\1\s*>/gi, "")
      .replace(/&#(?:8451|x2103);/gi, "℃").replace(/&minus;|&#8722;/gi, "−");
    const missing = { status: "missing", observation_date: japanDate(fetched) };
    let stamp: string;
    let rows: string[];
    if (site === "onze") {
      if (!clean.includes("eigyo_data"))
        return fixedHtml(/^(?:本日の)?営業情報/, { snow_depth, temperature, snow_quality })(clean, fetched);
      const panels = [...clean.matchAll(/<h2>\s*(?:(\d{4})年)?(\d{1,2})月(\d{1,2})日の営業情報\s*<\/h2>\s*<time>\s*(\d{1,2})時(\d{2})分更新\s*<\/time>\s*<div class=["']eigyo_data["']>\s*<ul>([\s\S]*?)<\/ul>/gi)];
      if (panels.length !== 1) return missing;
      const [, year, month, day, h, m, list] = panels[0];
      const today = japanDate(fetched);
      if (dateOn((year || today.slice(0,4)) + "年" + month + "月" + day + "日") !== today) return missing;
      stamp = today + " " + h + ":" + m;
      rows = [...list.matchAll(/<li>([\s\S]*?)<\/li>/gi)].map(item => lines(item[1]).join(""));
    } else if (site === "moiwa") {
      const block = clean.split(/<div\s+class=["']course-status["'][^>]*>/i)[1]?.split(/<div\s+class=["']course-status-wrapper["']/i)[0];
      const update = block?.match(/<p\s+class=["']update["'][^>]*>([\s\S]*?)<\/p>/i);
      if (!block || !update) return missing;
      stamp = lines(update[1]).join("").trim();
      rows = Array.from(block.matchAll(/<p\s+class=["']read["']>([^<]+)<\/p>\s*<p\s+class=["'](?:snow-)?parameter(?:\s+en)?["']>([\s\S]*?)<\/p>/gi),
        m => m[1].trim() + lines(m[2]).join(""));
    } else {
      const panel = site === "orofure"
        ? clean.match(/<h1[^>]*>\s*ゲレンデ情報\s*<\/h1>\s*<p[^>]*>([^<]*)<\/p>\s*<table\b[^>]*>([\s\S]*?)<\/table>/i)
        : clean.match(/姿見駅の現在の天候[^<]*<\/span>\s*<\/p>\s*<p[^>]*>([^<]*)<\/p>((?:(?!<\/table>)[\s\S])*)<\/table>/i);
      if (!panel) return missing;
      stamp = lines(panel[1]).join("");
      rows = Array.from(panel[2].matchAll(/<tr\b[^>]*>([\s\S]*?)<\/tr>/gi), m => lines(m[1]).join(""));
    }
    const date = dateOn(stamp);
    const clock = stamp.replace(jstDate, "").match(/^\s*\.?\s*(am|pm)?\s*(\d{1,2}):(\d{2})\s*(am|pm)?\s*(?:現在|更新)?\s*$/i);
    if (!date || !clock || (clock[1] && clock[4])) return missing;
    const suffix = (clock[1] || clock[4])?.toLowerCase();
    let hour = Number(clock[2]);
    if (Number(clock[3]) > 59 || hour > 23 || (suffix && (hour < 1 || hour > 12))) return missing;
    if (suffix) hour = hour % 12 + (suffix === "pm" ? 12 : 0);
    const at = date + "T" + String(hour).padStart(2, "0") + ":" + clock[3] + ":00+09:00";
    if (!Number.isFinite(Date.parse(at)) || Date.parse(at) > fetched.getTime()) return missing;
    const field = (label: RegExp) => {
      const hits = rows.filter(r => label.test(r));
      return hits.length === 1 ? hits[0].replace(label, "").trim() : "";
    };
    const quality = field(labels.snow_quality);
    const cm = (v: string) => /^\d+(?:\.\d+)?\s*cm$/i.test(v) ? measure(v, "cm") : null;
    const temp = field(labels.temperature);
    return {
      status: "success", observation_date: date,
      ...(site === "moiwa" || site === "onze" ? { published_at: at } : { observed_at: at }),
      ...(site === "asahidake" ? { location_name: "姿見駅" } : {}),
      temperature: /°C$/i.test(temp) ? measure(temp, "C") : null,
      snow_depth: cm(field(labels.snow_depth)),
      new_snow: null,
      snow_quality: site !== "asahidake" && /^(?:[ァ-ヶー一-龯ぁ-ん]+[・/／]?){1,2}$/u.test(quality.slice(0, 33)) &&
        quality.length <= 32 && /雪|パウダー|アイスバーン|ザラメ/.test(quality) &&
        !/未発表|なし|不明|更新|予定|予報|降雪|積雪/.test(quality) ? quality : null,
    };
  };
}

// The date is the day the page was checked. Preserve both stations in the
// human-readable location for clients that only have one numeric depth.
function tenguyama(body: unknown, fetched: Date) {
  if (typeof body !== "string") throw new Error("Expected HTML");
  const panel = body.replace(/<!--[\s\S]*?-->|<(script|style|template)\b[^>]*>[\s\S]*?<\/\1\s*>/gi, "");
  const snow = [...panel.matchAll(/<li\b[^>]*class=["']p-page-top-info-weather-snow-list__item["'][^>]*>([\s\S]*?)<\/li>/gi)]
    .map(m => lines(m[1]).join("").replace(/\s/g, ""));
  const depth = (station: string) => {
    const values = snow.filter(s => s.startsWith(station));
    const raw = values[0]?.slice(station.length);
    return values.length === 1 && /^\d+(?:\.\d+)?cm$/i.test(raw) && parseFloat(raw) <= 3000 ? parseFloat(raw) : null;
  };
  const top = depth("山頂"), base = depth("山麓");
  const label = top !== null ? "山頂" : base !== null ? "山麓" : "未発表";
  const extra = top !== null && base !== null ? `・山麓${base}cm` : "";
  const temp = panel.match(/id="weather-temp"[^>]*>([^<]+)<\/span>\s*<span[^>]*id="weather-temp-unit"[^>]*>\s*℃\s*<\/span>/i);
  const temperature = measure(temp?.[1], "C");
  return {
    observation_date: japanDate(fetched), status: "success",
    location_name: `HP確認日・更新日時不明・積雪${label}${extra}・気温は小樽市（OpenWeather）`,
    snow_depth: top === null && base === null ? null : { value: top ?? base, unit: "cm" },
    temperature: temperature && Math.abs(temperature.value) <= 65 ? temperature : null,
  };
}

const kitanaganuma = "https://ski-kitanaganuma.com/feed/";
const horotachi = "https://www.horotachi-horokanai.com/blog-feed.xml";
const { snowfall_24h, new_snow, snow_depth, temperature, snow_quality } = labels;
const four = { snowfall_24h, snow_depth, temperature, snow_quality };
const kurodakeAdapter: Adapter = {
  resortName: "大雪山黒岳スキー場",
  url: "https://www.rinyu.co.jp/kurodake/",
  format: "html",
  parse: kurodake,
};
function winterPanel(site: "haginoyama" | "nanae" | "pirika" | "bibai") {
  return (body: unknown, fetched: Date) => {
    const today = japanDate(fetched);
    const missing = { status: "missing", observation_date: today };
    if (typeof body !== "string") return missing;
    const html = body.replace(/<!--[\s\S]*?-->|<(script|style)\b[^>]*>[\s\S]*?<\/\1>/gi, "");
    const flat = (s = "") => lines(s).join(" ").replace(/\s+/g, " ");
    let panel = "", clock = "", temperature = "", depth = "", quality = "";
    if (site === "haginoyama") {
      panel = flat(html.match(/class="flex_weather">([\s\S]*?)<h3>営業時間/iu)?.[1]);
      const match = /^(\d+)月(\d+)日 .*?気温 (\d+時(?:\d+分)?)現在 /.exec(panel);
      if (!match || dateOn(today.slice(0,4)+"年"+match[0]) !== today) return missing;
      // The weather box omits the year. Require a recent dated news entry on the same page.
      const news = html.match(/<dt>(\d{4}\.\d{1,2}\.\d{1,2})<\/dt>/)?.[1];
      const age = Date.parse(today) - Date.parse(dateOn(news ?? "") ?? "");
      if (!(age >= 0 && age <= 31 * 86400000)) return missing;
      clock = match[3];
      temperature = panel.match(/現在 ([^ ]+?\s*°C)(?: |$)/)?.[1] ?? "";
      depth = panel.match(/積雪 (\d+\s*cm)(?: |$)/)?.[1] ?? "";
      quality = panel.match(/雪質 (\S+)$/)?.[1] ?? "";
    } else if (site === "nanae") {
      panel = flat(html.match(/<section[^>]+id="today"[^>]*>([\s\S]*?)<\/section>/)?.[1]?.split('class="comment"')[0]);
      const stamp = panel.match(/UPDATE:\s*(\d{4}\/\d+\/\d+) (\d+:\d{2})/);
      if (!stamp || dateOn(stamp[1]) !== today) return missing;
      clock = stamp[2];
      temperature = panel.match(/ ([-+−]?\d+(?:\.\d+)?\s*°C)(?: |$)/)?.[1] ?? "";
      const depths = [...panel.matchAll(/ (\d+\s*cm)(?= |$)/g)];
      if (depths.length === 1 && !/新雪|降雪/.test(panel)) depth = depths[0][1];
    } else if (site === "pirika") {
      // Follow only today's dated ski report, never unrelated news links.
      const links = [...html.matchAll(/<a href="(https:\/\/kurplazapirika\.net\/news\/\d+\/)"><p class="news_time">([\d.]+)<\/p><p>[^<]*本日のピリカスキー場営業情報<\/p>/g)]
        .filter(m => dateOn(m[2]) === today);
      if (links.length > 1) return missing;
      if (links.length === 1) return { ...missing, report: links[0][1] };
      panel = flat(html.match(/<p>([^<]*\d{4}年[^<]*現在[\s\S]*?)<\/p>/)?.[1]);
      if (dateOn(panel) !== today) return missing;
      clock = panel.match(/(\d+:\d{2})現在/)?.[1] ?? "";
      temperature = panel.match(/気温:\s*山頂\s*([-+−]?\d+(?:\.\d+)?\s*°C)/)?.[1] ?? "";
      depth = panel.match(/積雪:\s*山頂\s*(\d+\s*cm)/)?.[1] ?? "";
      quality = panel.match(/雪質:\s*(\S+)/)?.[1] ?? "";
    } else {
      panel = flat(html.match(/<th[^>]*>本日の営業案内([\s\S]*?)営業時間/)?.[1]);
      const stamp = panel.match(/^(\d+月\d+日)\(([日月火水木金土])\)/);
      if (!stamp || dateOn(today.slice(0,4)+"年"+stamp[1]) !== today ||
          "日月火水木金土"[new Date(today).getUTCDay()] !== stamp[2]) return missing;
      temperature = panel.match(/気温 (\S+°C)/)?.[1]?.replace(/^ー/,"-") ?? "";
      depth = panel.match(/積雪量 (\d+cm)/)?.[1] ?? "";
      quality = panel.match(/雪質 (\S+)/)?.[1] ?? "";
    }
    const at = dateAndTime(clock,today,true);
    if (site !== "bibai" && (!at || !Number.isFinite(Date.parse(at)) || Date.parse(at)>fetched.getTime())) return missing;
    return {
      status: "success", observation_date: today,
      ...(site === "nanae" ? { published_at: at } : at ? { observed_at: at } : {}),
      ...(site === "pirika" ? location("山頂") : {}),
      temperature: measure(temperature,"C"), snow_depth: measure(depth,"cm"), new_snow: null,
      snow_quality: /^[ぁ-んァ-ヶー一-龯]{1,20}(?:雪|パウダー|バーン)$|^(?:パウダー|ザラメ)$/.test(quality) ? quality : null,
    };
  };
}

const adapters = new Map<string, Adapter>([
  ["haginoyama-html", { resortName: "萩の山スキー場", url: "https://haginoyama.com/", format: "html", parse: winterPanel("haginoyama") }],
  ["pirika-html", { resortName: "今金町ピリカスキー場", url: "https://kurplazapirika.net/ski/", format: "html", parse: winterPanel("pirika") }],
  ["nanae-html", { resortName: "函館七飯スノーパーク", url: "https://hakodate-nanae.jp/", format: "html", parse: winterPanel("nanae") }],
  ["onuma-html", {
    resortName: "グリーンピア大沼スキー場", url: "https://www.gp-onuma.com/ski/", format: "html",
    parse(body, fetched) {
      const missing = { status: "missing", observation_date: japanDate(fetched) };
      if (typeof body !== "string") return missing;
      // Scope date checks to the snow panel, excluding the season and lift calendar.
      const blocks = [...body.matchAll(/<dl class="data-gelande status">([\s\S]*?)<dd class="dd__gelande">/g)];
      if (blocks.length !== 1) return missing;
      const panel = lines(blocks[0][1]).join(" ");
      const today = missing.observation_date;
      const cleaned = panel.replace(/(?:(\d{4})\s*[年./-]\s*)?(\d{1,2})\s*[月./-]\s*(\d{1,2})日?/g,
        (_, year, month, day) => dateOn([year || today.slice(0,4),month,day].join("-")) === today ? " " : "stale");
      const depth = cleaned.replace(/現在のスキー場/, "現在のスキー場 ")
        .replace(/更新|時点|現在(?!のスキー場)|\d{1,2}:\d{2}|[()]/g, " ").replace(/\s+/g," ").trim()
        .match(/^現在のスキー場 積雪 (\d{1,3})\s*cm$/);
      if (!depth) return missing;
      return { status: "success", observation_date: today, snow_depth: measure(depth[1], "cm"),
        location_name: "観測地点不明（上記はHP確認日・観測／発表日時不明） / Check date only" };
    },
  }],
  ["kitanaganuma-html", {
    resortName: "北長沼スキー場", url: "https://ski-kitanaganuma.com/", format: "html",
    parse(body, fetched) {
      const missing = { status: "missing", observation_date: japanDate(fetched) };
      if (typeof body !== "string") return missing;
      const clean = body.replace(/<!--[\s\S]*?-->|<(script|style|template)\b[^>]*>[\s\S]*?<\/\1\s*>/gi, "");
      const panels = [...clean.matchAll(/<time datetime="(\d{4}-\d\d-\d\d)">[^<]*<\/time>けさのゲレンデ<\/h2>(?:(?!<\/section>)[\s\S])*?<dl class="stats">([\s\S]*?)<\/dl>/g)];
      if (panels.length !== 1 || panels[0][1] !== missing.observation_date) return missing;
      const fields = [...panels[0][2].normalize("NFKC").matchAll(/<span>(積雪|気温|雪質|新雪量?)<\/span>\s*<b\b[^>]*>([^<]*)<\/b>/g)];
      const field = (key: RegExp) => {
        const matches = fields.filter(m => key.test(m[1]));
        return matches.length === 1 ? matches[0][2].trim() : "";
      };
      const depth = (s: string) => /^\d+\s*cm$/i.test(s) ? measure(s,"cm") : null;
      const temperature = field(/^気温$/);
      const quality = field(/^雪質$/);
      return {
        status: "success", observation_date: missing.observation_date,
        snow_depth: depth(field(/^積雪$/)), new_snow: depth(field(/^新雪量?$/)),
        temperature: /°C$/i.test(temperature) ? measure(temperature,"C") : null,
        snow_quality: /^(圧雪|粉雪|湿雪|湿り雪|新雪|乾雪|硬雪|パウダー(?:スノー)?|ザラメ雪?|アイスバーン)$/.test(quality) ? quality : null,
      };
    },
  }],
  ["bibai-html", { resortName: "美唄国設スキー場", url: "https://bibaiski.jp/todays-information/", format: "html", parse: winterPanel("bibai") }],
  ["tenguyama-html", { resortName: "小樽天狗山スキー場", url: "https://tenguyama.ckk.chuo-bus.co.jp/", format: "html", parse: tenguyama }],
  ["orofure-html", { resortName: "オロフレスキー場", url: "https://orofure.web.fc2.com/gelande.html", format: "html", parse: datedPanel("orofure") }],
  ["sapporo-moiwa-html", { resortName: "札幌藻岩山スキー場", url: "https://sapporo-moiwa.jp/skiareainformation/", format: "html", parse: datedPanel("moiwa") }],
  ["asahidake-html", { resortName: "旭岳ロープウェイ", url: "https://asahidake.hokkaido.jp/ja/", format: "html", parse: datedPanel("asahidake") }],
  ["kurodake-html", kurodakeAdapter],
  // Retain the registered production adapter key. A dated observation is also valid.
  ["kurodake-published-html", kurodakeAdapter],
  ["teine-html", html("サッポロテイネ", "https://sapporo-teine.com/snow/gelande-report", /^ゲレンデレポート/, four)],
  ["kiroro-html", html("キロロ", "https://www.kiroro.co.jp/ja/dashboard/", /^(?:ゲレンデ情報|ゲレンデコンディション|Snow Report)/i, four)],
  ["onze-html", { resortName: "オーンズ", url: "https://onze.jp/", format: "html", parse: datedPanel("onze") }],
  ["kitanaganuma-rss", { resortName: "北長沼スキー場", url: kitanaganuma, format: "rss", parse: rss(kitanaganuma, false) }],
  ["kamui-html", { resortName: "カムイスキーリンクス", url: "https://www.kamui-skilinks.com/", format: "html", parse: kamui }],
  ["tomamu-html", html("星野リゾート トマム", "https://www.snowtomamu.jp/winter/ski/ski-slope/condition/", /^(?:ゲレンデコンディション|スキー場営業情報)/, four)],
  ["sapporo-kokusai-html", { resortName: "札幌国際スキー場", url: "https://www.sapporo-kokusai.jp/", format: "html", parse: sapporoKokusai }],
  ["furano-json", { resortName: "富良野スキー場", url: "https://furapuri.com/ski/data.json", format: "json", parse: furano }],
  ["mount-racey-html", {
    resortName: "マウントレースイ", url: "https://suntec.yubari-mountracey.com/weather_traffic_test/",
    format: "html", parse: mountRacey,
  }],
  ["nayoro-piyashiri-html", {
    resortName: "名寄ピヤシリスキー場",
    url: "https://www.nayoro.co.jp/piyashiri/",
    format: "html",
    parse: nayoroPiyashiri,
  }],
  ["asari-report-pdf", { resortName: "朝里川温泉スキー場", url: "https://asari-ski.com/", format: "html",
    parse: (_body, fetched) => ({ status: "missing", observation_date: japanDate(fetched) }),
  }],
  ["bankei-html", {
    resortName: "さっぽろばんけい",
    url: "https://www.bankei.co.jp/",
    format: "html",
    parse: bankei,
  }],
  ["sanlaiva-html", {
    resortName: "サンライバスキー場",
    url: "https://sanlaiva.com/",
    format: "html",
    parse: sanlaiva,
  }],
  ["horotachi-rss", { resortName: "ほろたちスキー場", url: horotachi, format: "rss", parse: rss(horotachi, true) }],
]);

export function facilityAdapter(key: string) {
  return adapters.get(key);
}
