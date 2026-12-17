// Copyright (c) 2026. Licensed under AGPLv3.
//
// Settings showed "Dropbox User" for every Dropbox connection. The account is now
// asked of Dropbox once, kept on the device, and forgotten on disconnect.
import { describe, it, expect, vi, beforeEach } from "vitest";

class MemoryStorage {
    private map = new Map<string, string>();
    getItem(key: string) { return this.map.get(key) ?? null; }
    setItem(key: string, value: string) { this.map.set(key, String(value)); }
    removeItem(key: string) { this.map.delete(key); }
    clear() { this.map.clear(); }
}
vi.stubGlobal("localStorage", new MemoryStorage());
vi.stubGlobal("window", Object.assign(new EventTarget(), { location: { origin: "http://localhost" } }));

const account = vi.hoisted(() => ({
    calls: 0,
    result: { email: "someone@example.com", name: { display_name: "Some One" } } as {
        email: string;
        name?: { display_name: string };
    },
    fail: false,
}));

vi.mock("dropbox", () => ({
    DropboxAuth: class {},
    Dropbox: class {
        async usersGetCurrentAccount() {
            account.calls++;
            if (account.fail) throw { status: 500 };
            return { result: account.result };
        }
    },
}));
vi.mock("@capacitor/core", () => ({
    Capacitor: { isNativePlatform: () => false, getPlatform: () => "web" },
    registerPlugin: () => ({}),
    CapacitorHttp: {},
}));
vi.mock("@/lib/biometrics", () => ({ Biometrics: {} }));
vi.mock("@/lib/platform", () => ({
    isDesktopApp: () => false,
    hasNativeStorage: () => false,
    usesAppSignInRedirect: () => false,
    openInSystemBrowser: async () => {},
}));
vi.mock("@/lib/note-storage", () => ({ encryptData: async (t: string) => t, decryptData: async (t: string) => t }));

const { initDropbox, clearDropboxTokens, fetchDropboxAccountEmail, DROPBOX_EMAIL_KEY } = await import("@/lib/dropbox");

describe("fetchDropboxAccountEmail", () => {
    beforeEach(() => {
        localStorage.clear();
        clearDropboxTokens();
        account.calls = 0;
        account.fail = false;
        account.result = { email: "someone@example.com", name: { display_name: "Some One" } };
    });

    it("asks Dropbox once and keeps the email", async () => {
        initDropbox("token");
        const [a, b] = await Promise.all([fetchDropboxAccountEmail(), fetchDropboxAccountEmail()]);
        expect(a).toBe("someone@example.com");
        expect(b).toBe("someone@example.com");
        expect(localStorage.getItem(DROPBOX_EMAIL_KEY)).toBe("someone@example.com");
        expect(await fetchDropboxAccountEmail()).toBe("someone@example.com");
        expect(account.calls).toBe(1);
    });

    it("uses the display name when the account has no email", async () => {
        account.result = { email: "", name: { display_name: "Some One" } };
        initDropbox("token");
        expect(await fetchDropboxAccountEmail()).toBe("Some One");
    });

    it("returns null and keeps nothing when Dropbox can't answer, so it asks again later", async () => {
        account.fail = true;
        initDropbox("token");
        expect(await fetchDropboxAccountEmail()).toBeNull();
        expect(localStorage.getItem(DROPBOX_EMAIL_KEY)).toBeNull();
        account.fail = false;
        expect(await fetchDropboxAccountEmail()).toBe("someone@example.com");
        expect(account.calls).toBe(2);
    });

    it("asks nothing before connecting, and disconnecting forgets the account", async () => {
        expect(await fetchDropboxAccountEmail()).toBeNull();
        expect(account.calls).toBe(0);
        initDropbox("token");
        await fetchDropboxAccountEmail();
        clearDropboxTokens();
        expect(localStorage.getItem(DROPBOX_EMAIL_KEY)).toBeNull();
    });
});
