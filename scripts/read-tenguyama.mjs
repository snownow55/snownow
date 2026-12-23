// No Supabase credentials in this step. Use the site's rendered text only.
import { chromium } from "playwright";
import { writeFile } from "node:fs/promises";

const url = "https://tenguyama.ckk.chuo-bus.co.jp/";
const browser = await chromium.launch({ executablePath: process.env.CHROME_BIN || "/usr/bin/google-chrome", timeout: 15000 });
try {
  const page = await browser.newPage({ locale: "ja-JP", serviceWorkers: "block" });
  await page.route("**/*", route => {
    const r = route.request();
    const target = new URL(r.url());
    const ok = r.url() === url || (target.protocol === "https:" && (
      (r.resourceType() === "script" && ["tenguyama.ckk.chuo-bus.co.jp", "ajax.googleapis.com"].includes(target.hostname))
      || (r.resourceType() === "xhr" && target.hostname === "api.openweathermap.org")));
    return ok ? route.continue() : route.abort();
  });
  const response = await page.goto(url, { waitUntil: "domcontentloaded", timeout: 25000 });
  if (!response?.ok() || page.url() !== url) throw Error("Unexpected Tenguyama page");
  await page.waitForFunction(() => document.querySelector("#weather-temp")?.textContent?.trim(), null, { timeout: 10000 }).catch(() => {});
  const panel = page.locator(".p-page-top-info-weather");
  if (page.url() !== url || await panel.count() !== 1) throw Error("Weather panel unavailable");
  const html = await panel.innerHTML();
  await writeFile(process.argv[2], html, {mode:0o600});
} finally {
  await browser.close();
}
