import { createClient } from "@supabase/supabase-js";
import { createCollectionStore } from "../lib/official-collector.ts";
import { japanDate } from "../lib/official-conditions.ts";
import { collectHinata } from "./hinata-x.ts";
import { schedule } from "../infra/official-hp-scheduler/schedule.mjs";

async function run() {
  const env=process.env;
  const day=japanDate(new Date());
  const url="https://rtgqyctqjfoercdymssd.supabase.co";
  if(env.OFFICIAL_SUPABASE_URL?.replace(/\/$/,"")!==url || !env.OFFICIAL_SUPABASE_SERVICE_KEY)throw Error("Project unavailable");
  const db=createClient(url,env.OFFICIAL_SUPABASE_SERVICE_KEY,{auth:{persistSession:false,autoRefreshToken:false}});
  const slot=env.SLOT;
  const time=slot?.split("/")[2]??"";
  const delay=Date.now()-Date.parse(day+"T"+time+":00+09:00");
  const once = day==="2027-01-01" && slot===day+"/hinata/diagnose";
  if(slot && !once && (slot!==day+"/hinata/"+time || !schedule.find(s=>s.facility==="hinata")?.times.includes(time) ||
      !(delay>=0 && delay<20*60000)))throw Error("Invalid slot");
  console.log("PROD_X_CONFIGURED",Boolean(env.X_API_BEARER_TOKEN));
  const response=await fetch("https://snowviking.jp/api/operations/hinata", {
    redirect:"error",cache:"no-store",signal:AbortSignal.timeout(10000)
  });
  const state=response.ok ? await response.json() : null;
  if(state?.day!==day || typeof state.published!=="boolean")throw Error("Unverified source");
  if(state.published)return "duplicate";
  if(!slot || !env.X_API_BEARER_TOKEN)throw Error("Missing schedule or X credential");
  return collectHinata(createCollectionStore(db),9,"1171703824903364608",env.X_API_BEARER_TOKEN,
    async current=>current===day,fetch,()=>new Date());
}
run().then(result=>{
  if(!["duplicate","saved","withheld"].includes(result))throw Error("Unexpected result");
  console.log("RESULT",result);
}).catch(()=>{console.error("Hinata check stopped. Verify the slot, source permissions, X credentials and credit balance.");process.exitCode=1});
