const { chromium } = require("playwright"),
  fs = require("fs"),
  assert = require("node:assert/strict");
const { translate } = require("../../lib/i18n/messages.ts"),
  { officialQualityLabel } = require("../../lib/i18n/official-quality.ts");
// Run against the synced distribution bundle. External HTTP and native calls are simulated.
const { resolve } = require("node:path");
const dir = resolve(process.argv[2]);
const snapshot = (name) =>
  JSON.parse(fs.readFileSync(resolve(dir, name + ".json"), "utf8"));
const rows = snapshot("official_morning_conditions");
assert.equal(new Set(rows.map((r) => r.resort_id)).size, 9);
const fixtureTime = new Date(rows[0].observation_date + "T18:00:00+09:00");
const root = "mobile/ios/App/App/public";
const base = "https://localhost";
const mkSession = (guest) => {
  const id = "11111111-1111-4111-a111-111111111111",
    exp = Math.floor(fixtureTime.getTime() / 1000) + 3600;
  return {
    user: {
      id,
      is_anonymous: guest,
      ...(guest
        ? {}
        : {
            email: "fixture@example.test",
            email_confirmed_at: fixtureTime.toISOString(),
          }),
    },
    access_token:
      "eyJhbGciOiJIUzI1NiJ9." +
      Buffer.from(
        JSON.stringify({
          sub: id,
          exp,
          role: "authenticated",
          is_anonymous: guest,
        }),
      ).toString("base64url") +
      ".demo",
    refresh_token: "test",
    token_type: "bearer",
    expires_at: exp,
    expires_in: 3600,
  };
};
(async () => {
  const b = await chromium.launch({
    executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH,
  });
  try {
    for (let [device, lang, hl, width] of [
      ["ja-JP", "ja", "ja", 375],
      ["en-GB", "en", "en", 320],
      ["zh-CN", "zh-Hans", "zh-CN", 390],
      ["zh-HK", "zh-Hant", "zh-TW", 393],
    ]) {
      const c = await b.newContext({
        viewport: { width, height: 820 },
        locale: device,
        timezoneId: "Asia/Tokyo",
        serviceWorkers: "block",
      });
      const t = (x) => translate(lang, x);
      let session = null,
        events = [],
        reports = [],
        errors = [];
      await c.addInitScript(() => {
        const plugins = {
          AuthCaptcha: ["solve"],
          SecureStoragePlugin: ["get", "set", "remove", "keys"],
          CapacitorHttp: ["request"],
          App: ["addListener", "getLaunchUrl", "removeListener"],
        };
        window.bridgeCalls = [];
        window.webkit = {
          messageHandlers: { bridge: { postMessage: () => {} } },
        };
        window.Capacitor = {
          getPlatform: () => "ios",
          isNativePlatform: () => true,
          PluginHeaders: Object.entries(plugins).map(([name, fns]) => ({
            name,
            methods: fns.map((name) => ({ name, rtype: "promise" })),
          })),
          nativePromise: async (name, fn, args) => {
            if (name === "AuthCaptcha") {
              window.bridgeCalls.push(args.language);
              return { token: "guest-fixture-token" };
            }
            if (name === "SecureStoragePlugin") {
              if (fn === "keys") return { value: Object.keys(localStorage) };
              if (fn === "get")
                return { value: localStorage.getItem(args.key) };
              if (fn === "set") localStorage.setItem(args.key, args.value);
              if (fn === "remove") localStorage.removeItem(args.key);
              return { value: true };
            }
            if (name === "CapacitorHttp") return window.sendTestReport(args);
            return {};
          },
          nativeCallback: () => 0,
        };
      });
      let guestKey;
      await c.exposeFunction("sendTestReport", (args) => {
        if (args.url === "https://snowviking.jp/api/operations/kurodake") {
          assert.equal(args.method, "GET");
          assert.deepEqual(args.headers, {Accept:"application/json"});
          const stamp = fixtureTime.toISOString();
          return {status:200,data:{source:"https://www.rinyu.co.jp/kurodake/",checkedAt:stamp,updatedAt:stamp,
            windMs:15,lines:[{kind:"ropeway",state:"suspended",reason:"wind"},{kind:"lift",state:"partial",reason:null}]}};
        }
        if (args.url === "https://snowviking.jp/api/guest/posts") {
          assert.equal(args.headers.Origin, "capacitor://localhost");
          assert.match(args.headers.Authorization, /^Guest [a-f0-9]{64}$/);
          guestKey ??= args.headers.Authorization;
          assert.ok(guestKey === args.headers.Authorization);
          if (args.method === "POST") {
            assert.equal(args.data.captchaToken, "guest-fixture-token");
            reports.push(args.data);
            return {status:201,data:{ok:true}};
          }
          return {status:200,data:{enabled:true,ids:[],allowed:true,retryAfterSeconds:0,
            serverTime:fixtureTime.toISOString(),nextAllowedAt:null}};
        }
        if (args.url === "https://snowviking.jp/api/posts/manage" && args.method === "GET")
          return {status:200,data:{ids:[]}};
        assert.equal(args.url, "https://snowviking.jp/api/posts");
        assert.equal(
          args.headers.authorization,
          "Bearer " + session.access_token,
        );
        if (args.method === "POST") reports.push(args.data);
        return {
          status: args.method === "POST" ? 201 : 200,
          data: {
            ok: true,
            allowed: true,
            serverTime: fixtureTime.toISOString(),
            nextAllowedAt: null,
            retryAfterSeconds: 0,
          },
        };
      });
      await c.route("**/*", async (r) => {
        let req = r.request(),
          u = new URL(req.url()),
          path = u.pathname;
        if (u.origin === base) {
          let file =
            root + (path.startsWith("/assets/") ? path : "/index.html");
          return r.fulfill({ path: file });
        }
        const reply = (json, status = 200) =>
          r.fulfill({
            json,
            status,
            headers: { "access-control-allow-origin": "*" },
          });
        if (path.startsWith("/rest/v1/")) {
          let name = path.split("/").pop();
          return reply(
            ["resorts", "regions", "official_morning_conditions"].includes(name)
              ? snapshot(name)
              : [],
          );
        }
        if (path === "/auth/v1/user") return reply(session?.user || {});
        if (path === "/auth/v1/settings")
          return reply({ external: { anonymous_users: false } });
        if (path === "/auth/v1/signup" || path === "/auth/v1/token") {
          const payload = req.postDataJSON();
          if (payload.gotrue_meta_security?.captcha_token || !payload.email)
            return reply({}, 400);
          events.push(path);
          session = mkSession(path.endsWith("signup"));
          return reply(session);
        }
        if (path === "/auth/v1/logout") return reply({});
        return r.abort();
      });
      const p = await c.newPage();
      await p.clock.setFixedTime(fixtureTime);
      p.setDefaultTimeout(4500);
      p.on("pageerror", (e) => errors.push(e.message.slice(0, 135)));
      const go = (path) =>
        p.goto(base + path, { waitUntil: "domcontentloaded" });
      const check = async () => {
        assert.equal(await p.locator("html").getAttribute("lang"), lang);
        assert.ok(
          await p.evaluate(
            () => document.documentElement.scrollWidth <= innerWidth,
          ),
        );
      };
      try {
        await go("/");
        await p.locator('article a[href^="https://"]').first().waitFor();
        await check();
        for (const row of rows) {
          let panel = p
            .locator("div[role=group]")
            .filter({ has: p.locator('a[href="' + row.source_url + '"]') })
            .first();
          const txt = await panel.innerText();
          if (row.official_snow_quality)
            assert.ok(
              txt.includes(
                officialQualityLabel(lang, row.official_snow_quality),
              ),
            );
          if (row.temperature_c != null)
            assert.ok(txt.includes(row.temperature_c + "℃"), "temperature " + row.resort_id + " " + txt);
          if (row.snow_depth_cm != null)
            assert.ok(txt.includes(row.snow_depth_cm + "cm"));
        }
        const wind = {ja:"強風",en:"Strong winds","zh-Hans":"强风","zh-Hant":"強風"}[lang];
        await p.getByRole("status").filter({hasText:wind}).first().waitFor();
        await go("/resort/"+encodeURIComponent("大雪山黒岳スキー場"));
        await p.getByRole("status").filter({hasText:wind}).first().waitFor();
        await check();
        await go("/");
        await p.getByRole("searchbox").waitFor();
        console.log(lang, "9 snapshot records rendered");
        const search = p.getByRole("searchbox");
        for (const term of ["ばんけい", "札幌盘溪", "札幌盤溪"]) {
          await search.fill("");
          await p.waitForFunction(
            () => document.querySelectorAll("article").length > 1,
          );
          await search.dispatchEvent("compositionstart");
          await search.fill(term);
          assert.ok((await p.locator("article").count()) > 1);
          await search.dispatchEvent("compositionend", { data: term });
          await p.waitForFunction(
            () => document.querySelectorAll("article").length === 1,
          );
        }
        const sel = p.locator("select:has(option[value='zh-Hant'])");
        const other = lang === "ja" ? "zh-Hant" : "ja";
        await sel.selectOption(other);
        await p.waitForFunction(
          (l) => document.documentElement.lang === l,
          other,
        );
        await p.reload();
        await search.waitFor();
        assert.equal(await sel.inputValue(), other);
        await sel.selectOption(lang);
        await p.waitForFunction(
          (l) => document.documentElement.lang === l,
          lang,
        );
        await p.reload();
        await search.waitFor();
        await check();
        await p.locator('nav a[href="/me"]:visible').first().click();
        await p.waitForURL("**/me");
        for (const path of [
          "/terms",
          "/privacy",
          "/signup",
          "/forgot-password",
          "/login",
        ]) {
          await go(path);
          await p.locator("h1").first().waitFor();
          await check();
          if (path === "/privacy")
            await p
              .locator('a[href="https://www.hcaptcha.com/privacy"]')
              .waitFor();
        }
        const post = "/post?resort=" + encodeURIComponent("キロロ");
        for (const guest of [true, false]) {
          if (!guest) {
            await go("/login");
            await p.locator("input[type=email]").fill("fixture@example.test");
            await p.locator("input[type=password]").fill("fixture-only");
            await p.locator("form button.ui-primary").click();
            await p.waitForURL(base + "/");
            assert.deepEqual(await p.evaluate(() => window.bridgeCalls), []);
          }
          await go(post);
          await p.locator("#snow-type").waitFor();
          await check();
          if (guest) {
            await p.getByRole("button",{name:{"ja":"本人確認","en":"Verify you are human","zh-Hans":"进行人机验证","zh-Hant":"進行真人驗證"}[lang],exact:true}).click();
            assert.deepEqual(await p.evaluate(() => window.bridgeCalls), [hl]);
          }
          const msg = "日本語の粉雪・简体中文・繁體中文";
          await p.locator("textarea").fill(msg);
          await p
            .getByRole("button", { name: t("投稿する"), exact: true })
            .click();
          for (let i = 0; i < 35 && reports.length < (guest ? 1 : 2); i++)
            await p.waitForTimeout(80);
          assert.equal(reports.at(-1)?.comment, msg);
          assert.equal(reports.length, guest ? 1 : 2);
          if (guest)
            await p
              .getByRole("heading", { name: t("匿名で投稿しました。") })
              .waitFor();
        }
        await p.waitForURL("**/resort/**");
        await go(post);
        await p.locator("#snow-type").waitFor();
        await check();
        await p
          .getByRole("button", { name: t("投稿する"), exact: true })
          .waitFor();
        assert.equal(await p.locator("main button.ui-secondary").count(), 0);
        assert.ok(
          await p.evaluate(
            () =>
              !!localStorage.getItem("snow-native-rtgqyctqjfoercdymssd-auth"),
          ),
        );
        assert.deepEqual(events, ["/auth/v1/token"]);
        assert.deepEqual(errors, []);
        console.log(
          lang,
          "form, auth bridge, guest/member, session, IME, settings PASS",
        );
      } catch (e) {
        console.error(
          lang,
          p.url(),
          e.message.slice(0, 260),
          errors,
          events,
          (await p.locator("body").innerText()).slice(0, 270),
        );
        process.exitCode = 1;
        break;
      } finally {
        await c.close();
      }
    }
  } finally {
    await b.close();
  }
})();
