/**
 * Translation. See docs/I18N.md.
 *
 * The English text is the key: `t("Week starts on")`. A missing translation
 * therefore shows English, and en.json holds only what English itself needs,
 * which is plurals.
 *
 * Nothing here imports React or Capacitor, so src/domain can use it and the
 * tests run it under plain Node (in English).
 *
 * `t` reads the language when it is called. Call it while rendering, never at
 * the top of a module; mark text in a module-level constant with `msg` and
 * pass it to `t` where it is shown.
 */

import i18next, { type FormatterModule } from "i18next";

import { baseLanguage, isRightToLeft, type Language, LANGUAGES, resolveLanguage } from "./languages";
import ar from "./locales/ar.json";
import de from "./locales/de.json";
import en from "./locales/en.json";
import es from "./locales/es.json";
import fr from "./locales/fr.json";
import he from "./locales/he.json";
import id from "./locales/id.json";
import pt from "./locales/pt.json";

/** Writes numbers the way the language does: 1,234 or 1.234. */
const numbers: FormatterModule = {
  type: "formatter",
  init: () => {},
  add: () => {},
  addCached: () => {},
  format: (value: unknown, _format, language) =>
    typeof value === "number"
      ? value.toLocaleString(language === currentLanguage() ? currentLocale() : withWesternDigits(language ?? "en"))
      : String(value),
};

/**
 * Browsers from before 2023 give Hebrew a fourth form, "many", for 20, 30 and
 * so on. It reads as "other", but without an entry it would show English.
 */
export const withOldPlurals = (texts: Record<string, string>): Record<string, string> => ({
  ...texts,
  ...Object.fromEntries(
    Object.entries(texts).filter(([key]) => key.endsWith("_other")).map(([key, text]) => [key.replace(/_other$/, "_many"), text]),
  ),
});

const i18n = i18next.createInstance().use(numbers);

void i18n.init({
  lng: "en",
  fallbackLng: "en",
  resources: {
    ar: { translation: ar },
    de: { translation: de },
    en: { translation: en },
    es: { translation: es },
    fr: { translation: fr },
    he: { translation: withOldPlurals(he) },
    id: { translation: id },
    pt: { translation: pt },
  },
  // The keys are sentences, so "." and ":" in them are just punctuation.
  keySeparator: false,
  nsSeparator: false,
  // React escapes what it renders; escaping here too would show &amp;.
  interpolation: { escapeValue: false, alwaysFormat: true },
  // Synchronous: the text is bundled, and `t` must work straight away.
  initAsync: false,
});

export type TranslationValues = Record<string, string | number>;

/**
 * Translate. `{{name}}` in the text is filled from `values`; with a `count`,
 * the plural form for that number is used (en.json and each language need the
 * `_one`, `_other` … forms). `context` tells apart uses of the same English.
 */
export function t(text: string | Message, values?: TranslationValues & { context?: string }): string {
  return i18n.t(text as string, values && readsRightToLeft() ? isolated(values) : values ?? {}) as string;
}

/**
 * Keeps what is filled into an Arabic or Hebrew sentence together. Without it a date
 * after such a word reads backwards (31-12-2026 shows as 2026-12-31), and
 * an English habit name drags the punctuation beside it along. The two
 * characters are invisible: "first strong isolate" and "pop isolate".
 */
const isolate = (text: string): string => `\u2068${text}\u2069`;

const isolated = (values: TranslationValues): TranslationValues =>
  Object.fromEntries(
    Object.entries(values).map(([name, value]) => [name, name !== "context" && typeof value === "string" ? isolate(value) : value]),
  );

/** `t`, but always in English, for files other programs read (CSV). */
export function inEnglish(text: string | Message, values?: TranslationValues): string {
  return i18n.t(text as string, { ...values, lng: "en" }) as string;
}

/** A text in every language the app has, to recognise one that was stored translated. */
export const inEveryLanguage = (text: string | Message): string[] =>
  Object.keys(LANGUAGES).map((lng) => i18n.t(text as string, { lng }) as string);

/**
 * Text marked by `msg` and not translated yet. It is a plain string when the
 * app runs; the type only stops it being shown without going through `t`.
 */
export type Message = { readonly __untranslated: true };

/** Marks text to be translated later by `t`, e.g. in a module-level constant. */
export const msg = (text: string): Message => text as unknown as Message;

// ── Which language ─────────────────────────────────────────────────────────

let deviceTags: readonly string[] = [];
const listeners = new Set<() => void>();

export const currentLanguage = (): Language => i18n.language as Language;

/** Whether the app is laid out from right to left, for code that moves or points sideways. */
export const readsRightToLeft = (): boolean => isRightToLeft(currentLanguage());

/** The device's languages, best first. Set once at launch, before `setLanguage`. */
export function setDeviceLanguages(tags: readonly string[]): void {
  deviceTags = tags;
}

