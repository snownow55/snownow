const assert = require("node:assert/strict");
const { randomUUID } = require("node:crypto");
const { chromium, expect } = require("@playwright/test");

const preview = "https://snownow-git-feat-my-page-and-likes-snownow2.vercel.app";
const development = "https://viidjrhaoxcvunbfdbni.supabase.co";

async function main() {
  const browser = await chromium.launch({ executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH });
  const marker = `DEV匿名投稿確認 ${randomUUID()}`;
  const create = process.env.DEV_WEB_TEST_POST === "true";
  const protection = process.env.DEV_WEB_VERCEL_BYPASS ? {
    "x-vercel-protection-bypass": process.env.DEV_WEB_VERCEL_BYPASS,
  } : {};
  try {
    const context = await browser.newContext({ locale: "ja-JP", serviceWorkers: "block" });
    const page = await context.newPage();
    let previewLoginRequired = false;
    let postPayload;
    let sessionHeaders;
    let authReady;
    async function findReports() {
      const endpoint = new URL("/rest/v1/snow_posts", development);
      endpoint.searchParams.set("select", "id,resort,comment");
      endpoint.searchParams.set("comment", "eq." + marker);
      const response = await context.request.get(endpoint.href, { headers: sessionHeaders, timeout: 8000 });
      assert.equal(response.ok(), true, "Could not read the development public post view");
      const rows = await response.json();
      assert.ok(Array.isArray(rows), "Unexpected development post view response");
      return rows;
    }
    await context.route("**/*", async route => {
      const request = route.request();
      const url = new URL(request.url());
      if (url.origin === preview) {
        if (url.pathname === "/api/posts" && request.method() === "POST") {
          const body = request.postDataJSON();
          if (create && body.comment === marker) await authReady?.catch(() => {});
          if (!create || postPayload || !sessionHeaders || body.comment !== marker) {
            return route.fulfill({ status: 503, json: {} });
          }
          postPayload = body;
        }
        return route.continue({ headers: { ...request.headers(), ...protection } });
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
    if (create) await page.getByLabel("現地コメント").fill(marker);
    const signup = page.waitForResponse(res => res.request().method() === "POST" &&
      new URL(res.url()).origin === development &&
      new URL(res.url()).pathname === "/auth/v1/signup", { timeout: 12000 });
    const store = create ? page.waitForResponse(res => res.url() === preview + "/api/posts" &&
      res.request().method() === "POST", { timeout: 20000 }) : undefined;
    store?.catch(() => {});
    const observed = signup.then(async response => {
      assert.equal(response.status(), 200, "Development anonymous sign-in did not succeed");
      const body = response.request().postDataJSON();
      assert.ok(body.gotrue_meta_security?.captcha_token, "No hCaptcha token was sent to development Auth");
      const payload = await response.json();
      assert.equal(payload.user?.is_anonymous, true, "Expected an anonymous user session");
      assert.ok(payload.access_token, "Development anonymous Auth did not return a session");
      const jwt = JSON.parse(Buffer.from(payload.access_token.split(".")[1], "base64url").toString());
      assert.equal(jwt.iss, development + "/auth/v1", "Anonymous session is not for snownow-dev");
      const key = response.request().headers().apikey;
      assert.ok(key, "Development public key unavailable");
      sessionHeaders = { apikey: key, authorization: "Bearer " + payload.access_token };
      console.log("PASS: development Auth accepted a real hCaptcha token and created an anonymous session");
    });
    observed.catch(() => {});
    authReady = observed;
    try {
      await button.click({ timeout: 10000 });
      await observed;
      if (!create) return;
      assert.equal((await store).status(), 201, "The anonymous post was not accepted");
      const [row] = await findReports();
      assert.equal(row?.comment, marker, "Saved development post content did not match");
      assert.equal(row?.resort, postPayload.resort, "Saved resort did not match");
      const detailsLink = page.getByRole("link", { name: "投稿先のスキー場を見る" });
      await expect(page.getByRole("heading", { name: "匿名で投稿しました。" })).toBeVisible();
      await expect(page.getByRole("link", { name: "無料でアカウント登録" })).toBeVisible();
      await detailsLink.click();
      await expect(page.getByText(marker, { exact: false })).toBeVisible({ timeout: 10000 });
      console.log("PASS: report saved and shown in resort details without requiring registration");
      await page.goto(preview + "/?tab=live", { waitUntil: "domcontentloaded" });
      await expect(page.getByText(marker, { exact: false })).toBeVisible({ timeout: 12000 });
      console.log("PASS: report shown in the development live list");

      const endpoint = preview + "/api/posts";
      const headers = { ...protection, origin: preview, "content-type": "application/json" };
      const limited = await context.request.post(endpoint, { headers, data: postPayload, timeout: 10000 });
      assert.equal(limited.status(), 429, "A repeat submission was not rate-limited");
      const invalid = await context.request.post(endpoint, {
        headers, data: { ...postPayload, snow_type: "invalid-test-value" }, timeout: 10000,
      });
      assert.equal(invalid.status(), 400, "An invalid submission was not rejected");
      console.log("PASS: consecutive and invalid submissions rejected");
    } finally {
      if (create && postPayload && sessionHeaders) {
        for (const row of await findReports()) {
          const response = await context.request.post(development + "/rest/v1/rpc/delete_snow_post", {
            headers: sessionHeaders, data: { post_id: row.id }, timeout: 10000,
          });
          assert.equal(response.ok(), true, "Test post deletion failed");
          assert.equal(await response.json(), true, "Test post deletion was not confirmed by the development RPC");
        }
        assert.equal((await findReports()).length, 0, "Test post remains in the development public view");
        console.log("Verified: development test report absent after cleanup");
      }
    }
  } finally {
    await browser.close();
  }
}

main().catch(error => {
  console.error(error.name === "AssertionError" ? error.message : error.message.split("\n")[0]);
  process.exitCode = 1;
});
