import { expect, test } from "@playwright/test";

test("a guest posts after CAPTCHA, retains the cooldown, and sees member signup guidance", async ({ page, request }) => {
  test.skip(process.env.NEXT_PUBLIC_HCAPTCHA_SITE_KEY !== "guest-fixture-site", "Run with the local CAPTCHA fixture key");
  await request.post("http://127.0.0.1:54321/__control", { data: { reset: true } });
  await page.route("https://js.hcaptcha.com/1/api.js?*", (route) => route.fulfill({
    contentType: "application/javascript",
    body: "window.hcaptcha = { render: (_, options) => { options.callback('guest-fixture-token'); return 'fixture'; }, remove: () => {} }; window.snowVikingCaptchaReady();",
  }));

  await page.goto("/post?resort=" + encodeURIComponent("キロロ"));
  await expect(page.getByRole("heading", { name: "コンディションを投稿" })).toBeVisible();
  await expect(page.getByLabel("メールアドレス")).toHaveCount(0);
  const submission = page.waitForRequest((req) => new URL(req.url()).pathname === "/api/guest/posts" && req.method() === "POST");
  await page.getByRole("button", { name: "投稿する", exact: true }).click();
  expect((await submission).postDataJSON().captchaToken).toBe("guest-fixture-token");
  await expect(page.getByRole("heading", { name: "匿名で投稿しました。" })).toBeVisible();
  await expect(page.getByText(/次の投稿まであと\d+分\d+秒/)).toBeVisible();
  await expect(page.getByRole("link", { name: "無料でアカウント登録" })).toBeVisible();
  await page.getByRole("link", { name: "投稿先のスキー場を見る" }).click();
  await expect(page.getByText("匿名ユーザー", { exact: true })).toBeVisible();

  await page.goto("/post?resort=" + encodeURIComponent("キロロ"));
  await expect(page.getByText(/次の投稿まであと/)).toBeVisible();
  await expect(page.getByRole("button", { name: "投稿する", exact: true })).toBeDisabled();
  await page.goto("/me");
  await expect(page.getByRole("heading", { name: "滑った思い出を、記録しよう。" })).toBeVisible();
  await expect(page.getByRole("link", { name: "無料でアカウント登録" })).toHaveAttribute("href", "/signup?next=%2Fme");
});

for (const [device, captcha, submit, success, join] of [
  ["en-US", "en", "Post report", "Your report was posted anonymously.", "Create a free account"],
  ["zh-CN", "zh-CN", "发布", "已匿名发布。", "免费注册账号"],
  ["zh-TW", "zh-TW", "發布", "已匿名發布。", "免費註冊帳號"],
]) {
  test.describe(device, () => {
    test.use({ locale: device });
    test("localized guest form, CAPTCHA language and optional registration", async ({ page, request }) => {
      test.skip(process.env.NEXT_PUBLIC_HCAPTCHA_SITE_KEY !== "guest-fixture-site", "Run with the local CAPTCHA fixture key");
      await request.post("http://127.0.0.1:54321/__control", { data: { reset: true } });
      await page.route("https://js.hcaptcha.com/1/api.js?*", (route) => route.fulfill({
        contentType: "application/javascript",
        body: `window.hcaptcha = {
          render: (node, options) => {
            node.dataset.testCaptchaLanguage = options.hl;
            options.callback("guest-fixture-token");
            return "fixture";
          },
          remove: () => {}
        }; window.snowVikingCaptchaReady();`,
      }));
      await page.goto("/post?resort=" + encodeURIComponent("キロロ"));
      await expect(page.locator("[data-test-captcha-language]")).toHaveAttribute("data-test-captcha-language", captcha);
      await page.getByRole("button", { name: submit, exact: true }).click();
      await expect(page.getByRole("heading", { name: success })).toBeVisible();
      const countdown = device === "en-US" ? /Next report in \d+m \d+s/ : device === "zh-CN" ? /距下次发帖还有\d+分\d+秒/ : /距下次發文還有\d+分\d+秒/;
      await expect(page.getByText(countdown)).toBeVisible();
      await expect(page.getByRole("link", { name: join, exact: true })).toHaveAttribute("href", "/signup?next=%2Fme");
      await expect(page.locator('a[href^="/resort/"]')).toHaveCount(1);
      await page.goto("/post");
      await expect(page.getByText(countdown)).toBeVisible();
      await expect(page.getByRole("button", {name: submit, exact:true})).toBeDisabled();
    });
  });
}

