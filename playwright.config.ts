import { defineConfig } from "@playwright/test";
export default defineConfig({
  testDir: "./tests/e2e",
  workers: 1,
  timeout: 30000,
  use: {
    baseURL: "http://127.0.0.1:3100",
    locale: "ja-JP",
    viewport: { width: 390, height: 844 },
    launchOptions: {
      executablePath:
        process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH || "/usr/bin/chromium",
    },
  },
  webServer: [
    {
      command: "node tests/mock-supabase.mjs",
      url: "http://127.0.0.1:54321/__stats",
      reuseExistingServer: false,
    },
    {
      command: "npm run dev -- --hostname 127.0.0.1 --port 3100",
      url: "http://127.0.0.1:3100",
      reuseExistingServer: false,
      env: {
        SNOW_E2E: "1",
        ...(process.env.NEXT_PUBLIC_HCAPTCHA_SITE_KEY === "guest-fixture-site" ? {
          NODE_OPTIONS: "--require=./tests/guest-browser-fixture.cjs",
          GUEST_HCAPTCHA_SECRET: "fixture-only",
          NATIVE_APP_API_ENABLED: "true",
          GUEST_SUPABASE_SERVICE_KEY: "fixture-only",
        } : {}),
        NEXT_PUBLIC_SITE_URL: "http://127.0.0.1:3100",
        NEXT_PUBLIC_SUPABASE_URL: "http://127.0.0.1:54321",
        NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY:
          "sb_publishable_local_fixture_only",
        NO_PROXY: "127.0.0.1,localhost",
      },
    },
  ],
});
