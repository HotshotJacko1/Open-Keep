// Copyright (c) 2026. Licensed under AGPLv3.
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";

// --- In-memory stand-ins for the browser and the token service ---

class MemoryStorage {
    private map = new Map<string, string>();
    getItem(key: string) { return this.map.has(key) ? this.map.get(key)! : null; }
    setItem(key: string, value: string) { this.map.set(key, String(value)); }
    removeItem(key: string) { this.map.delete(key); }
    clear() { this.map.clear(); }
}
const local = new MemoryStorage();
const session = new MemoryStorage();
vi.stubGlobal("localStorage", local);
vi.stubGlobal("sessionStorage", session);

const location = { origin: "https://app.openkeep.net", pathname: "/", search: "", assign: vi.fn() };
const history = {
    state: null,
    replaceState: vi.fn((_state: unknown, _title: string, url: string) => {
        location.pathname = url;
        location.search = "";
    }),
};
vi.stubGlobal("window", { location, history });

type InvokeResult = { data: unknown; error: Error | null };
const invoke = vi.fn<(name: string, options: { body: Record<string, string> }) => Promise<InvokeResult>>();
vi.mock("@/integrations/supabase/client", () => ({
    supabase: { functions: { invoke: (name: string, options: { body: Record<string, string> }) => invoke(name, options) } },
}));

const graphFetch = vi.fn();
vi.stubGlobal("fetch", graphFetch);

const auth = await import("@/lib/one-drive-web-auth");

const tokens = (accessToken: string, refreshToken?: string, expiresIn = 3600): InvokeResult => ({
    data: { access_token: accessToken, expires_in: expiresIn, token_type: "Bearer", ...(refreshToken ? { refresh_token: refreshToken } : {}) },
    error: null,
});
const rejection = (error: string): InvokeResult => ({ data: { error, error_description: "AADSTS70000: something\nTrace ID: x" }, error: null });

/** Puts a web sign-in in place, as completeOneDriveWebSignIn would leave it. */
const signedIn = (refreshToken = "rt-1") => local.setItem("onedrive-refresh-token", refreshToken);

beforeEach(() => {
    local.clear();
    session.clear();
    invoke.mockReset();
    graphFetch.mockReset();
    location.pathname = "/";
    location.search = "";
    auth.resetOneDriveWebAuthForTests();
});
afterEach(() => {
    vi.useRealTimers();
});

