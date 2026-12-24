import { expect, test } from "@playwright/test";

for (const language of ["ja", "en"] as const) {
  const ja = language === "ja";
  test.describe(language, () => {
    test.use({ locale: ja ? "ja-JP" : "en-US" });

    test("the live card renders one memo when likes arrive and update", async ({ page }) => {
      const collisions: string[] = [];
      page.on("console", (message) => {
        if (message.text().includes("two children with the same key")) collisions.push(message.text());
      });
      await page.route("**/rpc/snow_post_reactions", async (route) => {
        const { p_ids } = route.request().postDataJSON();
        await route.fulfill({ json: p_ids.map((post_id: number) => ({ post_id, like_count: 0, liked: false, can_like: true })) });
      });
      await page.route("**/rpc/set_snow_post_like", async (route) => {
        const { p_post, p_liked } = route.request().postDataJSON();
        await route.fulfill({ json: [{ post_id: p_post, like_count: Number(p_liked), liked: p_liked, can_like: true }] });
      });
      await page.goto("/login?next=%2F%3Ftab%3Dlive");
      await page.getByLabel(ja ? "メールアドレス" : "Email address").fill("snow@example.test");
      await page.getByLabel(ja ? "パスワード" : "Password", { exact: true }).fill("fixture-password-123");
      await page.getByRole("button", { name: ja ? "ログイン" : "Sign in", exact: true }).click();
      const card = page.getByRole("article", { name: ja ? "スノークルーズオーンズ" : "Snow Cruise Onze", exact: true });
      const memo = card.getByRole("group", { name: ja ? "現地メモ" : "On-slope notes", exact: true });
      const add = card.getByRole("button", { name: ja ? "いいね (0)" : "Like (0)", exact: true });
      await expect(add).toBeVisible();
      await expect(memo).toHaveCount(1);
      await add.click();
      const remove = card.getByRole("button", { name: ja ? "いいねを取り消す (1)" : "Remove like (1)", exact: true });
      await expect(remove).toBeVisible();
      await expect(memo).toHaveCount(1);
      await remove.click();
      await expect(add).toBeVisible();
      await expect(memo).toHaveCount(1);
      expect(collisions).toEqual([]);
    });

    test("a logged-out rider can go to sign in or sign up with the resort selected", async ({ page }) => {
      const post = "/post?resort=" + encodeURIComponent("オーンズ") + "&region=sapporo&from=detail";
      await page.goto(post);
      const main = page.getByRole("main");
      const signIn = main.getByRole("link", { name: ja ? "ログイン" : "Sign in", exact: true });
      const signUp = main.getByRole("link", { name: ja ? "新規登録" : "Sign up", exact: true });
      await expect(signIn).toBeVisible();
      await expect(signUp).toBeVisible();
      for (const link of [signIn, signUp]) {
        const callback = new URL((await link.getAttribute("href"))!, page.url());
        const next = new URL(callback.searchParams.get("next")!, page.url());
        expect(next.pathname).toBe("/post");
        expect(Object.fromEntries(next.searchParams)).toEqual({ resort: "オーンズ", region: "sapporo", from: "detail" });
      }
    });

    test("a signup callback in another browser guides sign-in without claiming verification", async ({ page }) => {
      await page.goto("/auth/callback?type=signup&code=valid-fixture-code&next=%2Fme");
      await expect(page).toHaveURL(/\/login\?notice=signup-sign-in/);
      await expect(page.getByRole("status").filter({ hasText: ja ? "メール確認が済んでいる場合" : "If your email is already confirmed" })).toBeVisible();
      await expect(page.getByRole("alert")).toHaveCount(0);

      await page.goto("/auth/callback?type=recovery&code=valid-fixture-code");
      await page.getByRole("button").click();
      await expect(page).toHaveURL(/\/login\?error=callback$/);
      await expect(page.getByRole("alert").filter({ hasText: ja ? "認証リンクが無効" : "This link is invalid or expired" })).toBeVisible();
    });
  });
}

test("a consumed signup code prompts normal sign-in and preserves the requested page", async ({ page }) => {
  await page.goto("/signup");
  await page.getByLabel("メールアドレス").fill("snow@example.test");
  await page.getByLabel("パスワード", { exact: true }).fill("fixture-password-123");
  await page.getByLabel("パスワード（確認）").fill("fixture-password-123");
  await page.getByRole("checkbox").check();
  await page.getByRole("button", { name: "新規登録", exact: true }).click();
  await expect(page.getByRole("status").filter({ hasText: "確認メールを送信" })).toBeVisible();

  await page.goto("/auth/callback?type=signup&code=used-fixture-code&next=%2Fme");
  await expect(page.getByRole("status").filter({ hasText: "メール確認が済んでいる場合" })).toBeVisible();
  await expect(page.getByRole("alert")).toHaveCount(0);
  await page.getByLabel("メールアドレス").fill("snow@example.test");
  await page.getByLabel("パスワード", { exact: true }).fill("fixture-password-123");
  await page.getByRole("button", { name: "ログイン", exact: true }).click();
  await expect(page).toHaveURL(/\/me$/);
  await expect(page.getByRole("button", { name: "ログアウト" })).toBeVisible();
});
