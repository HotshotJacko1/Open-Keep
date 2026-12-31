// Copyright (c) 2026. Licensed under AGPLv3.
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

import { LANGUAGES } from "./languages";

/**
 * The phones' widgets, their setup screens, the iOS permission prompts and the
 * Windows tray have their text in Android, iOS and Rust files, which the web
 * app's translation checks don't read. These make sure each language has all
 * of it, and that nothing shown is written straight into a layout or the code.
 * Each platform follows the app's Language setting (lib/widget-options.ts,
 * lib/language-setting.ts).
 */

/** Arabic counts in six forms, Hebrew in three, Indonesian in one. The others need two: "many" in Spanish, French and Portuguese is for millions. */
const FORMS = (language: string) =>
  ({ ar: ["zero", "one", "two", "few", "many", "other"], he: ["one", "two", "other"], id: ["other"] })[language] ?? ["one", "other"];
const ALL = Object.keys(LANGUAGES);
const translated = ALL.filter((language) => language !== "en");
const read = (path: string) => readFileSync(path, "utf8");

function filesUnder(folder: string, extension: string): string[] {
  return readdirSync(folder, { withFileTypes: true }).flatMap((entry) => {
    const path = join(folder, entry.name);
    return entry.isDirectory() ? filesUnder(path, extension) : path.endsWith(extension) ? [path] : [];
  });
}

/** %1$d, %s, %lld … in the order a translation may not change unless numbered. */
const placeholders = (text: string) => (text.match(/%(?:\d+\$)?(?:lld|[ds@])/g) ?? []).sort();

/** Android's resource folder for a language. It knows Hebrew and Indonesian only by their old codes, iw and in. */
const valuesFor = (language: string) => `values-${{ he: "iw", id: "in" }[language] ?? language}`;

const RES = "android/app/src/main/res";
const ANDROID_FILES = ["widget_strings.xml", "widget_preview_strings.xml"];
const KOTLIN = "android/app/src/main/java/com/jackbarkerapps/openkeep";
const WIDGETS = "ios/App/OpenKeepWidget";

/** Every translatable Android text by name; a plural's items as name/one. */
function androidTexts(folder: string): Map<string, string> {
  const out = new Map<string, string>();
  for (const file of ANDROID_FILES) {
    const xml = read(`${RES}/${folder}/${file}`).replace(/<!--[\s\S]*?-->/g, "");
    for (const [, name, text] of xml.matchAll(/<string name="(\w+)">([\s\S]*?)<\/string>/g)) out.set(name, text);
    for (const [, name, body] of xml.matchAll(/<plurals name="(\w+)">([\s\S]*?)<\/plurals>/g)) {
      for (const [, quantity, text] of body.matchAll(/<item quantity="(\w+)">([\s\S]*?)<\/item>/g)) out.set(`${name}/${quantity}`, text);
    }
  }
  return out;
}

