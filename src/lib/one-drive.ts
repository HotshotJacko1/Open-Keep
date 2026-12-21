// Copyright (c) 2026. Licensed under AGPLv3.

import { PublicClientApplication, Configuration, PopupRequest, NavigationClient, NavigationOptions, LogLevel, InteractionRequiredAuthError, INetworkModule, NetworkRequestOptions, NetworkResponse } from "@azure/msal-browser";
import { Capacitor, CapacitorHttp } from "@capacitor/core";
import { clearOneDriveWebSignIn, getOneDriveWebAccessToken, hasOneDriveWebSignIn, startOneDriveWebSignIn } from "@/lib/one-drive-web-auth";
import { expectExternalActivity } from "@/lib/app-relock";
import { encryptData, decryptData } from "@/lib/note-storage";
import { isCloudCopyCurrent, parseSyncData, serializeSyncData, type CloudNotes } from "@/lib/sync-data";
import { emptySyncData, mergeSyncData, takeSide, type SyncData, type SyncMergeResult, type SyncNotesOptions } from "@/lib/sync-merge";
import { normalizeCloudMasterKeyPayload } from "@/lib/cloud-master-key";
import { V2_KEY_FILE_NAME } from "@/lib/cloud-key-v2";
import { isDesktopApp, openInSystemBrowser, usesAppSignInRedirect } from "@/lib/platform";
import { keepMsalCacheKeyInApp } from "@/lib/msal-cache-key";

export const CLIENT_ID = import.meta.env.VITE_MICROSOFT_CLIENT_ID;
const FOLDER_NAME = "Open Keep Notes";
const NOTES_FILE_NAME = "notes.json";
const ENCRYPTED_KEY_FILE_NAME = "encrypted_master_key.json";

// MSAL Configuration
export const REDIRECT_URI = usesAppSignInRedirect()
    ? "openkeep://auth"
    : (import.meta.env.VITE_ONEDRIVE_REDIRECT_URI || window.location.origin);

/**
 * Phones: how long MSAL's sign-in and token requests may take. CapacitorHttp has
 * no limit of its own, so a request caught by a network change (Wi-Fi coming up
 * after a restart, say) could wait forever, and MSAL hands that same pending
 * request to every later sync that needs a token, until the app restarts.
 */
export const NATIVE_TOKEN_REQUEST_TIMEOUT_MS = 30_000;

const nativeTimeouts = {
    connectTimeout: NATIVE_TOKEN_REQUEST_TIMEOUT_MS,
    readTimeout: NATIVE_TOKEN_REQUEST_TIMEOUT_MS,
};

export class NativeNetworkClient implements INetworkModule {
    async sendGetRequestAsync<T>(url: string, options?: NetworkRequestOptions): Promise<NetworkResponse<T>> {
        const response = await CapacitorHttp.get({
            url: url,
            headers: options?.headers,
            ...nativeTimeouts,
        });
        return {
            body: (typeof response.data === 'string' && response.data ? JSON.parse(response.data) : response.data) as T,
            headers: response.headers || {},
            status: response.status,
        };
    }

    async sendPostRequestAsync<T>(url: string, options?: NetworkRequestOptions): Promise<NetworkResponse<T>> {
        const headers = { ...(options?.headers || {}) };
        delete headers["Origin"];
        delete headers["origin"];

        const response = await CapacitorHttp.post({
            url: url,
            headers: headers,
            data: options?.body,
            ...nativeTimeouts,
        });

        let body = response.data;
        try {
            if (typeof body === 'string' && body) body = JSON.parse(body);
        } catch {
            // Not JSON -- keep the raw string body.
        }

        return {
            body: body as T,
            headers: response.headers || {},
            status: response.status,
        };
    }
}

/**
 * Desktop: MSAL's requests go out through Tauri's HTTP plugin, like
 * NativeNetworkClient on phones. Microsoft won't redeem a sign-in code for
 * the openkeep:// (desktop/mobile) registration when the request carries an
 * Origin header, and WebView2's own fetch always sends one. An empty Origin
 * makes the plugin leave the header off (its unsafe-headers feature).
 */
class DesktopNetworkClient implements INetworkModule {
    private async send<T>(method: "GET" | "POST", url: string, options?: NetworkRequestOptions): Promise<NetworkResponse<T>> {
        const { fetch } = await import("@tauri-apps/plugin-http");
        const headers: Record<string, string> = { ...(options?.headers || {}) };
        delete headers["origin"];
        headers["Origin"] = "";
        const response = await fetch(url, {
            method,
            headers,
            body: method === "POST" ? options?.body : undefined,
        });
        const text = await response.text();
        let body: unknown = text;
        try {
            body = text ? JSON.parse(text) : {};
        } catch {
            // Not JSON -- keep the raw text.
        }
        const responseHeaders: Record<string, string> = {};
        response.headers.forEach((value, key) => { responseHeaders[key] = value; });
        return { body: body as T, headers: responseHeaders, status: response.status };
    }

