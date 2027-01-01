import {pathToFileURL} from "node:url";
import {createClient} from "@supabase/supabase-js";
import {createCollectionStore, type CollectionStore} from "../lib/official-collector.ts";
import {isCurrentOfficial,japanDate,mayFetchOfficialSource,mayPublishOfficialSource} from "../lib/official-conditions.ts";
import {retrieve,sites,type Candidate,type Site} from "./instagram-snow.ts";
import {schedule} from "../infra/official-hp-scheduler/schedule.mjs";

export async function publish(site: Site, store: CollectionStore, read:()=>Promise<Candidate|null>, now=()=>new Date()) {
  const target=sites[site];
  const profile="https://www.instagram.com/"+target.name+"/";
  const source=await store.loadSource(target.sourceId);
  if(!source || source.id!==target.sourceId || source.resort_id!==target.id || source.resort_name!==target.resort ||
    source.source_url!==profile || source.adapter_key!==site+"-instagram" ||
    !mayFetchOfficialSource(source) || !mayPublishOfficialSource(source)) throw Error("source_not_approved");
  const row=await read();
  if(!row || row.resort_id!==target.id || !isCurrentOfficial(row,now())) return "withheld";
  // The existing RPC restricts article-level references to RSS adapters.
  // Attribute to the approved account. Never store media URLs, images or captions.
  const result=await store.store(source,{
    source_id:source.id,resort_id:target.id,source_url:profile,status:"success",failure_code:null,
    location_kind:"unspecified",location_name:"観測地点未発表",
    observation_date:row.observation_date!,observed_at:null,published_at:row.published_at,fetched_at:row.fetched_at!,
    temperature_c:row.temperature_c,snow_depth_cm:row.snow_depth_cm,new_snow_cm:row.new_snow_cm,
    snowfall_period:row.snowfall_period,official_snow_quality:row.official_snow_quality,
  });
  if(result!=="saved" && result!=="duplicate") throw Error("not_saved");
  return result;
}

async function run() {
  const env=process.env;
  const cfg={version:env.META_GRAPH_VERSION??"",actor:env.META_IG_USER_ID??"",token:env.META_USER_ACCESS_TOKEN??""};
  if(env.MODE==="config") {
    console.log("Meta settings present", {version:!!cfg.version,actor:!!cfg.actor,token:!!cfg.token});
    return;
  }
  const facility=env.FACILITY;
  if(facility!=="ig-pippu" && facility!=="ig-horotachi") throw Error("invalid_facility");
  const site=facility==="ig-pippu" ? "pippu" : "horotachi";
  const read=()=>retrieve(site,cfg);
  if(env.MODE==="check" && !env.SLOT){
    console.log("READ_ONLY",site,await read() ?? "withheld");
    return;
  }
  const url="https://rtgqyctqjfoercdymssd.supabase.co";
  if(env.MODE!=="publish" || env.OFFICIAL_SUPABASE_URL?.replace(/\/$/,"")!==url || !env.OFFICIAL_SUPABASE_SERVICE_KEY)
    throw Error("invalid_target");
  if(env.SLOT){
    const day=japanDate(new Date());
    const time=env.SLOT.split("/")[2];
    const lag=Date.now()-Date.parse(day+"T"+time+":00+09:00");
    if(env.SLOT!==day+"/"+facility+"/"+time || !schedule.find(s=>s.facility===facility)?.times.includes(time) ||
      !(lag>=0 && lag<20*60000)) throw Error("invalid_slot");
  }
  const db=createClient(url,env.OFFICIAL_SUPABASE_SERVICE_KEY,{auth:{persistSession:false,autoRefreshToken:false}});
  console.log("RESULT",await publish(site,createCollectionStore(db),read));
}

if(process.argv[1] && import.meta.url===pathToFileURL(process.argv[1]).href) {
  run().catch(error=>{
    const msg=error instanceof Error ? error.message : "";
    console.error(/^(configuration|meta_http_\d{3}|unverified_account|incomplete_album|image_unavailable|unexpected_host|unexpected_type|ambiguous_images|source_not_approved|invalid_target|invalid_slot|not_saved)$/.test(msg) ? msg : "collection_error");
    process.exitCode=1;
  });
}
