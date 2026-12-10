const assert = require("node:assert/strict");
const { chromium, expect } = require("@playwright/test");

const site = "https://snowviking.jp";
const db = "https://rtgqyctqjfoercdymssd.supabase.co";
const rpc = "/rest/v1/rpc/";
const readOnly = new Set(["my_snow_season", "my_snow_posts", "snow_post_reactions",
  "snow_post_authors", "snow_post_author_details", "my_snow_follow_counts",
  "my_snow_follow_state", "my_snow_following", "my_snow_followers"]);
const writeURL = db + rpc + "set_snow_post_like";
const readURL = db + rpc + "snow_post_reactions";

async function main() {
  const { IOS_TEST_EMAIL: email, IOS_TEST_PASSWORD: password } = process.env;
  if (!email || !password) throw new Error("Production test account unavailable");
  const browser = await chromium.launch();
  let stage = "browser setup";
  let target, headers, readHeaders, allowed, dirty = false;
  const eligible = new Map();
  try {
    const context = await browser.newContext({ locale: "ja-JP", serviceWorkers: "block" });
    await context.route("**/*", async route => {
      const request = route.request();
      const url = new URL(request.url());
      if (![site, db].includes(url.origin)) return route.abort();
      if (url.origin === db && url.pathname === "/rest/v1/snow_posts" && request.method() === "GET") {
        const observed = await request.allHeaders();
        if (observed.authorization && observed.apikey) readHeaders = {
          authorization: observed.authorization, apikey: observed.apikey, "content-type": "application/json",
        };
      }
      if (["GET", "HEAD", "OPTIONS"].includes(request.method())) return route.continue();
      if (request.method() !== "POST" || url.origin !== db) return route.abort();
      if (url.pathname === "/auth/v1/token" && url.searchParams.get("grant_type") === "password") {
        return route.continue();
      }
      if (url.pathname.startsWith(rpc) && readOnly.has(url.pathname.slice(rpc.length))) return route.continue();
      if (request.url() !== writeURL || typeof allowed !== "boolean") return route.abort();
      const data = request.postDataJSON();
      if (data.p_liked !== allowed || !Number.isSafeInteger(data.p_post)) return route.abort();
      if (!target) {
        const row = eligible.get(data.p_post);
        if (!row || row.liked !== false || row.can_like !== true) return route.abort();
        target = row;
        const incoming = await request.allHeaders();
        headers = { authorization: incoming.authorization, apikey: incoming.apikey, "content-type": "application/json" };
      }
      if (data.p_post !== target.post_id || !headers?.authorization || !headers?.apikey) return route.abort();
      dirty = true;
      allowed = undefined;
      return route.continue();
    });
    const page = await context.newPage();
    page.on("response", async response => {
      if (response.url() !== readURL || !response.ok()) return;
      try {
        for (const row of await response.json()) eligible.set(row.post_id, row);
      } catch {}
    });
    stage = "login and My Page";
    await page.goto(site + "/login?next=%2Fme", { waitUntil: "domcontentloaded" });
    await page.getByLabel("メールアドレス").fill(email);
    await page.getByLabel("パスワード", { exact: true }).fill(password);
    await page.getByRole("button", { name: "ログイン", exact: true }).click();
    await expect(page.getByRole("heading", { name: "自分の投稿履歴" })).toBeVisible({ timeout: 12000 });
    console.log("PASS: signed in and My Page rendered");

    stage = "own posting history";
    const history = page.locator("section").filter({ has: page.getByRole("heading", { name: "自分の投稿履歴" }) });
    const populated = history.locator("article").first();
    await expect(populated.or(history.getByText("まだ投稿がありません", { exact: true }))).toBeVisible({ timeout: 10000 });
    console.log("PASS: own posting history loaded; " + (await populated.isVisible() ? "existing entries rendered" : "account has no entries"));

    stage = "eligible public report";
    await page.goto(site + "/?tab=live", { waitUntil: "domcontentloaded" });
    const button = page.getByRole("button", { name: /^いいね \([0-9,]+\)$/ }).first();
    try {
      await expect(button).toBeEnabled({ timeout: 13000 });
    } catch {
      stage = "read-only discovery of eligible current-day reports";
      assert.ok(readHeaders);
      const now = Date.now(), day = 86400000, offset = 9 * 3600000;
      const jstMidnight = Math.floor((now + offset) / day) * day - offset;
      const url = new URL(db + "/rest/v1/snow_posts");
      url.searchParams.set("select", "id,resort");
      url.searchParams.append("created_at", "gte." + new Date(jstMidnight).toISOString());
      url.searchParams.append("created_at", "lte." + new Date(now).toISOString());
      url.searchParams.set("order", "created_at.desc");
      url.searchParams.set("limit", "100");
      const reportsResponse = await context.request.get(url.href, { headers: readHeaders, timeout: 12000 });
      assert.equal(reportsResponse.ok(), true);
      const visible = await reportsResponse.json();
      console.log("Read-only cross-check: visible current-day reports found=" + visible.length);
      if (!visible.length) {
        console.log("SKIP: no public report eligible today; no new report created or like changed");
        return;
      }
      const reactions = await context.request.post(readURL, {
        headers: readHeaders, data: { p_ids: visible.map(row => row.id) }, timeout: 12000,
      });
      assert.equal(reactions.ok(), true);
      const reactionRows = await reactions.json();
      for (const row of reactionRows) eligible.set(row.post_id, row);
      const candidates = reactionRows.filter(row => row.can_like === true && row.liked === false);
      console.log("Read-only cross-check: eligible unliked reports found=" + candidates.length);
      if (!candidates.length) {
        console.log("SKIP: no eligible unliked report today; no like changed");
        return;
      }
      const resort = visible.find(row => row.id === candidates[0].post_id)?.resort;
      assert.equal(typeof resort, "string");
      await page.goto(site + "/resort/" + encodeURIComponent(resort), { waitUntil: "domcontentloaded" });
      await expect(button).toBeEnabled({ timeout: 10000 });
    }
    const card = button.locator("xpath=ancestor::article[1]");
    const initial = Number((await button.getAttribute("aria-label")).match(/\(([0-9,]+)\)/)[1].replaceAll(",", ""));
    async function change(control, value) {
      allowed = value;
      const responsePromise = page.waitForResponse(response => response.url() === writeURL, { timeout: 10000 });
      responsePromise.catch(() => {});
      await control.click();
      const response = await responsePromise;
      assert.equal(response.ok(), true);
      const [row] = await response.json();
      assert.equal(row.post_id, target.post_id);
      assert.equal(row.liked, value);
      return row.like_count;
    }
    try {
      stage = "adding like and count";
      const incremented = await change(button, true);
      assert.equal(incremented, initial + 1);
      const remove = card.getByRole("button", { name: new RegExp("^いいねを取り消す \\(" + (initial + 1).toLocaleString("ja-JP") + "\\)$") });
      await expect(remove).toBeVisible({ timeout: 7000 });
      console.log("PASS: like saved and UI count increased by one");

      stage = "removing like and restoring count";
      const restored = await change(remove, false);
      assert.equal(restored, initial);
      await expect(card.getByRole("button", { name: new RegExp("^いいね \\(" + initial.toLocaleString("ja-JP") + "\\)$") })).toBeVisible();
      dirty = false;
      console.log("PASS: like removed and UI count restored");
    } finally {
      if (dirty && target && headers) {
        const response = await context.request.post(writeURL, {
          headers, data: { p_post: target.post_id, p_liked: false }, timeout: 10000,
        });
        assert.equal(response.ok(), true, "Cleanup request failed");
        const [row] = await response.json();
        assert.equal(row.post_id, target.post_id);
        assert.equal(row.liked, false);
        dirty = false;
        console.log("Verified: test like removed by emergency cleanup");
      }
    }
  } catch {
    console.error("Stopped at " + stage + "; test like cleanup " + (dirty ? "unconfirmed" : "not needed or verified"));
    process.exitCode = 1;
  } finally {
    await browser.close();
  }
}
main().catch(() => { console.error("Web test setup failed"); process.exitCode = 1; });
