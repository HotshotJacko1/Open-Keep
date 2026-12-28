// Copyright (c) 2026. Licensed under AGPLv3.
import { readFileSync } from "node:fs";
import { describe, it, expect } from "vitest";

// The app's own iOS plugins list their methods twice, and only the Objective-C list
// counts. setWidgetOptions was missing from it, so Widget Theme did nothing on iOS.

const read = (file: string) => readFileSync(`ios/App/App/${file}`, "utf8");
const names = (file: string, pattern: RegExp) => [...read(file).matchAll(pattern)].map((m) => m[1]).sort();

describe.each([
    ["NoteStoragePlugin", "setWidgetOptions"],
    ["FolderSyncPlugin", "forget"],
    ["ShareIntentPlugin", "finishShare"],
])("%s on iOS", (plugin, method) => {
    it("lists the same methods in Objective-C and Swift", () => {
        const swift = names(`${plugin}.swift`, /CAPPluginMethod\(name: "(\w+)"/g);
        expect(swift).toContain(method);
        expect(names(`${plugin}.m`, /CAP_PLUGIN_METHOD\((\w+),/g)).toEqual(swift);
    });

    it("is registered, and both its files are in the Xcode project", () => {
        expect(read("BridgeViewController.swift")).toContain(`registerPluginInstance(${plugin}())`);
        const project = readFileSync("ios/App/App.xcodeproj/project.pbxproj", "utf8");
        for (const file of [`${plugin}.swift`, `${plugin}.m`]) {
            // Build file (twice on one line's comment and reference), file reference, group, and Sources.
            expect(project.split("\n").filter((line) => line.includes(`/* ${file}`))).toHaveLength(4);
        }
    });
});

// Capacitor's own example opens CAPBridgeViewController, which has neither of the plugins above, so
// notes wouldn't load.
describe("The iOS window", () => {
    it("opens BridgeViewController from the scene delegate", () => {
        expect(read("SceneDelegate.swift")).toContain("rootViewController = BridgeViewController()");
        expect(read("Info.plist")).toContain("<string>$(PRODUCT_MODULE_NAME).SceneDelegate</string>");
        const project = readFileSync("ios/App/App.xcodeproj/project.pbxproj", "utf8");
        expect(project.split("\n").filter((line) => line.includes("/* SceneDelegate.swift"))).toHaveLength(4);
    });
});
