export const languages = ["ja", "en", "zh-Hans", "zh-Hant"] as const;
export type Locale = (typeof languages)[number];
export const languageNames: Record<Locale, string> = {
  ja: "日本語", en: "English", "zh-Hans": "简体中文", "zh-Hant": "繁體中文",
};
export const languagePreferenceKey = "snow-viking-language";

export function isLocale(value: unknown): value is Locale {
  return languages.some((language) => language === value);
}

export function initialLocale(preference: unknown, acceptedLanguages: readonly string[]): Locale {
  if (isLocale(preference)) return preference;
  for (const tag of acceptedLanguages) {
    try {
      const locale = new Intl.Locale(tag.trim().replaceAll("_", "-"));
      if (locale.language === "zh") {
        // An explicit script takes priority over the region, e.g. zh-Hans-HK.
        const script = locale.maximize().script;
        if (script === "Hans" || script === "Hant") return `zh-${script}`;
      }
      if (isLocale(locale.language)) return locale.language;
    } catch { /* Ignore wildcards and malformed Accept-Language entries. */ }
  }
  return "ja";
}

export function headerLanguages(header: string | null): string[] {
  return (header ?? "").split(",").map((entry) => {
    const [tag, ...params] = entry.split(";");
    const quality = params.find((param) => param.trim().startsWith("q="));
    return { tag, quality: quality === undefined ? 1 : Number(quality.trim().slice(2)) };
  }).filter(({ quality }) => quality > 0 && quality <= 1)
    .sort((a, b) => b.quality - a.quality).map(({ tag }) => tag);
}
