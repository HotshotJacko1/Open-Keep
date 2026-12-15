import { DirectionProvider } from "@radix-ui/react-direction";
import { createElement, Fragment, type ReactNode, useSyncExternalStore } from "react";

import { currentLanguage, subscribeToLanguage } from ".";
import { isRightToLeft } from "./languages";

/**
 * Redraws everything inside it when the language changes. `t` is a plain
 * function, so nothing re-renders by itself. Put it round the app's content,
 * but inside anything whose state must survive, such as an app lock.
 *
 * Radix menus and radio groups write a `dir` of their own, left to right
 * unless told otherwise, so they are told here.
 */
export function LanguageBoundary({ children }: { children: ReactNode }) {
  const language = useSyncExternalStore(subscribeToLanguage, currentLanguage);
  // createElement, because dev tools that tag JSX elements choke on a keyed Fragment.
  return createElement(DirectionProvider, { key: language, dir: isRightToLeft(language) ? "rtl" : "ltr", children });
}

/**
 * Translated text with markup in it:
 * `<Rich text={t("Choose the <code>.backup</code> file")} tags={{ code: (text) => <code>{text}</code> }} />`.
 * Keeping the sentence whole lets a translation put the marked part where it belongs.
 */
export function Rich({ text, tags }: { text: string; tags: Record<string, (text: string) => ReactNode> }) {
  const parts = text.split(/<(\w+)>(.*?)<\/\1>/g);
  // split() with two groups: plain, tag, inside, plain, tag, inside, plain …
  const nodes = parts.map((part, i) => {
    if (i % 3 === 0) return part;
    if (i % 3 === 1) return tags[part]?.(parts[i + 1]) ?? parts[i + 1];
    return null;
  });
  return createElement(Fragment, null, ...nodes);
}
