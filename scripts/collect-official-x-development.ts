import { createClient } from "@supabase/supabase-js";
import { createCollectionStore } from "../lib/official-collector.ts";
import { collectWithX, xSlots, type XClaim, type XStore } from "../lib/official-x-collector.ts";
import { kurodakeConfiguration, kurodakeUrl, validateKurodakeSource } from "./official-kurodake-preflight.ts";

async function main() {
  // Independently require the explicit approval flag inside the process.
  if (process.env.OFFICIAL_X_LIVE_APPROVED !== "true") throw new Error("LIVE_NOT_APPROVED");
  const bearer = process.env.X_API_BEARER_TOKEN?.trim();
  if (!bearer) throw new Error("X_TOKEN_NOT_CONFIGURED");
  const { origin, key, sourceId, resortId } = kurodakeConfiguration(process.env, "development");
  const client = createClient(origin, key, {
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
    global: { fetch: (input, init) => fetch(input, {
      ...init, redirect: "error", signal: AbortSignal.timeout(10_000),
    }) },
  });
  const hpStore = createCollectionStore(client);
  validateKurodakeSource(await hpStore.loadSource(sourceId), sourceId, resortId);
  const xStore: XStore = {
    async claim(source) {
      const { data, error } = await client.rpc("claim_official_x_slot", {
        p_resort_id: source.resortId, p_hp_source_id: source.hpSourceId,
      });
      if (error) throw new Error("X_CLAIM_RPC_FAILED");
      if (data === null) return null;
      const claim = data as XClaim;
      if (!/^\d{4}-\d{2}-\d{2}$/.test(claim.day) || !xSlots.includes(claim.slot)
        || !Number.isFinite(Date.parse(claim.claimed_at))) throw new Error("INVALID_X_CLAIM");
      return claim;
    },
    async finish(source, claim, reading) {
      const { data, error } = await client.rpc("finish_official_x_slot", {
        p_resort_id: source.resortId, p_claimed_at: claim.claimed_at,
        p_post_id: reading?.post_id ?? null, p_published_at: reading?.published_at ?? null,
        p_value_cm: reading?.value_cm ?? null,
      });
      if (error || data !== true) throw new Error("X_FINISH_RPC_FAILED");
    },
  };
  const result = await collectWithX({ resortId, hpUrl: kurodakeUrl, hpSourceId: sourceId }, hpStore, xStore,
    { hpRequest: fetch, xRequest: fetch, bearer });
  console.log(JSON.stringify(result));
  if (!["saved", "duplicate"].includes(result.hp.result) || result.hp.failure || result.x === "request_failed") process.exitCode = 1;
}

main().catch(() => {
  console.error("Official X development collection stopped. Verify approval, credentials, and the development source configuration.");
  process.exitCode = 1;
});
