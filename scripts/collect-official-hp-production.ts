import { pathToFileURL } from "node:url";
import { createClient } from "@supabase/supabase-js";
import { collectOfficialConditions, createCollectionStore, parseSourceApprovals, type CollectionStore, type FailureCode } from "../lib/official-collector.ts";
import { facilityAdapter } from "../lib/official-facility-adapters.ts";
import { productionReportResolver } from "./official-hp-supplements.ts";
import { runProductionPreflight, validateProductionConfiguration } from "./official-production-preflight.ts";

const projectRef = "rtgqyctqjfoercdymssd";
const productionOrigin = "https://" + projectRef + ".supabase.co";
const hpSourceAllowlist = {
  22: "https://bibaiski.jp/todays-information/",
  23: "https://ski-kitanaganuma.com/",
  21: "https://www.gp-onuma.com/ski/",
  20: "https://hakodate-nanae.jp/",
  19: "https://kurplazapirika.net/ski/",
  18: "https://haginoyama.com/",
  1: "https://www.sapporo-kokusai.jp/",
  2: "https://www.rinyu.co.jp/kurodake/",
  3: "https://suntec.yubari-mountracey.com/weather_traffic_test/",
  4: "https://www.nayoro.co.jp/piyashiri/",
  5: "https://sanlaiva.com/",
  6: "https://asari-ski.com/",
  7: "https://www.bankei.co.jp/",
  8: "https://www.kamui-skilinks.com/",
  10: "https://orofure.web.fc2.com/gelande.html",
  11: "https://sapporo-moiwa.jp/skiareainformation/",
  12: "https://asahidake.hokkaido.jp/ja/",
  15: "https://www.horotachi-horokanai.com/blog-feed.xml",
  14: "https://onze.jp/",
  13: "https://tenguyama.ckk.chuo-bus.co.jp/",
} as const;
const targets = {
  bibai: { resortId: 17, sourceId: 22, key: "bibai-html" },
  kitanaganuma: { resortId: 5, sourceId: 23, key: "kitanaganuma-html" },
  onuma: { resortId: 51, sourceId: 21, key: "onuma-html" },
  nanae: { resortId: 50, sourceId: 20, key: "nanae-html" },
  pirika: { resortId: 52, sourceId: 19, key: "pirika-html" },
  haginoyama: { resortId: 19, sourceId: 18, key: "haginoyama-html" },
  horotachi: { resortId: 22, sourceId: 15, key: "horotachi-rss" },
  onze: { resortId: 9, sourceId: 14, key: "onze-html" },
  kokusai: { resortId: 11, sourceId: 1, key: "sapporo-kokusai-html" },
  kurodake: { resortId: 26, sourceId: 2, key: "kurodake-published-html" },
  "mount-racey": { resortId: 4, sourceId: 3, key: "mount-racey-html" },
  "nayoro-piyashiri": { resortId: 35, sourceId: 4, key: "nayoro-piyashiri-html" },
  sanlaiva: { resortId: 48, sourceId: 5, key: "sanlaiva-html" },
  asari: { resortId: 8, sourceId: 6, key: "asari-report-pdf" },
  bankei: { resortId: 14, sourceId: 7, key: "bankei-html" },
  orofure: { resortId: 47, sourceId: 10, key: "orofure-html" },
  moiwa: { resortId: 2, sourceId: 11, key: "sapporo-moiwa-html" },
  asahidake: { resortId: 27, sourceId: 12, key: "asahidake-html" },
  tenguyama: { resortId: 7, sourceId: 13, key: "tenguyama-html" },
  kamui: { resortId: 30, sourceId: 8, key: "kamui-html" },
} as const;

function sharedSourceApproval(env: Readonly<Record<string, string | undefined>>, sourceId: keyof typeof hpSourceAllowlist) {
  validateProductionConfiguration(env);
  return [{ id: sourceId, url: hpSourceAllowlist[sourceId] }];
}

export function productionHpConfiguration(env: Readonly<Record<string, string | undefined>>, facility: string) {
  if (env.OFFICIAL_HP_PRODUCTION_APPROVED !== "true") throw new Error("HP_PRODUCTION_NOT_APPROVED");
  if (!Object.hasOwn(targets, facility)) throw new Error("HP_FACILITY_NOT_ALLOWED");
  if (![productionOrigin, productionOrigin + "/"].includes(env.OFFICIAL_SUPABASE_URL ?? "")) {
    throw new Error("HP_PRODUCTION_PROJECT_MISMATCH");
  }
  const key = env.OFFICIAL_SUPABASE_SERVICE_KEY?.trim() ?? "";
  if (!key.startsWith("sb_secret_")) {
    let claims: { role?: string; ref?: string } = {};
    try { claims = JSON.parse(Buffer.from(key.split(".")[1] ?? "", "base64url").toString()); } catch { /* rejected below */ }
    if (claims?.role !== "service_role" || claims.ref !== projectRef) throw new Error("HP_PRODUCTION_SERVER_KEY_REQUIRED");
  }
  const target = targets[facility as keyof typeof targets];
  const adapter = facilityAdapter(target.key);
  const approved = env.OFFICIAL_HP_USE_SHARED_ALLOWLIST === "true"
    ? sharedSourceApproval(env, target.sourceId)
    : parseSourceApprovals(env.OFFICIAL_APPROVED_SOURCES ?? "");
  if (!adapter || approved.length !== 1 || approved[0].url !== adapter.url || approved[0].id !== target.sourceId) {
    throw new Error("HP_PRODUCTION_SINGLE_SOURCE_REQUIRED");
  }
  return { target, adapter, key, approval: approved[0] };
}

