// Preload only in the local Playwright Next process, never in application code.
if (process.env.SNOW_E2E === "1" && process.env.NEXT_PUBLIC_SUPABASE_URL === "http://127.0.0.1:54321") {
  const realFetch = globalThis.fetch;
  globalThis.fetch = async (url, init) => {
    if (String(url) !== "https://api.hcaptcha.com/siteverify") return realFetch(url, init);
    const values = new URLSearchParams(init?.body);
    return Response.json({
      success: values.get("response") === "guest-fixture-token" && values.get("secret") === "fixture-only"
        && values.get("sitekey") === "guest-fixture-site",
      // Reproduce Preview siteverify success with different hostname telemetry.
      hostname: "different.example.test",
    });
  };
}
