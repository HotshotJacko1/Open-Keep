// Copyright (c) 2026. Licensed under AGPLv3.
import { describe, it, expect, vi, beforeAll, beforeEach } from "vitest";
import type { SyncData, SyncNotesOptions } from "@/lib/sync-merge";

// Turning encryption on asks for a sync straight away, so the cloud copy is
// protected without waiting for the next edit. Runs the real enableEncryption, pin
// and sync runner over a stand-in for the native plugin.

class MemoryStorage {
    private map = new Map<string, string>();
    getItem(key: string) { return this.map.get(key) ?? null; }
    setItem(key: string, value: string) { this.map.set(key, String(value)); }
    removeItem(key: string) { this.map.delete(key); }
    clear() { this.map.clear(); }
}
vi.stubGlobal("localStorage", new MemoryStorage());
vi.stubGlobal("window", new EventTarget());

/** The device's key, as the PIN it's wrapped under. An exported wrap names that PIN. */
const device = vi.hoisted(() => ({ pin: "", failRekey: false, notes: [] as Array<Record<string, unknown>> }));
const wrap = (pin: string) => `wrapped${pin}`;

vi.mock("@capacitor/core", () => ({
    Capacitor: { isNativePlatform: () => true, getPlatform: () => "android" },
    registerPlugin: () => ({}),
}));
vi.mock("@/lib/biometrics", () => ({ Biometrics: {} }));
vi.mock("@/lib/image-storage", () => ({
    deleteImage: async () => {},
    syncImageEncryption: async () => {},
    withImagesInPlaintext: async <T>(fn: () => Promise<T>) => fn(),
}));
vi.mock("@/utils/toast", () => ({ showSuccess: () => {}, showError: () => {} }));
vi.mock("@/lib/note-storage", () => ({
    loadNotes: async () => device.notes.map((n) => ({ ...n })),
    saveNote: async () => {},
    deleteNote: async () => {},
    changeEncryptionKey: async (_from: string, to: string) => {
        if (device.failRekey) throw new Error("re-key failed");
        device.pin = to;
    },
    exportMasterKey: async (pin: string) => `wrapped${pin}`,
    canDecryptCloudMasterKey: async (payload: string, pin: string) => payload === `wrapped${pin}`,
    verifyCloudMasterKeyMatch: async () => true,
    verifyEncryptionPin: async (pin: string) => pin === device.pin,
}));

let enableEncryption: typeof import("@/lib/encryption-pin").enableEncryption;
let changeEncryptionPin: typeof import("@/lib/encryption-pin").changeEncryptionPin;
let pin: typeof import("@/lib/pin");
let merge: typeof import("@/lib/sync-merge");
let state: typeof import("@/lib/cloud-sync-state");
let runCloudSync: typeof import("@/lib/cloud-sync-runner").runCloudSync;

beforeAll(async () => {
    ({ enableEncryption, changeEncryptionPin } = await import("@/lib/encryption-pin"));
    pin = await import("@/lib/pin");
    merge = await import("@/lib/sync-merge");
    state = await import("@/lib/cloud-sync-state");
    ({ runCloudSync } = await import("@/lib/cloud-sync-runner"));
    vi.spyOn(console, "log").mockImplementation(() => {});
});

beforeEach(() => {
    localStorage.clear();
    pin.setCloudKeyPushPending(false);
    pin.setSessionPin(null);
    const now = Date.now() - 60_000;
    Object.assign(device, {
        pin: "",
        failRekey: false,
        notes: [{ id: "a", title: "a", content: "", tags: [], createdAt: now, updatedAt: now }],
    });
});

/** A cloud folder. `duringSync` runs once, after the key has uploaded and before the sync finishes. */
const makeCloud = () => {
    const cloud = { key: null as string | null, notes: merge.emptySyncData(), duringSync: null as null | (() => Promise<void>) };
    const sync = () => runCloudSync({
        provider: "dropbox",
        label: "Test",
        lastSyncedKey: "test-last-synced",
        successMessage: "",
        failureMessage: "",
        permissionMessage: "",
        checkMasterKey: async () => ({ exists: cloud.key !== null, payload: cloud.key }),
        syncNotes: async (local: SyncData, options: SyncNotesOptions) => {
            if (options.masterKeyPayload) cloud.key = options.masterKeyPayload;
            const run = cloud.duringSync;
            cloud.duringSync = null;
            await run?.();
            return (cloud.notes = merge.mergeSyncData({ local, remote: cloud.notes, lastSyncStartedAt: null, now: Date.now(), logTag: "" }));
        },
        classifyError: () => null,
        onSynced: () => {},
    });
    return { cloud, sync };
};

describe("turning encryption on", () => {
    it("asks for a sync once the key is ready to upload", async () => {
        const seen: unknown[] = [];
        const listener = () => seen.push([device.pin, pin.isEncryptionEnabled(), pin.getSessionPin(), pin.isCloudKeyPushPending()]);
        window.addEventListener(state.CLOUD_SYNC_REQUESTED_EVENT, listener);
        await enableEncryption("1234");
        window.removeEventListener(state.CLOUD_SYNC_REQUESTED_EVENT, listener);
        expect(seen).toEqual([["1234", true, "1234", true]]);
    });

    it("doesn't ask for one when it fails", async () => {
        const listener = vi.fn();
        window.addEventListener(state.CLOUD_SYNC_REQUESTED_EVENT, listener);
        device.failRekey = true;
        await expect(enableEncryption("1234")).rejects.toThrow("re-key failed");
        window.removeEventListener(state.CLOUD_SYNC_REQUESTED_EVENT, listener);
        expect(listener).not.toHaveBeenCalled();
    });

    it("puts the key under the PIN in the cloud on the next sync", async () => {
        const { cloud, sync } = makeCloud();
        await sync();
        expect(cloud.key).toBe(wrap(""));
        await enableEncryption("1234");
        expect((await sync()).status).toBe("success");
        expect(cloud.key).toBe(wrap("1234"));
        expect(pin.isCloudKeyPushPending()).toBe(false);
    });

    it.each([["first", 0], ["later", 1]])("still does when it happened during a %s sync", async (_name, syncsBefore) => {
        const { cloud, sync } = makeCloud();
        for (let i = 0; i < syncsBefore; i++) await sync();

        cloud.duringSync = () => enableEncryption("1234");
        expect((await sync()).status).toBe("success");
        // That sync began without the PIN, so the new key is still owed.
        expect(cloud.key).toBe(wrap(""));
        expect(pin.isCloudKeyPushPending()).toBe(true);

        expect((await sync()).status).toBe("success");
        expect(cloud.key).toBe(wrap("1234"));
        expect(pin.isCloudKeyPushPending()).toBe(false);
    });
});

describe("changing the PIN", () => {
    it("asks for a sync, which puts the key under the new PIN", async () => {
        const { cloud, sync } = makeCloud();
        await enableEncryption("1234");
        await sync();
        const listener = vi.fn();
        window.addEventListener(state.CLOUD_SYNC_REQUESTED_EVENT, listener);
        await changeEncryptionPin("1234", "5678");
        window.removeEventListener(state.CLOUD_SYNC_REQUESTED_EVENT, listener);
        expect(listener).toHaveBeenCalledOnce();
        expect((await sync()).status).toBe("success");
        expect(cloud.key).toBe(wrap("5678"));
    });
});