/** An iOS .strings file, key to text. */
function strings(file: string): Map<string, string> {
  const pairs = [...read(file).replace(/\/\*[\s\S]*?\*\//g, "").matchAll(/^"(.*)" = "(.*)";$/gm)].map((m) => [m[1], m[2]] as const);
  expect(new Set(pairs.map(([key]) => key)).size, `${file} has a text twice`).toBe(pairs.length);
  return new Map(pairs);
}

/** The language list in a native source file. */
const languagesIn = (file: string, list: RegExp) => [...list.exec(read(file))![1].matchAll(/"(\w+)"/g)].map((m) => m[1]);

describe("Android text", () => {
  const english = androidTexts("values");

  it.each(translated)("is all there in %s, with the same placeholders", (language) => {
    const texts = androidTexts(valuesFor(language));
    const names = (map: Map<string, string>) =>
      [...new Set([...map.keys()].map((k) => k.replace(/\/(?:zero|one|two|few|many)$/, "/other")))].sort();
    expect(names(texts)).toEqual(names(english));
    for (const [name, text] of texts) {
      expect(text.trim(), name).not.toBe("");
      expect(text, `${name}: an apostrophe needs a backslash`).not.toMatch(/(?<!\\)'/);
      expect(placeholders(text), name).toEqual(placeholders(english.get(name) ?? english.get(name.replace(/\/\w+$/, "/other"))!));
    }
    for (const name of new Set([...texts.keys()].filter((k) => k.includes("/")).map((k) => k.split("/")[0]))) {
      for (const form of FORMS(language)) expect(texts.has(`${name}/${form}`), `${name}/${form}`).toBe(true);
    }
  });

  it("has no apostrophe without a backslash in English either", () => {
    for (const [name, text] of english) expect(text, name).not.toMatch(/(?<!\\)'/);
  });

  it("leaves only names and ids untranslated", () => {
    const xml = read(`${RES}/values/strings.xml`);
    expect(xml).not.toMatch(/<string name="\w+">/);
  });

  it("is never written straight into a layout", () => {
    for (const file of filesUnder(`${RES}/layout`, ".xml")) {
      expect(read(file), file).not.toMatch(/android:(?:text|contentDescription|hint)="[^@"]/);
    }
  });

  it("is never written straight into the widgets' code", () => {
    const files = filesUnder(KOTLIN, ".kt").filter((file) => /Widget|FilterPrefs|AppLanguage|LanguageChange/.test(file));
    expect(files.length).toBeGreaterThan(8);
    for (const file of files) {
      const code = read(file)
        .replace(/\/\*[\s\S]*?\*\//g, "")
        .replace(/\/\/.*$/gm, "")
        // Log lines and exceptions are for developers, and a log tag is a name.
        .replace(/^.*(?:\bLog\.\w\(|Exception\(|\bTAG = ).*$/gm, "");
      expect(code.match(/"[A-Z][a-z]+[^"]*"/g), file).toBeNull();
    }
  });

  it("follows the app's Language setting, whichever languages the phone has", () => {
    expect(languagesIn(`${KOTLIN}/AppLanguage.kt`, /LANGUAGES = listOf\(([^)]*)\)/)).toEqual(ALL);
    expect(read(`${KOTLIN}/NoteStoragePlugin.kt`)).toContain('call.getString("language")');
    expect(read("android/app/src/main/AndroidManifest.xml")).toContain('android:name=".LanguageChangeReceiver"');
    // Play's app bundles would otherwise leave out the languages the phone doesn't use.
    expect(read("android/app/build.gradle")).toMatch(/bundle\s*\{\s*language\s*\{\s*enableSplit = false/);
  });
});

describe("iOS text", () => {
  /** Every text the Swift code looks up, or hands to iOS to look up. */
  function used(language: string): string[] {
    const found = new Set<string>();
    for (const file of filesUnder(WIDGETS, ".swift")) {
      const code = read(file).replace(/^\s*\/\/.*$/gm, "");
      const lookups =
        /(?:\btext|IntentDescription|configurationDisplayName|\.description)\("([^"\\]+)"\)|@Parameter\(title: "([^"\\]+)"|(?:LocalizedStringResource|TypeDisplayRepresentation) = "([^"\\]+)"/g;
      for (const m of code.matchAll(lookups)) found.add(m[1] ?? m[2] ?? m[3]);
      // An AppEnum's cases, as the Edit Widget screen lists them.
      for (const [, cases] of code.matchAll(/caseDisplayRepresentations[^=]*= \[([\s\S]*?)\]/g)) {
        for (const m of cases.matchAll(/\.\w+: "([^"\\]+)"/g)) found.add(m[1]);
      }
      for (const m of code.matchAll(/\.plural\("([^"]+)"/g)) FORMS(language).forEach((form) => found.add(`${m[1]}_${form}`));
    }
    return [...found].sort();
  }

  it.each(translated)("is all there in %s, with the same placeholders, and nothing left over", (language) => {
    const texts = strings(`${WIDGETS}/${language}.lproj/Localizable.strings`);
    expect([...texts.keys()].sort()).toEqual(used(language));
    for (const [key, text] of texts) {
      expect(text.trim(), key).not.toBe("");
      expect(placeholders(text), key).toEqual(placeholders(key));
    }
  });

  it("has both forms of each plural in English", () => {
    expect([...strings(`${WIDGETS}/en.lproj/Localizable.strings`).keys()].sort()).toEqual(used("en").filter((key) => /_(one|other)$/.test(key)));
  });

  it("is never shown without a lookup", () => {
    for (const file of filesUnder(WIDGETS, ".swift")) {
      const code = read(file).replace(/^\s*\/\/.*$/gm, "");
      // Text("…") would be looked up in the phone's language, not the app's.
      expect(code, file).not.toMatch(/\b(?:Text|accessibilityLabel)\("/);
    }
  });

  it.each(ALL)("has the permission prompts in %s", (language) => {
    const plist = new Map(
      [...read("ios/App/App/Info.plist").matchAll(/<key>(\w+UsageDescription)<\/key>\s*<string>(.*?)<\/string>/g)].map((m) => [m[1], m[2]]),
    );
    expect(plist.size).toBe(4);
    const prompts = strings(`ios/App/App/${language}.lproj/InfoPlist.strings`);
    expect([...prompts.keys()].sort()).toEqual([...plist.keys()].sort());
    if (language === "en") expect(prompts).toEqual(plist);
  });

  it("has every language's files in the Xcode project", () => {
    const project = read("ios/App/App.xcodeproj/project.pbxproj");
    for (const language of ALL) {
      expect(existsSync(`${WIDGETS}/${language}.lproj/Localizable.strings`), language).toBe(true);
      expect(existsSync(`ios/App/App/${language}.lproj/InfoPlist.strings`), language).toBe(true);
      expect(project).toContain(`path = ${language}.lproj/InfoPlist.strings;`);
      if (language !== "en") expect(project).toMatch(new RegExp(`knownRegions = \\([^)]*\\b${language},`));
    }
    // The widget's folder is a synchronised group: Xcode takes in its .lproj folders itself,
    // so listing them as well would copy them twice.
    expect(project).toMatch(/\/\* OpenKeepWidget \*\/ = \{isa = PBXFileSystemSynchronizedRootGroup;[^\n]*path = OpenKeepWidget;/);
    expect(project).not.toContain("Localizable.strings");
    // Every id the project mentions for these files is also defined.
    for (const [id] of project.matchAll(/7A11C0DE\d{16}/g)) expect(project).toMatch(new RegExp(`^\\t\\t${id} /\\* .* \\*/ = \\{`, "m"));
  });

  it.each(ALL)("has the share extension's text in %s", (language) => {
    const code = read("ios/App/OpenKeepShare/ShareViewController.swift").replace(/^\s*\/\/.*$/gm, "");
    const shown = [...new Set([...code.matchAll(/\btext\("([^"\\]+)"\)/g)].map((m) => m[1]))].sort();
    expect(shown.length).toBeGreaterThan(3);
    const texts = strings(`ios/App/OpenKeepShare/${language}.lproj/Localizable.strings`);
    expect([...texts.keys()].sort()).toEqual(shown);
    for (const [key, text] of texts) {
      if (language === "en") expect(text).toBe(key);
      else expect(text.trim(), key).not.toBe("");
    }
    expect(languagesIn("ios/App/OpenKeepShare/ShareText.swift", /languages = \[([^\]]*)\]/)).toEqual(ALL);
  });

  it("follows the app's Language setting", () => {
    expect(languagesIn(`${WIDGETS}/AppText.swift`, /languages = \[([^\]]*)\]/)).toEqual(ALL);
    expect(read("ios/App/App/NoteStoragePlugin.swift")).toContain('defaults.set(language, forKey: "widget_language")');
    expect(read(`${WIDGETS}/AppGroupHelper.swift`)).toContain('"widget_language"');
  });
});

describe("Windows text", () => {
  it("knows the app's languages, and has each one's text", () => {
    const rust = read("src-tauri/src/lang.rs");
    expect(languagesIn("src-tauri/src/lang.rs", /LANGUAGES: \[&str; \d+\] = \[([^\]]*)\]/)).toEqual(ALL);
    const keys = [.../pub enum Key \{([\s\S]*?)\}/.exec(rust)![1].matchAll(/^\s*(\w+),/gm)].map((m) => m[1]);
    expect(keys.length).toBeGreaterThan(0);
    for (const language of translated) for (const key of keys) expect(rust, `${language} ${key}`).toContain(`("${language}", ${key}) =>`);
    expect(read("src-tauri/src/lib.rs")).toContain("lang::desktop_set_language");
  });
});

it.each(translated)("says the same on Android as on iOS, in %s", (language) => {
  const android = androidTexts(valuesFor(language));
  const englishAndroid = androidTexts("values");
  const ios = strings(`${WIDGETS}/${language}.lproj/Localizable.strings`);
  const iosPlural = (key: string) => key.replace(/%1\$d/g, "%lld");
  const toIos = (text: string) => text.replace(/\\'/g, "'").replace(/%1\$s/g, "%@").replace(/%1\$d/g, "%lld");
  let compared = 0;
  for (const [name, english] of englishAndroid) {
    const [base, form] = name.split("/");
    if (form) {
      // The plural's iOS key is its English "other" form.
      const key = `${iosPlural(englishAndroid.get(`${base}/other`)!)}`;
      for (const f of FORMS(language)) {
        if (ios.has(`${key}_${f}`)) {
          expect(ios.get(`${key}_${f}`), `${key}_${f}`).toBe(toIos(android.get(`${base}/${f}`)!));
          compared++;
        }
      }
      continue;
    }
    const key = toIos(english);
    if (ios.has(key)) {
      expect(ios.get(key), key).toBe(toIos(android.get(name)!));
      compared++;
    }
  }
  expect(compared).toBeGreaterThan(15);
});