/** Follow the Language setting: "system", or a language code. */
export function setLanguage(setting: string): void {
  const next = resolveLanguage(setting, deviceTags);
  if (typeof document !== "undefined") {
    document.documentElement.lang = next;
    document.documentElement.dir = isRightToLeft(next) ? "rtl" : "ltr";
  }
  if (next === i18n.language) return;
  void i18n.changeLanguage(next);
  listeners.forEach((listener) => listener());
}

export function subscribeToLanguage(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

// ── Numbers and dates ──────────────────────────────────────────────────────

/**
 * Arabic in some regions writes ٠١٢٣ by itself. The app uses 0-9 everywhere,
 * because number boxes, charts and the widgets can't all switch.
 */
const withWesternDigits = (locale: string): string =>
  isRightToLeft(baseLanguage(locale)) ? new Intl.Locale(locale, { numberingSystem: "latn" }).toString() : locale;

/** The device's own region when it speaks this language (de-CH), else just the language. For numbers. */
export function currentLocale(): string {
  const language = currentLanguage();
  const own = deviceTags.find((tag) => baseLanguage(tag) === language)?.replace("_", "-");
  return withWesternDigits(own ?? language);
}

/** The language without a region, for dates and times: "en" says Sep where en-GB says Sept. */
export const dateLocale = (): string => withWesternDigits(currentLanguage());

/** "1,234". With `decimals`, exactly that many: formatNumber(5, 1) is "5.0". */
export const formatNumber = (n: number, decimals?: number): string =>
  n.toLocaleString(currentLocale(), decimals === undefined ? undefined : { minimumFractionDigits: decimals, maximumFractionDigits: decimals });

/** Whether this language writes 5:00 PM rather than 17:00. */
export const usesTwelveHourClock = (): boolean =>
  new Intl.DateTimeFormat(dateLocale(), { hour: "numeric" }).resolvedOptions().hour12 ?? false;

/** AM or PM, as this language writes it. */
export function dayPeriod(hour: number): string {
  if (currentLanguage() === "en") return hour < 12 ? "AM" : "PM";
  const parts = new Intl.DateTimeFormat(dateLocale(), { hour: "numeric", hour12: true, timeZone: "UTC" })
    .formatToParts(new Date(Date.UTC(2023, 0, 1, hour)));
  return parts.find((part) => part.type === "dayPeriod")?.value ?? "";
}

/** "Mon, Wed, Fri". Arabic has its own comma. */
export const listOf = (items: readonly string[]): string => items.join(currentLanguage() === "ar" ? "، " : ", ");

/** "5 minutes ago", "3 days ago", and within the first minute "this minute". */
export function timeAgo(then: Date | number, now: number = Date.now()): string {
  const minutes = Math.max(0, Math.round((now - Number(then)) / 60_000));
  const [amount, unit]: [number, Intl.RelativeTimeFormatUnit] =
    minutes < 60 ? [minutes, "minute"] : minutes < 24 * 60 ? [Math.round(minutes / 60), "hour"] : [Math.round(minutes / (24 * 60)), "day"];
  return new Intl.RelativeTimeFormat(dateLocale(), { numeric: minutes ? "always" : "auto" }).format(-amount, unit);
}

/** Kept, since lists of days ask often. */
const names = new Map<string, readonly string[]>();
function calendarNames(options: Intl.DateTimeFormatOptions, dates: Date[]): readonly string[] {
  const key = `${currentLanguage()} ${JSON.stringify(options)}`;
  let found = names.get(key);
  if (!found) {
    const format = new Intl.DateTimeFormat(dateLocale(), { ...options, timeZone: "UTC" });
    // Some languages write short names with a full stop, which the app adds nowhere else.
    found = dates.map((date) => format.format(date).replace(/\.$/, ""));
    names.set(key, found);
  }
  return found;
}

/** January to December. */
export const monthNames = (style: "short" | "long" = "short"): readonly string[] =>
  calendarNames({ month: style }, Array.from({ length: 12 }, (_, month) => new Date(Date.UTC(2023, month, 1))));

/** Month names for the tightest charts. Arabic has no abbreviations of its own, so it uses the widgets' cut-down ones. */
export const compactMonthNames = (): readonly string[] =>
  currentLanguage() === "ar"
    ? ["يناير", "فبر", "مار", "أبر", "مايو", "يون", "يول", "أغس", "سبتم", "أكت", "نوف", "ديس"]
    : monthNames();

/** Sunday to Saturday, as JavaScript numbers them. 1 January 2023 was a Sunday. */
export const dayNames = (style: "short" | "long" | "narrow" = "short"): readonly string[] =>
  calendarNames({ weekday: style }, Array.from({ length: 7 }, (_, day) => new Date(Date.UTC(2023, 0, 1 + day))));
