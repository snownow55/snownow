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
  const publicId = "9ab235dd-a831-4ace-8dcb-0136670e42a1";
  let profile = { nickname: "Snow Rider", avatar_jpeg: null as string | null, is_public: false, public_id: publicId, bio: "" };
  let savedProfiles = 0;
  let failNextVisibility = false;
  const bio = "Snow days 🏂\n<script>window.bioRan=true</script>";
  const queriedDays: Array<string | null> = [];
  const now = new Date();
  const day = new Intl.DateTimeFormat("sv-SE", { timeZone: "Asia/Tokyo", dateStyle: "short" }).format(now);
  await page.context().addCookies([{ name: "snow-viking-language", value: "en", url: "http://127.0.0.1:3100" }]);
  await page.route("**/*", async (route) => {
    const url = new URL(route.request().url());
    if (!["127.0.0.1", "localhost"].includes(url.hostname)) throw new Error("Unexpected external request");
    if (url.pathname.endsWith("/rpc/my_snow_season")) return route.fulfill({ json: {
      start: day.slice(0, 4) + "-11-01", today: day, post_count: deleted ? 0 : 1,
      day_count: deleted ? 0 : 1, like_count: deleted ? 0 : 4, days: deleted ? [] : [day, day], visits: [],
    } });
    if (url.pathname.endsWith("/rpc/my_snow_posts")) {
      queriedDays.push(route.request().postDataJSON().p_day);
      return route.fulfill({ json: deleted ? [] : [{
      id: 7, resort: "オーンズ", area: "中腹", snow_type: "パウダー", snowfall: "ほぼ無し", roughness: "きれい", crowd: "普通",
      comment: "Original comment 原文", created_at: now.toISOString(), updated_at: null, like_count: 4,
      }] });
    }
    if (url.pathname.endsWith("/user_profiles")) {
      if (route.request().method() === "POST") {
        const { user_id, ...changes } = route.request().postDataJSON();
        expect(user_id).toBeTruthy();
        if ("is_public" in changes) {
          expect(Object.keys(changes)).toEqual(["is_public"]);
          if (failNextVisibility) {
            failNextVisibility = false;
            return route.fulfill({ status: 503, json: { message: "Fixture save failure" } });
          }
        }
        profile = { ...profile, ...changes };
        savedProfiles++;
        return route.fulfill({ status: 201, json: profile });
      }
      return route.fulfill({ json: profile });
    }
    if (url.pathname.endsWith("/rpc/public_snow_profile_details")) return route.fulfill({ json: profile.is_public ? [{ ...profile, day_count: 1, post_count: 1, like_count: 4 }] : [] });
    if (url.pathname.endsWith("/user_favorite_resorts")) return route.fulfill({ json: [] });
    if (url.pathname === "/api/posts/manage" && route.request().method() === "DELETE") {
      deleted = true;
      return route.fulfill({ json: { ok: true } });
    }
    return route.continue();
  });
  await page.goto("/me");
  await expect(page.getByRole("link", { name: "Create a free account" })).toBeVisible();
  await login(page, "/me", true);
  await expect(page.getByRole("definition")).toHaveText(["1", "1", "4"]);
  await expect(page.getByText("Original comment 原文")).toBeVisible();
  await expect(page.getByText("Snow Rider", { exact: true })).toBeVisible();
  const dayButton = page.getByRole("button", { name: new Intl.DateTimeFormat("en", { dateStyle: "long", timeZone: "UTC" }).format(new Date(day)), exact: true });
  await expect(dayButton.locator("img")).toHaveCount(1);
  await dayButton.click();
  await expect(page.getByRole("heading", { name: "My reports" })).toBeFocused();
  await expect(page.getByText("Original comment 原文")).toBeVisible();
  expect(queriedDays).toContain(day);

  const avatar = page.getByRole("button", { name: "Choose profile picture" });
  const choose = async (png: string) => {
    const chooser = page.waitForEvent("filechooser");
    await avatar.click();
    await (await chooser).setFiles({ name: "avatar.png", mimeType: "image/png", buffer: Buffer.from(png, "base64") });
    await expect(page.getByText("Profile picture preview")).toBeVisible();
  };
  await expect(avatar.locator("img")).toHaveCount(0);
  await choose("iVBORw0KGgoAAAANSUhEUgAAAAIAAAACCAIAAAD91JpzAAAAFklEQVR4nGP8z8DAwMDAxMDAwMDAAAANHQEDasKb6QAAAABJRU5ErkJggg==");
  await expect(avatar.locator("img")).toBeVisible();
  await page.getByRole("button", { name: "Cancel", exact: true }).click();
  await expect(avatar.locator("img")).toHaveCount(0);
  expect(savedProfiles).toBe(0);

  await choose("iVBORw0KGgoAAAANSUhEUgAAAAIAAAACCAIAAAD91JpzAAAAFklEQVR4nGP8z8DAwMDAxMDAwMDAAAANHQEDasKb6QAAAABJRU5ErkJggg==");
  await page.getByRole("button", { name: "Save", exact: true }).click();
  await expect(page.getByText("Profile saved.")).toBeVisible();
  const originalAvatar = profile.avatar_jpeg;
  expect(originalAvatar).toMatch(/^data:image\/jpeg;base64,/);

  await choose("iVBORw0KGgoAAAANSUhEUgAAAAIAAAACCAIAAAD91JpzAAAAFklEQVR4nGNkYPjPwMDAxMDAwMDAAAALHwEDmIWXfgAAAABJRU5ErkJggg==");
  await page.getByRole("button", { name: "Save", exact: true }).click();
  await expect(page.getByText("Profile saved.")).toBeVisible();
  expect(profile.avatar_jpeg).not.toBe(originalAvatar);

  await page.getByRole("button", { name: "Edit profile" }).click();
  await page.getByLabel("Nickname", { exact: true }).fill("New rider");
  await page.getByRole("textbox", { name: "Bio", exact: true }).fill("🏂".repeat(201));
  await expect(page.getByRole("button", { name: "Save", exact: true })).toBeDisabled();
  await page.getByRole("textbox", { name: "Bio", exact: true }).fill(bio);
  await page.getByRole("button", { name: "Remove profile picture" }).click();
  await expect(avatar.locator("img")).toHaveCount(0);
  await page.getByRole("button", { name: "Save", exact: true }).click();
  await expect(page.getByText("New rider", { exact: true })).toBeVisible();
  expect(profile).toEqual({ nickname: "New rider", avatar_jpeg: null, is_public: false, public_id: publicId, bio });
  await expect(page.getByText(bio)).toBeVisible();
  const visibility = page.getByRole("checkbox", { name: "Make my profile public" });
  failNextVisibility = true;
  await visibility.check();
  await expect(page.getByRole("alert").filter({ hasText: "Your previous setting was restored." })).toBeVisible();
  await expect(visibility).not.toBeChecked();
  expect(profile.is_public).toBe(false);
  await visibility.check();
  await expect(page.getByRole("link", { name: "View public profile" })).toBeVisible();
  expect(profile.is_public).toBe(true);
  await page.reload();
  await expect(visibility).toBeChecked();
  await page.getByRole("link", { name: "View public profile" }).click();
  await expect(page.getByRole("heading", { name: "Public profile" })).toBeVisible();
  await expect(page.locator("main").getByText("New rider", { exact: true })).toBeVisible();
  await expect(page.getByText(bio)).toBeVisible();
  expect(await page.evaluate(() => Reflect.get(window, "bioRan"))).toBeUndefined();
  await page.goto("/me");
  expect(savedProfiles).toBe(4);

  page.once("dialog", (dialog) => dialog.accept());
  await page.getByRole("button", { name: "Delete", exact: true }).click();
  await expect(page.getByRole("definition")).toHaveText(["0", "0", "0"]);
  await expect(page.locator("section").filter({ has: page.getByRole("heading", { name: "My reports" }) }).getByText("No reports yet")).toBeVisible();
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.getByLabel("Language").selectOption("ja");
  await expect(page.getByRole("button", { name: "プロフィール画像を選択" })).toBeVisible();
  await page.getByRole("button", { name: "プロフィールを編集" }).click();
  await expect(page.getByLabel("ニックネーム", { exact: true })).toHaveValue("New rider");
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

