import type { Locale } from "../../lib/i18n/locale";
import { registerPlugin } from "@capacitor/core";

const captcha = registerPlugin<{
  solve(options: { siteKey: string; language: string; development?: boolean }): Promise<{ token: string }>;
}>("AuthCaptcha");

export async function requestCaptchaToken(locale: Locale): Promise<string | undefined> {
  const siteKey = import.meta.env.VITE_HCAPTCHA_SITE_KEY;
  if (!siteKey) return undefined;
  const development = import.meta.env.VITE_SUPABASE_PROJECT_REF === "viidjrhaoxcvunbfdbni";
  const language = locale === "zh-Hans" ? "zh-CN" : locale === "zh-Hant" ? "zh-TW" : locale;
  const { token } = await captcha.solve({ siteKey, development, language });
  if (!token) throw new Error("CAPTCHA verification failed");
  return token;
}