test("missing or invalid CAPTCHA and foreign origins cannot insert; member sign-in still works", async ({ page, request }) => {
  test.skip(process.env.NEXT_PUBLIC_HCAPTCHA_SITE_KEY !== "guest-fixture-site", "local guest fixture only");
  await request.post("http://127.0.0.1:54321/__control", { data: { reset: true } });
  const origin = "http://127.0.0.1:3100";
  const endpoint = "/api/guest/posts";
  const data = { resort: "キロロ", area: "山頂・上部", snow_type: "圧雪", snowfall: "ほぼ無し", roughness: "きれい", crowd: "普通", comment: "fixture" };
  const headers = { origin };
  expect((await request.post(endpoint, { data, headers })).status()).toBe(403);
  const status = await request.get(endpoint, { headers: { "x-guest-status": origin } });
  expect(status.headers()["set-cookie"]).toMatch(/HttpOnly/i);
  expect((await request.post(endpoint, { data, headers })).status()).toBe(400);
  expect((await request.post(endpoint, { data: { ...data, captchaToken: "invalid" }, headers })).status()).toBe(403);
  expect((await request.post(endpoint, { data: { ...data, captchaToken: "guest-fixture-token" },
    headers: { origin: "https://other.invalid" } })).status()).toBe(403);
  expect((await (await request.get("http://127.0.0.1:54321/__stats")).json()).inserts).toBe(0);
  await page.route("https://js.hcaptcha.com/**", route => route.abort());
  await page.goto("/login?next=%2Fpost");
  await page.getByLabel("メールアドレス").fill("snow@example.test");
  await page.getByLabel("パスワード", {exact:true}).fill("fixture-password-123");
  await page.getByRole("button", {name:"ログイン",exact:true}).click();
  const posted = page.waitForResponse(r => r.url().endsWith("/api/posts") && r.request().method()==="POST");
  await page.getByRole("button", {name:"投稿する",exact:true}).click();
  expect((await posted).status()).toBe(201);
});

test("native guest API requires a separate device key and a verified challenge", async ({ request }) => {
  test.skip(process.env.NEXT_PUBLIC_HCAPTCHA_SITE_KEY !== "guest-fixture-site", "local guest fixture only");
  await request.post("http://127.0.0.1:54321/__control", { data: { reset: true } });
  const endpoint = "/api/guest/posts";
  const headers = { origin: "capacitor://localhost", authorization: "Guest " + "a".repeat(64) };
  const data = { resort: "キロロ", area: "山頂・上部", snow_type: "圧雪", snowfall: "ほぼ無し", roughness: "きれい", crowd: "普通", comment: "native fixture", captchaToken: "guest-fixture-token" };
  const status = await request.get(endpoint, { headers });
  expect(status.status()).toBe(200);
  expect(status.headers()["set-cookie"]).toBeUndefined();
  for (const authorization of ["", "Bearer member", "Guest invalid"]) {
    expect((await request.post(endpoint, { headers: { ...headers, authorization }, data })).status()).toBe(403);
  }
  expect((await request.post(endpoint, { headers: { ...headers, origin: "https://other.invalid" }, data })).status()).toBe(403);
  expect((await request.post(endpoint, { headers, data: { ...data, captchaToken: "invalid" } })).status()).toBe(403);
  expect((await request.post(endpoint, { headers, data })).status()).toBe(201);
  expect((await request.post(endpoint, { headers, data })).status()).toBe(429);
});
