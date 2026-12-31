// Copyright (c) 2026. Licensed under AGPLv3.
import { readdirSync, readFileSync } from "node:fs";
import { afterEach, describe, expect, it } from "vitest";

import { checkLanguage, collectTexts } from "../../scripts/i18n/check.mjs";
import { dayNames, formatNumber, listOf, monthNames, readsRightToLeft, setDeviceLanguages, setLanguage, t, timeAgo, withOldPlurals } from ".";
import { LANGUAGES, resolveLanguage } from "./languages";

/** Translation. See docs/I18N.md. */

afterEach(() => {
  setDeviceLanguages([]);
  setLanguage("en");
});

describe("which language", () => {
  it("follows the device, whatever its region", () => {
    expect(resolveLanguage("system", ["de-AT"])).toBe("de");
    expect(resolveLanguage("system", ["en-GB", "de"])).toBe("en");
    expect(resolveLanguage("system", ["ar-EG"])).toBe("ar");
    expect(resolveLanguage("system", ["pt-BR"])).toBe("pt");
    expect(resolveLanguage("system", ["pt-PT"])).toBe("pt");
    expect(resolveLanguage("system", ["fr_CA"])).toBe("fr");
    expect(resolveLanguage("system", ["he-IL"])).toBe("he");
    expect(resolveLanguage("system", ["iw-IL"])).toBe("he"); // older Android
    expect(resolveLanguage("system", ["id-ID"])).toBe("id");
    expect(resolveLanguage("system", ["in-ID"])).toBe("id"); // older Android
  });

  it("takes the first device language the app has, else English", () => {
    expect(resolveLanguage("system", ["ja-JP", "es-MX"])).toBe("es");
    expect(resolveLanguage("system", ["ja-JP"])).toBe("en");
    expect(resolveLanguage("system", [])).toBe("en");
  });

  it("lets the setting win over the device", () => {
    expect(resolveLanguage("en", ["de-DE"])).toBe("en");
    expect(resolveLanguage("fr", ["en-US"])).toBe("fr");
    expect(resolveLanguage("klingon", ["de-DE"])).toBe("de");
  });
});

describe("translations", () => {
  const locales = new URL("./locales/", import.meta.url);
  const found = collectTexts("src");
  const files = readdirSync(locales).map((f) => f.replace(".json", ""));

  it("has a file for every language offered", () => {
    expect(files.sort()).toEqual(Object.keys(LANGUAGES).sort());
  });

  it("finds the app's text", () => {
    expect(found.texts.size).toBeGreaterThan(500);
  });

  it.each(files)("%s is complete and up to date", (code) => {
    const translations = JSON.parse(readFileSync(new URL(`${code}.json`, locales), "utf8"));
    expect(checkLanguage(code, translations, found).problems).toEqual([]);
  });

  it("falls back to the English text", () => {
    setLanguage("de");
    expect(t("Not in any file: {{x}}", { x: 1 })).toBe("Not in any file: 1");
  });

  it("uses plural forms and contexts", () => {
    expect(t("{{count}} notes moved to Bin", { count: 1 })).toBe("1 note moved to Bin");
    expect(t("{{count}} notes moved to Bin", { count: 3 })).toBe("3 notes moved to Bin");
    expect(t("Archive", { context: "section" })).toBe("Archive");
    setLanguage("de");
    expect(t("{{count}} notes moved to Bin", { count: 1 })).toBe("1 Notiz in den Papierkorb verschoben");
    expect(t("{{count}} notes moved to Bin", { count: 0 })).toBe("0 Notizen in den Papierkorb verschoben");
    expect(t("Archive", { context: "section" })).toBe("Archiv");
  });

  it("translates", () => {
    expect(t("Settings")).toBe("Settings");
    setLanguage("de");
    expect(t("Settings")).toBe("Einstellungen");
    setLanguage("ar");
    expect(t("Settings")).toBe("الإعدادات");
  });
});

