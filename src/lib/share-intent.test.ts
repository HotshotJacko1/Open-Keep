// Copyright (c) 2026. Licensed under AGPLv3.
import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("@capacitor/core", () => ({
    Capacitor: { getPlatform: () => "web" },
    registerPlugin: () => ({}),
}));

import { buildSharedNote, captureWebShare, subscribeSharedNote, takeSharedNote } from "./share-intent";
import { BODY_MAX, TITLE_MAX } from "./note-limits";

describe("buildSharedNote", () => {
    it("keeps a page title and its address (Chrome)", () => {
        expect(buildSharedNote({ title: "Open Keep", text: "https://openkeep.net/" }))
            .toEqual({ title: "Open Keep", content: "https://openkeep.net/" });
    });

    it("keeps plain shared text with no title", () => {
        expect(buildSharedNote({ text: "Buy milk\r\nand eggs" }))
            .toEqual({ title: "", content: "Buy milk\nand eggs" });
    });

    it("adds a separate url below the text, once", () => {
        expect(buildSharedNote({ text: "Look at this", url: "https://example.com/a" }))
            .toEqual({ title: "", content: "Look at this\nhttps://example.com/a" });
        expect(buildSharedNote({ text: "Look https://example.com/a", url: "https://example.com/a" }))
            .toEqual({ title: "", content: "Look https://example.com/a" });
        expect(buildSharedNote({ url: "https://example.com/a" }))
            .toEqual({ title: "", content: "https://example.com/a" });
    });

    it("drops a title that repeats the text", () => {
        expect(buildSharedNote({ title: "Same words", text: "Same words" }))
            .toEqual({ title: "", content: "Same words" });
    });

    it("puts a title on one line", () => {
        expect(buildSharedNote({ title: "  Two\n lines ", text: "body" }))
            .toEqual({ title: "Two lines", content: "body" });
    });

    it("returns null when nothing was shared", () => {
        expect(buildSharedNote({})).toBeNull();
        expect(buildSharedNote({ title: "  ", text: "\n", url: null })).toBeNull();
    });

    it("cuts text to the note limits", () => {
        const note = buildSharedNote({ title: "t".repeat(TITLE_MAX + 5), text: "b".repeat(BODY_MAX + 5) });
        expect(note?.title).toHaveLength(TITLE_MAX);
        expect(note?.content).toHaveLength(BODY_MAX);
    });
});

describe("captureWebShare", () => {
    afterEach(() => {
        vi.unstubAllGlobals();
        takeSharedNote();
    });

    const openAt = (pathname: string, search: string) => {
        const replaceState = vi.fn();
        vi.stubGlobal("window", { location: { pathname, search }, history: { state: null, replaceState } });
        return replaceState;
    };

    it("holds the shared text and takes it out of the address", () => {
        const replaceState = openAt("/share", "?title=Recipe&text=https%3A%2F%2Fexample.com%2Fsoup");
        const listener = vi.fn();
        const unsubscribe = subscribeSharedNote(listener);
        captureWebShare();
        unsubscribe();

        expect(replaceState).toHaveBeenCalledWith(null, "", "/");
        expect(listener).toHaveBeenCalledOnce();
        expect(takeSharedNote()).toEqual({ title: "Recipe", content: "https://example.com/soup" });
        // Handed over once only.
        expect(takeSharedNote()).toBeNull();
    });

    it("ignores other pages", () => {
        const replaceState = openAt("/", "?text=hello");
        captureWebShare();
        expect(replaceState).not.toHaveBeenCalled();
        expect(takeSharedNote()).toBeNull();
    });
});
