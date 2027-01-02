import { execFile } from "node:child_process";
import { readFile, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import type { SupabaseClient } from "@supabase/supabase-js";
import { facilityAdapter, inspectBankeiConditions } from "../lib/official-facility-adapters.ts";
import { japanDate } from "../lib/official-conditions.ts";
import { readResponse, CollectionFailure, type OfficialReportResolver } from "../lib/official-collector.ts";

const run = promisify(execFile);
const asariOrigin = "https://asari-ski.com";
const reportLimit = 1024 * 1024; // Spreadsheet exports embed fonts and exceed 256 KiB.

export function asariReportUrl(html: string, day: string): string | null {
  const links = [...html.replace(/<!--[\s\S]*?-->|<script\b[^>]*>[\s\S]*?<\/script>/gi, "")
    .matchAll(/<a\b[^>]*\bclass=["']snow-btn["'][^>]*\bhref=["']([^"']+)["'][^>]*>[\s\S]*?<\/a>/gi)];
  if (links.length !== 1) return null;
  let url: URL;
  try { url = new URL(links[0][1], asariOrigin); } catch { return null; }
  const [year, month] = day.split("-");
  const directory = `/hpCCH4LXEfAo/wp-content/uploads/${year}/${month}/`;
  if (url.origin !== asariOrigin || url.username || url.password || url.search || url.hash ||
      !url.pathname.startsWith(directory)) return null;
  let filename: string;
  try { filename = decodeURIComponent(url.pathname.slice(directory.length)); } catch { return null; }
  const match = /^(?:ゲレンデ情報)?([0-9]{8})(?:[0-9]{6})?\.pdf$/i.exec(filename);
  return match?.[1] === day.replaceAll("-", "") ? url.href : null;
}

async function asariReport(url: string, fetched: Date, request: typeof fetch) {
  const pdf = await request(url, { redirect: "error", cache: "no-store", signal: AbortSignal.timeout(8_000),
    headers: { Accept: "application/pdf" } });
  if (!pdf.ok || !pdf.body || !/^application\/pdf(?:;|$)/i.test(pdf.headers.get("content-type") ?? "")) {
    void pdf.body?.cancel().catch(() => {});
    throw new CollectionFailure(pdf.ok ? "invalid_response" : "http");
  }
  const reader = pdf.body.getReader();
  const chunks: Uint8Array[] = [];
  let length = 0;
  try {
    for (;;) {
      const part = await reader.read();
      if (part.done) break;
      length += part.value.byteLength;
      if (length > reportLimit) throw new CollectionFailure("invalid_response");
      chunks.push(part.value);
    }
  } finally {
    void reader.cancel().catch(() => {});
    reader.releaseLock();
  }

  const directory = await mkdtemp(join(tmpdir(), "snow-asari-"));
  try {
    const file = join(directory, "report.pdf");
    await writeFile(file, Buffer.concat(chunks));
    const script = fileURLToPath(new URL("./check-asari-daily-report.py", import.meta.url));
    const { stdout } = await run("python3", [script, file, "--checked-at", fetched.toISOString()],
      { timeout: 30_000, maxBuffer: 16_384, env: { ...process.env, OMP_THREAD_LIMIT: "1" } });
    const report = JSON.parse(stdout);
    const summit = report.stations?.find((station: { location_kind?: string; status?: string }) =>
      station.location_kind === "summit" && station.status === "success");
    if (summit && !summit.snow_quality) {
      console.warn(JSON.stringify({ facility: "asari", field: "official_snow_quality",
        format: report.format, reason: report.quality_issue ?? "missing", report_at: report.report_at }));
    }
    return summit ? { ...summit, observed_at: report.report_at } : null;
  } catch {
    throw new CollectionFailure("invalid_response");
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
}

// Only public snow depth and the first fetch time enter the daily Actions cache.
export async function compareOnuma(parsed: unknown, fetched: Date, directory?: string) {
  const depth = (parsed as { sample?: number }).sample;
  if (!directory || depth === undefined || !Number.isInteger(depth) || depth < 0 || depth > 999) return parsed;
  const path = join(directory, "onuma-depth.json");
  const day = japanDate(fetched);
  const cached = await readFile(path, "utf8").catch(() => "");
  if (!cached) {
    await writeFile(path, JSON.stringify({ at: fetched.toISOString(), depth }), { flag: "wx" });
    return parsed;
  }
  const first = JSON.parse(cached);
  const start = new Date(first.at);
  if (!Number.isFinite(start.getTime()) || start >= fetched || japanDate(start) !== day ||
      !Number.isInteger(first.depth) || first.depth < 0 || first.depth > 999 || first.depth === depth) return parsed;
  return { status: "success", observation_date: day, snow_depth: { value: depth, unit: "cm" },
    location_name: "観測地点不明（上記はHP確認日・観測／発表日時不明） / Check date only" };
}

export function productionReportResolver(client: Pick<SupabaseClient, "rpc">, request: typeof fetch = fetch): OfficialReportResolver {
  return async (source, body, parsed, fetched) => {
    if (typeof body !== "string") return parsed;
    if (source.adapter_key === "onuma-html") return compareOnuma(parsed, fetched, process.env.RUNNER_TEMP);
    if (source.adapter_key === "pirika-html") {
      const url = (parsed as { report?: string }).report;
      if (!url || !/^https:\/\/kurplazapirika\.net\/news\/\d+\/$/.test(url)) return parsed;
      const response = await request(url, { redirect: "error", cache: "no-store", signal: AbortSignal.timeout(8000) });
      return facilityAdapter("pirika-html")!.parse(await readResponse(response, "html"), fetched);
    }
    if (source.adapter_key === "asari-report-pdf") {
      const url = asariReportUrl(body, japanDate(fetched));
      return url ? (await asariReport(url, fetched, request) ?? parsed) : parsed;
    }
    // Keep the private midnight diagnostic. Morning publication never depends on it.
    if (source.adapter_key !== "bankei-html" || new Date(fetched.getTime() + 9 * 3600_000).toISOString().slice(11, 16) >= "06:45") return parsed;
    const sample = inspectBankeiConditions(body, fetched);
    if (!sample || sample.hasDateMarker || (!sample.temperature && !sample.snow_depth)) return parsed;
    const { error } = await client.rpc("confirm_bankei_official_sample", {
      p_source_id: source.id, p_fetched_at: fetched.toISOString(),
      p_temperature: sample.temperature?.value ?? null, p_depth: sample.snow_depth?.value ?? null,
    });
    if (error) throw new Error("Bankei freshness check failed");
    return parsed;
  };
}