describe("numbers and dates", () => {
  it("are English in English", () => {
    expect(formatNumber(1234)).toBe("1,234");
    expect(monthNames()[0]).toBe("Jan");
    expect(dayNames()[0]).toBe("Sun");
    expect(timeAgo(0, 5 * 60_000)).toBe("5 minutes ago");
  });

  it("are German in German", () => {
    setLanguage("de");
    expect(formatNumber(1234)).toBe("1.234");
    expect(formatNumber(5, 1)).toBe("5,0");
    expect(timeAgo(0, 5 * 60_000)).toBe("vor 5 Minuten");
  });
});

describe("right to left", () => {
  it("is for Arabic and Hebrew only", () => {
    for (const language of Object.keys(LANGUAGES) as (keyof typeof LANGUAGES)[]) {
      setLanguage(language);
      expect(readsRightToLeft()).toBe(language === "ar" || language === "he");
    }
  });
});

describe("Indonesian", () => {
  it("has one form for every number", () => {
    setLanguage("id");
    expect(t("{{count}} notes moved to Bin", { count: 1 })).toBe("1 catatan dipindahkan ke Sampah");
    expect(t("{{count}} notes moved to Bin", { count: 1234 })).toBe("1.234 catatan dipindahkan ke Sampah");
  });

  it("tells the archive from archiving", () => {
    setLanguage("id");
    expect(t("Archive")).toBe("Arsipkan");
    expect(t("Archive", { context: "section" })).toBe("Arsip");
  });
});

describe("Hebrew", () => {
  it("has its own forms for one and two", () => {
    setLanguage("he");
    const moved = [1, 2, 3, 20].map((count) => t("{{count}} notes moved to Bin", { count }));
    expect(moved[0]).toContain("הערה אחת");
    expect(moved[1]).toContain("שתי הערות");
    expect(moved[2]).toContain("3 הערות");
    expect(moved[3]).toContain("20 הערות");
  });

  it("isn't English for 20 in older browsers, which call that form \"many\"", () => {
    expect(withOldPlurals({ "{{count}} notes_other": "{{count}} הערות" })["{{count}} notes_many"]).toBe("{{count}} הערות");
  });

  it("uses the ordinary comma, and the digits 0 to 9", () => {
    setLanguage("he");
    expect(listOf(["a", "b"])).toBe("a, b");
    expect(timeAgo(0, 5 * 60_000)).toBe("לפני 5 דקות");
  });
});

describe("Arabic", () => {
  it("has six plural forms", () => {
    setLanguage("ar");
    const moved = [0, 1, 2, 3, 11, 100].map((count) => t("{{count}} notes moved to Bin", { count }));
    expect(new Set(moved).size).toBe(6);
    expect(moved[1]).toContain("ملاحظة واحدة");
    expect(moved[2]).toContain("ملاحظتين");
    expect(moved[3]).toContain("3 ملاحظات");
    expect(moved[4]).toContain("11 ملاحظة");
  });

  it("uses the digits 0 to 9, also where the region writes others", () => {
    setDeviceLanguages(["ar-EG"]);
    setLanguage("ar");
    const shown = [formatNumber(1234.5, 1), timeAgo(0, 5 * 60_000), new Date(Date.UTC(2026, 11, 31)).toLocaleDateString("ar-u-nu-latn")];
    expect(shown.join(" ")).not.toMatch(/[٠-٩۰-۹]/);
  });

  it("keeps inserted words from scrambling the sentence around them", () => {
    const name = "Shopping list!";
    expect(t("Not in any file: {{name}}", { name })).not.toContain("⁨");
    setLanguage("ar");
    expect(t("Not in any file: {{name}}", { name })).toContain(`⁨${name}⁩`);
  });

  it("joins lists with its own comma", () => {
    expect(listOf(["a", "b"])).toBe("a, b");
    setLanguage("ar");
    expect(listOf(["a", "b"])).toBe("a، b");
  });
});
