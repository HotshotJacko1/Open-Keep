// Copyright (c) 2026. Licensed under AGPLv3.
import { readFileSync } from "node:fs";
import { describe, it, expect } from "vitest";

// The iOS storage plugin lists its methods twice, and only the Objective-C list
// counts. setWidgetOptions was missing from it, so Widget Theme did nothing on iOS.

const names = (file: string, pattern: RegExp) =>
    [...readFileSync(`ios/App/App/${file}`, "utf8").matchAll(pattern)].map((m) => m[1]).sort();

describe("NoteStoragePlugin on iOS", () => {
    it("lists the same methods in Objective-C and Swift", () => {
        const swift = names("NoteStoragePlugin.swift", /CAPPluginMethod\(name: "(\w+)"/g);
        expect(swift).toContain("setWidgetOptions");
        expect(names("NoteStoragePlugin.m", /CAP_PLUGIN_METHOD\((\w+),/g)).toEqual(swift);
    });
});
