// Copyright (c) 2026. Licensed under AGPLv3.
//
// Finding text in the open note. It searches the text as drawn on screen, so a
// title, a list row and a text note all work the same way, and a match can run
// across bold text or a link. Nothing is written into the note: matches are
// marked with the CSS Custom Highlight API, which colours text without changing
// the page's elements. Browsers without it (before Chrome 105, Safari 17.2 and
// Firefox 140) still count the matches and scroll to them.

/** On every element whose text can be found, apart from the text editor itself. */
export const FINDABLE_TEXT = "data-find-text";

const FINDABLE_SELECTOR = `[${FINDABLE_TEXT}], .ProseMirror`;

// These start a new line, so a match can't run from the text before into them.
const NEW_LINE = /^(BR|P|DIV|LI|UL|OL|H[1-6]|BLOCKQUOTE|PRE|HR)$/;

// Names used by ::highlight() in globals.css.
const ALL_MATCHES = "note-find";
const CURRENT_MATCH = "note-find-current";

/**
 * Lowercases text without changing its length, so a match is at the same place
 * in both. Only İ gets longer in lowercase (an i and a separate dot): the dot is
 * dropped, so typing "istanbul" finds "İstanbul".
 */
const fold = (text: string): string =>
  text
    .replace(/İ/g, "i")
    // Pasted text is full of non-breaking spaces, which nobody can type.
    .replace(/\u00a0/g, " ")
    .toLowerCase();

/**
 * Where `query` is in `text`, as [start, end) pairs in order. Ignores case, and
 * spaces around the query, which phone keyboards add after a suggested word.
 */
export const findMatches = (text: string, query: string): [number, number][] => {
  const wanted = fold(query.trim());
  if (!wanted) return [];
  const folded = fold(text);
  const matches: [number, number][] = [];
  let at = folded.indexOf(wanted);
  while (at !== -1) {
    matches.push([at, at + wanted.length]);
    at = folded.indexOf(wanted, at + wanted.length);
  }
  return matches;
};

/** An element's text, and which text node each part of it is in. */
const readText = (root: Element) => {
  let text = "";
  const parts: { node: Text; start: number }[] = [];
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT | NodeFilter.SHOW_ELEMENT);
  while (walker.nextNode()) {
    const node = walker.currentNode;
    if (node instanceof Text) {
      parts.push({ node, start: text.length });
      text += node.data;
    } else if (NEW_LINE.test(node.nodeName)) {
      text += "\n";
    }
  }
  return { text, parts };
};

/** Every match in the note, from top to bottom. */
export const findInNote = (container: Element, query: string): Range[] => {
  if (!query.trim()) return [];
  const ranges: Range[] = [];
  for (const root of container.querySelectorAll(FINDABLE_SELECTOR)) {
    const { text, parts } = readText(root);
    let part = 0;
    for (const [start, end] of findMatches(text, query)) {
      const range = document.createRange();
      while (part + 1 < parts.length && parts[part + 1].start <= start) part++;
      range.setStart(parts[part].node, start - parts[part].start);
      while (part + 1 < parts.length && parts[part + 1].start < end) part++;
      range.setEnd(parts[part].node, end - parts[part].start);
      ranges.push(range);
    }
  }
  return ranges;
};

/** Colours the matches, the current one more strongly. No matches clears them. */
export const highlightMatches = (matches: Range[], current: number): void => {
  if (typeof Highlight === "undefined" || !CSS.highlights) return;
  if (matches.length === 0) {
    CSS.highlights.delete(ALL_MATCHES);
    CSS.highlights.delete(CURRENT_MATCH);
    return;
  }
  const strong = new Highlight(matches[current]);
  strong.priority = 1;
  CSS.highlights.set(ALL_MATCHES, new Highlight(...matches));
  CSS.highlights.set(CURRENT_MATCH, strong);
};

/** How much of the bottom of `el` is behind the keyboard, where it covers the page (iOS, and Android browsers). */
export const heightBehindKeyboard = (el: Element): number => {
  const view = window.visualViewport;
  // Zoomed in, the visible part of the page is small for another reason.
  if (!view || view.scale > 1.01) return 0;
  return Math.max(0, el.getBoundingClientRect().bottom - (view.offsetTop + view.height));
};

/** Scrolls the note so the match is on screen, if it isn't already. */
export const scrollToMatch = (container: Element, match: Range): void => {
  const box = container.getBoundingClientRect();
  const rect = match.getBoundingClientRect();
  const visible = box.height - heightBehindKeyboard(container);
  const top = rect.top - box.top;
  if (top >= 0 && top + rect.height <= visible) return;
  // A third of the way down, so the lines around it can be read too.
  container.scrollTop += top - visible / 3;
};
