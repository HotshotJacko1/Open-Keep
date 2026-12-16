// Copyright (c) 2026. Licensed under AGPLv3.
import { describe, it, expect, vi, beforeAll, beforeEach } from "vitest";

// Taking over the cloud's key and PIN from a sync conflict. The dialog says this
// turns encryption on; App Lock is a separate setting and must stay as it was.

class MemoryStorage {
    private map = new Map<string, string>();
    getItem(key: string) { return this.map.get(key) ?? null; }
    setItem(key: string, value: string) { this.map.set(key, String(value)); }
    removeItem(key: string) { this.map.delete(key); }
    clear() { this.map.clear(); }
}
vi.stubGlobal("localStorage", new MemoryStorage());
vi.stubGlobal("window", new EventTarget());

vi.mock("@/lib/note-storage", () => ({
    verifyCloudMasterKeyMatch: async () => false,
    canDecryptCloudMasterKey: async (_payload: string, pin: string) => pin === "5555",
    wipeDatabaseButKeepKeys: async () => {},
    importMasterKey: async () => {},
}));
vi.mock("@/lib/image-storage", () => ({
    withImagesInPlaintext: async <T>(fn: () => Promise<T>) => fn(),
}));
vi.mock("@/utils/toast", () => ({ showSuccess: () => {}, showError: () => {} }));

let pin: typeof import("@/lib/pin");
let resolveCloudKeyImport: typeof import("@/lib/cloud-sync-resolver").resolveCloudKeyImport;

beforeAll(async () => {
    pin = await import("@/lib/pin");
    ({ resolveCloudKeyImport } = await import("@/lib/cloud-sync-resolver"));
});

beforeEach(() => localStorage.clear());

describe("taking over the cloud's PIN", () => {
    it.each([false, true])("turns encryption on and leaves App Lock at %s", async (appLock) => {
        pin.setAppLockEnabled(appLock);
        const result = await resolveCloudKeyImport("merge", "wrapped", "", "5555");
        expect(result).toEqual({ ok: true, effectivePin: "5555", wiped: true });
        expect(pin.isEncryptionEnabled()).toBe(true);
        expect(pin.getSessionPin()).toBe("5555");
        expect(pin.isAppLockEnabled()).toBe(appLock);
    });
});
