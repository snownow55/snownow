import { registerPlugin } from "@capacitor/core";

const captcha = registerPlugin<{
  solve(options: { siteKey: string; development?: boolean }): Promise<{ token: string }>;
}>("AuthCaptcha");

export async function requestCaptchaToken(): Promise<string | undefined> {
  const siteKey = import.meta.env.VITE_HCAPTCHA_SITE_KEY;
  if (!siteKey) return undefined;
  const development = import.meta.env.VITE_SUPABASE_PROJECT_REF === "viidjrhaoxcvunbfdbni";
  const { token } = await captcha.solve({ siteKey, development });
  if (!token) throw new Error("CAPTCHA verification failed");
  return token;
}
