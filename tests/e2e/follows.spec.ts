import { expect, test } from "@playwright/test";

test("members follow contributors, open both lists, and filter reports by contributor and resort", async ({ page, request }) => {
  await request.post("http://127.0.0.1:54321/__control", { data: { reset: true } });
  const authorId = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
  const followerId = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
  const author = { profile_id: authorId, nickname: "雪の案内人", avatar_jpeg: null };
  const follower = { profile_id: followerId, nickname: "地元の滑り手", avatar_jpeg: null };
  let following = false;
  const report = { id: 3, resort: "オーンズ", area: "山頂・上部", snow_type: "パウダー", snowfall: "ほぼ無し",
    roughness: "きれい", crowd: "空いている", comment: "フォロー中の滑走メモ", created_at: new Date().toISOString(), updated_at: null };

  await page.route("**/rpc/public_snow_profile_details", (route) => {
    const profile = route.request().postDataJSON().p_profile === authorId ? author : follower;
    return route.fulfill({ json: [{ ...profile, day_count: 1, post_count: 2, like_count: 3, bio: "" }] });
  });
  await page.route("**/rpc/snow_follow_status", (route) => {
    const profile = route.request().postDataJSON().p_profile;
    return route.fulfill({ json: [{
      following_count: profile ? 1 : Number(following),
      follower_count: profile ? Number(following) : 1,
      is_following: !!profile && following,
      can_follow: !!profile,
    }] });
  });
  await page.route("**/rpc/set_snow_follow", (route) => {
    const body = route.request().postDataJSON();
    expect(body.p_profile).toBe(authorId);
    following = body.p_follow;
    return route.fulfill({ json: [{ following_count: 1, follower_count: Number(following), is_following: following, can_follow: true }] });
  });
  await page.route("**/rpc/my_snow_follows", (route) => {
    const direction = route.request().postDataJSON().p_direction;
    return route.fulfill({ json: direction === "followers" ? [follower] : following ? [author] : [] });
  });
  await page.route("**/rpc/snow_post_follow_details", (route) => {
    const ids: number[] = route.request().postDataJSON().p_ids;
    return route.fulfill({ json: ids.filter((id) => id === 1 || id === report.id)
      .map((post_id) => ({ ...author, post_id, is_guest: false, is_following: following })) });
  });
  await page.route("**/rpc/followed_snow_post_summaries", (route) => {
    const ids: number[] = route.request().postDataJSON().p_resort_ids;
    return route.fulfill({ json: following && ids.includes(1) ? [{ resort: report.resort, latest: report, post_count: 1 }] : [] });
  });

  await page.goto("/?tab=live");
  await expect(page.getByRole("button", { name: "フォロー中", exact: true })).toHaveCount(0);
  await expect(page.getByRole("article", { name: "スノークルーズオーンズ" })).toBeVisible();

  await page.goto("/login?next=" + encodeURIComponent("/profile/" + authorId));
  await page.getByLabel("メールアドレス").fill("snow@example.test");
  await page.getByLabel("パスワード", { exact: true }).fill("fixture-password-123");
  await page.getByRole("button", { name: "ログイン", exact: true }).click();
  await page.getByRole("button", { name: "フォローする", exact: true }).click();
  await expect(page.getByRole("button", { name: "フォロー解除", exact: true })).toBeVisible();
  expect(following).toBe(true);
  await expect(page.getByText("フォロワー数 1", { exact: true })).toBeVisible();

  await page.goto("/me");
  await page.getByRole("button", { name: "フォロー数 1", exact: true }).click();
  await expect(page.getByRole("link", { name: author.nickname })).toHaveAttribute("href", "/profile/" + authorId);
  await page.getByRole("button", { name: "フォロワー数 1", exact: true }).click();
  await expect(page.getByRole("link", { name: follower.nickname })).toHaveAttribute("href", "/profile/" + followerId);

  await page.setViewportSize({ width: 1280, height: 900 });
  await page.goto("/resort/" + encodeURIComponent("オーンズ"));
  await page.getByLabel("表示言語").selectOption("en");
  const detailAuthor = page.getByRole("link", { name: new RegExp(author.nickname) });
  await expect(detailAuthor).toHaveCSS("text-decoration-line", "none");
  await expect(detailAuthor.getByText("Following", { exact: true })).toHaveCSS("color", "rgb(185, 71, 19)");
  await expect(detailAuthor.getByText("Following", { exact: true })).toHaveCSS("background-color", "rgb(255, 243, 232)");
  await page.getByLabel("Language").selectOption("ja");
  await page.setViewportSize({ width: 390, height: 844 });

  await page.goto("/?tab=live");
  await expect(page.getByRole("button", { name: "すべて", exact: true })).toHaveAttribute("aria-pressed", "true");
  const card = page.getByRole("article", { name: "スノークルーズオーンズ" });
  const cardAuthor = card.getByRole("link", { name: new RegExp(author.nickname) });
  await expect(cardAuthor).toHaveCSS("text-decoration-line", "none");
  await expect(cardAuthor.getByText("フォロー中", { exact: true })).toHaveCSS("color", "rgb(185, 71, 19)");
  await expect(cardAuthor.getByText("フォロー中", { exact: true })).toHaveCSS("background-color", "rgb(255, 243, 232)");
  await page.getByRole("button", { name: "フォロー中", exact: true }).click();
  await expect(card.getByText(report.comment)).toBeVisible();
  await expect(page.getByRole("article")).toHaveCount(1);
  await page.getByLabel("地域を選択").selectOption("sorachi");
  await expect(page.getByText("この条件に一致するフォロー中の投稿はまだありません。")).toBeVisible();
  await page.getByLabel("地域を選択").selectOption("sapporo");
  await expect(card.getByText(report.comment)).toBeVisible();
  await page.getByRole("searchbox").fill("キロロ");
  await expect(card).toHaveCount(0);
  await page.getByRole("searchbox").fill("オーンズ");
  await expect(card).toBeVisible();

  await card.getByRole("link", { name: new RegExp(author.nickname) }).click();
  await page.getByRole("button", { name: "フォロー解除", exact: true }).click();
  await expect(page.getByRole("button", { name: "フォローする", exact: true })).toBeVisible();
  expect(following).toBe(false);
  await page.goto("/?tab=live&follow=1");
  await expect(page.getByText("この条件に一致するフォロー中の投稿はまだありません。")).toBeVisible();
});