    sendGetRequestAsync<T>(url: string, options?: NetworkRequestOptions): Promise<NetworkResponse<T>> {
        return this.send<T>("GET", url, options);
    }

    sendPostRequestAsync<T>(url: string, options?: NetworkRequestOptions): Promise<NetworkResponse<T>> {
        return this.send<T>("POST", url, options);
    }
}

const networkClient = (): INetworkModule | undefined => {
    if (isDesktopApp()) return new DesktopNetworkClient();
    if (Capacitor.isNativePlatform()) return new NativeNetworkClient();
    return undefined;
};

const msalConfig: Configuration = {
    auth: {
        clientId: CLIENT_ID,
        authority: "https://login.microsoftonline.com/common",
        redirectUri: REDIRECT_URI, // Ensure this is registered in Azure Portal
        ...(usesAppSignInRedirect() ? { navigateToLoginRequestUrl: false } : {}),
    },
    cache: {
        cacheLocation: "localStorage", // This configures where your cache will be stored
        storeAuthStateInCookie: false, // Set this to "true" if you are having issues on IE11 or Edge
    },
    system: {
        ...(networkClient() ? { networkClient: networkClient() } : {}),
        loggerOptions: {
            loggerCallback: (level, message, containsPii) => {
                if (containsPii) return;
                switch (level) {
                    case LogLevel.Error:
                        console.error("[MSAL]", message);
                        break;
                    case LogLevel.Warning:
                        console.warn("[MSAL]", message);
                        break;
                    case LogLevel.Info:
                        console.info("[MSAL]", message);
                        break;
                    case LogLevel.Verbose:
                        console.debug("[MSAL]", message);
                        break;
                }
            },
            logLevel: import.meta.env.DEV ? LogLevel.Verbose : LogLevel.Warning,
        },
    }
};

// Phones and desktop: keep MSAL's cache key past the app process, or the sign-in
// is lost whenever the app restarts (see msal-cache-key.ts). Must run before MSAL
// initializes, which is when it reads the key.
if (usesAppSignInRedirect()) keepMsalCacheKeyInApp();

export const msalInstance = new PublicClientApplication(msalConfig);

// Initialize MSAL (should be called on app start or component mount)
// For MSAL Browser v2/v3, initialize needs to be called.
class CustomNavigationClient extends NavigationClient {
    async navigateExternal(url: string, options: NavigationOptions) {
        if (usesAppSignInRedirect()) {
            expectExternalActivity();
            await openInSystemBrowser(url);
            return true;
        } else {
            return super.navigateExternal(url, options);
        }
    }
}

let isInitialized = false;
let initPromise: Promise<void> | null = null;

export const initOneDrive = async () => {
    if (isInitialized) return;
    if (initPromise) return initPromise;
    initPromise = (async () => {
        try {
            await msalInstance.initialize();
            msalInstance.setNavigationClient(new CustomNavigationClient());
        } catch (e) {
            console.warn("MSAL Initialize warn:", e);
        }

        // On web, the OAuth redirect hash is in window.location — handle it once at startup.
        if (!usesAppSignInRedirect()) {
            try {
                const response = await msalInstance.handleRedirectPromise();
                if (response?.account) {
                    msalInstance.setActiveAccount(response.account);
                }
            } catch (e) {
                console.error("handleRedirectPromise error:", e);
            }
        } else if (!msalInstance.getActiveAccount()) {
            const accounts = msalInstance.getAllAccounts();
            if (accounts.length > 0) {
                msalInstance.setActiveAccount(accounts[0]);
            }
        }

        isInitialized = true;
    })();
    return initPromise;
};

/** Extract OAuth hash fragment for MSAL (expects `#code=...`, not full deep link URL). */
export const extractOAuthHashFromUrl = (url: string): string => {
    const hashIndex = url.indexOf("#");
    if (hashIndex === -1) return url;
    return url.slice(hashIndex);
};

/** Process an OAuth redirect URL (native deep link). Call separately from init. */
export const handleOneDriveRedirect = async (redirectUrl: string) => {
    await initOneDrive();
    const hash = extractOAuthHashFromUrl(redirectUrl);
    return msalInstance.handleRedirectPromise(hash);
};

