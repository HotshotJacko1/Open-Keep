// Copyright (c) 2026. Licensed under AGPLv3.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { clearCompletedCollapsed, isCompletedCollapsed, setCompletedCollapsed } from "@/lib/collapsed-completed";

const KEY = "open-keep-collapsed-completed";
let data: Map<string, string>;

beforeEach(() => {
    data = new Map();
    vi.stubGlobal("localStorage", {
        getItem: (key: string) => data.get(key) ?? null,
        setItem: (key: string, value: string) => void data.set(key, value),
        removeItem: (key: string) => void data.delete(key),
    });
});

afterEach(() => vi.unstubAllGlobals());

describe("hidden completed items", () => {
    it("shows them until they are hidden, and remembers each note on its own", () => {
        expect(isCompletedCollapsed("a")).toBe(false);
        setCompletedCollapsed("a", true);
        expect(isCompletedCollapsed("a")).toBe(true);
        expect(isCompletedCollapsed("b")).toBe(false);
    });

    it("forgets a note when they are shown again", () => {
        setCompletedCollapsed("a", true);
        setCompletedCollapsed("b", true);
        setCompletedCollapsed("a", false);
        expect(isCompletedCollapsed("a")).toBe(false);
        expect(isCompletedCollapsed("b")).toBe(true);
    });

    it("stores an id once", () => {
        setCompletedCollapsed("a", true);
        setCompletedCollapsed("a", true);
        expect(data.get(KEY)).toBe('["a"]');
    });

    it("treats a damaged value as nothing hidden", () => {
        data.set(KEY, "{oops");
        expect(isCompletedCollapsed("a")).toBe(false);
        data.set(KEY, '{"a":true}');
        expect(isCompletedCollapsed("a")).toBe(false);
        setCompletedCollapsed("a", true);
        expect(isCompletedCollapsed("a")).toBe(true);
    });

    it("clears everything", () => {
        setCompletedCollapsed("a", true);
        clearCompletedCollapsed();
        expect(data.size).toBe(0);
    });
});
