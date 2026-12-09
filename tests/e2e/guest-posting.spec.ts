import { expect, test } from "@playwright/test";

test("a guest posts after CAPTCHA, retains the cooldown, and sees member signup guidance", async ({ page, request }) => {
  test.skip(!process.env.NEXT_PUBLIC_HCAPTCHA_SITE_KEY, "Run with the local CAPTCHA fixture key");
  await request.post("http://127.0.0.1:54321/__control", { data: { reset: true } });
  await page.route("https://js.hcaptcha.com/1/api.js?*", (route) => route.fulfill({
    contentType: "application/javascript",
    body: "window.hcaptcha = { render: (_, options) => { options.callback('guest-fixture-token'); return 'fixture'; }, remove: () => {} }; window.snowVikingCaptchaReady();",
  }));

  await page.goto("/post?resort=" + encodeURIComponent("キロロ"));
  await expect(page.getByRole("heading", { name: "コンディションを投稿" })).toBeVisible();
  await expect(page.getByLabel("メールアドレス")).toHaveCount(0);
  const signup = page.waitForRequest((req) => new URL(req.url()).pathname === "/auth/v1/signup");
  await page.getByRole("button", { name: "投稿する", exact: true }).click();
  expect((await signup).postDataJSON().gotrue_meta_security.captcha_token).toBe("guest-fixture-token");
  await expect(page.getByRole("heading", { name: "匿名で投稿しました。" })).toBeVisible();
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
