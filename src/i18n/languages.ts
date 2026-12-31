/**
 * The languages the app is translated into. To add one: add it here, add
 * `locales/<code>.json`, import that in index.ts, and run `pnpm i18n:check`.
 */

/** Each language under its own name, as the Language setting lists them. */
export const LANGUAGES = {
  en: "English",
  ar: "العربية",
  de: "Deutsch",
  es: "Español",
  fr: "Français",
  he: "עברית",
  id: "Bahasa Indonesia",
  pt: "Português (Brasil)",
} as const;

export type Language = keyof typeof LANGUAGES;

/** Written from right to left. */
export const isRightToLeft = (language: string): boolean => language === "ar" || language === "he";

/** Older Android's codes for Hebrew and Indonesian. */
const OLD_CODES: Record<string, string> = { iw: "he", in: "id" };

/** A language tag without its region: "de" for "de-AT". */
export function baseLanguage(tag: string): string {
  const base = tag.toLowerCase().split(/[-_]/)[0];
  return OLD_CODES[base] ?? base;
}

/** The stored setting: a language, or whatever the device uses. */
export type LanguageSetting = Language | "system";

export const isLanguage = (value: string): value is Language => Object.keys(LANGUAGES).includes(value);

/**
 * The language to show. `deviceTags` are the device's languages, best first
 * ("de-AT", "en-GB"): the first one the app has wins, and English is the fallback.
 */
export function resolveLanguage(setting: string, deviceTags: readonly string[]): Language {
  if (isLanguage(setting)) return setting;
  for (const tag of deviceTags) {
    const base = baseLanguage(tag);
    if (isLanguage(base)) return base;
  }
  return "en";
}
