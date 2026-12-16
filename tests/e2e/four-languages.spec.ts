import { expect, test } from "@playwright/test";

const fixture = "http://127.0.0.1:54321";
const bankei = "さっぽろばんけい";
const cases = [
  ["ja-JP", "ja", "朝のコンディション", "ゲレンデの今", bankei, "圧雪／粉雪", "ログイン", "新規登録", "投稿する", "自分の投稿履歴"],
  ["en-GB", "en", "Morning conditions", "Live conditions", "Sapporo Bankei Ski Area", "Groomed / Powder", "Sign in", "Sign up", "Post report", "My reports"],
  ["zh-CN", "zh-Hans", "早间雪况", "雪场实况", "札幌 Bankei 滑雪场", "压雪／粉雪", "登录", "注册", "发布", "我的发帖记录"],
  ["zh-HK", "zh-Hant", "早晨雪況", "雪場實況", "札幌 Bankei 滑雪場", "壓雪／粉雪", "登入", "註冊", "發布", "我的發文紀錄"],
] as const;

for (const [device, locale, morning, live, name, quality, signIn, signUp, post, history] of cases) {
  test.describe(locale, () => {
    test.use({ locale: device });
    test.beforeEach(async ({ request }) => {
      await request.post(fixture + "/__control", { data: { reset: true } });
    });
    test.afterEach(async ({ request }) => {
      await request.post(fixture + "/__control", { data: { reset: true } });
    });

    test("device language, cross-language aliases, both tabs, details and persistence", async ({ page, request }) => {
      const resorts = await (await request.get(fixture + "/rest/v1/resorts")).json();
      const resort = resorts.find((row: { name: string }) => row.name === bankei);
      await page.route("**/rest/v1/official_morning_conditions?*", (route) => route.fulfill({ json: [{
        resort_id: resort.id, status: "success", observation_date: new Date(Date.now() + 9 * 3600000).toISOString().slice(0, 10),
        fetched_at: new Date().toISOString(), observed_at: null, published_at: null, location_kind: "summit",
        location_name: "山頂", source_url: "https://example.test/official", snowfall_period: null,
        new_snow_cm: null, snow_depth_cm: 35, temperature_c: -3, official_snow_quality: "圧雪／粉雪",
      }] }));
      await page.goto("/");
      await expect(page.locator("html")).toHaveAttribute("lang", locale);
      await expect(page.getByRole("tab", { name: morning })).toBeVisible();
      const search = page.getByRole("searchbox");
      for (const query of ["バンケイ", "Bankei", "札幌盘溪", "札幌盤溪"]) {
        await search.fill(query);
        await expect(page.getByRole("article")).toHaveCount(1);
        await expect(page.getByRole("heading", { name, exact: true })).toBeVisible();
      }
      await expect(page.getByText(quality, { exact: true })).toBeVisible();
      await page.getByRole("tab", { name: live }).click();
      await expect(page.getByRole("article")).toHaveCount(1);
      await page.getByRole("tab", { name: morning }).click();
      await page.getByRole("article").getByRole("link", { name: /実況|雪場實況|雪场实况|live slope|今のゲレンデ/ }).click();
      await expect(page).toHaveURL(/\/resort\//);
      await expect(page.getByText(quality, { exact: true })).toBeVisible();
      const other = locale === "zh-Hant" ? "zh-Hans" : "zh-Hant";
      await page.locator("select:has(option[value='zh-Hant'])").selectOption(other);
      await page.reload();
      await expect(page.locator("html")).toHaveAttribute("lang", other);
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    });

    test("PWA instructions, terms and privacy match the selected language", async ({ page }) => {
      await page.setViewportSize({ width: 1280, height: 800 });
      await page.goto("/terms");
      const [terms, privacy, install] = {
        ja: ["利用規約", "プライバシーポリシー", "ホーム画面に追加して使う"],
        en: ["Terms of Service", "Privacy Policy", "Add to your home screen"],
        "zh-Hans": ["使用条款", "隐私政策", "添加到主屏幕"],
        "zh-Hant": ["使用條款", "隱私政策", "加入主畫面"],
      }[locale];
      await expect(page.locator("h1")).toHaveText(terms);
      await page.locator("footer summary").filter({ hasText: install }).click();
      await expect(page.locator("footer details")).toContainText("Safari");
      await page.locator('footer a[href="/privacy"]').click();
      await expect(page.locator("h1")).toHaveText(privacy);
      expect(await page.evaluate(async () => (await (await fetch("/manifest.webmanifest")).json()).lang)).toBe(locale);
    });

    test("signup validation and confirmation fit mobile and desktop widths", async ({ page }) => {
      const [mismatch, confirmation] = {
        ja: ["パスワードが一致していません。", "確認メールを送信しました"],
        en: ["Passwords do not match.", "sent a verification email"],
        "zh-Hans": ["两次输入的密码不一致。", "验证邮件已发送"],
        "zh-Hant": ["兩次輸入的密碼不一致。", "驗證郵件已傳送"],
      }[locale];
      await page.goto("/signup");
      const main = page.getByRole("main");
      await expect(main.getByRole("heading", { name: signUp, exact: true })).toBeVisible();
      const checkWidths = async () => {
        await page.evaluate(() => document.fonts.ready.then(() => true));
        for (const width of [320, 375, 390, 1280]) {
          await page.setViewportSize({ width, height: 844 });
          const sizes = await page.evaluate(() => ({
            viewport: window.innerWidth,
            document: document.documentElement.scrollWidth,
            clipped: [...document.querySelectorAll("main button, main label, main p")]
              .filter((node) => node.scrollWidth > node.clientWidth + 1).map((node) => node.tagName),
          }));
          expect(sizes).toEqual({ viewport: width, document: width, clipped: [] });
        }
      };
      await checkWidths();
      const password = main.locator('input[type="password"]');
      await main.locator('input[type="email"]').fill("signup@example.test");
      await password.first().fill("fixture-password-123");
      await password.last().fill("fixture-password-456");
      await main.getByRole("checkbox").check();
      const submit = main.getByRole("button", { name: signUp, exact: true });
      await submit.click();
      await expect(main.getByRole("alert")).toHaveText(mismatch);
      await checkWidths();
      await password.last().fill("fixture-password-123");
      await submit.click();
      await expect(main.getByRole("status")).toContainText(confirmation);
      await checkWidths();
    });

    test("signup, login, post payload and member history share the same data", async ({ page }) => {
      await page.goto("/signup");
      await expect(page.getByRole("heading", { name: signUp, exact: true })).toBeVisible();
      await expect(page.locator('a[href="/terms"]').first()).toBeVisible();
      const path = "/post?" + new URLSearchParams({ resort: bankei, region: "sapporo", from: "detail" });
      await page.goto("/login?next=" + encodeURIComponent(path));
      await expect(page.locator('input[type="email"]')).toBeEnabled();
      await page.locator('input[type="email"]').fill("snow@example.test");
      await page.locator('input[type="password"]').fill("fixture-password-123");
      await page.getByRole("button", { name: signIn, exact: true }).click();
      await expect(page.getByRole("heading", { name: new RegExp(name) })).toBeVisible();
      await page.locator("#snow-type").selectOption("圧雪");
      const comment = "投稿する / 未翻译 / 雪況 🏂";
      await page.locator("textarea").fill(comment);
      const sent = page.waitForRequest((req) => new URL(req.url()).pathname === "/api/posts" && req.method() === "POST");
      await page.getByRole("button", { name: post, exact: true }).click();
      expect((await sent).postDataJSON()).toMatchObject({ resort: bankei, snow_type: "圧雪", comment });
      await expect(page.getByText(comment, { exact: false })).toBeVisible();
      await page.route("**/rpc/my_snow_posts*", (route) => route.fulfill({ json: [{
        id: 5, resort: bankei, area: "中腹", snow_type: "圧雪", snowfall: "ほぼ無し", roughness: "きれい",
        crowd: "普通", comment, created_at: new Date().toISOString(), updated_at: null, like_count: 0,
      }] }));
      await page.goto("/me");
      await expect(page.locator("html")).toHaveAttribute("lang", locale);
      await expect(page.getByRole("heading", { name: history })).toBeVisible({ timeout: 15000 });
      await expect(page.getByText(comment, { exact: true })).toBeVisible();
    });
  });
}