const loginRequest: PopupRequest = {
    scopes: ["User.Read", "Files.ReadWrite.AppFolder"], // App Folder scope or Files.ReadWrite
    // Note: App Folder support in OneDrive/Graph is "Files.ReadWrite.AppFolder" but requires "special/approot" access.
    // Alternatively simplify with Files.ReadWrite and create a named folder in root.
    // Let's use specific named folder in root for better visibility for user (like GDrive impl)
};


export const loginToOneDrive = async () => {
    if (!usesAppSignInRedirect()) {
        // Web: MSAL's sign-in would only last 24 hours (see one-drive-web-auth.ts).
        await startOneDriveWebSignIn(CLIENT_ID);
        return;
    }
    await initOneDrive();
    if (usesAppSignInRedirect()) {
        // Sign-in happens in the browser and may never come back (tab closed,
        // cancelled, or opening it failed). MSAL would then refuse every new
        // sign-in with interaction_in_progress until the app restarts, so a new
        // sign-in replaces the old one. A late redirect from the old one fails
        // MSAL's state check and is ignored.
        for (const store of [sessionStorage, localStorage]) store.removeItem("msal.interaction.status");
    }
    try {
        await msalInstance.loginRedirect(loginRequest);
    } catch (err) {
        console.error("OneDrive Login failed", err);
        throw err;
    }
};

export const getGraphAccessToken = async () => {
    if (!usesAppSignInRedirect() && hasOneDriveWebSignIn()) return getOneDriveWebAccessToken();
    const account = msalInstance.getActiveAccount();
    if (!account) throw new Error("No active account! Verify a user has been signed in and setActiveAccount has been called.");

    try {
        const response = await msalInstance.acquireTokenSilent({
            ...loginRequest,
            account: account,
        });
        return response.accessToken;
    } catch (error) {
        // Only fall back to interactive if it's genuinely an interaction-required error
        if (error instanceof InteractionRequiredAuthError) {
            // Web: an MSAL sign-in from before the web flow, now past its 24 hours.
            // A popup would only start another 24-hour one; reconnecting uses the
            // web flow, which lasts.
            if (!usesAppSignInRedirect()) throw error;
            console.warn("Silent token acquisition requires interaction. Trying popup...", error);
            try {
                const response = await msalInstance.acquireTokenPopup({
                    ...loginRequest,
                    account: account,
                });
                return response.accessToken;
            } catch (popupError) {
                console.error("Popup token acquisition also failed", popupError);
                throw popupError;
            }
        }
        // For other errors (network, config, etc.), surface them directly
        console.error("Silent token acquisition failed with non-interactive error", error);
        throw error;
    }
};


// --- Graph API Helpers ---

const GRAPH_ENDPOINT = "https://graph.microsoft.com/v1.0";

const callGraphApi = async (endpoint: string, method: string = "GET", body?: unknown, contentType: string = "application/json") => {
    const accessToken = await getGraphAccessToken();
    const headers: HeadersInit = {
        Authorization: `Bearer ${accessToken}`,
    };

    if (body) {
        headers["Content-Type"] = contentType;
    }

    const options: RequestInit = {
        method,
        headers,
        body: body ? (contentType === "application/json" ? JSON.stringify(body) : (body as BodyInit)) : undefined,
    };

    const response = await fetch(`${GRAPH_ENDPOINT}${endpoint}`, options);
    if (!response.ok) {
        // Handle 404 specifically for existence checks
        if (response.status === 404) return null;
        const errorText = await response.text();
        throw new Error(`Graph API error ${response.status}: ${errorText}`);
    }

    // Some endpoints return 204 No Content
    if (response.status === 204) return null;

    return response.json();
};

const findFolder = async (): Promise<string | null> => {
    // AppFolder scope uses special/approot implicitly
    return "special/approot";
};

const createFolder = async (): Promise<string> => {
    return "special/approot";
};

const findNotesFile = async (folderId: string): Promise<string | null> => {
    const response = await callGraphApi(`/me/drive/special/approot/children?$filter=name eq '${NOTES_FILE_NAME}'`);
    if (response && response.value && response.value.length > 0) {
        return response.value[0].id;
    }
    return null;
};

const findKeyFile = async (folderId: string): Promise<string | null> => {
    const response = await callGraphApi(`/me/drive/special/approot/children?$filter=name eq '${ENCRYPTED_KEY_FILE_NAME}'`);
    if (response && response.value && response.value.length > 0) {
        return response.value[0].id;
    }
    return null;
};

