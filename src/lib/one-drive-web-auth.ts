// Copyright (c) 2026. Licensed under AGPLv3.
//
// OneDrive sign-in for the web app (a browser tab or the installed PWA). Phones and
// the desktop app keep MSAL (one-drive.ts).
//
// Why not MSAL here: a sign-in through a "Single-page application" redirect URI
// gets a refresh token Microsoft kills after 24 hours, so web users had to
// reconnect OneDrive every day. This is an authorization-code + PKCE sign-in to a
// redirect URI registered under the "Web" platform instead; the code and refresh
// token are redeemed with the client secret by the onedrive-token-exchange edge
// function, and Microsoft then gives a normal refresh token that lasts 90 days and
// renews itself on every use. Google Drive on web works the same way
// (use-google-drive.ts, google-token-exchange).
//
// Kept free of MSAL: startPwa() catches the sign-in's return at startup.

import { supabase } from "@/integrations/supabase/client";

/** Where Microsoft sends the browser back. Registered under the Azure app's "Web" platform. */
export const ONEDRIVE_WEB_CALLBACK_PATH = "/onedrive-auth";
/** Must match SCOPES in supabase/functions/onedrive-token-exchange. */
export const ONEDRIVE_WEB_SCOPES = "User.Read Files.ReadWrite.AppFolder offline_access";
const AUTHORIZE_ENDPOINT = "https://login.microsoftonline.com/common/oauth2/v2.0/authorize";
const GRAPH_ME_ENDPOINT = "https://graph.microsoft.com/v1.0/me";

const REFRESH_TOKEN_KEY = "onedrive-refresh-token";
/** sessionStorage: the PKCE verifier and state of the sign-in in progress. */
const PENDING_SIGN_IN_KEY = "onedrive-web-sign-in";
/** Refresh this long before the access token runs out, so a sync never starts with one about to expire. */
const EXPIRY_MARGIN_MS = 5 * 60 * 1000;

export const oneDriveWebRedirectUri = (): string => window.location.origin + ONEDRIVE_WEB_CALLBACK_PATH;

/** Microsoft refused the stored sign-in (revoked, expired after 90 idle days, password changed): connect again. */
export class OneDriveSignInExpired extends Error {
    constructor(message: string) {
        super(message);
        this.name = "OneDriveSignInExpired";
    }
}

/**
 * The token service couldn't be asked (offline, edge function down or misconfigured).
 * Not the sign-in's fault: the refresh token is kept and the next sync tries again.
 */
export class OneDriveTokenServiceUnavailable extends Error {
    constructor(message: string) {
        super(message);
        this.name = "OneDriveTokenServiceUnavailable";
    }
}

interface TokenSuccess {
    access_token: string;
    expires_in?: number;
    refresh_token?: string;
    scope?: string;
    token_type?: string;
}
interface TokenFailure {
    error: string;
    error_description?: string;
}
type TokenResponse = TokenSuccess | TokenFailure;

const isFailure = (res: TokenResponse): res is TokenFailure => "error" in res && !("access_token" in res);

/**
 * Microsoft's answers that mean the stored sign-in can't be used without the person
 * signing in again. Anything else (temporarily_unavailable, a 5xx) is retried later.
 */
const SIGN_IN_NEEDED_ERRORS = new Set(["invalid_grant", "interaction_required"]);

const requestTokens = async (
    payload: { code: string; redirectUri: string; codeVerifier: string } | { refreshToken: string }
): Promise<TokenResponse> => {
    let data: TokenResponse | null;
    let error: Error | null;
    try {
        ({ data, error } = await supabase.functions.invoke<TokenResponse>("onedrive-token-exchange", { body: payload }));
    } catch (e) {
        throw new OneDriveTokenServiceUnavailable(`OneDrive token service unavailable (${(e as Error)?.message ?? e})`);
    }
    if (error) {
        // supabase-js drops the body of a non-2xx answer; recover it so a
        // misconfigured function says why (e.g. server_misconfigured).
        let detail = error.message;
        const res = (error as { context?: unknown }).context;
        if (res instanceof Response) {
            try {
                const body = await res.json();
                if (body?.error) detail = body.error_description ? `${body.error}: ${body.error_description}` : String(body.error);
            } catch {
                // Not JSON: keep the generic message.
            }
        }
        throw new OneDriveTokenServiceUnavailable(`OneDrive token service unavailable (${detail})`);
    }
    if (!data) throw new OneDriveTokenServiceUnavailable("OneDrive token service returned no data");
    return data;
};

// --- Tokens ---

let accessToken: { token: string; expiresAt: number } | null = null;
let refreshInFlight: Promise<string> | null = null;

const getRefreshToken = (): string | null => localStorage.getItem(REFRESH_TOKEN_KEY);

