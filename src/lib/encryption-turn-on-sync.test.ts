// Copyright (c) 2026. Licensed under AGPLv3.
import { describe, it, expect, vi, beforeAll, beforeEach } from "vitest";
import type { SyncData, SyncNotesOptions } from "@/lib/sync-merge";

// Turning encryption on, or changing its password, asks for a sync straight away,
// so the cloud copy is protected without waiting for the next edit. Runs the real enableEncryption, pin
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

/**
 * The device's key, as the PIN it's locked with here. An exported wrap names what
 * it's wrapped under: the cloud key (`kek`) when one is given, else the PIN.
 */
const device = vi.hoisted(() => ({ pin: "", failExport: false, notes: [] as Array<Record<string, unknown>> }));
const wrap = (secret: string) => `wrapped${secret}`;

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
    changeEncryptionKey: async (_from: string, to: string) => { device.pin = to; },
    exportMasterKey: async (pin: string, kek?: string) => {
        if (device.failExport) throw new Error("export failed");
        return `wrapped${kek ?? pin}`;
    },
    canDecryptCloudMasterKey: async (payload: string, pin: string, kek?: string) => payload === `wrapped${kek ?? pin}`,
    verifyCloudMasterKeyMatch: async (payload: string, pin: string, kek?: string) => payload === `wrapped${kek ?? pin}`,
    verifyEncryptionPin: async (pin: string) => pin === device.pin,
}));

let enableEncryption: typeof import("@/lib/encryption-pin").enableEncryption;
let changeEncryptionPassword: typeof import("@/lib/encryption-pin").changeEncryptionPassword;
let disableEncryption: typeof import("@/lib/encryption-pin").disableEncryption;
let keyFiles: typeof import("@/lib/cloud-key-v2");
let pin: typeof import("@/lib/pin");
let merge: typeof import("@/lib/sync-merge");
let state: typeof import("@/lib/cloud-sync-state");
let runCloudSync: typeof import("@/lib/cloud-sync-runner").runCloudSync;

beforeAll(async () => {
    ({ enableEncryption, changeEncryptionPassword, disableEncryption } = await import("@/lib/encryption-pin"));
    keyFiles = await import("@/lib/cloud-key-v2");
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
        failExport: false,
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
        checkMasterKeyV2: async () => null,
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

/** The old key file's wrap for an encryption password. */
const passwordWrap = async (password: string) => wrap(await keyFiles.deriveOldCloudKek(password));

describe("turning encryption on", () => {
    it("asks for a sync once the key files are ready, and leaves the device's PIN alone", async () => {
        const seen: unknown[] = [];
        const listener = () => seen.push([pin.isEncryptionEnabled(), pin.isCloudKeyPushPending(), keyFiles.getOwnOldKeyFile(), keyFiles.getV2Push()]);
        window.addEventListener(state.CLOUD_SYNC_REQUESTED_EVENT, listener);
        await enableEncryption("", "password1");
        window.removeEventListener(state.CLOUD_SYNC_REQUESTED_EVENT, listener);
        expect(seen).toEqual([[true, true, await passwordWrap("password1"), "upload"]]);
        expect(device.pin).toBe("");
        expect(pin.isPinKeyEnabled()).toBe(false);
    });

    it("doesn't ask for one, or change anything, when the key files can't be made", async () => {
        const listener = vi.fn();
        window.addEventListener(state.CLOUD_SYNC_REQUESTED_EVENT, listener);
        device.failExport = true;
        await expect(enableEncryption("", "password1")).rejects.toThrow("export failed");
        window.removeEventListener(state.CLOUD_SYNC_REQUESTED_EVENT, listener);
        expect(listener).not.toHaveBeenCalled();
        expect(pin.isEncryptionEnabled()).toBe(false);
        expect(keyFiles.getOwnOldKeyFile()).toBeNull();
    });

    it("puts the key under the password in the cloud on the next sync", async () => {
        const { cloud, sync } = makeCloud();
        await sync();
        expect(cloud.key).toBe(wrap(""));
        await enableEncryption("", "password1");
        expect((await sync()).status).toBe("success");
        expect(cloud.key).toBe(await passwordWrap("password1"));
        expect(pin.isCloudKeyPushPending()).toBe(false);
    });

    it("keeps an App Lock PIN on the key, and uses it to make the files", async () => {
        const { cloud, sync } = makeCloud();
        device.pin = "4321";
        pin.setPinKeyEnabled(true);
        pin.setSessionPin("4321");
        await sync();
        expect(cloud.key).toBe(await passwordWrap(""));
        await enableEncryption("4321", "password1");
        expect(device.pin).toBe("4321");
        expect(pin.isPinKeyEnabled()).toBe(true);
        expect((await sync()).status).toBe("success");
        expect(cloud.key).toBe(await passwordWrap("password1"));
    });

    it.each([["first", 0], ["later", 1]])("still does when it happened during a %s sync", async (_name, syncsBefore) => {
        const { cloud, sync } = makeCloud();
        for (let i = 0; i < syncsBefore; i++) await sync();

        cloud.duringSync = () => enableEncryption("", "password1");
        expect((await sync()).status).toBe("success");
        // That sync began before the password was set, so the new key is still owed.
        expect(cloud.key).toBe(wrap(""));
        expect(pin.isCloudKeyPushPending()).toBe(true);

        expect((await sync()).status).toBe("success");
        expect(cloud.key).toBe(await passwordWrap("password1"));
        expect(pin.isCloudKeyPushPending()).toBe(false);
    });
});

describe("changing the encryption password", () => {
    it("asks for a sync, which puts the key under the new password", async () => {
        const { cloud, sync } = makeCloud();
        await enableEncryption("", "password1");
        await sync();
        const listener = vi.fn();
        window.addEventListener(state.CLOUD_SYNC_REQUESTED_EVENT, listener);
        await changeEncryptionPassword("", "password2");
        window.removeEventListener(state.CLOUD_SYNC_REQUESTED_EVENT, listener);
        expect(listener).toHaveBeenCalledOnce();
        expect((await sync()).status).toBe("success");
        expect(cloud.key).toBe(await passwordWrap("password2"));
    });
});

describe("turning encryption off", () => {
    // SyncDialog's "Turn off here too" runs its own sync straight after, and two at
    // once would collide; Settings' dialog asks for one itself.
    it("doesn't ask for a sync itself", async () => {
        await enableEncryption("", "password1");
        const listener = vi.fn();
        window.addEventListener(state.CLOUD_SYNC_REQUESTED_EVENT, listener);
        await disableEncryption();
        window.removeEventListener(state.CLOUD_SYNC_REQUESTED_EVENT, listener);
        expect(listener).not.toHaveBeenCalled();
        expect(pin.isEncryptionEnabled()).toBe(false);
        expect(pin.isCloudKeyPushPending()).toBe(true);
    });
});
