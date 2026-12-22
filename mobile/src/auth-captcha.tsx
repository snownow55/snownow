import { useState } from "react";
import { useLanguage } from "@/components/language-provider";
import { useNativeText } from "./native-text";
import { requestCaptchaToken } from "./captcha";

export const captchaSiteKey = import.meta.env.VITE_HCAPTCHA_SITE_KEY;

export function AuthCaptcha({ onToken }: { onToken: (token: string) => void }) {
  const { locale } = useLanguage();
  const t = useNativeText();
  const [state, setState] = useState<"idle" | "busy" | "verified" | "error">("idle");

  async function verify() {
    onToken("");
    setState("busy");
    try {
      const token = await requestCaptchaToken(locale);
      if (!token) throw new Error("Missing CAPTCHA token");
      onToken(token);
      setState("verified");
    } catch {
      setState("error");
    }
  }

  if (!captchaSiteKey) return null;
  return <div className="space-y-2">
    <button type="button" className="ui-secondary"
      disabled={state === "busy" || state === "verified"}
      onClick={() => void verify()}>
      {t(state === "verified" ? "本人確認済み" : "本人確認")}
    </button>
    {state === "error" && <p role="alert" className="text-sm">{t("本人確認を完了できませんでした。もう一度お試しください。")}</p>}
  </div>;
}
