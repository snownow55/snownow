import { pathToFileURL } from "node:url";
import { createClient } from "@supabase/supabase-js";
import { collectOfficialConditions, createCollectionStore, type CollectionStore } from "../lib/official-collector.ts";
import { facilityAdapter } from "../lib/official-facility-adapters.ts";
import { kurodakeConfiguration, kurodakeUrl, validateKurodakeSource } from "./official-kurodake-preflight.ts";

export async function collectKurodakeHpTrial(
  sourceId: number, resortId: number, store: CollectionStore, options: Parameters<typeof collectOfficialConditions>[2] = {},
) {
  let withheld: "no_current_observation" | "no_publication_time" | undefined;
  const [result] = await collectOfficialConditions([{ id: sourceId, url: kurodakeUrl }], {
    async loadSource(id) {
      const source = await store.loadSource(id);
      validateKurodakeSource(source, sourceId, resortId);
      return source;
    },
    async store(source, observation) {
      if (observation.status !== "success" || !observation.published_at) {
        withheld = observation.status === "success" ? "no_publication_time" : "no_current_observation";
        throw new Error("HP_TRIAL_WITHHELD");
      }
      return store.store(source, observation);
    },
  }, { ...options, requirePublished: true });
  return withheld ? { id: sourceId, result: withheld } : result;
}

async function main() {
  if (process.env.OFFICIAL_HP_TRIAL_APPROVED !== "true") throw new Error("HP_TRIAL_NOT_APPROVED");
  const { origin, key, sourceId, resortId } = kurodakeConfiguration(process.env, "development");
  const client = createClient(origin, key, {
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
    global: { fetch: (input, init) => fetch(input, {
      ...init, redirect: "error", signal: AbortSignal.timeout(10_000),
    }) },
  });
  const store = createCollectionStore(client);
  const result = await collectKurodakeHpTrial(sourceId, resortId, store);
  console.log(JSON.stringify(result));
  if (!["saved", "duplicate"].includes(result.result)) process.exitCode = 1;

  const mountId = process.env.OFFICIAL_MOUNT_RACEY_TRIAL_SOURCE_ID;
  if (!mountId) return;
  const adapter = facilityAdapter("mount-racey-html");
  if (!adapter || !/^[1-9]\d*$/.test(mountId) || !Number.isSafeInteger(Number(mountId)) || Number(mountId) === sourceId) {
    throw new Error("MOUNT_RACEY_TRIAL_SOURCE_ID_INVALID");
  }
  const [mount] = await collectOfficialConditions([{ id: Number(mountId), url: adapter.url }], {
    async loadSource(id) {
      const source = await store.loadSource(id);
      return source?.resort_id === 11 && source.adapter_key === "mount-racey-html" ? source : null;
    },
    store: store.store,
  });
  console.log(JSON.stringify(mount));
  if (!["saved", "duplicate"].includes(mount.result) || mount.failure) process.exitCode = 1;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch(() => {
    console.error("Kurodake development HP trial stopped. Verify approval, credentials and the exact development source.");
    process.exitCode = 1;
  });
}
