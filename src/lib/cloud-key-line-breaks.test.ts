// Copyright (c) 2026. Licensed under AGPLv3.
import { describe, it, expect, vi, beforeAll, beforeEach } from "vitest";
import type { SyncData, SyncNotesOptions } from "@/lib/sync-merge";

// Android exports the cloud key as line-wrapped base64 (Base64.DEFAULT in
// KeyManager.kt): a line break after 76 characters and another at the end. The
// key has to look the same everywhere it's compared, and iOS can't decode it
// with line breaks in. Runs the real note-storage, pin and sync runner over a
// stand-in for the native plugin.

class MemoryStorage {
    private map = new Map<string, string>();
    getItem(key: string) { return this.map.has(key) ? this.map.get(key)! : null; }
    setItem(key: string, value: string) { this.map.set(key, String(value)); }
    removeItem(key: string) { this.map.delete(key); }
    clear() { this.map.clear(); }
}
vi.stubGlobal("localStorage", new MemoryStorage());
vi.stubGlobal("window", new EventTarget());

const ONE_LINE = "QUJD+/Zx".repeat(9) + "QUJDREU=";
const AS_ANDROID_EXPORTS = `${ONE_LINE.slice(0, 76)}\n${ONE_LINE.slice(76)}\n`;

const plugin = vi.hoisted(() => ({ notes: [] as Array<Record<string, unknown>>, exported: "", opened: [] as string[] }));

/** iOS's Data(base64Encoded:) without options: nil for anything outside the alphabet, line breaks included. */
const iosCanDecode = (payload: string) => {
    plugin.opened.push(payload);
    return /^[A-Za-z0-9+/]+={0,2}$/.test(payload);
};

vi.mock("@capacitor/core", () => ({
    Capacitor: { isNativePlatform: () => true, getPlatform: () => "android" },
    registerPlugin: () => ({
        loadNotes: async () => ({ notes: plugin.notes.map((n) => ({ ...n })) }),
        saveNote: async ({ note }: { note: Record<string, unknown> }) => {
            plugin.notes = [...plugin.notes.filter((n) => n.id !== note.id), note];
        },
        exportMasterKey: async () => ({ payload: plugin.exported }),
        importMasterKey: async ({ payload }: { payload: string }) => {
            if (!iosCanDecode(payload)) throw new Error("Invalid base64 payload");
        },
        canDecryptCloudMasterKey: async ({ payload }: { payload: string }) => ({ canDecrypt: iosCanDecode(payload) }),
        verifyCloudMasterKeyMatch: async ({ payload }: { payload: string }) => ({ isMatch: iosCanDecode(payload) }),
    }),
}));
vi.mock("@/lib/biometrics", () => ({ Biometrics: {} }));
vi.mock("@/lib/image-storage", () => ({
    deleteImage: async () => {},
    withImagesInPlaintext: async <T>(fn: () => Promise<T>) => fn(),
}));
vi.mock("@/utils/toast", () => ({ showSuccess: () => {}, showError: () => {} }));

let storage: typeof import("@/lib/note-storage");
let pin: typeof import("@/lib/pin");
let merge: typeof import("@/lib/sync-merge");
let normalize: typeof import("@/lib/cloud-master-key").normalizeCloudMasterKeyPayload;
let runCloudSync: typeof import("@/lib/cloud-sync-runner").runCloudSync;

beforeAll(async () => {
    storage = await import("@/lib/note-storage");
    pin = await import("@/lib/pin");
    merge = await import("@/lib/sync-merge");
    ({ normalizeCloudMasterKeyPayload: normalize } = await import("@/lib/cloud-master-key"));
    ({ runCloudSync } = await import("@/lib/cloud-sync-runner"));
    vi.spyOn(console, "log").mockImplementation(() => {});
    vi.spyOn(console, "error").mockImplementation(() => {});
});

beforeEach(() => {
    localStorage.clear();
    const now = Date.now() - 60_000;
    Object.assign(plugin, {
        notes: [{ id: "a", title: "a", content: "", type: "text", tags: [], createdAt: now, updatedAt: now }],
        exported: AS_ANDROID_EXPORTS,
        opened: [],
    });
    pin.setEncryptionEnabled(true);
    pin.setSessionPin("1234");
});