describe("getOneDriveWebAccessToken", () => {
    it("refreshes through the edge function and keeps the rotated refresh token", async () => {
        signedIn("rt-1");
        invoke.mockResolvedValueOnce(tokens("at-1", "rt-2"));

        expect(await auth.getOneDriveWebAccessToken()).toBe("at-1");
        expect(invoke).toHaveBeenCalledWith("onedrive-token-exchange", { body: { refreshToken: "rt-1" } });
        expect(local.getItem("onedrive-refresh-token")).toBe("rt-2");
    });

    it("keeps the old refresh token when Microsoft doesn't send a new one", async () => {
        signedIn("rt-1");
        invoke.mockResolvedValueOnce(tokens("at-1"));
        await auth.getOneDriveWebAccessToken();
        expect(local.getItem("onedrive-refresh-token")).toBe("rt-1");
    });

    it("reuses the access token until five minutes before it runs out", async () => {
        vi.useFakeTimers();
        signedIn();
        invoke.mockResolvedValueOnce(tokens("at-1", "rt-2", 3600)).mockResolvedValueOnce(tokens("at-2", "rt-3", 3600));

        expect(await auth.getOneDriveWebAccessToken()).toBe("at-1");
        vi.advanceTimersByTime(54 * 60 * 1000);
        expect(await auth.getOneDriveWebAccessToken()).toBe("at-1");
        expect(invoke).toHaveBeenCalledTimes(1);

        vi.advanceTimersByTime(2 * 60 * 1000);
        expect(await auth.getOneDriveWebAccessToken()).toBe("at-2");
        expect(invoke).toHaveBeenCalledTimes(2);
        expect(invoke.mock.calls[1][1].body).toEqual({ refreshToken: "rt-2" });
    });

    it("asks the edge function once when several requests need a token at the same time", async () => {
        signedIn();
        let answer!: (result: InvokeResult) => void;
        invoke.mockReturnValueOnce(new Promise((resolve) => { answer = resolve; }));

        const requests = [auth.getOneDriveWebAccessToken(), auth.getOneDriveWebAccessToken(), auth.getOneDriveWebAccessToken()];
        answer(tokens("at-1", "rt-2"));
        expect(await Promise.all(requests)).toEqual(["at-1", "at-1", "at-1"]);
        expect(invoke).toHaveBeenCalledTimes(1);
    });

    it("drops the sign-in and asks to reconnect when Microsoft answers invalid_grant", async () => {
        signedIn();
        invoke.mockResolvedValueOnce(rejection("invalid_grant"));

        const error = await auth.getOneDriveWebAccessToken().catch((e) => e);
        expect(error).toBeInstanceOf(auth.OneDriveSignInExpired);
        expect(auth.classifyOneDriveError(error)).toBe("auth");
        expect(auth.hasOneDriveWebSignIn()).toBe(false);
    });

    it("treats interaction_required as a sign-in that needs the person again", async () => {
        signedIn();
        invoke.mockResolvedValueOnce(rejection("interaction_required"));
        const error = await auth.getOneDriveWebAccessToken().catch((e) => e);
        expect(auth.classifyOneDriveError(error)).toBe("auth");
    });

    it("keeps the sign-in when the token service can't be reached", async () => {
        signedIn("rt-1");
        invoke.mockResolvedValueOnce({ data: null, error: new Error("Failed to send a request to the Edge Function") });

        const error = await auth.getOneDriveWebAccessToken().catch((e) => e);
        expect(error).toBeInstanceOf(auth.OneDriveTokenServiceUnavailable);
        expect(auth.classifyOneDriveError(error)).toBeNull();
        expect(local.getItem("onedrive-refresh-token")).toBe("rt-1");

        // The next sync simply tries again.
        invoke.mockResolvedValueOnce(tokens("at-1", "rt-2"));
        expect(await auth.getOneDriveWebAccessToken()).toBe("at-1");
    });

    it("keeps the sign-in when invoking the function throws (offline)", async () => {
        signedIn("rt-1");
        invoke.mockRejectedValueOnce(new TypeError("Failed to fetch"));
        const error = await auth.getOneDriveWebAccessToken().catch((e) => e);
        expect(error).toBeInstanceOf(auth.OneDriveTokenServiceUnavailable);
        expect(auth.hasOneDriveWebSignIn()).toBe(true);
    });

    it("reads a misconfigured function's reason from its error response", async () => {
        signedIn("rt-1");
        const context = new Response(JSON.stringify({ error: "server_misconfigured", error_description: "MICROSOFT_CLIENT_SECRET not set" }), { status: 500 });
        invoke.mockResolvedValueOnce({ data: null, error: Object.assign(new Error("Edge Function returned a non-2xx status code"), { context }) });

        const error = await auth.getOneDriveWebAccessToken().catch((e) => e);
        expect(error).toBeInstanceOf(auth.OneDriveTokenServiceUnavailable);
        expect(error.message).toContain("server_misconfigured: MICROSOFT_CLIENT_SECRET not set");
        expect(auth.hasOneDriveWebSignIn()).toBe(true);
    });

    it("keeps the sign-in when Microsoft is briefly unavailable", async () => {
        signedIn("rt-1");
        invoke.mockResolvedValueOnce(rejection("temporarily_unavailable"));
        const error = await auth.getOneDriveWebAccessToken().catch((e) => e);
        expect(auth.classifyOneDriveError(error)).toBeNull();
        expect(local.getItem("onedrive-refresh-token")).toBe("rt-1");
    });

    it("asks to reconnect when there's no web sign-in", async () => {
        const error = await auth.getOneDriveWebAccessToken().catch((e) => e);
        expect(auth.classifyOneDriveError(error)).toBe("auth");
        expect(invoke).not.toHaveBeenCalled();
    });

    it("forgets everything on disconnect", async () => {
        signedIn();
        invoke.mockResolvedValueOnce(tokens("at-1", "rt-2"));
        await auth.getOneDriveWebAccessToken();

        auth.clearOneDriveWebSignIn();
        expect(auth.hasOneDriveWebSignIn()).toBe(false);
        const error = await auth.getOneDriveWebAccessToken().catch((e) => e);
        expect(auth.classifyOneDriveError(error)).toBe("auth");
    });
});

