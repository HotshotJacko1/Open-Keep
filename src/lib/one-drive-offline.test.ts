// Copyright (c) 2026. Licensed under AGPLv3.
//
// OneDrive with no network, as right after a phone restarts: the first sync
// usually has to refresh the token, often before Wi-Fi is back. That must read as
// "check your connection", not "please reconnect", and a token request must give
// up rather than wait forever (MSAL hands one pending request to every later sync).
import { describe, it, expect, vi, beforeEach } from "vitest";

class MemoryStorage {
    private map = new Map<string, string>();
    getItem(key: string) { return this.map.get(key) ?? null; }
    setItem(key: string, value: string) { this.map.set(key, String(value)); }
    removeItem(key: string) { this.map.delete(key); }
    clear() { this.map.clear(); }
}
vi.stubGlobal("localStorage", new MemoryStorage());
vi.stubGlobal("sessionStorage", new MemoryStorage());
vi.stubGlobal("window", Object.assign(new EventTarget(), { location: { origin: "https://localhost" } }));

const http = vi.hoisted(() => ({
    get: vi.fn(async (_options: Record<string, unknown>) => ({ data: "{}", headers: {}, status: 200 })),
    post: vi.fn(async (_options: Record<string, unknown>) => ({ data: "{}", headers: {}, status: 200 })),
}));

vi.mock("@capacitor/core", () => ({
    Capacitor: { isNativePlatform: () => true, getPlatform: () => "android" },
    registerPlugin: () => ({}),
    CapacitorHttp: http,
}));
vi.mock("@/integrations/supabase/client", () => ({ supabase: { functions: { invoke: vi.fn() } } }));
vi.mock("@/lib/app-relock", () => ({ expectExternalActivity: () => {} }));
vi.mock("@/lib/platform", () => ({
    isDesktopApp: () => false,
    hasNativeStorage: () => true,
    usesAppSignInRedirect: () => true,
    openInSystemBrowser: async () => {},
}));
vi.mock("@/lib/msal-cache-key", () => ({ keepMsalCacheKeyInApp: () => {} }));
vi.mock("@/lib/note-storage", () => ({ encryptData: async (t: string) => t, decryptData: async (t: string) => t }));
vi.mock("@azure/msal-browser", () => ({
    PublicClientApplication: class {},
    NavigationClient: class {},
    InteractionRequiredAuthError: class extends Error {},
    LogLevel: {},
}));

const { NativeNetworkClient, NATIVE_TOKEN_REQUEST_TIMEOUT_MS } = await import("@/lib/one-drive");
const { classifyOneDriveError, oneDriveUnreachable, OneDriveTokenServiceUnavailable } = await import("@/lib/one-drive-web-auth");

/** An MSAL error as it reaches runCloudSync: matched by name and code, not class. */
const msalError = (name: string, errorCode: string) =>
    Object.assign(new Error(`${errorCode}: Network request failed`), { name, errorCode });

describe("OneDrive token requests on phones", () => {
    beforeEach(() => {
        http.get.mockClear();
        http.post.mockClear();
    });

    it("give up after a time limit instead of waiting forever", async () => {
        const client = new NativeNetworkClient();
        await client.sendPostRequestAsync("https://login.microsoftonline.com/common/oauth2/v2.0/token", {
            headers: { "Content-Type": "application/x-www-form-urlencoded", Origin: "https://localhost" },
            body: "grant_type=refresh_token",
        });
        await client.sendGetRequestAsync("https://login.microsoftonline.com/common/discovery/instance");

        for (const call of [http.post.mock.calls[0][0], http.get.mock.calls[0][0]]) {
            expect(call.connectTimeout).toBe(NATIVE_TOKEN_REQUEST_TIMEOUT_MS);
            expect(call.readTimeout).toBe(NATIVE_TOKEN_REQUEST_TIMEOUT_MS);
        }
        // Microsoft won't redeem a phone sign-in sent with an Origin header.
        expect(http.post.mock.calls[0][0].headers).not.toHaveProperty("Origin");
    });
});

describe("A OneDrive sync that couldn't reach the network", () => {
    it.each([
        ["MSAL with no answer (offline)", msalError("ClientAuthError", "network_error")],
        ["MSAL with no connectivity", msalError("BrowserAuthError", "no_network_connectivity")],
        ["MSAL's request failing", msalError("BrowserAuthError", "post_request_failed")],
        ["the web token service", new OneDriveTokenServiceUnavailable("OneDrive token service unavailable (Failed to fetch)")],
    ])("asks to check the connection, not to reconnect: %s", (_label, error) => {
        expect(classifyOneDriveError(error)).toBeNull();
        expect(oneDriveUnreachable(error)).toBe("sign-in");
    });

    it.each(["Failed to fetch", "Load failed", "NetworkError when attempting to fetch resource."])(
        "points at OneDrive itself when a Graph request can't be sent (%s)",
        (message) => {
            const error = new TypeError(message);
            expect(classifyOneDriveError(error)).toBeNull();
            expect(oneDriveUnreachable(error)).toBe("onedrive");
        },
    );

    it("leaves real sign-in and server failures alone", () => {
        const expired = Object.assign(new Error("invalid_grant"), { name: "InteractionRequiredAuthError", errorCode: "invalid_grant" });
        expect(classifyOneDriveError(expired)).toBe("auth");
        expect(oneDriveUnreachable(expired)).toBeNull();
        expect(oneDriveUnreachable(new Error("No active account! Verify a user has been signed in."))).toBeNull();
        expect(oneDriveUnreachable(new Error("Graph API error 500: oops"))).toBeNull();
        expect(oneDriveUnreachable(new TypeError("Cannot read properties of undefined"))).toBeNull();
        expect(oneDriveUnreachable(undefined)).toBeNull();
    });
});
