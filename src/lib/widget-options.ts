// Copyright (c) 2026. Licensed under AGPLv3.
import { getLanguageSetting } from "./language-setting";
import { setNativeWidgetOptions } from "./note-storage";

/** Colours of the home-screen widgets. "system" follows the phone, not the app's theme. */
export type WidgetTheme = "system" | "light" | "dark";

const WIDGET_THEME_KEY = "widget-theme";

export const getWidgetTheme = (): WidgetTheme => {
  const stored = localStorage.getItem(WIDGET_THEME_KEY);
  return stored === "light" || stored === "dark" ? stored : "system";
};

/**
 * Sends the home-screen widgets what they can't read themselves: the Widget
 * theme setting, the app's sort order and the Language setting, all kept in
 * localStorage. Called on start and whenever any of them changes; does nothing
 * where there are no widgets.
 */
export const syncWidgetOptions = (): void => {
  void setNativeWidgetOptions({
    theme: getWidgetTheme(),
    sort: localStorage.getItem("sort-mode") === "alphabetical" ? "alphabetical" : "recent",
    language: getLanguageSetting(),
  });
};

export const setWidgetTheme = (theme: WidgetTheme): void => {
  localStorage.setItem(WIDGET_THEME_KEY, theme);
  syncWidgetOptions();
};
