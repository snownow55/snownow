import { cookies, headers } from "next/headers";
import { cache } from "react";
import { headerLanguages, initialLocale, languagePreferenceKey } from "./locale";

export const requestLocale = cache(async () => {
  const [requestCookies, requestHeaders] = await Promise.all([cookies(), headers()]);
  return initialLocale(requestCookies.get(languagePreferenceKey)?.value, headerLanguages(requestHeaders.get("accept-language")));
});
