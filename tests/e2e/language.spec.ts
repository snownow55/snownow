import { expect, test } from "@playwright/test";

const fixture = "http://127.0.0.1:54321";
const bankei = "さっぽろばんけい";

test.use({ locale: "en-US" });
test.beforeEach(async ({ request }) => {
  await request.post(fixture + "/__control", { data: { reset: true } });
});
test.afterEach(async ({ request }) => {
  await request.post(fixture + "/__control", { data: { reset: true } });
});

test("language follows the browser initially, supports both search scripts, and persists a manual choice", async ({ page }) => {
  await page.goto("/");
  await expect(page.locator("html")).toHaveAttribute("lang", "en");
  await expect(page.getByRole("tab", { name: "Morning conditions", exact: false })).toBeVisible();
  const search = page.getByRole("searchbox", { name: /Search ski resorts/ });
  await search.fill("kiroro");
  await expect(page.getByRole("heading", { name: "Kiroro Snow World" })).toBeVisible();
  await search.fill("きろろ");
  await expect(page.getByRole("heading", { name: "Kiroro Snow World" })).toBeVisible();
  await page.getByLabel("Language").selectOption("ja");
  await page.reload();
  await expect(page.locator("html")).toHaveAttribute("lang", "ja");
  await expect(page.getByRole("tab", { name: "朝のコンディション", exact: false })).toBeVisible();
});

test("English authentication and post labels preserve the canonical payload and original comment", async ({ page }) => {
  const postPath = "/post?" + new URLSearchParams({ resort: bankei, region: "sapporo", from: "detail" });
  await page.goto("/login?next=" + encodeURIComponent(postPath));
  await page.getByLabel("Email address").fill("snow@example.test");
  await page.getByLabel("Password", { exact: true }).fill("fixture-password-123");
  await page.getByRole("button", { name: "Sign in", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Post conditions at Sapporo Bankei Ski Area" })).toBeVisible();
  await page.getByLabel("Snow quality", { exact: true }).selectOption({ label: "Groomed snow" });
  await page.getByLabel("On-slope comment", { exact: true }).fill("Fresh tracks! 日本語の原文");
  const sent = page.waitForRequest((req) => new URL(req.url()).pathname === "/api/posts" && req.method() === "POST");
  await page.getByRole("button", { name: "Post report", exact: true }).click();
  expect((await sent).postDataJSON()).toMatchObject({ resort: bankei, snow_type: "圧雪", comment: "Fresh tracks! 日本語の原文" });
  await expect(page.getByText("Fresh tracks! 日本語の原文", { exact: false })).toBeVisible();
});

test("English official conditions show measurements and keep the source text and URL", async ({ page }) => {
  await page.clock.setFixedTime(new Date("2026-11-22T00:00:00Z"));
  await page.route("**/rest/v1/official_morning_conditions?*", async (route) => {
    const url = new URL(route.request().url());
    expect(url.hostname).toBe("127.0.0.1");
    const master = await page.request.get(fixture + "/rest/v1/resorts");
    const resort = (await master.json()).find((row: { name: string }) => row.name === bankei);
    await route.fulfill({ json: [{
      resort_id: resort.id, status: "success", observation_date: "2026-11-22",
      fetched_at: "2026-11-21T23:45:00Z", published_at: "2026-11-21T23:00:00Z", observed_at: null,
      location_kind: "summit", location_name: "施設が発表した原文",
      source_url: "https://example.test/official", snowfall_period: null,
      new_snow_cm: null, snow_depth_cm: 35, temperature_c: -3, official_snow_quality: null,
    }] });
  });
  await page.goto("/resort/" + encodeURIComponent(bankei));
  const conditions = page.getByRole("region", { name: "Morning conditions (official)" });
  await expect(conditions.getByText("Snow depth")).toBeVisible();
  await expect(conditions.getByRole("definition")).toHaveText(["—", "35cm", "-3℃"]);
  await expect(conditions.getByText("施設が発表した原文", { exact: false })).toBeVisible();
  await expect(conditions.getByRole("link", { name: "View official source" })).toHaveAttribute("href", "https://example.test/official");
});