describe("signing in", () => {
    it("sends the browser to Microsoft with PKCE and the Web redirect URI", async () => {
        const url = new URL(await auth.buildOneDriveWebSignInUrl("client-id"));
        expect(url.origin + url.pathname).toBe("https://login.microsoftonline.com/common/oauth2/v2.0/authorize");
        expect(url.searchParams.get("client_id")).toBe("client-id");
        expect(url.searchParams.get("response_type")).toBe("code");
        expect(url.searchParams.get("redirect_uri")).toBe("https://app.openkeep.net/onedrive-auth");
        expect(url.searchParams.get("scope")).toBe("User.Read Files.ReadWrite.AppFolder offline_access");
        expect(url.searchParams.get("code_challenge_method")).toBe("S256");

        const pending = JSON.parse(session.getItem("onedrive-web-sign-in")!);
        expect(url.searchParams.get("state")).toBe(pending.state);
        // The challenge is the verifier's SHA-256, base64url.
        const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(pending.verifier)));
        const expected = btoa(String.fromCharCode(...digest)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
        expect(url.searchParams.get("code_challenge")).toBe(expected);
    });

    it("takes Microsoft's answer out of the address before the router sees it, once", () => {
        location.pathname = "/onedrive-auth";
        location.search = "?code=the-code&state=the-state";
        auth.captureOneDriveWebCallback();

        expect(history.replaceState).toHaveBeenCalledWith(null, "", "/");
        expect(auth.takeOneDriveWebCallback()).toEqual({ code: "the-code", state: "the-state", error: undefined, errorDescription: undefined });
        expect(auth.takeOneDriveWebCallback()).toBeNull();
    });

    it("leaves any other address alone", () => {
        location.pathname = "/install";
        history.replaceState.mockClear();
        auth.captureOneDriveWebCallback();
        expect(history.replaceState).not.toHaveBeenCalled();
        expect(auth.takeOneDriveWebCallback()).toBeNull();
    });

    it("redeems the code with the verifier, reads the account and keeps the tokens", async () => {
        await auth.buildOneDriveWebSignInUrl("client-id");
        const pending = JSON.parse(session.getItem("onedrive-web-sign-in")!);
        invoke.mockResolvedValueOnce(tokens("at-1", "rt-1"));
        graphFetch.mockResolvedValueOnce(new Response(JSON.stringify({ mail: null, userPrincipalName: "someone@outlook.com" })));

        const result = await auth.completeOneDriveWebSignIn({ code: "the-code", state: pending.state });

        expect(result).toEqual({ username: "someone@outlook.com" });
        expect(invoke).toHaveBeenCalledWith("onedrive-token-exchange", {
            body: { code: "the-code", redirectUri: "https://app.openkeep.net/onedrive-auth", codeVerifier: pending.verifier },
        });
        expect(graphFetch.mock.calls[0][1].headers.Authorization).toBe("Bearer at-1");
        expect(local.getItem("onedrive-refresh-token")).toBe("rt-1");
        expect(session.getItem("onedrive-web-sign-in")).toBeNull();
        // The fresh access token is used without another refresh.
        expect(await auth.getOneDriveWebAccessToken()).toBe("at-1");
        expect(invoke).toHaveBeenCalledTimes(1);
    });

    it("refuses an answer whose state doesn't match the sign-in started here", async () => {
        await auth.buildOneDriveWebSignInUrl("client-id");
        await expect(auth.completeOneDriveWebSignIn({ code: "the-code", state: "someone-else" })).rejects.toThrow("doesn't match");
        expect(invoke).not.toHaveBeenCalled();
        expect(auth.hasOneDriveWebSignIn()).toBe(false);
    });

    it("returns null when the person cancels at Microsoft", async () => {
        await auth.buildOneDriveWebSignInUrl("client-id");
        expect(await auth.completeOneDriveWebSignIn({ error: "access_denied", errorDescription: "The user cancelled" })).toBeNull();
    });

    it("keeps nothing when Microsoft rejects the code", async () => {
        await auth.buildOneDriveWebSignInUrl("client-id");
        const pending = JSON.parse(session.getItem("onedrive-web-sign-in")!);
        invoke.mockResolvedValueOnce(rejection("invalid_grant"));
        await expect(auth.completeOneDriveWebSignIn({ code: "the-code", state: pending.state })).rejects.toThrow("invalid_grant");
        expect(auth.hasOneDriveWebSignIn()).toBe(false);
    });

    it("keeps nothing when the account can't be read", async () => {
        await auth.buildOneDriveWebSignInUrl("client-id");
        const pending = JSON.parse(session.getItem("onedrive-web-sign-in")!);
        invoke.mockResolvedValueOnce(tokens("at-1", "rt-1"));
        graphFetch.mockResolvedValueOnce(new Response("{}", { status: 500 }));
        await expect(auth.completeOneDriveWebSignIn({ code: "the-code", state: pending.state })).rejects.toThrow("500");
        expect(auth.hasOneDriveWebSignIn()).toBe(false);
    });
});

describe("classifyOneDriveError", () => {
    it("sorts MSAL and Graph errors as before", () => {
        expect(auth.classifyOneDriveError(Object.assign(new Error("x"), { name: "InteractionRequiredAuthError" }))).toBe("auth");
        expect(auth.classifyOneDriveError(new Error("No active account! Verify a user has been signed in"))).toBe("auth");
        expect(auth.classifyOneDriveError(new Error("Graph API error 401: unauthenticated"))).toBe("auth");
        expect(auth.classifyOneDriveError(new Error("Failed to upload notes to OneDrive (401): x"))).toBe("auth");
        expect(auth.classifyOneDriveError(new Error('Graph API error 403: {"code":"accessDenied"}'))).toBe("permission");
        expect(auth.classifyOneDriveError(new Error("Graph API error 500: oops"))).toBeNull();
    });
});
