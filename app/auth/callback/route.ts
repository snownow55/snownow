import { NextResponse } from "next/server";
import { serverSupabase } from "@/lib/supabase-server";
import { siteOrigin, isAllowedPostOrigin } from "@/lib/site-origin";
import { safeNext } from "@/lib/auth-policy";
import { headerLanguages, initialLocale, languagePreferenceKey } from "@/lib/i18n/locale";

// A mail preview or repeated navigation must not consume a recovery code.
function recoveryLink(request: Request) {
  const query = new URL(request.url).searchParams;
  return query.get("type") === "recovery" && query.has("code") && !query.has("token_hash");
}

export async function GET(request: Request) {
  if (!recoveryLink(request)) return complete(request);
  const lang = initialLocale(null, headerLanguages(request.headers.get("accept-language")));
  const labels = {
    ja: "パスワードの再設定に進む", en: "Continue to reset password",
    "zh-Hans": "继续重置密码", "zh-Hant": "繼續重設密碼",
  };
  const nonce = crypto.randomUUID();
  return new Response(`<!doctype html><html lang="${lang}"><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>SNOW VIKING</title>
<style nonce="${nonce}">body{text-align:center;margin:20vh auto;color:#087985;font:600 18px sans-serif}
button{font:inherit;border:0;border-radius:12px;padding:1em;background:#b54910;color:white}</style>
<p>SNOW VIKING</p><form method="post"><button>${labels[lang]}</button></form>
<script nonce="${nonce}">
const button = document.querySelector("button");
document.forms[0].onsubmit = () => { button.disabled = true; };
onpageshow = () => { button.disabled = false; };
try {
  const pref = localStorage.getItem("${languagePreferenceKey}");
  const labels = ${JSON.stringify(labels)};
  if (Object.hasOwn(labels, pref)) {
    document.documentElement.lang = pref;
    button.textContent = labels[pref];
  }
} catch {}
</script></html>`, { headers: {
    "Content-Type": "text/html; charset=utf-8",
    "Cache-Control": "private, no-store",
    "Referrer-Policy": "same-origin",
    "Content-Security-Policy": `default-src 'none'; script-src 'nonce-${nonce}'; style-src 'nonce-${nonce}'; form-action 'self'; frame-ancestors 'none'; base-uri 'none'`,
  } });
}

export async function POST(request: Request) {
  if (!recoveryLink(request) || !isAllowedPostOrigin(request.url, request.headers.get("origin")))
    return new Response(null, { status: 403 });
  return complete(request);
}

async function complete(request: Request) {
  const url = new URL(request.url);
  const origin = siteOrigin(request.url);
  if (!origin)
    return Response.json(
      { error: "Site URL is not configured" },
      { status: 503 },
    );
  const client = await serverSupabase();
  const code = url.searchParams.get("code");
  const token = url.searchParams.get("token_hash");
  const type = url.searchParams.get("type");
  let sessionEstablished = false;
  let recovery = type === "recovery";
  let signupSignIn = false;
  if (client && token && (type === "signup" || type === "recovery")) {
    const { data, error } = await client.auth.verifyOtp({ token_hash: token, type });
    sessionEstablished = !error && !!data.session;
    signupSignIn = !error && !data.session && type === "signup";
  } else if (
    client &&
    code &&
    (!type || type === "signup" || type === "recovery")
  ) {
    const { data, error } = await client.auth.exchangeCodeForSession(code);
    sessionEstablished = !error && !!data.session;
    recovery ||= "redirectType" in data && data.redirectType === "recovery";
    // Supabase may already have confirmed the email before the browser
    // reaches this callback. A missing or consumed PKCE flow proves neither
    // failure of email verification nor ownership of an authenticated session.
    signupSignIn = !recovery && (
      error?.code === "pkce_code_verifier_not_found" ||
      error?.code === "flow_state_not_found" ||
      error?.code === "bad_code_verifier"
    );
  }
  const next = safeNext(url.searchParams.get("next"));
  const destination = sessionEstablished
    ? recovery ? "/reset-password" : next
    : signupSignIn
      ? "/login?" + new URLSearchParams({ notice: "signup-sign-in", next })
      : "/login?error=callback";
  const response = NextResponse.redirect(new URL(destination, origin), request.method === "POST" ? 303 : 307);
  response.headers.set("Cache-Control", "no-store");
  response.headers.set("Referrer-Policy", "no-referrer");
  return response;
}
