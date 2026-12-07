// Copyright (c) 2026. Licensed under AGPLv3.
import { describe, expect, it } from "vitest";
import { noteToPlainText } from "./note-plain-text";

// The real converter needs a DOM; tests run in Node.
const stripTags = (html: string) => html.replace(/<\/p>/g, "\n").replace(/<[^>]+>/g, "");

describe("noteToPlainText", () => {
    it("turns checklist items into boxes, keeping ticks and sub-items", () => {
        const content = ["- [ ] Milk", "- [x] Bread", "    - [X] Seeded", "- [ ]"].join("\n");
        expect(noteToPlainText({ title: "Shopping", content, type: "list" })).toBe(
            ["Shopping", "", "☐ Milk", "☑ Bread", "    ☑ Seeded", "☐"].join("\n"),
        );
    });

    it("keeps lines in a checklist that aren't items", () => {
        const content = "Before\n- [ ] One\n\nA note under one\r\n- [x] Two";
        expect(noteToPlainText({ title: "", content, type: "list" })).toBe(
            "Before\n☐ One\n\nA note under one\n☑ Two",
        );
    });

    it("treats content that starts with a checkbox as a checklist even without the list type", () => {
        expect(noteToPlainText({ title: "", content: "- [ ] a", type: "text" }, stripTags)).toBe("☐ a");
    });

    it("converts a text note's HTML to plain text", () => {
        expect(noteToPlainText({ title: "Idea", content: "<p>Line one</p><p>Line two</p>", type: "text" }, stripTags))
            .toBe("Idea\n\nLine one\nLine two");
    });

    it("leaves out an empty title or an empty body", () => {
        expect(noteToPlainText({ title: "  ", content: "<p>Only body</p>", type: "text" }, stripTags)).toBe("Only body");
        expect(noteToPlainText({ title: "Only title", content: "<p></p>", type: "text" }, stripTags)).toBe("Only title");
        expect(noteToPlainText({ title: "", content: "", type: "text" }, stripTags)).toBe("");
    });
});