/** True once this browser has signed in to OneDrive through the web flow. */
export const hasOneDriveWebSignIn = (): boolean => !!getRefreshToken();

const keepTokens = (tokens: TokenSuccess): void => {
    // Microsoft hands out a new refresh token with each refresh; the newest one
    // carries the 90-day window forward.
    if (tokens.refresh_token) localStorage.setItem(REFRESH_TOKEN_KEY, tokens.refresh_token);
    accessToken = { token: tokens.access_token, expiresAt: Date.now() + (tokens.expires_in || 3600) * 1000 };
};

const refreshAccessToken = async (): Promise<string> => {
    const refreshToken = getRefreshToken();
    if (!refreshToken) throw new OneDriveSignInExpired("No stored OneDrive sign-in");

    const res = await requestTokens({ refreshToken });
    if (isFailure(res)) {
        console.warn(`[OneDrive] Token refresh rejected (${res.error}): ${res.error_description?.split("\n")[0] ?? "no description"}`);
        if (SIGN_IN_NEEDED_ERRORS.has(res.error)) {
            // Only reached when Microsoft itself turned the sign-in down: the
            // token is dead, so stop asking with it. Anything else (offline, the
            // function down) keeps it for the next sync.
            localStorage.removeItem(REFRESH_TOKEN_KEY);
            accessToken = null;
            throw new OneDriveSignInExpired(`OneDrive sign-in expired (${res.error})`);
        }
        throw new OneDriveTokenServiceUnavailable(`OneDrive token refresh failed (${res.error})`);
    }
    keepTokens(res);
    return res.access_token;
};

/** A Graph access token for the web sign-in, refreshed through the edge function when near expiry. */
export const getOneDriveWebAccessToken = async (): Promise<string> => {
    if (accessToken && accessToken.expiresAt - EXPIRY_MARGIN_MS > Date.now()) return accessToken.token;
    // One refresh at a time: a sync asks for a token several times at once.
    if (!refreshInFlight) {
        refreshInFlight = refreshAccessToken().finally(() => {
            refreshInFlight = null;
        });
    }
    return refreshInFlight;
};

/** Forget the web sign-in (Disconnect). Microsoft has no way to revoke one refresh token from here. */
export const clearOneDriveWebSignIn = (): void => {
    localStorage.removeItem(REFRESH_TOKEN_KEY);
    sessionStorage.removeItem(PENDING_SIGN_IN_KEY);
    accessToken = null;
    pendingCallback = null;
};

// --- Signing in ---

const base64Url = (bytes: Uint8Array): string =>
    btoa(String.fromCharCode(...bytes)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");

const randomString = (): string => base64Url(crypto.getRandomValues(new Uint8Array(32)));

const codeChallenge = async (verifier: string): Promise<string> =>
    base64Url(new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(verifier))));

interface PendingSignIn {
    state: string;
    verifier: string;
    redirectUri: string;
}

/** The URL to send the browser to. Its verifier and state are kept for the return. */
export const buildOneDriveWebSignInUrl = async (clientId: string): Promise<string> => {
    const pending: PendingSignIn = { state: randomString(), verifier: randomString(), redirectUri: oneDriveWebRedirectUri() };
    sessionStorage.setItem(PENDING_SIGN_IN_KEY, JSON.stringify(pending));
    const params = new URLSearchParams({
        client_id: clientId,
        response_type: "code",
        redirect_uri: pending.redirectUri,
        response_mode: "query",
        scope: ONEDRIVE_WEB_SCOPES,
        state: pending.state,
        code_challenge: await codeChallenge(pending.verifier),
        code_challenge_method: "S256",
        prompt: "select_account",
    });
    return `${AUTHORIZE_ENDPOINT}?${params}`;
};

export const startOneDriveWebSignIn = async (clientId: string): Promise<void> => {
    window.location.assign(await buildOneDriveWebSignInUrl(clientId));
};

export interface OneDriveWebCallback {
    code?: string;
    state?: string;
    error?: string;
    errorDescription?: string;
}

let pendingCallback: OneDriveWebCallback | null = null;

/**
 * Called once at startup (startPwa). Takes Microsoft's answer out of the address
 * and puts "/" back before the router sees it; the code waits in memory until
 * useOneDrive redeems it, which is after the lock screen.
 */
export const captureOneDriveWebCallback = (): void => {
    if (window.location.pathname.replace(/\/+$/, "") !== ONEDRIVE_WEB_CALLBACK_PATH) return;
    const params = new URLSearchParams(window.location.search);
    pendingCallback = {
        code: params.get("code") ?? undefined,
        state: params.get("state") ?? undefined,
        error: params.get("error") ?? undefined,
        errorDescription: params.get("error_description") ?? undefined,
    };
    window.history.replaceState(window.history.state, "", "/");
};

