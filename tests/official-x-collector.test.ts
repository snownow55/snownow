import { test } from "node:test";
import assert from "node:assert/strict";
import { collectWithX, parseXTimeline, type XClaim, type XReading, type XStore } from "../lib/official-x-collector.ts";
import type { CollectionStore } from "../lib/official-collector.ts";
import { checkOnlyHpStore } from "../scripts/collect-official-x-development.ts";
import { isCurrentXSnowfall } from "../lib/official-x-snowfall.ts";

const now = () => new Date("2026-12-02T08:46:00+09:00");
const source = { resortId:25, hpSourceId:4, hpUrl:"https://www.rinyu.co.jp/kurodake/" };
const claim: XClaim = { user_id:"1234", day:"2026-12-02", slot:"08:45", claimed_at:now().toISOString() };
const post = (changes = {}) => ({
  id:"1234567890123456789", author_id:claim.user_id, created_at:"2026-12-01T22:32:00Z",
  text:"12月2日 7時現在\n昨日からの降雪：10cm", ...changes,
});
const response = (...data: unknown[]) => ({ data,meta:{result_count:data.length,next_token:"unused"} });
const html = (snow="") => '<h2>本日の運行状況</h2><div>2026年12月2日</div><div>07:20更新</div>'
  + '<h3>運行状況</h3><h3>天気情報</h3><div>温度：-9℃</div>'
  + (snow ? `<h3>季節情報</h3><p class="txt">2026/12/2 7時現在<BR>${snow}</p>` : "");

async function run(body: string, output: unknown, options: { enabled?: boolean; refused?: boolean; outage?: boolean; trial?: boolean } = {}) {
  const captured: (XReading | null)[]=[];
  let requests=0;
  const hp: CollectionStore={
    loadSource: async () => ({
      id:4,resort_id:25,resort_name:"大雪山黒岳スキー場",source_url:source.hpUrl,adapter_key:"kurodake-html",
      enabled:options.enabled??true,access_permission:"allowed",publication_permission:"allowed",
    }),
    store: async () => "saved",
  };
  const x: XStore={
    claim: async () => options.refused ? null : claim,
    finish: async (_, __, value) => {captured.push(value);},
  };
  const result = await collectWithX(source,options.trial ? checkOnlyHpStore(hp) : hp,x,{
    hpRequest: async (url, init) => {
      assert.equal(url,source.hpUrl);
      assert.equal(new Headers(init?.headers).has("Authorization"),false);
      return new Response(body,{headers:{"content-type":"text/html"}});
    },
    xRequest: async (address, init) => {
      requests++;
      const url = new URL(String(address));
      assert.equal(url.origin,"https://api.x.com");
      assert.equal(url.pathname,"/2/users/1234/tweets");
      assert.equal(url.searchParams.get("max_results"),"5");
      assert.equal(url.searchParams.get("start_time"),"2026-12-01T15:00:00.000Z");
      assert.equal(url.searchParams.has("pagination_token"),false);
      assert.match(url.searchParams.get("post.fields") ?? "", /author_id/);
      assert.equal(init?.redirect,"error");
      assert.equal(new Headers(init?.headers).get("Authorization"),"Bearer fake-token");
      return options.outage ? new Response(null,{status:429}) : Response.json(output);
    },
    now,bearer:"fake-token",
  });
  return {result,requests,captured};
}

test("HP supplies priority including an explicit zero and never receives the X token", async () => {
  const zero=await run(html("昨日からの降雪：0cm"),response(post()));
  assert.equal(zero.requests,0);
  assert.equal(zero.result.x,"not_needed_or_hp_unconfirmed");
  assert.equal((await run(html(),response(post()),{enabled:false})).requests,0);
  assert.equal((await run(html(),response(post()),{refused:true})).requests,0);
});

test("a missing HP field uses one bounded X request and saves only the normalized provenance", async () => {
  const out=await run(html(),response(post()));
  assert.equal(out.requests,1);
  assert.equal(out.result.x,"saved");
  assert.deepEqual(out.captured,[{post_id:"1234567890123456789",published_at:"2026-12-01T22:32:00.000Z",value_cm:10,field:"new_snow_cm",period:"昨日から"}]);
});

test("a corrected bulletin supersedes the old post, including a withdrawal", () => {
  const correction = post({id:"1234567890123456790",created_at:"2026-12-01T23:05:00Z",text:"12月2日 訂正\n昨日からの降雪：3cm"});
  assert.equal(parseXTimeline(response(post(),correction),claim,now())?.value_cm,3);
  assert.equal(parseXTimeline(response(post(),{...correction,text:"12月2日 訂正\n昨日からの降雪：未発表"}),claim,now()),null);
  assert.equal(parseXTimeline(response(post()),{...claim,previous_at:correction.created_at},now()),null);
  assert.equal(parseXTimeline(response(post()),{...claim,revoked_through:post().created_at},now()),null);
});

test("removed, stale, future, mismatched and ambiguous values are never mixed into the HP reading", async () => {
  assert.equal(parseXTimeline(response(),claim,now()),null);
  assert.equal(parseXTimeline(response(post({text:"昨日からの降雪：10cm"})),claim,now()),null);
  assert.equal(parseXTimeline(response(post({text:"12月1日\n昨日からの降雪：10cm"})),claim,now()),null);
  assert.equal(parseXTimeline(response(post({created_at:"2026-12-02T00:00:00Z"})),claim,now()),null);
  assert.equal(parseXTimeline(response(post({withheld:{scope:"tweet"}})),claim,now()),null);
  assert.throws(() => parseXTimeline(response(post({author_id:undefined})),claim,now()),/INVALID_X_POST/);
  assert.throws(() => parseXTimeline(response(post({author_id:"999"})),claim,now()),/INVALID_X_POST/);
  assert.throws(() => parseXTimeline(response(...Array(6).fill(post())),claim,now()),/INVALID_X_RESPONSE/);
  const outage=await run(html(),response(),{outage:true});
  assert.equal(outage.requests,1);
  assert.equal(outage.result.x,"request_failed");
  assert.deepEqual(outage.captured,[null]);
});

test("public X snowfall expires independently of the official HP row", () => {
  const row = {
    resort_id:25,value_cm:10,period:"昨日から" as const,information_date:claim.day,
    published_at:post().created_at,fetched_at:"2026-12-01T23:45:00Z",expires_at:"2026-12-02T01:45:00Z",
    source_url:"https://x.com/rinyu_kurodake/status/1234567890123456789",
  };
  assert.equal(isCurrentXSnowfall(row,now()),true);
  assert.equal(isCurrentXSnowfall(row,new Date(row.expires_at)),false);
});

test("the development trial rechecks HP without storing or supplementing missing HP data", async () => {
  const success = await run(html(), response(post()), { trial: true });
  assert.equal(success.requests, 1);
  assert.equal(success.result.hp.result, "duplicate");
  const zero = await run(html("昨日からの降雪：0cm"), response(post()), { trial: true });
  assert.equal(zero.requests, 0);
  const missing = await run("<h2>掲示なし</h2>", response(post()), { trial: true });
  assert.equal(missing.requests, 0);
  assert.equal(missing.result.hp.result, "database_error");
});
