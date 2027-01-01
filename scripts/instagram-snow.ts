/** Shared Business Discovery reader. No persistence or credential logging. */
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { isCurrentOfficial, japanDate, type OfficialCondition } from "../lib/official-conditions.ts";

export const sites = {
  horotachi: { name: "horotachiski_yarubehorokanai", id: 22, sourceId: 16, resort: "ほろたちスキー場", mode: "caption" },
  pippu: { name: "pippuski", id: 28, sourceId: 17, resort: "ぴっぷスキー場", mode: "image" },
} as const;
export type Site = keyof typeof sites;
type Config = { version: string; actor: string; token: string };
type Media = {
  id: string; media_type: string; media_url?: string; caption?: string; timestamp: string;
  permalink: string; children?: { data: Media[]; paging?: { next?: string } };
};
type Reading = Pick<OfficialCondition, "temperature_c" | "new_snow_cm" | "snow_depth_cm" |
  "official_snow_quality" | "snowfall_period"> & { weather: string | null };
type ImageReading = { day: string; temperature_c: number; snow_depth_cm: number; new_snow_cm: number };
export type Candidate = OfficialCondition & { weather: string | null; media_id: string };

export function captionReading(raw: string, day: string): Reading | null {
  const text = raw.normalize("NFKC").replace(/[−﹣]/g, "-").trim();
  // Do not interpret holiday hours (often several dates) as an observation.
  const rows = text.split(/\r?\n/).map(s => s.trim());
  const first = rows.findIndex(r => /^(昨日から|昨夜から|気温|ゲレンデ[\s:：]|雪質|天気)/.test(r));
  if (first < 0 || /明日の(?:予報|雪況)|昨日の(?:様子|雪況)|回顧|振り返り/.test(text)) return null;
  for (const line of rows) {
    if (/(営業時間|通常通り|時から|時まで|休業)/.test(line) && !/(気温|降雪|雪質|天気)/.test(line)) continue;
    for (const m of line.matchAll(/(?:(\d{4})[年/.\-])?(\d{1,2})[月/.-](\d{1,2})(?:日|(?=\D|$))/g)) {
      if (m[1] == null && !m[0].includes("月") && !m[0].includes("/")) continue;
      if ((m[1] ?? day.slice(0,4))+"-"+m[2].padStart(2,"0")+"-"+m[3].padStart(2,"0") !== day) return null;
    }
  }
  function unique(pattern: RegExp) {
    const matches = rows.map(r => r.match(pattern)).filter(m => m !== null);
    return matches.length === 1 ? matches[0] : null;
  }
  const t = unique(/^気温[\s:]*([+-]?\d{1,2}(?:\.\d)?)\s*°C[。!]?$/i);
  const snow = unique(/^(昨日から|昨夜から)の(?:降雪量?|新雪量?)[\s:]*(\d{1,3}(?:\.\d)?)\s*cm[。!]?$/i);
  const quality = unique(/^(?:ゲレンデ|雪質)[\s:]+(パウダースノー|粉雪|圧雪|湿雪|乾雪|ザラメ雪|パウダー)[。!]?$/);
  const weather = unique(/^天気[\s:]+(雪|晴れ?|曇り?|吹雪|雨|小雪)[。!]?$/);
  if (!t && !snow && !quality) return null;
  if ((t && (+t[1] < -60 || +t[1] > 45)) || (snow && +snow[2] > 300)) return null;
  return { temperature_c:t ? +t[1] : null, snow_depth_cm:null, new_snow_cm:snow ? +snow[2] : null,
    snowfall_period:snow?.[1] ?? null, official_snow_quality:quality?.[1] ?? null, weather:weather?.[1] ?? null };
}

async function bounded(response: Response, max: number) {
  if (!response.ok || !response.body) throw Error("request_failed");
  const reader = response.body.getReader();
  const parts: Uint8Array[] = [];
  let size = 0;
  try {
    for (;;) {
      const {done,value} = await reader.read();
      if (done) return Buffer.concat(parts);
      if ((size += value.byteLength) > max) throw Error("oversize");
      parts.push(value);
    }
  } finally { await reader.cancel(); }
}

function ocr(input: Buffer): ImageReading | null {
  const output = execFileSync("python3",[fileURLToPath(new URL("./pippu-ocr.py",import.meta.url))],{
    input,timeout:25000,maxBuffer:4096,stdio:["pipe","pipe","pipe"],
    env:{NODE_ENV:process.env.NODE_ENV,PATH:process.env.PATH,LANG:"C.UTF-8",OMP_THREAD_LIMIT:"1",PYTHONDONTWRITEBYTECODE:"1"},
  });
  const out=output.toString().trim().split("\n");
  for(const line of out.slice(0,-1)) if(line.startsWith("OCR_SAFE "))console.log(line);
  return JSON.parse(out.at(-1)!);
}

