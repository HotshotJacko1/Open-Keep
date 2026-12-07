// Copyright (c) 2026. Licensed under AGPLv3.
import type { Note } from "@/types/note";
import { CHECKBOX_REGEX, isChecklist } from "@/utils/markdown";
import { htmlToPlainText } from "@/utils/note-markdown-format";

export const UNCHECKED_BOX = "☐";
export const CHECKED_BOX = "☑";

/**
 * A note as text to copy or share: the title, a blank line, then the body.
 *
 * Checklist items become "☐ item" / "☑ item", so a list pasted into a message or
 * another app still shows what's ticked. Sub-items keep their indentation, and
 * lines that aren't items are kept as they are. Text notes are stored as HTML,
 * so they go through `htmlToText` (a parameter only so tests can run without a DOM).
 */
export const noteToPlainText = (
    note: Pick<Note, "title" | "content" | "type">,
    htmlToText: (html: string) => string = htmlToPlainText,
): string => {
    const title = (note.title || "").trim();
    const content = note.content || "";

    const body = note.type === "list" || isChecklist(content)
        ? content
            .split("\n")
            .map((rawLine) => {
                const line = rawLine.endsWith("\r") ? rawLine.slice(0, -1) : rawLine;
                const match = line.match(CHECKBOX_REGEX);
                if (!match) return line;
                const box = match[2].toLowerCase() === "x" ? CHECKED_BOX : UNCHECKED_BOX;
                return `${match[1]}${box} ${match[3]}`.trimEnd();
            })
            .join("\n")
        : htmlToText(content);

    const trimmedBody = body.replace(/^\s*\n/, "").trimEnd();
    if (!title) return trimmedBody;
    if (!trimmedBody) return title;
    return `${title}\n\n${trimmedBody}`;
};

/**
 * The older way to copy, for when navigator.clipboard is missing or refuses
 * (some WebViews, or a page without clipboard permission). The textarea goes
 * inside the open dialog: a dialog keeps focus inside itself, so one added to
 * <body> would lose its selection before the copy.
 */
export const copyWithTextarea = (text: string): boolean => {
    const host = document.querySelector('[role="dialog"][data-state="open"]') ?? document.body;
    const textarea = document.createElement("textarea");
    textarea.value = text;
    textarea.setAttribute("readonly", "");
    textarea.style.position = "fixed";
    textarea.style.top = "0";
    textarea.style.left = "0";
    textarea.style.opacity = "0";
    textarea.style.pointerEvents = "none";
    host.appendChild(textarea);
    try {
        textarea.focus({ preventScroll: true });
        textarea.select();
        textarea.setSelectionRange(0, text.length);
        return document.execCommand("copy");
    } catch {
        return false;
    } finally {
        textarea.remove();
    }
};
