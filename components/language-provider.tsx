"use client";

import { createContext, useContext, useEffect, useState, useSyncExternalStore, type ReactNode } from "react";
import { isLocale, languagePreferenceKey, type Locale } from "@/lib/i18n/locale";
import { translate } from "@/lib/i18n/messages";
import { regionLabel, resortLabel } from "@/lib/i18n/place-names";

const japaneseContext: { locale: Locale; setLocale: (locale: Locale) => void } = {
  locale: "ja", setLocale: () => {},
};
const LanguageContext = createContext(japaneseContext);

export function JapaneseContent({ children }: { children: ReactNode }) {
  return <LanguageContext.Provider value={japaneseContext}>{children}</LanguageContext.Provider>;
}

function subscribeToLanguage(listener: () => void) {
  window.addEventListener("storage", listener);
  return () => window.removeEventListener("storage", listener);
}

function storedLanguage(): Locale | undefined {
  try {
    const preference = window.localStorage.getItem(languagePreferenceKey);
    return isLocale(preference) ? preference : undefined;
  } catch {
    return undefined;
  }
}

export function LanguageProvider({ initial, children }: { initial: Locale; children: ReactNode }) {
  const [selection, setSelection] = useState<Locale>();
  const stored = useSyncExternalStore(subscribeToLanguage, storedLanguage, () => undefined);
  const locale = selection ?? stored ?? initial;

  useEffect(() => {
    document.documentElement.lang = locale;
  }, [locale]);

  function select(next: Locale) {
    setSelection(next);
    document.cookie = `${languagePreferenceKey}=${next}; Path=/; Max-Age=31536000; SameSite=Lax${location.protocol === "https:" ? "; Secure" : ""}`;
    try {
      window.localStorage.setItem(languagePreferenceKey, next);
    } catch { /* Cookie storage can still keep the selection. */ }
  }

  return <LanguageContext.Provider value={{ locale, setLocale: select }}>{children}</LanguageContext.Provider>;
}

export function useLanguage() {
  const { locale, setLocale } = useContext(LanguageContext);
  return {
    locale,
    setLocale,
    t: (source: string, values?: Record<string, string | number>) => translate(locale, source, values),
    resortName: (resort: { name: string; display_name: string }) => resortLabel(locale, resort),
    regionName: (region: { code: string; name: string }) => regionLabel(locale, region),
  };
}

export function Message({ text }: { text: string }) {
  const { t } = useLanguage();
  return t(text);
}

export function LanguageSelect() {
  const { locale, setLocale, t } = useLanguage();
  return (
    <label className="inline-flex min-h-11 items-center gap-2 text-xs">
      <span>{t("表示言語")}</span>
      <select className="rounded-md border border-brand/20 bg-white px-2 py-1" value={locale}
        onChange={(event) => setLocale(event.target.value === "en" ? "en" : "ja")}>
        <option value="ja" lang="ja">日本語</option>
        <option value="en" lang="en">English</option>
      </select>
    </label>
  );
}