export async function retrieve(site: Site, cfg: Config, request = fetch, now = () => new Date(), scan = ocr) {
  const target = sites[site];
  if (!/^v\d+\.\d+$/.test(cfg.version) || !/^\d+$/.test(cfg.actor) || !cfg.token.trim())
    throw Error("configuration");
  if(process.env.MODE==="check" && site==="horotachi"){
    try{
      const dbg = new URL("https://graph.facebook.com/"+cfg.version+"/debug_token");
      dbg.searchParams.set("input_token",cfg.token);
      const r=await request(dbg,{headers:{Authorization:"Bearer "+cfg.token},redirect:"error",signal:AbortSignal.timeout(8000)});
      const {data}=await r.json();
      console.log("TOKEN_INFO",JSON.stringify([r.status,!!data?.is_valid,Number(data?.expires_at),Number(data?.data_access_expires_at),
        ["instagram_basic","instagram_manage_insights","pages_read_engagement"].map(x=>!!data?.scopes?.includes(x))]));
    }catch{console.log("TOKEN_INFO unavailable")}
  }
  const day = japanDate(now());
  const fields = target.mode === "caption" ? "caption" : "media_url,children.limit(20){media_type,media_url}";
  const url = new URL("https://graph.facebook.com/"+cfg.version+"/"+cfg.actor);
  url.searchParams.set("fields","business_discovery.username("+target.name+
    "){username,media.limit(8){id,timestamp,permalink,media_type,"+fields+"}}");
  const response = await request(url,{headers:{Authorization:"Bearer "+cfg.token},
    signal:AbortSignal.timeout(12000),redirect:"error",cache:"no-store"});
  if(!response.ok) throw Error("meta_http_"+response.status);
  const result = JSON.parse((await bounded(response,512*1024)).toString()).business_discovery;
  if (result?.username?.toLowerCase()!==target.name || !Array.isArray(result.media?.data))
    throw Error("unverified_account");
  const posts: Media[] = result.media.data;
  const candidates: Candidate[] = [];
  let downloads = 0;
  for (const post of posts.slice(0,8)) {
    const published = new Date(post.timestamp);
    if (process.env.MODE==="check" && Number.isFinite(+published)){
      const rows=post.caption?.normalize("NFKC").split(/\\n/).filter(l=>/温|降雪|積雪|ゲレンデ|天気|雪質|昨日|月.*日/.test(l)).map(l=>l.replace(/https?:\\S+/g,"").replace(/[^ぁ-んァ-ヶー一-龯°0-9\\s.:+−ーCcm/()-]/g,"_").slice(0,45)).slice(0,10);
      console.log("IG_METRIC",JSON.stringify([published.toISOString(),post.media_type,!!post.media_url,post.children?.data?.length,/^https:\\/\\/www\\.instagram\\.com\\/(?:p|reel)\\/[A-Za-z0-9_-]+\\/?$/.test(post.permalink),japanDate(published)===day?rows:null]));
    }
    if (!/(Z|[+-]\d\d:?\d\d)$/.test(post.timestamp) || !Number.isFinite(+published) ||
        published>now() || japanDate(published)!==day || !/^\d+$/.test(post.id) ||
        !/^https:\/\/www\.instagram\.com\/(?:p|reel)\/[A-Za-z0-9_-]+\/?$/.test(post.permalink)) continue;
    let reading: Reading | null = null;
    if (target.mode==="caption") reading = captionReading(post.caption ?? "",day);
    else {
      if (post.media_type==="CAROUSEL_ALBUM" && (!Array.isArray(post.children?.data) || post.children?.paging?.next))
        throw Error("incomplete_album");
      const images = post.media_type==="CAROUSEL_ALBUM" ? post.children!.data : [post];
      for(const image of images){
        if(image.media_type!=="IMAGE") continue;
        if(!image.media_url || ++downloads>6) throw Error("image_unavailable");
        const cdn = new URL(image.media_url);
        if(cdn.protocol!=="https:" || cdn.port || cdn.username || cdn.password ||
           !/\.(cdninstagram\.com|fbcdn\.net)$/.test(cdn.hostname)) throw Error("unexpected_host");
        // No Authorization header or redirect on signed image requests.
        const data = await request(cdn,{signal:AbortSignal.timeout(10000),redirect:"error",cache:"no-store"});
        if (!/^image\/(jpeg|png|webp)(;|$)/i.test(data.headers.get("content-type") ?? "")) throw Error("unexpected_type");
        const values = scan(await bounded(data,8*1024*1024));
        if (!values || values.day!==day) continue;
        if (reading) throw Error("ambiguous_images");
        reading = {temperature_c:values.temperature_c,new_snow_cm:values.new_snow_cm,snow_depth_cm:values.snow_depth_cm,
          official_snow_quality:null,snowfall_period:null,weather:null};
      }
    }
    if(!reading) continue;
    candidates.push({...reading,media_id:post.id,resort_id:target.id,source_url:post.permalink,status:"success",
      location_kind:"unspecified",location_name:null,observation_date:day,observed_at:null,
      published_at:published.toISOString(),fetched_at:now().toISOString()});
  }
  const latest = candidates.sort((a,b)=>b.published_at!.localeCompare(a.published_at!))[0];
  return latest && isCurrentOfficial(latest,now()) ? latest : null;
}