export async function collectProductionHp(
  config: ReturnType<typeof productionHpConfiguration>, store: CollectionStore,
  options: Parameters<typeof collectOfficialConditions>[2] = {},
) {
  const { target, adapter, approval } = config;
  let withheld = false;
  let asariQualityPending = false;
  const bankei = { fieldsPending: false, baselineOnly: false };
  let acquisitionFailure: FailureCode | null = null;
  const [result] = await collectOfficialConditions([approval], {
    async loadSource(id) {
      const row = await store.loadSource(id);
      return row?.id === target.sourceId && row.resort_id === target.resortId && row.resort_name === adapter.resortName
        && row.adapter_key === target.key && row.source_url === adapter.url ? row : null;
    },
    async store(source, observation) {
      if (observation.failure_code) acquisitionFailure = observation.failure_code;
      // The pre-morning Bankei sample has already gone through the private
      // comparison RPC. Never publish it or suppress the 06:45 morning check.
      if (target.key === "bankei-html" && !acquisitionFailure &&
          new Date(Date.parse(observation.fetched_at) + 9 * 3600_000).toISOString().slice(11, 16) < "06:45") {
        withheld = true;
        bankei.baselineOnly = true;
        throw new Error("BANKEI_BASELINE_ONLY");
      }
      if (observation.status !== "success" || (!observation.observed_at && !observation.published_at && target.key !== "bankei-html" && target.key !== "tenguyama-html" && target.key !== "bibai-html" && target.key !== "kitanaganuma-html" && target.key !== "onuma-html")) {
        withheld = ["missing", "stale", "success"].includes(observation.status);
        throw new Error("HP_READING_WITHHELD");
      }
      asariQualityPending = target.key === "asari-report-pdf" && !observation.official_snow_quality;
      bankei.fieldsPending = target.key === "bankei-html" && (observation.temperature_c === null || observation.snow_depth_cm === null);
      return store.store(source, observation);
    },
  }, options);
  if (acquisitionFailure) return { id: approval.id, result: "acquisition_error" as const, failure: acquisitionFailure };
  if (bankei.baselineOnly) return { id: approval.id, result: "withheld" as const, baselineOnly: true };
  if (withheld) return { id: approval.id, result: "withheld" as const };
  if (asariQualityPending && ["saved", "duplicate"].includes(result.result)) return { ...result, asariQualityPending: true };
  return bankei.fieldsPending && ["saved", "duplicate"].includes(result.result)
    ? { ...result, bankeiFieldsPending: true } : result;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  async function main() {
    const config = productionHpConfiguration(process.env, process.argv[2] ?? "");
    if (config.target.sourceId === 1) await runProductionPreflight(process.env);
    const client = createClient(productionOrigin, config.key, {
      auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
      global: {
        fetch: (input, init) => fetch(input, { ...init, redirect: "error", signal: AbortSignal.timeout(10_000) }),
      },
    });
    const options: Parameters<typeof collectProductionHp>[2] = { resolveReport: productionReportResolver(client) };
    if (config.target.key === "tenguyama-html" && process.env.RUNNER_TEMP) {
      const fs = await import("node:fs/promises");
      const file = process.env.RUNNER_TEMP + "/tenguyama-panel.html";
      const stamp = (await fs.stat(file).catch(() => null))?.mtime;
      if (stamp && Date.now() - stamp.getTime() < 90000 && stamp.getTime() <= Date.now()
        && stamp.toLocaleDateString("sv-SE", {timeZone:"Asia/Tokyo"}) === new Date().toLocaleDateString("sv-SE", {timeZone:"Asia/Tokyo"})) {
        options.request = async () => new Response(await fs.readFile(file), { headers: { "Content-Type": "text/html" } });
        options.now = () => stamp;
      }
    }
    const outcome = await collectProductionHp(config, createCollectionStore(client), options);
    console.log(JSON.stringify(outcome));
    if (!["saved", "duplicate", "withheld"].includes(outcome.result)) process.exitCode = 1;
  }
  main().catch(() => {
    console.error("Production HP collection stopped. Verify the facility, project, credentials and approval.");
    process.exitCode = 1;
  });
}
