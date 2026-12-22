if ((process.env.CM_BUILD_ID || process.env.CM_BRANCH) && process.env.CM_BRANCH !== "release/ios-1.0.3") {
  throw new Error("Select release/ios-1.0.3 for the iOS candidate");
}
const developmentRef = "viidjrhaoxcvunbfdbni";
const developmentSupabase = `https://${developmentRef}.supabase.co`;
const developmentPreview = "https://snownow-git-feat-guest-post-isolation-snownow2.vercel.app";
const env = process.env;
if (env.VITE_AUTH_E2E_DEV !== "true" || env.VITE_SUPABASE_PROJECT_REF !== developmentRef ||
    env.VITE_SUPABASE_URL !== developmentSupabase || env.VITE_API_BASE_URL !== developmentPreview) {
  throw new Error("Auth E2E requires the exact snownow-dev and development Preview configuration");
}
if (!/^sb_publishable_[A-Za-z0-9_-]+$/.test(env.VITE_SUPABASE_PUBLISHABLE_KEY ?? "") ||
    !/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(env.VITE_HCAPTCHA_SITE_KEY ?? "")) {
  throw new Error("Development publishable key and hCaptcha site key are required");
}
if (Object.entries(env).some(([name, value]) => name.startsWith("VITE_") &&
    (/SECRET|SERVICE|TOKEN|PASSWORD|BYPASS|SHARE|VERCEL|COOKIE/i.test(name) || value?.startsWith("sb_secret_")))) {
  throw new Error("Refused privileged credential in mobile build environment");
}
if (env.VITE_HCAPTCHA_SITE_KEY !== "0c02314c-2740-42b8-9b7c-798e7098b1d6") throw new Error("Expected development hCaptcha site key");
if (!process.argv.includes("--offline")) {
  const gate = await fetch(developmentPreview + "/api/guest/posts", {
    redirect: "manual", signal: AbortSignal.timeout(10000),
  });
  if (gate.status !== 302 || new URL(gate.headers.get("location") || "/", developmentPreview).origin !== "https://vercel.com") throw new Error("Expected protected development Preview");
  const response = await fetch(`${developmentSupabase}/auth/v1/settings`, {
    headers: { apikey: env.VITE_SUPABASE_PUBLISHABLE_KEY },
    redirect: "error",
    signal: AbortSignal.timeout(8000),
  });
  if (!response.ok) throw new Error("Development Auth rejected the configured publishable key");
}
console.log("IOS_DEVELOPMENT_AUTH_PREFLIGHT_PASSED");
