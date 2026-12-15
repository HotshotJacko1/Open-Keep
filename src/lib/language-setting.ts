// Copyright (c) 2026. Licensed under AGPLv3.
import { currentLanguage, setLanguage } from "@/i18n";
import { isLanguage, type LanguageSetting } from "@/i18n/languages";
import { isDesktopApp } from "./platform";

/**
 * The Language setting (Settings → Language): "system" follows the device, or
 * one of the app's languages. Kept in localStorage with the app's other
 * settings. See docs/I18N.md.
 */
const LANGUAGE_KEY = "language";

/** Fired on window when the setting changes, for the widgets and the desktop tray. */
export const LANGUAGE_CHANGED_EVENT = "open-keep-language-changed";

export function getLanguageSetting(): LanguageSetting {
  try {
    const stored = localStorage.getItem(LANGUAGE_KEY) ?? "";
    return isLanguage(stored) ? stored : "system";
  } catch {
    return "system";
  }
}

export function setLanguageSetting(setting: LanguageSetting): void {
  try {
    if (setting === "system") localStorage.removeItem(LANGUAGE_KEY);
    else localStorage.setItem(LANGUAGE_KEY, setting);
  } catch {
    // Storage refused: the language still changes until the app restarts.
  }
  setLanguage(setting);
  syncDesktopLanguage();
  window.dispatchEvent(new Event(LANGUAGE_CHANGED_EVENT));
}

/**
 * The Windows app's tray menu and its "still running" notification are drawn
 * by Rust (src-tauri/src/lib.rs), which keeps the language for its next start.
 * Called at launch and when the setting changes. The phones' widgets get the
 * setting through syncWidgetOptions (lib/widget-options.ts).
 */
export function syncDesktopLanguage(): void {
  if (!isDesktopApp()) return;
  void import("@tauri-apps/api/core")
    .then(({ invoke }) => invoke("desktop_set_language", { language: currentLanguage() }))
    .catch((error) => console.warn("Could not set the tray's language:", error));
}