export const checkOneDriveMasterKey = async (): Promise<{ exists: boolean, fileId: string | null, payload: string | null }> => {
    const folderId = await findFolder();
    if (!folderId) return { exists: false, fileId: null, payload: null };
    
    const fileId = await findKeyFile(folderId);
    if (!fileId) return { exists: false, fileId: null, payload: null };

    const payload = await downloadMasterKey(fileId);
    return { exists: true, fileId, payload };
};

const v2KeyPath = `${GRAPH_ENDPOINT}/me/drive/special/approot:/${V2_KEY_FILE_NAME}`;

/** The encryption password's key file as stored, or null when there is none. */
export const checkOneDriveMasterKeyV2 = async (): Promise<string | null> => {
    const accessToken = await getGraphAccessToken();
    const response = await fetch(`${v2KeyPath}:/content`, {
        headers: { Authorization: `Bearer ${accessToken}` }
    });
    if (response.status === 404) return null;
    if (!response.ok) {
        const detail = await response.text().catch(() => "");
        throw new Error(`Failed to download the OneDrive key file (${response.status}): ${detail}`);
    }
    return await response.text();
};

const writeMasterKeyV2 = async (file: string | null) => {
    const accessToken = await getGraphAccessToken();
    const response = file === null
        ? await fetch(v2KeyPath, { method: "DELETE", headers: { Authorization: `Bearer ${accessToken}` } })
        : await fetch(`${v2KeyPath}:/content`, {
            method: "PUT",
            headers: { Authorization: `Bearer ${accessToken}`, "Content-Type": "application/json" },
            body: file,
        });
    if (!response.ok && !(file === null && response.status === 404)) {
        const detail = await response.text().catch(() => "");
        throw new Error(`Failed to write the OneDrive key file (${response.status}): ${detail}`);
    }
};

const downloadMasterKey = async (fileId: string): Promise<string | null> => {
    const accessToken = await getGraphAccessToken();
    const response = await fetch(`${GRAPH_ENDPOINT}/me/drive/items/${fileId}/content`, {
        headers: { Authorization: `Bearer ${accessToken}` }
    });

    if (!response.ok) {
        const detail = await response.text().catch(() => "");
        throw new Error(`Failed to download OneDrive master key (${response.status}): ${detail}`);
    }
    const result = await response.json();
    const raw = typeof result === 'string' ? result : JSON.stringify(result);
    return normalizeCloudMasterKeyPayload(raw);
};

const downloadNotes = async (fileId: string): Promise<CloudNotes> => {
    const accessToken = await getGraphAccessToken();
    const response = await fetch(`${GRAPH_ENDPOINT}/me/drive/items/${fileId}/content`, {
        headers: { Authorization: `Bearer ${accessToken}` }
    });

    if (!response.ok) {
        const detail = await response.text().catch(() => "");
        throw new Error(`Failed to download OneDrive notes (${response.status}): ${detail}`);
    }

    let result = await response.json();
    const readable = typeof result !== "string";

    try {
        if (typeof result === "string") {
            const decryptedText = await decryptData(result);
            try {
                result = JSON.parse(decryptedText);
            } catch (parseError) {
                throw new Error("Cannot parse synced data. Your vault might be locked or the master key does not match.", { cause: parseError });
            }
        }
    } catch (e) {
        console.warn("Could not decrypt OneDrive payload.", e);
        throw e;
    }

    return { data: await parseSyncData(result), readable };
};

const uploadNotes = async (folderId: string, data: SyncData, fileId: string | null) => {
    let fileContent = await serializeSyncData(data);

    try {
        const encrypted = await encryptData(fileContent);
        if (encrypted && encrypted !== fileContent) {
            // Wrap in JSON string to ensure valid JSON file format
            fileContent = JSON.stringify(encrypted);
        }
    } catch (e) {
        console.error("Encryption failed, aborting upload", e);
        throw e;
    }

    const accessToken = await getGraphAccessToken();

    const url = fileId
        ? `${GRAPH_ENDPOINT}/me/drive/items/${fileId}/content`
        : `${GRAPH_ENDPOINT}/me/drive/special/approot:/${NOTES_FILE_NAME}:/content`;

    const response = await fetch(url, {
        method: "PUT", // PUT creates or updates
        headers: {
            Authorization: `Bearer ${accessToken}`,
            "Content-Type": "application/json"
        },
        body: fileContent
    });

    if (!response.ok) {
        const detail = await response.text().catch(() => "");
        throw new Error(`Failed to upload notes to OneDrive (${response.status}): ${detail}`);
    }
};

