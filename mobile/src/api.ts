import { guestRequest } from "./guest-api";
import { Capacitor, CapacitorHttp } from "@capacitor/core";
import { supabase } from "./supabase";
import { developmentPosts } from "./development-posts";
const allowedPaths = new Set(["/api/posts", "/api/posts/manage", "/api/account/delete"]);
const development = import.meta.env.VITE_SUPABASE_PROJECT_REF === "viidjrhaoxcvunbfdbni";
const directDevelopmentPosts = import.meta.env.VITE_AUTH_E2E_DEV === "true";
if (directDevelopmentPosts && (!development ||
  import.meta.env.VITE_SUPABASE_URL !== "https://viidjrhaoxcvunbfdbni.supabase.co")) {
  throw new Error("Development posting requires snownow-dev");
}
const expectedOrigin = development
  ? "https://snownow-git-feat-guest-post-isolation-snownow2.vercel.app"
  : "https://snowviking.jp";
const base = new URL(import.meta.env.VITE_API_BASE_URL || expectedOrigin);
const localDevelopment = development && import.meta.env.DEV && base.protocol === "http:"
  && ["localhost", "127.0.0.1"].includes(base.hostname);
if (base.origin !== expectedOrigin && !localDevelopment) throw new Error("Unapproved API origin");
if (base.username || base.password || base.pathname !== "/" || base.search || base.hash) throw new Error("Invalid API base URL");
export function initializeApi() {
  const original = window.fetch.bind(window);
  window.fetch = async (input, init) => {
    if (input === "/api/guest/posts") return guestRequest(base.origin, init);
    // Public read only. Never forward auth headers or a body to this endpoint.
    if (input === "/api/operations/kurodake" && (init?.method ?? "GET") === "GET") {
      if (!Capacitor.isNativePlatform()) return original(base.origin + input, { ...init, credentials: "omit" });
      const result = await CapacitorHttp.request({
        // Preview deliberately returns 404 for this public production-only feed.
        // No caller-supplied URL, query, body or authorization is forwarded.
        url: directDevelopmentPosts ? "https://snowviking.jp/api/operations/kurodake" : base.origin + input,
        method: "GET", headers: { Accept: "application/json" },
        connectTimeout: 8000, readTimeout: 10000, disableRedirects: true,
      });
      return Response.json(result.status === 200 ? result.data : null);
    }
    if (typeof input !== "string" || !allowedPaths.has(input)) return original(input, init);
    if (directDevelopmentPosts) return developmentPosts(supabase, input, init);
    const { data, error } = supabase ? await supabase.auth.getSession() : { data: { session: null }, error: null };
    if (error) throw new Error("Session unavailable");
    const headers = new Headers(init?.headers);
    if (data.session?.access_token) headers.set("Authorization", `Bearer ${data.session.access_token}`);
    headers.set("Accept", "application/json");
    if (Capacitor.isNativePlatform()) {
      headers.set("Origin", "capacitor://localhost");
      const result = await CapacitorHttp.request({ url: base.origin + input, method: init?.method ?? "GET",
        headers: Object.fromEntries(headers), data: typeof init?.body === "string" ? JSON.parse(init.body) : undefined,
        connectTimeout: 15000, readTimeout: 20000, disableRedirects: true });
      return new Response(JSON.stringify(result.data), { status: result.status, headers: { "Content-Type": "application/json" } });
    }
    return original(base.origin + input, { ...init, headers, credentials: "omit", cache: "no-store", redirect: "error" });
  };
}