/** The captured sign-in answer, once: later callers get null. */
export const takeOneDriveWebCallback = (): OneDriveWebCallback | null => {
    const callback = pendingCallback;
    pendingCallback = null;
    return callback;
};

/**
 * Redeems a captured sign-in answer. Returns the account's name, or null when the
 * person cancelled at Microsoft. Nothing is kept unless every step succeeds.
 */
export const completeOneDriveWebSignIn = async (callback: OneDriveWebCallback): Promise<{ username: string } | null> => {
    const stored = sessionStorage.getItem(PENDING_SIGN_IN_KEY);
    sessionStorage.removeItem(PENDING_SIGN_IN_KEY);

    if (callback.error) {
        if (callback.error === "access_denied") return null;
        throw new Error(`OneDrive sign-in failed (${callback.error}): ${callback.errorDescription?.split("\n")[0] ?? ""}`);
    }
    let pending: PendingSignIn | null;
    try {
        pending = stored ? (JSON.parse(stored) as PendingSignIn) : null;
    } catch {
        pending = null;
    }
    if (!callback.code || !pending || pending.state !== callback.state) {
        throw new Error("OneDrive sign-in answer doesn't match a sign-in started here");
    }

    const res = await requestTokens({ code: callback.code, redirectUri: pending.redirectUri, codeVerifier: pending.verifier });
    if (isFailure(res)) {
        throw new Error(`OneDrive sign-in rejected (${res.error}): ${res.error_description?.split("\n")[0] ?? ""}`);
    }
    if (!res.refresh_token) throw new Error("OneDrive sign-in returned no refresh token");

    const me = await fetch(GRAPH_ME_ENDPOINT, { headers: { Authorization: `Bearer ${res.access_token}` } });
    if (!me.ok) throw new Error(`Could not read the OneDrive account (${me.status})`);
    const profile = (await me.json()) as { mail?: string | null; userPrincipalName?: string | null };
    const username = profile.mail || profile.userPrincipalName;
    if (!username) throw new Error("OneDrive account has no name");

    keepTokens(res);
    return { username };
};

/**
 * Sorts a OneDrive sync error for runCloudSync, on every platform. MSAL's errors
 * are matched by name: importing the class would pull MSAL into the main bundle.
 */
export const classifyOneDriveError = (error: unknown): "auth" | "permission" | null => {
    const name = (error as Error)?.name;
    // MSAL couldn't get a token silently and the interactive fallback failed too.
    if (name === "InteractionRequiredAuthError") return "auth";
    if (name === "OneDriveSignInExpired") return "auth";
    // Offline or the token service is down: an ordinary failure, try again later.
    if (name === "OneDriveTokenServiceUnavailable") return null;
    const message = (error as Error)?.message || "";
    if (message.startsWith("No active account")) return "auth";
    // one-drive.ts embeds the Graph status as "Graph API error 401: …" or "… (401): …".
    if (/(Graph API error |\()401\b/.test(message)) return "auth";
    if (/(Graph API error |\()403\b/.test(message) && message.includes("accessDenied")) return "permission";
    return null;
};

/** MSAL's codes for a token request that got no answer (offline, DNS, timed out). */
const MSAL_NETWORK_ERROR_CODES = new Set(["network_error", "no_network_connectivity", "get_request_failed", "post_request_failed"]);

/**
 * Which OneDrive service a sync failure couldn't reach, if that was the
 * trouble: "sign-in" for the token request (MSAL on phones and desktop, the
 * token service on web), "onedrive" for a Graph request. Null otherwise.
 *
 * Neither is the sign-in's fault, so the message asks the person to check
 * their connection rather than to reconnect. After a phone restarts, the first
 * sync usually has to refresh the token, often before Wi-Fi is back.
 */
export const oneDriveUnreachable = (error: unknown): "sign-in" | "onedrive" | null => {
    const { name, message = "" } = (error as Error) ?? {};
    if (name === "OneDriveTokenServiceUnavailable") return "sign-in";
    const code = (error as { errorCode?: string })?.errorCode;
    if (code && MSAL_NETWORK_ERROR_CODES.has(code)) return "sign-in";
    // fetch() itself failed: "Failed to fetch" (Chromium), "Load failed" (WebKit),
    // "NetworkError when attempting to fetch resource." (Firefox).
    if (error instanceof TypeError && /failed to fetch|load failed|networkerror/i.test(message)) return "onedrive";
    return null;
};

/** For tests: forget the in-memory token and any refresh in flight. */
export const resetOneDriveWebAuthForTests = (): void => {
    accessToken = null;
    refreshInFlight = null;
    pendingCallback = null;
};
