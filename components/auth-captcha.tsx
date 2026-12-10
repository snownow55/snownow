"use client";

import Script from "next/script";
import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { useLanguage } from "./language-provider";

export const captchaSiteKey = process.env.NEXT_PUBLIC_HCAPTCHA_SITE_KEY;
export function useGuestCaptchaAvailable() { return Boolean(captchaSiteKey); }

type HCaptcha = {
  render(container: HTMLElement, options: {
    sitekey: string;
    size: "compact";
    hl: string;
    callback(token: string): void;
    "expired-callback"(): void;
    "error-callback"(): void;
  }): string;
  remove(id: string): void;
};
type CaptchaWindow = Window & { hcaptcha?: HCaptcha; snowVikingCaptchaReady?: () => void };
let initialized = false;
const listeners = new Set<() => void>();

if (typeof window !== "undefined") {
  (window as CaptchaWindow).snowVikingCaptchaReady = () => {
    initialized = true;
    listeners.forEach((listener) => listener());
  };
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

export function AuthCaptcha({ onToken }: { onToken: (token: string) => void }) {
  const { locale, t } = useLanguage();
  const container = useRef<HTMLDivElement>(null);
  const ready = useSyncExternalStore(subscribe, () => initialized, () => false);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    const captcha = (window as CaptchaWindow).hcaptcha;
    if (!ready || !captcha || !container.current || !captchaSiteKey) return;
    const id = captcha.render(container.current, {
      sitekey: captchaSiteKey,
      hl: locale,
      size: "compact",
      callback: (token) => { setFailed(false); onToken(token); },
      "expired-callback": () => onToken(""),
      "error-callback": () => { onToken(""); setFailed(true); },
    });
    return () => { captcha.remove(id); onToken(""); };
  }, [ready, locale, onToken]);

  if (!captchaSiteKey) return null;
  return <>
    <Script src="https://js.hcaptcha.com/1/api.js?onload=snowVikingCaptchaReady&render=explicit"
      onError={() => setFailed(true)} />
    <div ref={container} />
    {failed && <p role="alert" className="text-sm">{t("本人確認を読み込めませんでした。ページを再読み込みしてください。")}</p>}
  </>;
}
