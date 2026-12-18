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
  if(slot && (slot!==day+"/hinata/"+time || !schedule.find(s=>s.facility==="hinata")?.times.includes(time) ||
      !(delay>=0 && delay<20*60000)))throw Error("Invalid slot");
  const {data,error}=await db.from("official_morning_conditions").select("status,observation_date,source_url").eq("resort_id",36).maybeSingle();
  if(error||data?.source_url!=="https://x.com/hinata_ski")throw Error("Unverified source");
  console.log("PROD_X_CONFIGURED",Boolean(env.X_API_BEARER_TOKEN));
  if(data.status==="success" && data.observation_date===day)return "duplicate";
  if(!slot || !env.X_API_BEARER_TOKEN)throw Error("Missing schedule or X credential");
  return collectHinata(createCollectionStore(db),9,"1171703824903364608",env.X_API_BEARER_TOKEN,
    async current=>current===day,fetch,()=>new Date());
}
run().then(result=>{
  if(!["duplicate","saved","withheld"].includes(result))throw Error("Unexpected result");
  console.log("RESULT",result);
}).catch(()=>{console.error("Hinata check stopped. Verify the slot, source permissions, X credentials and credit balance.");process.exitCode=1});
