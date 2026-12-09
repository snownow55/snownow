import { registerPlugin } from "@capacitor/core";

const captcha = registerPlugin<{
  solve(options: { siteKey: string }): Promise<{ token: string }>;
}>("AuthCaptcha");

export async function requestCaptchaToken(): Promise<string | undefined> {
  const siteKey = import.meta.env.VITE_HCAPTCHA_SITE_KEY;
  if (!siteKey) return undefined;
  const { token } = await captcha.solve({ siteKey });
  if (!token) throw new Error("CAPTCHA verification failed");
  return token;
}
