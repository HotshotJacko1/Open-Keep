// Copyright (c) 2026. Licensed under AGPLv3.
import { readFileSync } from "node:fs";
import { beforeEach, describe, expect, it, vi } from "vitest";

// The iOS share extension leaves shares in files until the app has saved them.
const native = vi.hoisted(() => ({
    waiting: [] as { id: string; title: string; text: string; url: string; createdAt: number }[],
    received: () => {},
}));

vi.mock("@capacitor/core", () => ({
    Capacitor: { getPlatform: () => "ios" },
    registerPlugin: () => ({
        listShares: async () => ({ shares: [...native.waiting] }),
        finishShare: async ({ id }: { id: string }) => {
            native.waiting = native.waiting.filter((share) => share.id !== id);
        },
        addListener: async (_event: string, listener: () => void) => { native.received = listener; },
    }),
}));

const share = (id: string, text: string, createdAt: number) => ({ id, title: "", text, url: "", createdAt });
const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

describe("shares from the iOS share extension", () => {
    beforeEach(() => {
        vi.resetModules();
        native.waiting = [];
    });

    it("hands over every waiting share in order, each once, and keeps them until saved", async () => {
        native.waiting = [share("a", "First", 1), share("b", "Second", 2)];
        const { ensureShareIntentCapture, finishSharedNote, takeSharedNote } = await import("./share-intent");
        ensureShareIntentCapture();
        await settle();
        native.received();
        await settle();

        const first = takeSharedNote()!;
        expect(first).toEqual({ id: "a", title: "", content: "First", createdAt: 1 });
        expect(takeSharedNote()?.id).toBe("b");
        expect(takeSharedNote()).toBeNull();
        expect(native.waiting).toHaveLength(2);

        await finishSharedNote(first, true);
        expect(native.waiting.map((s) => s.id)).toEqual(["b"]);
    });

    it("offers a share again after a save that failed", async () => {
        native.waiting = [share("a", "Text", 1)];
        const { ensureShareIntentCapture, finishSharedNote, takeSharedNote } = await import("./share-intent");
        ensureShareIntentCapture();
        await settle();
        await finishSharedNote(takeSharedNote()!, false);
        expect(native.waiting).toHaveLength(1);

        native.received();
        await settle();
        expect(takeSharedNote()?.id).toBe("a");
    });

    it("deletes a share with nothing in it", async () => {
        native.waiting = [share("a", "  ", 1)];
        const { ensureShareIntentCapture, takeSharedNote } = await import("./share-intent");
        ensureShareIntentCapture();
        await settle();
        expect(takeSharedNote()).toBeNull();
        expect(native.waiting).toEqual([]);
    });
});

describe("the share extension's Xcode target", () => {
    const project = readFileSync("ios/App/App.xcodeproj/project.pbxproj", "utf8");

    it("defines every id it uses", () => {
        const ids = new Set([...project.matchAll(/5A4E0FF1CE\d{14}/g)].map(([id]) => id));
        expect(ids.size).toBeGreaterThan(15);
        for (const id of ids) {
            expect(project.match(new RegExp(`^\\t\\t${id} /\\* .* \\*/ = \\{`, "gm")), id).toHaveLength(1);
        }
    });

    it("shares the app's group and Keychain group, so the app can read what it saves", () => {
        const read = (file: string) => readFileSync(`ios/App/${file}`, "utf8").replace(/\s+/g, "");
        expect(read("OpenKeepShare/OpenKeepShare.entitlements")).toBe(read("App/OpenKeep.entitlements"));
        const group = /<key>KeychainAccessGroup<\/key><string>[^<]*<\/string>/;
        expect(read("OpenKeepShare/Info.plist").match(group)?.[0]).toBe(read("App/Info.plist").match(group)?.[0]);
        // Compiled into both the app and the extension.
        expect(project.match(/^\t\t\t\t\w+ \/\* ShareInbox\.swift in Sources \*\/,$/gm)).toHaveLength(2);
    });
});