const uploadMasterKey = async (payload: string, fileId: string | null) => {
    const accessToken = await getGraphAccessToken();

    const url = fileId
        ? `${GRAPH_ENDPOINT}/me/drive/items/${fileId}/content`
        : `${GRAPH_ENDPOINT}/me/drive/special/approot:/${ENCRYPTED_KEY_FILE_NAME}:/content`;

    const response = await fetch(url, {
        method: "PUT",
        headers: {
            Authorization: `Bearer ${accessToken}`,
            "Content-Type": "application/json"
        },
        body: JSON.stringify(payload)
    });

    if (!response.ok) {
        const detail = await response.text().catch(() => "");
        throw new Error(`Failed to upload master key to OneDrive (${response.status}): ${detail}`);
    }
};

export const syncNotesWithOneDrive = async (
    local: SyncData,
    { masterKeyPayload, masterKeyV2, forceResolution, lastSyncStartedAt }: SyncNotesOptions
): Promise<SyncMergeResult> => {
    let folderId = await findFolder();
    if (!folderId) {
        folderId = await createFolder();
    }

    const fileId = await findNotesFile(folderId);

    // If Keep Local, ignore remote notes entirely
    if (forceResolution === "local") {
        if (local.notes.length === 0) {
            throw new Error("Refusing to overwrite cloud with an empty local set");
        }
        if (masterKeyPayload) {
            const keyFileId = await findKeyFile(folderId);
            await uploadMasterKey(masterKeyPayload, keyFileId);
        }
        if (masterKeyV2 !== undefined) await writeMasterKeyV2(masterKeyV2);
        await uploadNotes(folderId, local, fileId);
        return takeSide(local);
    }

    // If Keep Cloud, download remote notes only (local was wiped before import)
    if (forceResolution === "cloud") {
        return takeSide(fileId ? (await downloadNotes(fileId)).data : emptySyncData());
    }

    let remote: CloudNotes = { data: emptySyncData(), readable: false };

    if (fileId) {
        try {
            remote = await downloadNotes(fileId);
        } catch (e) {
            console.error("Could not download/parse remote notes, aborting sync to prevent data loss", e);
            throw e;
        }
    }

    const merged = mergeSyncData({ local, remote: remote.data, lastSyncStartedAt, now: Date.now(), logTag: "[OneDrive Sync]" });

    // Upload merged data
    if (masterKeyPayload) {
        const keyFileId = await findKeyFile(folderId);
        await uploadMasterKey(masterKeyPayload, keyFileId);
    }
    if (masterKeyV2 !== undefined) await writeMasterKeyV2(masterKeyV2);
    if (fileId && isCloudCopyCurrent(merged, remote)) {
        console.log("[OneDrive Sync] Cloud already up to date, skipping upload");
    } else {
        await uploadNotes(folderId, merged, fileId);
    }

    return { ...merged, remoteFormatVersion: remote.data.formatVersion };
};

const silentAccessToken = async (): Promise<string | null> => {
    if (!usesAppSignInRedirect() && hasOneDriveWebSignIn()) return getOneDriveWebAccessToken();
    await initOneDrive();
    const account = msalInstance.getActiveAccount();
    if (!account) return null;
    return (await msalInstance.acquireTokenSilent({ ...loginRequest, account })).accessToken;
};

/**
 * Deletes the files the app writes (notes + wrapped master key) from the app folder.
 * Silent-token only: this runs inside a destructive reset, where a sign-in popup would
 * be out of place, so an account that needs interaction is left alone (throws).
 */
export const deleteRemoteData = async (): Promise<void> => {
    const accessToken = await silentAccessToken();
    if (!accessToken) return;

    for (const name of [NOTES_FILE_NAME, ENCRYPTED_KEY_FILE_NAME, V2_KEY_FILE_NAME]) {
        const response = await fetch(`${GRAPH_ENDPOINT}/me/drive/special/approot:/${name}`, {
            method: "DELETE",
            headers: { Authorization: `Bearer ${accessToken}` },
        });
        if (!response.ok && response.status !== 404) {
            const detail = await response.text().catch(() => "");
            throw new Error(`Failed to delete ${name} from OneDrive (${response.status}): ${detail}`);
        }
    }
};

/**
 * Drops every MSAL entry (accounts, id/access/refresh tokens, metadata) from
 * localStorage. Also run on web once the web flow signs in, so an older MSAL
 * sign-in can't come back in its place.
 */
export const clearMsalSession = async () => {
    await initOneDrive();
    msalInstance.setActiveAccount(null);
    try {
        await msalInstance.clearCache();
    } catch (e) {
        console.warn("[OneDrive] Failed to clear MSAL cache", e);
    }
};

export const logoutFromOneDrive = async () => {
    // "Disconnect" is local-only: we don't redirect to the Microsoft logout page.
    clearOneDriveWebSignIn();
    await clearMsalSession();
};
