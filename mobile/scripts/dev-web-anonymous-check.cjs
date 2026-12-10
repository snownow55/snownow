const assert = require("node:assert/strict");
const { chromium } = require("@playwright/test");

const preview = "https://snownow-git-feat-my-page-and-likes-snownow2.vercel.app";
const development = "https://viidjrhaoxcvunbfdbni.supabase.co";

async function main() {
  const browser = await chromium.launch({ executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH });
  try {
    const context = await browser.newContext({ locale: "ja-JP", serviceWorkers: "block" });
    const page = await context.newPage();
    let previewLoginRequired = false;
    await context.route("**/*", async route => {
      const request = route.request();
      const url = new URL(request.url());
      if (url.origin === preview) {
        // Check anonymous Auth without saving a sample report.
        if (url.pathname === "/api/posts" && request.method() === "POST") {
          return route.fulfill({ status: 503, json: {} });
        }
        const credential = process.env.DEV_WEB_VERCEL_BYPASS;
        if (credential) return route.continue({
          headers: { ...request.headers(), "x-vercel-protection-bypass": credential },
        });
        return route.continue();
      }
      if (url.origin === development || (url.protocol === "https:" && url.hostname.endsWith(".hcaptcha.com"))) {
        return route.continue();
      }
      if (url.hostname === "vercel.com" && url.pathname.startsWith("/login")) previewLoginRequired = true;
      return route.abort();
    });
    try {
      await page.goto(`${preview}/post`, { waitUntil: "domcontentloaded" });
    } catch (error) {
      if (previewLoginRequired) throw new Error("Development Preview requires Vercel authentication");
      throw error;
    }
    if (new URL(page.url()).origin !== preview) throw new Error("Development Preview access is required");
    const button = page.getByRole("button", { name: "投稿する", exact: true });
    await button.waitFor({ state: "visible", timeout: 12000 });
    const checkbox = page.frameLocator('iframe[title*="hCaptcha"]').first()
      .locator('[role="checkbox"]').first();
    await checkbox.waitFor({ state: "visible", timeout: 12000 });
    await checkbox.click({ timeout: 5000 });
    try {
      await button.click({ timeout: 12000, trial: true });
    } catch {
      throw new Error("hCaptcha did not return a token automatically; visible human challenge may be required");
    }
    const [signup] = await Promise.all([
      page.waitForResponse(res => res.request().method() === "POST" &&
        new URL(res.url()).origin === development &&
        new URL(res.url()).pathname === "/auth/v1/signup", { timeout: 10000 }),
      button.click({ timeout: 10000 }),
    ]);
    assert.equal(signup.status(), 200, "Development anonymous sign-in did not succeed");
    const payload = await signup.json();
    assert.equal(payload.user?.is_anonymous, true, "Expected an anonymous user session");
    console.log("PASS: live development Web received an anonymous Auth session after hCaptcha; report delivery was blocked");
  } finally {
    await browser.close();
  }
}

main().catch(error => {
  console.error(error.name === "AssertionError" ? error.message : error.message.split("\n")[0]);
  process.exitCode = 1;
});