test("another member can open the author's photo and seasonal totals from a post", async ({ page }) => {
  const profileId = "9ab235dd-a831-4ace-8dcb-0136670e42a1";
  const avatar = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAIAAAACCAIAAAD91JpzAAAAFklEQVR4nGP8z8DAwMDAxMDAwMDAAAANHQEDasKb6QAAAABJRU5ErkJggg==";
  await page.route("**/rpc/snow_post_author_details", (route) => route.fulfill({ json: [{
    post_id: 1, is_guest: false, profile_id: profileId, nickname: "別の滑り手", avatar_jpeg: avatar,
  }] }));
  await page.route("**/rpc/public_snow_profile_details", (route) => {
    expect(route.request().postDataJSON().p_profile).toBe(profileId);
    return route.fulfill({ json: [{ nickname: "別の滑り手", avatar_jpeg: avatar, day_count: 2, post_count: 5, like_count: 7, bio: "" }] });
  });
  await login(page, "/resort/" + encodeURIComponent("オーンズ"));
  const author = page.getByRole("link", { name: "別の滑り手", exact: true });
  await expect(author.locator("img")).toBeVisible();
  await author.click();
  await expect(page).toHaveURL(new RegExp("/profile/" + profileId + "$"));
  const profile = page.getByRole("main");
  await expect(profile.getByText("別の滑り手", { exact: true })).toBeVisible();
  await expect(profile.locator("img")).toBeVisible();
  await expect(profile.getByRole("definition")).toHaveText(["2", "5", "7"]);
  await expect(profile.getByRole("heading", { name: "自己紹介" })).toHaveCount(0);

  await page.goto("/?tab=live");
  await expect(page.getByRole("link", { name: "別の滑り手", exact: true }).locator("img")).toBeVisible();
});
