import { NextResponse } from "next/server";
import { serverSupabase } from "@/lib/supabase-server";
import { siteOrigin } from "@/lib/site-origin";
import { safeNext } from "@/lib/auth-policy";
export async function GET(request: Request) {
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
  const response = NextResponse.redirect(new URL(destination, origin));
  response.headers.set("Cache-Control", "no-store");
  response.headers.set("Referrer-Policy", "no-referrer");
  return response;
}
