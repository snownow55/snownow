import { execFile } from "node:child_process";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import type { SupabaseClient } from "@supabase/supabase-js";
import { inspectBankeiConditions } from "../lib/official-facility-adapters.ts";
import { japanDate } from "../lib/official-conditions.ts";
import { CollectionFailure, type OfficialReportResolver } from "../lib/official-collector.ts";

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
      { timeout: 20_000, maxBuffer: 16_384 });
    const report = JSON.parse(stdout);
    const summit = report.stations?.find((station: { location_kind?: string; status?: string }) =>
      station.location_kind === "summit" && station.status === "success");
    return summit ? { ...summit, observed_at: report.report_at } : null;
  } catch {
    throw new CollectionFailure("invalid_response");
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
}

export function productionReportResolver(client: Pick<SupabaseClient, "rpc">, request: typeof fetch = fetch): OfficialReportResolver {
  return async (source, body, parsed, fetched) => {
    if (typeof body !== "string") return parsed;
    if (source.adapter_key === "asari-report-pdf") {
      const url = asariReportUrl(body, japanDate(fetched));
      return url ? (await asariReport(url, fetched, request) ?? parsed) : parsed;
    }
    if (source.adapter_key !== "bankei-html" || (parsed as { status?: string })?.status === "success") return parsed;
    const sample = inspectBankeiConditions(body, fetched);
    if (!sample || sample.hasDateMarker || (!sample.temperature && !sample.snow_depth)) return parsed;
    const { data, error } = await client.rpc("confirm_bankei_official_sample", {
      p_source_id: source.id, p_fetched_at: fetched.toISOString(),
      p_temperature: sample.temperature?.value ?? null, p_depth: sample.snow_depth?.value ?? null,
    });
    if (error) throw new Error("Bankei freshness check failed");
    const temperature = data?.temperature_current === true ? sample.temperature : null;
    const snow_depth = data?.snow_depth_current === true ? sample.snow_depth : null;
    return temperature || snow_depth
      ? { status: "success", observation_date: japanDate(fetched), temperature, snow_depth }
      : parsed;
  };
}
