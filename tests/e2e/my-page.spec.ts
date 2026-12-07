import { expect, test, type Page } from "@playwright/test";

const fixture = "http://127.0.0.1:54321";
async function login(page: Page, next: string, english = false) {
  await page.goto("/login?next=" + encodeURIComponent(next));
  await page.getByLabel(english ? "Email address" : "メールアドレス").fill("snow@example.test");
  await page.getByLabel(english ? "Password" : "パスワード", { exact: true }).fill("fixture-password-123");
  await page.getByRole("button", { name: english ? "Sign in" : "ログイン", exact: true }).click();
  await expect(page).toHaveURL(new RegExp(next.split("?")[0] + "$"));
}
test.beforeEach(async ({ request }) => { await request.post(fixture + "/__control", { data: { reset: true } }); });

test("English My page keeps history private and refreshes metrics after deletion", async ({ page }) => {
  let deleted = false;
  const now = new Date();
  const day = new Intl.DateTimeFormat("sv-SE", { timeZone: "Asia/Tokyo", dateStyle: "short" }).format(now);
  await page.context().addCookies([{ name: "snow-viking-language", value: "en", url: "http://127.0.0.1:3100" }]);
  await page.route("**/*", async (route) => {
    const url = new URL(route.request().url());
    if (!["127.0.0.1", "localhost"].includes(url.hostname)) throw new Error("Unexpected external request");
    if (url.pathname.endsWith("/rpc/my_snow_season")) return route.fulfill({ json: {
      start: day.slice(0, 4) + "-11-01", today: day, post_count: deleted ? 0 : 1,
      day_count: deleted ? 0 : 1, like_count: deleted ? 0 : 4, days: deleted ? [] : [day], visits: [],
    } });
    if (url.pathname.endsWith("/rpc/my_snow_posts")) return route.fulfill({ json: deleted ? [] : [{
      id: 7, resort: "オーンズ", area: "中腹", snow_type: "パウダー", snowfall: "ほぼ無し", roughness: "きれい", crowd: "普通",
      comment: "Original comment 原文", created_at: now.toISOString(), updated_at: null, like_count: 4,
    }] });
    if (url.pathname.endsWith("/user_profiles")) return route.fulfill({ json: { nickname: "Snow Rider", avatar_jpeg: null } });
    if (url.pathname.endsWith("/user_favorite_resorts")) return route.fulfill({ json: [] });
    if (url.pathname === "/api/posts/manage" && route.request().method() === "DELETE") {
      deleted = true;
      return route.fulfill({ json: { ok: true } });
    }
    return route.continue();
  });
  await page.goto("/me");
  await expect(page.getByRole("link", { name: "Sign in to open My page" })).toBeVisible();
  await login(page, "/me", true);
  await expect(page.getByRole("definition")).toHaveText(["1", "1", "4"]);
  await expect(page.getByText("Original comment 原文")).toBeVisible();
  await expect(page.getByText("Snow Rider", { exact: true })).toBeVisible();
  page.once("dialog", (dialog) => dialog.accept());
  await page.getByRole("button", { name: "Delete", exact: true }).click();
  await expect(page.getByRole("definition")).toHaveText(["0", "0", "0"]);
  await expect(page.locator("section").filter({ has: page.getByRole("heading", { name: "My reports" }) }).getByText("No reports yet")).toBeVisible();
});

test("Japanese detail adds and removes a like through the existing session", async ({ page }) => {
  let liked = false;
  await page.route("**/*", async (route) => {
    const url = new URL(route.request().url());
    if (!["127.0.0.1", "localhost"].includes(url.hostname)) throw new Error("Unexpected external request");
    if (url.pathname.endsWith("/rpc/snow_post_reactions") || url.pathname.endsWith("/rpc/set_snow_post_like")) {
      const payload = route.request().postDataJSON();
      if ("p_liked" in payload) liked = payload.p_liked;
      const id = payload.p_post ?? payload.p_ids[0];
      return route.fulfill({ json: [{ post_id: id, like_count: liked ? 3 : 2, liked, can_like: true }] });
    }
    return route.continue();
  });
  await login(page, "/resort/" + encodeURIComponent("オーンズ"));
  const add = page.getByRole("button", { name: "いいね (2)", exact: true });
  await expect(add).toHaveAttribute("aria-pressed", "false");
  await add.click();
  const remove = page.getByRole("button", { name: "いいねを取り消す (3)", exact: true });
  await expect(remove).toHaveAttribute("aria-pressed", "true");
  await remove.click();
  await expect(add).toBeVisible();
});
