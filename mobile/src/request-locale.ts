// Shared legal pages import this for Next metadata. Do not load next/headers in a WebView.
import { initialLocale, languagePreferenceKey } from "../../lib/i18n/locale";
export async function requestLocale() {
  return initialLocale(localStorage.getItem(languagePreferenceKey), navigator.languages);
}
