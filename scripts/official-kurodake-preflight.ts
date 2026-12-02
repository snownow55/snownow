import { pathToFileURL } from "node:url";
import { createClient } from "@supabase/supabase-js";
import { createCollectionStore, parseSourceApprovals } from "../lib/official-collector.ts";

export const kurodakeUrl = "https://www.rinyu.co.jp/kurodake/";
const targets = {
  development: { origin: "https://viidjrhaoxcvunbfdbni.supabase.co", resortId: 25 },
  production: { origin: "https://rtgqyctqjfoercdymssd.supabase.co", resortId: 26 },
};
type Target = keyof typeof targets;
type Environment = Readonly<Record<string, string | undefined>>;

export function kurodakeConfiguration(env: Environment, target: Target) {
  const expected = targets[target];
  const origin = env.OFFICIAL_SUPABASE_URL;
  if (origin !== expected.origin && origin !== expected.origin + "/") throw new Error("KURODAKE_PROJECT_MISMATCH");
  const key = env.OFFICIAL_SUPABASE_SERVICE_KEY?.trim();
  if (!key?.startsWith("sb_secret_")) {
    let claims: { role?: string; ref?: string } = {};
    try { claims = JSON.parse(Buffer.from(key?.split(".")[1] ?? "", "base64url").toString()); } catch { /* rejected below */ }
    if (claims?.role !== "service_role" || claims.ref !== new URL(expected.origin).hostname.split(".")[0]) {
      throw new Error("KURODAKE_SERVER_CREDENTIAL_REQUIRED");
    }
  }
  const approvals = parseSourceApprovals(env.OFFICIAL_APPROVED_SOURCES ?? "");
  if (approvals.length !== 1 || approvals[0].url !== kurodakeUrl
    || (target === "production" && approvals[0].id === 1)) throw new Error("KURODAKE_SINGLE_SOURCE_REQUIRED");
  return { ...expected, key: key!, sourceId: approvals[0].id };
}

export function validateKurodakeSource(value: unknown, sourceId: number, resortId: number) {
  const source = value as Record<string, unknown> | null;
  if (!source || source.id !== sourceId || source.resort_id !== resortId
    || source.resort_name !== "大雪山黒岳スキー場" || source.source_url !== kurodakeUrl
    || source.adapter_key !== "kurodake-html" || source.enabled !== true
    || source.access_permission !== "allowed" || source.publication_permission !== "allowed") {
    throw new Error("KURODAKE_SOURCE_MISMATCH");
  }
}

export function validateKurodakeResult(value: unknown, sourceId: number) {
  const entry = Array.isArray(value) && value.length === 1 ? value[0] : null;
  if (!entry || entry.id !== sourceId || entry.failure || !["saved", "duplicate"].includes(entry.result)) {
    throw new Error("KURODAKE_COLLECTION_NOT_ACCEPTED");
  }
  return { id: sourceId, result: entry.result as "saved" | "duplicate" };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  async function main() {
    const target = process.argv[2];
    if (target !== "development" && target !== "production") throw new Error("KURODAKE_TARGET_REQUIRED");
    const { origin, key, sourceId, resortId } = kurodakeConfiguration(process.env, target);
    const client = createClient(origin, key, {
      auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
      global: { fetch: (input, init) => fetch(input, { ...init, redirect: "error", signal: AbortSignal.timeout(10_000) }) },
    });
    validateKurodakeSource(await createCollectionStore(client).loadSource(sourceId), sourceId, resortId);
    console.log("KURODAKE_PREFLIGHT_PASSED");
  }
  main().catch(() => {
    console.error("Kurodake preflight failed. Verify the selected project, server credential and exact source.");
    process.exitCode = 1;
  });
}