/** A cloud folder holding a key file and a notes file; every provider reads the key through normalize. */
const makeCloud = (key: string | null = null) => {
    const cloud = { key, notes: merge.emptySyncData(), failNotesUpload: false };
    const sync = (request?: Parameters<typeof runCloudSync>[1]) => runCloudSync({
        provider: "dropbox",
        label: "Test",
        lastSyncedKey: "test-last-synced",
        successMessage: "",
        failureMessage: "",
        permissionMessage: "",
        checkMasterKey: async () => ({ exists: cloud.key !== null, payload: normalize(cloud.key) }),
        checkMasterKeyV2: async () => null,
        syncNotes: async (local: SyncData, options: SyncNotesOptions) => {
            if (options.masterKeyPayload) cloud.key = options.masterKeyPayload;
            if (cloud.failNotesUpload) throw new Error("network down");
            const result = options.forceResolution === "local"
                ? merge.takeSide(local)
                : merge.mergeSyncData({ local, remote: cloud.notes, lastSyncStartedAt: options.lastSyncStartedAt, now: Date.now(), logTag: "" });
            cloud.notes = result;
            return result;
        },
        classifyError: () => null,
        onSynced: () => {},
    }, request);
    return { cloud, sync };
};

/** The app was closed and reopened: notes unlock on their own, but the PIN hasn't been typed. */
const restartApp = () => pin.setSessionPin(null);

describe("the cloud key on Android", () => {
    it("is exported without line breaks", async () => {
        expect(await storage.exportMasterKey("1234")).toBe(ONE_LINE);
    });

    it("is recognised after a restart, without asking for the PIN", async () => {
        const { sync } = makeCloud();
        expect((await sync()).status).toBe("success");
        restartApp();
        expect((await sync()).status).toBe("success");
    });

    it("is recognised when an earlier version stored and uploaded it with line breaks", async () => {
        const { sync } = makeCloud(AS_ANDROID_EXPORTS);
        localStorage.setItem("cloud-key-verified-payload", AS_ANDROID_EXPORTS);
        localStorage.setItem("test-last-synced", "yes");
        restartApp();
        expect((await sync()).status).toBe("success");
    });

    it("still asks for the PIN when the cloud holds a different key", async () => {
        const { cloud, sync } = makeCloud();
        await sync();
        cloud.key = `Zm9v${ONE_LINE.slice(4)}`;
        restartApp();
        expect(await sync()).toMatchObject({ status: "conflict", reason: "pin_required" });
    });

    it("lets an interrupted \"Keep Local\" finish (C1-28)", async () => {
        const { cloud, sync } = makeCloud("b3RoZXI=");
        localStorage.setItem("test-last-synced", "yes");
        cloud.failNotesUpload = true;
        expect((await sync({ forceResolution: "local", cloudPayload: "b3RoZXI=" })).status).toBe("error");

        cloud.failNotesUpload = false;
        restartApp();
        expect((await sync()).status).toBe("success");
        expect(cloud.notes.notes.map((n) => n.id)).toEqual(["a"]);
        expect(localStorage.getItem("dropbox-keep-local-pending")).toBeNull();
    });

    it("lets a \"Keep Local\" interrupted on an earlier version finish", async () => {
        const { cloud, sync } = makeCloud(AS_ANDROID_EXPORTS);
        localStorage.setItem("test-last-synced", "yes");
        localStorage.setItem("dropbox-keep-local-pending", AS_ANDROID_EXPORTS);
        restartApp();
        expect((await sync()).status).toBe("success");
        expect(cloud.notes.notes.map((n) => n.id)).toEqual(["a"]);
    });
});

describe("an Android key opened on iOS", () => {
    it.each([
        ["as uploaded", AS_ANDROID_EXPORTS],
        ["in a JSON string", JSON.stringify(AS_ANDROID_EXPORTS)],
    ])("reaches the decoder without line breaks (%s)", async (_name, payload) => {
        expect(await storage.canDecryptCloudMasterKey(payload, "1234")).toBe(true);
        expect(await storage.verifyCloudMasterKeyMatch(payload, "1234")).toBe(true);
        await storage.importMasterKey(payload, "1234");
        expect(plugin.opened).toEqual([ONE_LINE, ONE_LINE, ONE_LINE]);
    });
});
