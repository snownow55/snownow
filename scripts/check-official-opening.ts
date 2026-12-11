import { collectOfficialConditions } from "../lib/official-collector.ts";
import { facilityAdapter, inspectBankeiConditions } from "../lib/official-facility-adapters.ts";

const sites = {
  nayoro: { id: 32, key: "nayoro-piyashiri-html" },
  sanlaiva: { id: 43, key: "sanlaiva-html" },
  bankei: { id: 3, key: "bankei-html" },
  asari: { url: "https://asari-ski.com/" },
};

type Site = keyof typeof sites;
const requested = process.argv.slice(2);
const targets = requested.length ? requested : ["nayoro", "sanlaiva", "asari"];
if (targets.some(site => !Object.hasOwn(sites, site))) {
  throw new Error("Usage: node scripts/check-official-opening.ts [nayoro|sanlaiva|asari|bankei ...]");
}

async function check(site: Site) {
  const target = sites[site];
  const adapter = "key" in target ? facilityAdapter(target.key) : undefined;
  const url = "url" in target ? target.url : adapter?.url;
  if (!url) throw new Error("Missing official source");
  const response = await fetch(url, { redirect: "error", cache: "no-store", signal: AbortSignal.timeout(8_000) });
  if (!response.ok || !response.headers.get("content-type")?.startsWith("text/html")) throw new Error("Official HTML unavailable");

  if ("url" in target) {
    const html = await response.text();
    const links = [...html.matchAll(/<a\b[^>]*\bhref=["']([^"']+)["'][^>]*>([\s\S]*?)<\/a>/gi)];
    const reportLinks = links.flatMap(([, href, label]) => {
      try {
        const link = new URL(href, url);
        const text = decodeURIComponent(link.pathname) + " " + label.replace(/<[^>]*>/g, "");
        return link.origin === new URL(url).origin && /営業日報|積雪情報|ゲレンデ情報/.test(text) ? [link.href] : [];
      } catch {
        return [];
      }
    });
    return { source: url, checkedAt: new Date().toISOString(), reportLinks: [...new Set(reportLinks)] };
  }

  if (!adapter) throw new Error("Missing facility adapter");
  const fetched = new Date();
  // Replay the downloaded page in memory to validate the exact collector payload.
  // This script holds no database credentials and never writes an official source.
  const inspection = site === "bankei" ? inspectBankeiConditions(await response.clone().text(), fetched) : undefined;
  const observations: unknown[] = [];
  await collectOfficialConditions([{ id: target.id, url }], {
    loadSource: async () => ({
      id: target.id, resort_id: target.id, source_url: url, resort_name: adapter.resortName,
      adapter_key: target.key, enabled: true, access_permission: "allowed", publication_permission: "allowed",
    }),
    async store(_, observation) {
      observations.push(observation);
      return "saved";
    },
  }, { request: async () => response, now: () => fetched });
  return { source: url, checkedAt: fetched.toISOString(), inspection, observation: observations[0] };
}

const results = await Promise.allSettled((targets as Site[]).map(check));
console.log(JSON.stringify(Object.fromEntries(results.map((result, index) => [
  targets[index], result.status === "fulfilled" ? result.value : { error: "Official HTML check failed" },
])), null, 2));
if (results.some(result => result.status === "rejected")) process.exitCode = 1;
