import { readFileSync } from "node:fs";
import { chromium } from "playwright";
import { compareSahoroSamples, readSahoroVisibleValues, sahoroOfficialUrl, type SahoroSample } from "../lib/sahoro-browser-preview.ts";

async function main() {
  const history = process.argv.slice(2).map(path => {
    const input = JSON.parse(readFileSync(path, "utf8"));
    return (input.sample ?? input) as SahoroSample;
  });
  const browser = await chromium.launch({ executablePath: process.env.SAHORO_CHROMIUM_EXECUTABLE || undefined });
  try {
    const page = await browser.newPage({ locale: "ja-JP" });
    const response = await page.goto(sahoroOfficialUrl, { waitUntil: "domcontentloaded", timeout: 15_000 });
    if (!response?.ok() || page.url() !== sahoroOfficialUrl) throw new Error("Official page was unavailable or redirected");
    try {
      await page.waitForFunction(() => (
        [...document.querySelectorAll<HTMLElement>(".yukiyamaapi_weather_temp,[class^='yukiyamaapi_weather_snow_accumulation']")]
          .filter(element => element.checkVisibility())
          .filter(element => /\d/.test(element.innerText)).length >= 3
      ), { }, { timeout: 7_000 });
    } catch {
      // An empty official panel remains missing in the preview.
    }
    const visible = await page.evaluate(() => {
      const txt = (e: HTMLElement) => e.innerText.trim();
      const isVisible = (e: HTMLElement) => e.checkVisibility() && e.getClientRects().length > 0;
      const depth = "[class^='yukiyamaapi_weather_snow_accumulation']";
      return {
        temperature: [...document.querySelectorAll<HTMLElement>(".yukiyamaapi_weather_temp")].filter(isVisible).map(txt),
        tables: [...document.querySelectorAll<HTMLTableElement>("table")].filter(e => isVisible(e) && e.querySelector(depth))
          .map(table => ({
            labels: [...(table.rows.item(0)?.cells ?? [])].filter(isVisible).map(txt),
            cells: [...table.querySelectorAll<HTMLTableCellElement>("td")].filter(td => isVisible(td) && td.querySelector(depth))
              .map(td => [...td.querySelectorAll<HTMLElement>(depth)].filter(isVisible).map(txt)),
          })),
      };
    });
    const sample: SahoroSample = { checkedAt: new Date().toISOString(), sourceUrl: sahoroOfficialUrl,
      ...readSahoroVisibleValues(visible.temperature, visible.tables) };
    console.log(JSON.stringify({ sample, eligible: compareSahoroSamples(sample, history) }, null, 2));
  } finally { await browser.close(); }
}

main().catch(error => { console.error(error instanceof Error ? error.message : "Sahoro preview failed"); process.exitCode = 1; });
