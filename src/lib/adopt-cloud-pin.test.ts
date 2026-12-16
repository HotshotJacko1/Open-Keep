// Copyright (c) 2026. Licensed under AGPLv3.
import { describe, it, expect, vi, beforeAll, beforeEach } from "vitest";

// Opening the cloud copy with its encryption password from a sync conflict. The
// dialog says this turns encryption on; App Lock and this device's PIN are
// separate settings and must stay as they were.

class MemoryStorage {
    private map = new Map<string, string>();
    getItem(key: string) { return this.map.get(key) ?? null; }
    setItem(key: string, value: string) { this.map.set(key, String(value)); }
    removeItem(key: string) { this.map.delete(key); }
    clear() { this.map.clear(); }
}
vi.stubGlobal("localStorage", new MemoryStorage());
vi.stubGlobal("window", new EventTarget());

/** The key that unlocks the cloud's old key file: derived from the password "5555". */
const cloud = vi.hoisted(() => ({ kek: "" }));

vi.mock("@/lib/note-storage", () => ({
    verifyCloudMasterKeyMatch: async () => false,
    canDecryptCloudMasterKey: async (_payload: string, _pin: string, kek?: string) => kek === cloud.kek,
    wipeDatabaseButKeepKeys: async () => {},
    importMasterKey: async () => {},
    exportMasterKey: async () => "wrapped",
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
    cloud.kek = await (await import("@/lib/cloud-key-v2")).deriveOldCloudKek("5555");
});

beforeEach(() => localStorage.clear());

describe("opening the cloud copy with its password", () => {
    it.each([false, true])("turns encryption on and leaves App Lock at %s", async (appLock) => {
        pin.setAppLockEnabled(appLock);
        const result = await resolveCloudKeyImport("merge", "wrapped", "", "5555");
        expect(result).toMatchObject({ ok: true, wiped: true });
        expect(pin.isEncryptionEnabled()).toBe(true);
        expect(pin.isAppLockEnabled()).toBe(appLock);
        expect(pin.isPinKeyEnabled()).toBe(false);
    });

    it("refuses a wrong password and changes nothing", async () => {
        const result = await resolveCloudKeyImport("merge", "wrapped", "", "1111");
        expect(result).toEqual({ ok: false, reason: "invalid_pin" });
        expect(pin.isEncryptionEnabled()).toBe(false);
        expect(pin.isAppLockEnabled()).toBe(false);
    });
});
