export const languages = ["ja", "en"] as const;
export type Locale = (typeof languages)[number];
export const languagePreferenceKey = "snow-viking-language";

export function isLocale(value: unknown): value is Locale {
  return languages.some((language) => language === value);
}

export function initialLocale(preference: unknown, acceptedLanguages: readonly string[]): Locale {
  if (isLocale(preference)) return preference;
  for (const tag of acceptedLanguages) {
    const language = tag.trim().toLowerCase().split("-")[0];
    if (isLocale(language)) return language;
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
