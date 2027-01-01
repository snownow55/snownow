import {test} from "node:test";
import assert from "node:assert/strict";
import {retrieve,captionReading} from "../scripts/instagram-snow.ts";
import {publish} from "../scripts/collect-instagram.ts";
import type {CollectionStore} from "../lib/official-collector.ts";

const cfg={actor:"1234",version:"v24.0",token:"fixture"};
const now=()=>new Date("2027-01-01T00:00:00Z");
const image={media_type:"IMAGE",media_url:"https://example.cdninstagram.com/report.jpg"};
const post={...image,id:"100",timestamp:"2026-12-31T23:05:00+0000",permalink:"https://www.instagram.com/p/test/"};
const current={day:"2027-01-01",temperature_c:-5,snow_depth_cm:50,new_snow_cm:5};
const caption="昨日からの降雪量 10cm\n天気 雪\nゲレンデ パウダースノー\n気温 −10℃";
function mock(rows:unknown[],username="pippuski",body:Uint8Array=new Uint8Array()):typeof fetch {
  return async (input,init)=>{
    const url=new URL(String(input));
    assert.equal(init?.redirect,"error");
    if(url.hostname==="graph.facebook.com"){
      assert.ok(url.searchParams.get("fields")?.includes(username));
      assert.equal(new Headers(init.headers).get("authorization"),"Bearer fixture");
      return Response.json({business_discovery:{username,media:{data:rows}}});
    }
    assert.equal(new Headers(init?.headers).has("authorization"),false);
    assert.equal(url.hostname,"example.cdninstagram.com");
    return new Response(Buffer.from(body),{headers:{"content-type":"image/jpeg"}});
  };
}
test("text: keep previous-day interval distinct from 24h, tolerate holiday hours",()=>{
  assert.deepEqual(captionReading("12月31日 通常通り\n1月1日 10時から15時\n"+caption,current.day),
    {weather:"雪",temperature_c:-10,snowfall_period:"昨日から",new_snow_cm:10,official_snow_quality:"パウダースノー",snow_depth_cm:null});
  assert.equal(captionReading("12月31日の雪況\n"+caption,current.day),null);
  assert.equal(captionReading("気温 −5℃",current.day)?.new_snow_cm,null);
});
test("horotachi caption uses parent timestamp; no image request",async()=>{
  const row=await retrieve("horotachi",cfg,mock([{...post,caption}],"horotachiski_yarubehorokanai"),now);
  assert.equal(row?.new_snow_cm,10);
  assert.equal(row?.observed_at,null);
  assert.equal(row?.published_at,"2026-12-31T23:05:00.000Z");
});
test("album skips videos and previous reports, preserves zero",async()=>{
  const album={...post,media_type:"CAROUSEL_ALBUM",children:{data:[{media_type:"VIDEO"},image,image]}};
  let i=0;
  const result=await retrieve("pippu",cfg,mock([album]),now,()=>i++===0?{...current,day:"2026-12-31"}:{...current,new_snow_cm:0});
  assert.equal(result?.new_snow_cm,0);
  assert.equal(i,2);
  await assert.rejects(retrieve("pippu",cfg,mock([album]),now,()=>current),/ambiguous_images/);
});
test("wrong day, future, previous year and mismatched image rejected",async()=>{
  for(const timestamp of ["2026-12-31T14:59:59Z","2027-01-01T01:00:00Z","2026-01-01T00:00:00Z"]){
    assert.equal(await retrieve("pippu",cfg,mock([{...post,timestamp}]),now,()=>assert.fail()),null);
  }
  assert.equal(await retrieve("pippu",cfg,mock([post]),now,()=>({...current,day:"2026-12-31"})),null);
});
test("untrusted CDN and unavailable album blocked",async()=>{
  await assert.rejects(retrieve("pippu",cfg,mock([{...post,media_url:"https://example.org"}]),now),/unexpected_host/);
  await assert.rejects(retrieve("pippu",cfg,mock([{...post,media_type:"CAROUSEL_ALBUM"}]),now),/incomplete_album/);
});
test("permission gate before reading; current approved profile only, no stale write",async()=>{
  const source={id:17,resort_id:28,resort_name:"ぴっぷスキー場",source_url:"https://www.instagram.com/pippuski/",
    enabled:true,adapter_key:"pippu-instagram",access_permission:"allowed",publication_permission:"allowed"} as const;
  let saves=0;
  const store:CollectionStore={loadSource:async()=>source,store:async(_,row)=>{
    saves++;assert.equal(row.source_url,source.source_url);assert.equal(row.temperature_c,-5);
    assert.equal(row.reference_url,undefined);return "saved";
  }};
  const read=()=>retrieve("pippu",cfg,mock([post]),now,()=>current);
  await assert.rejects(publish("pippu",{...store,loadSource:async()=>({...source,publication_permission:"unconfirmed"})},
      async()=>assert.fail(),now),/source_not_approved/);
  assert.equal(await publish("pippu",store,read,()=>new Date("2027-01-01T15:00:00Z")),"withheld");
  assert.equal(await publish("pippu",store,read,now),"saved");
  assert.equal(saves,1);
});
