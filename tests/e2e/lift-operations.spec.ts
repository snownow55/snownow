import { test, expect } from "@playwright/test";
import { japanDate } from "../../lib/official-conditions";
import { kurodakeSource } from "../../lib/lift-operations";
for (const [locale, closed, partial, reason, reopened, xTime] of [
  ["ja-JP", "運休", "一部運休", "強風", "運行", "X投稿時刻"],
  [
    "en-US",
    "Suspended",
    "Partially suspended",
    "Strong winds",
    "Operating",
    "Posted on X",
  ],
  ["zh-CN", "停运", "部分停运", "强风", "运行中", "X 发布时间"],
  ["zh-HK", "停駛", "部分停駛", "強風", "行駛中", "X 發布時間"],
]) {
  test.describe(locale, () => {
    test.use({ locale });
    test("list, detail, reopening and X timestamps", async ({
      page,
      request,
    }) => {
      const resorts = await (
        await request.get("http://127.0.0.1:54321/rest/v1/resorts")
      ).json();
      const id = (name: string) =>
        resorts.find((r: { name: string }) => r.name === name).id;
      const now = new Date(),
        stamp = now.toISOString(),
        x = "https://x.com/hinata_ski";
      const report = {
        status: "success",
        observation_date: japanDate(now),
        observed_at: null,
        published_at: stamp,
        fetched_at: stamp,
        location_kind: "unspecified",
        location_name: "観測地点未発表",
        snowfall_period: null,
        new_snow_cm: null,
        snow_depth_cm: null,
        temperature_c: -6,
        official_snow_quality: null,
      };
      await page.route("**/rest/v1/official_morning_conditions?*", (route) =>
        route.fulfill({
          json: [
            {
              ...report,
              resort_id: id("大雪山黒岳スキー場"),
              source_url: kurodakeSource,
            },
            {
              ...report,
              resort_id: id("士別日向スキー場"),
              source_url: x,
              observed_at: stamp,
              snow_depth_cm: 42,
            },
          ],
        }),
      );
      let open = false;
      await page.route("**/api/operations/kurodake", (route) =>
        route.fulfill({
          json: {
            source: kurodakeSource,
            checkedAt: stamp,
            updatedAt: stamp,
            windMs: 15,
            lines: open
              ? [{ kind: "ropeway", state: "open", reason: null }]
              : [
                  { kind: "ropeway", state: "suspended", reason: "wind" },
                  { kind: "lift", state: "partial", reason: null },
                ],
          },
        }),
      );
      await page.goto("/");
      const panel = page.locator("[role=status]").filter({ hasText: "15 m/s" });
      await expect(panel).toContainText(closed);
      await expect(panel).toContainText(partial);
      await expect(panel).toContainText(reason);
      await expect(
        page
          .locator("[role=group]")
          .filter({ has: page.locator('a[href="' + x + '"]') }),
      ).toContainText(xTime);
      await page.goto("/resort/" + encodeURIComponent("大雪山黒岳スキー場"));
      await expect(panel).toContainText(reason);
      open = true;
      await page.evaluate(() =>
        document.dispatchEvent(new Event("visibilitychange")),
      );
      await expect(panel).toContainText(reopened);
      await expect(panel).not.toContainText(reason);
      await page.goto("/resort/" + encodeURIComponent("士別日向スキー場"));
      await expect(page.locator('a[href="' + x + '"]')).toBeVisible();
      await expect(page.getByText(xTime, { exact: false })).toBeVisible();
      await expect(page.getByText("42cm")).toBeVisible();
    });
  });
}
