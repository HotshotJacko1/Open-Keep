// Copyright (c) 2026. Licensed under AGPLv3.
//
// Shared TipTap extensions used by both NoteEditor and InlineNoteCreator.
// These live here rather than in either component because registering two
// separately-created Link extensions produces "[tiptap warn]: Duplicate
// extension names found: ['link']" and a RangeError (autolink plugin key
// collision) under StrictMode's double-render in dev. See Sentry OPENKEEP-H.
import { Extension } from "@tiptap/react";
import Link from "@tiptap/extension-link";

// Make Enter insert a line break (<br>) instead of a new paragraph
export const HardBreakOnEnter = Extension.create({
  name: "hardBreakOnEnter",
  addKeyboardShortcuts() {
    return {
      Enter: () => this.editor.commands.setHardBreak(),
    };
  },
});

// By default in TipTap, Link's inclusive() returns this.options.autolink (true),
// which means typing immediately after a link causes new text to be swallowed
// inside the link mark. Setting inclusive: false ensures newly typed text
// remains plain text.
export const CustomLink = Link.extend({
  inclusive: false,
});

// Shared config for the link extension, so both editors behave identically.
export const LINK_OPTIONS = {
  openOnClick: true,
  autolink: true,
  linkOnPaste: true,
  HTMLAttributes: {
    class: "underline text-inherit hover:text-info cursor-pointer",
  },
} as const;

// For both editors' editorProps.handleClick, which runs before the Link
// extension's own click handler. That handler passes the link straight to
// window.open, which throws on an address that isn't a valid URL, such as the
// broken links ChatGPT's copied HTML can contain (Sentry OPENKEEP-1M). Claiming
// the click leaves the caret in the text; the link itself is kept as it is, so
// opening a note never changes it.
export const handleInvalidLinkClick = (
  _view: unknown,
  _pos: number,
  event: MouseEvent,
): boolean => {
  const link = (event.target as Element | null)?.closest<HTMLAnchorElement>("a[href]");
  if (!link) return false;
  try {
    // Not URL.canParse: old Android WebViews don't have it. link.href is
    // already absolute, or the raw attribute if it couldn't be parsed.
    new URL(link.href);
    return false;
  } catch {
    return true;
  }
};
