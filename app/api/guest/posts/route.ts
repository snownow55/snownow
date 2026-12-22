import "server-only";
import { createHash, createHmac, randomBytes } from "node:crypto";
import { isIP } from "node:net";
import { NextRequest, NextResponse } from "next/server";
import { createClient } from "@supabase/supabase-js";
import { validPost } from "@/lib/app-post-validation";
import { validEdit } from "@/lib/post-edit";
import { isAllowedPostOrigin } from "@/lib/site-origin";
import { readPostBody } from "@/lib/post-body";
import { verifyGuestCaptcha } from "@/lib/guest-captcha";

function reply(data: unknown, status = 200) {
  return NextResponse.json(data, { status, headers: { "Cache-Control": "private, no-store" } });
}

function database() {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL?.replace(/\/$/, "");
  const credential = process.env.GUEST_SUPABASE_SERVICE_KEY;
  const expected = process.env.VERCEL_ENV === "production"
    ? "https://rtgqyctqjfoercdymssd.supabase.co" : "https://viidjrhaoxcvunbfdbni.supabase.co";
  const local = process.env.NODE_ENV === "development" && !process.env.VERCEL && url === "http://127.0.0.1:54321";
  if (!credential || !url || (url !== expected && !local)) return null;
  return createClient(url, credential, {
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
    global: { fetch: (input, init) => fetch(input, {
      ...init, cache: "no-store", redirect: "error", signal: AbortSignal.timeout(5000),
    }) },
  });
}

async function handle(request: NextRequest) {
  const read = request.method === "GET";
  // Native HTTP has no browser cookie contract. Never use ambient cookies for native requests.
  const native = request.headers.get("origin") === "capacitor://localhost";
  const auth = request.headers.get("authorization");
  const key = native && process.env.NATIVE_APP_API_ENABLED === "true"
    ? /^Guest ([a-f0-9]{64})$/.exec(auth ?? "")?.[1] : undefined;
  if (native ? !key : auth !== null) return reply({ error: "Forbidden" }, 403);
  const origin = read && !native ? request.headers.get("x-guest-status") : request.headers.get("origin");
  if (!origin || (!native && !isAllowedPostOrigin(request.url, origin)) ||
      (read && !native && request.headers.has("sec-fetch-site") && request.headers.get("sec-fetch-site") !== "same-origin")) return reply({ error: "Forbidden" }, 403);
  const secure = origin.startsWith("https:");
  const cookie = secure ? "__Host-sv-guest" : "sv-local-guest";
  const saved = native ? key : request.cookies.get(cookie)?.value;
  const existing = saved && /^[a-f0-9]{64}$/.test(saved) ? saved : null;
  if (read && !existing && request.headers.has("x-guest-owner")) return reply({ ids: [] });
  if (!read && !existing) return reply({ error: "Guest session required" }, 403);

  const sitekey = process.env.NEXT_PUBLIC_HCAPTCHA_SITE_KEY;
  const secret = process.env.GUEST_HCAPTCHA_SECRET;
  const client = database();
  const unavailable = () => reply({ enabled: false }, 503);
  if (!client) return unavailable();
  const db = client;
  const token = existing ?? randomBytes(32).toString("hex");
  const token_hash_in = createHash("sha256").update(native ? "ios:" + token : token).digest("hex");
  async function rpc(op: string, args: Record<string, unknown> = {}) {
    const { data, error } = await db.rpc("guest_post_operation", { op, token_hash_in, ...args });
    if (error) {
      if (process.env.VERCEL_ENV === "preview") console.warn("guest.rpc", {
        op, code: /^[A-Z0-9]{5}$|^PGRST[0-9]{3}$/.test(error.code) ? error.code : "unknown",
      });
      throw new Error(error.code);
    }
    return data;
  }

  if (read) {
    const status = await rpc("status");
    const enabled = !!(secret && sitekey && status?.enabled === true);
    const response = reply({ ...status, enabled });
    if (enabled && !existing) response.cookies.set(cookie, token, {
      secure, httpOnly: true, sameSite: "strict", path: "/", maxAge: 365 * 86400,
    });
    return response;
  }

  if (request.headers.get("content-type")?.split(";")[0].trim() !== "application/json")
    return reply({}, 415);
  const raw = await readPostBody(request).catch(() => null);
  if (raw === null) return reply({}, 413);
  let body;
  try { body = JSON.parse(raw); } catch { return reply({}, 400); }
  if (!body || typeof body !== "object" || Array.isArray(body)) return reply({}, 400);
  if (request.method !== "POST") {
    const editing = request.method === "PATCH";
    if (!Number.isSafeInteger(body.id) || body.id <= 0 || Object.keys(body).length !== (editing ? 2 : 1)
        || (editing && !validEdit(body.fields))) return reply({}, 400);
    const ok = await rpc(editing ? "edit" : "delete", { post_id: body.id, payload: body.fields });
    return ok === true ? reply({ ok }) : reply({}, 404);
  }

  if (!secret || !sitekey) return unavailable();
  const { captchaToken, ...payload } = body;
  if (!validPost(payload) || typeof captchaToken !== "string" || !captchaToken || captchaToken.length > 8192)
    return reply({}, 400);
  // Never accept a client-supplied forwarding chain. Only Vercel or local development.
  const ip = process.env.VERCEL === "1" ? request.headers.get("x-vercel-forwarded-for")
    : process.env.NODE_ENV === "development" ? "127.0.0.1" : null;
  if (!ip || !isIP(ip)) return unavailable();
  const ip_hash_in = createHmac("sha256", secret).update("guest-ip:" + ip).digest("hex");
  const window = await rpc("attempt", { ip_hash_in });
  if (window?.limited) return reply({ limited: true }, 429);
  if (window?.enabled !== true) return unavailable();
  if (window.allowed !== true) return reply(window, 429);
  const preview = process.env.VERCEL_ENV === "preview";
  const verified = await verifyGuestCaptcha(captchaToken, sitekey, secret,
    fetch, (reason, status, codes) => {
      if (preview) console.warn("guest.siteverify", { reason, status, codes });
    });
  if (!verified)
    return reply({ error: "Captcha failed" }, 403);
  if (preview) console.info("guest.siteverify passed");
  const result = await rpc("create", { payload });
  if (preview) console.info("guest.create", { saved: result?.ok === true });
  if (result?.allowed === false) return reply(result, 429);
  return result?.ok === true ? reply({ ok: true }, 201) : unavailable();
}

async function route(request: NextRequest) {
  try { return await handle(request); }
  catch (e) {
    const code = e instanceof Error ? e.message : "";
    return reply({}, code === "42501" ? 403 : ["22023", "23514"].includes(code) ? 400 : 503);
  }
}
export { route as GET, route as POST, route as PATCH, route as DELETE };
