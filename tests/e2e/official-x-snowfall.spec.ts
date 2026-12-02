import { test, expect } from "@playwright/test";
import { readFileSync } from "node:fs";
test.skip(process.env.NEXT_PUBLIC_OFFICIAL_X_ENABLED !== "true", "Requires the optional development X view flag");

const master=JSON.parse(readFileSync("data/resort-master.json","utf8"));
master.resorts=master.resorts.map((r:object,i:number)=>({...r,id:i+1,is_active:true}));
const target=master.resorts.find((r:{name:string})=>r.name==="大雪山黒岳スキー場");
const k=master.resorts.find((r:{name:string})=>r.name==="札幌国際スキー場");
test("X adds its own provenance on list and detail, and never replaces Kokusai HP zero", async ({page})=>{
  await page.clock.setFixedTime(new Date("2026-12-01T23:46:00Z"));
  const link="https://x.com/rinyu_kurodake/status/1234";
  await page.route("**/*", async route=>{
    const url=new URL(route.request().url());
    if (!["localhost","127.0.0.1"].includes(url.hostname) || !["GET","HEAD"].includes(route.request().method())) return route.abort();
    if (url.pathname==="/rest/v1/regions" || url.pathname==="/rest/v1/resorts") return route.fulfill({json:master[url.pathname.endsWith("regions")?"regions":"resorts"]});
    if (url.pathname==="/rest/v1/official_morning_conditions") return route.fulfill({json:[
      {resort_id:target.id,status:"success",observation_date:"2026-12-02",observed_at:null,published_at:"2026-12-01T22:20:00Z",fetched_at:"2026-12-01T23:45:00Z",location_kind:"unspecified",location_name:"観測地点未発表",source_url:"https://www.rinyu.co.jp/kurodake/",snowfall_period:null,new_snow_cm:null,snow_depth_cm:null,temperature_c:-9,official_snow_quality:null},
      {resort_id:k.id,status:"success",observation_date:"2026-12-02",observed_at:null,published_at:null,fetched_at:"2026-12-01T23:45:00Z",location_kind:"unspecified",location_name:"観測地点未発表",source_url:"https://www.sapporo-kokusai.jp/",snowfall_period:"昨晩から",new_snow_cm:0,snow_depth_cm:null,temperature_c:null,official_snow_quality:null},
    ]});
    if (url.pathname==="/rest/v1/official_x_snowfall") return route.fulfill({json:[target.id,k.id].map(resort_id=>({
      resort_id,value_cm:10,period:"昨日から",information_date:"2026-12-02",published_at:"2026-12-01T22:32:00Z",
      fetched_at:"2026-12-01T23:45:00Z",expires_at:"2026-12-02T01:45:00Z",source_url:link,
    }))});
    return route.continue();
  });
  await page.goto("/");
  const card=page.getByRole("article",{name:target.name,exact:true});
  await expect(card.getByRole("definition")).toHaveText(["新雪 +10cm","—","-9℃"]);
  await expect(card.getByRole("link",{name:"公式Xの元投稿"})).toHaveAttribute("href",link);
  await expect(card.locator("time[datetime='2026-12-01T22:32:00Z']")).toBeVisible();
  await expect(card.locator("time[datetime='2026-12-01T22:20:00Z']")).toBeVisible();
  const kokusai=page.getByRole("article",{name:k.name,exact:true});
  await expect(kokusai.getByText("新雪 +0cm",{exact:true})).toBeVisible();
  await expect(kokusai.getByRole("link",{name:"公式Xの元投稿"})).toHaveCount(0);
  await card.getByRole("link",{name:"今のゲレンデコンディションを見る"}).click();
  const detail=page.getByRole("region",{name:"朝のコンディション（公式情報）",exact:true});
  await expect(detail.getByRole("definition")).toHaveText(["新雪 +10cm","—","-9℃"]);
  await expect(detail.getByRole("link",{name:"公式Xの元投稿"})).toHaveAttribute("href",link);
});
