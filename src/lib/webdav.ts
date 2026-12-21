// Copyright (c) 2026. Licensed under AGPLv3.
import { App as CapacitorApp } from "@capacitor/app";
import { Capacitor, CapacitorHttp, registerPlugin } from "@capacitor/core";
import { encryptData, decryptData } from "@/lib/note-storage";
import { normalizeCloudMasterKeyPayload } from "@/lib/cloud-master-key";
import { V2_KEY_FILE_NAME } from "@/lib/cloud-key-v2";
import { isCloudCopyCurrent, parseSyncData, serializeSyncData, type CloudNotes } from "@/lib/sync-data";
import { configuredWebDavUrl, getRuntimeConfig } from "@/lib/runtime-config";
import { emptySyncData, mergeSyncData, takeSide, type SyncData, type SyncMergeResult, type SyncNotesOptions } from "@/lib/sync-merge";
import { isDesktopApp } from "@/lib/platform";
import { t } from "@/i18n";

/**
 * WebDAV sync (Nextcloud, ownCloud, Synology, Koofr, rclone serve, Apache...).
 *
 * The same two files as every other provider, in a folder the user picks on their
 * own server. Plain HTTP with Basic auth: GET, PUT and DELETE, plus MKCOL to
 * create the folder. Native builds go through CapacitorHttp, which isn't subject
 * to CORS, and so does the desktop app, through Tauri's HTTP plugin (requests go
 * out from Rust, not the WebView). The web build uses fetch, so the server must
 * allow this site (CORS) or be served from the same origin. A server set up for CORS has to allow the
 * request headers Authorization, Content-Type, If-Match, If-None-Match and
 * If-Unmodified-Since, the methods GET, PUT, DELETE and MKCOL, and expose ETag.
 *
 * Android's HTTP stack (HttpURLConnection) refuses any method it doesn't know,
 * MKCOL included, so on Android the folder is created by a small native plugin
 * instead (WebDavFolderPlugin.kt).
 */

const NOTES_FILE_NAME = "notes.json";
const ENCRYPTED_KEY_FILE_NAME = "encrypted_master_key.json";
/** Written and deleted again while connecting (checkWebDavSaving). */
const TEST_FILE_NAME = "open-keep-connection-test.json";

const SERVER_URL_KEY = "webdav-server-url";
const FOLDER_KEY = "webdav-folder";
const USERNAME_KEY = "webdav-username";
const PASSWORD_KEY = "webdav-password";
export const WEBDAV_CONFIG_EVENT = "webdav-config-updated";

export const DEFAULT_WEBDAV_FOLDER = "Open Keep";

/** How many times a sync re-reads and re-merges when another device wrote in between. */
const MAX_SYNC_ATTEMPTS = 3;

export interface WebDavConfig {
    /** The server's WebDAV root, e.g. https://cloud.example.com/remote.php/dav/files/alice/ */
    serverUrl: string;
    /** Folder under serverUrl that holds the app's files. "" means serverUrl itself. */
    folder: string;
    username: string;
    password: string;
}

/** A WebDAV response outside 2xx; `status` lets callers tell auth, permission and not-found apart. */
export class WebDavHttpError extends Error {
    status: number;

    constructor(status: number, message?: string) {
        super(message || `WebDAV request failed (${status})`);
        this.name = "WebDavHttpError";
        this.status = status;
    }
}

/** A conditional write lost to another device's write (412). The sync re-reads and merges again. */
class WebDavPreconditionError extends Error {
    constructor() {
        super("The notes file changed on the server during sync");
        this.name = "WebDavPreconditionError";
    }
}

/**
 * A problem the user can act on, already worded (and translated) for them. Code
 * that needs to tell errors apart checks this class, never the message text.
 */
export class WebDavUserError extends Error {
    constructor(message: string, options?: ErrorOptions) {
        super(message, options);
        this.name = "WebDavUserError";
    }
}

/** In a browser, fetch failed: no connection, or blocked by CORS. The browser doesn't say which. */
class WebDavBlockedError extends WebDavUserError {}

// --- Config -----------------------------------------------------------------

/**
 * Checks and tidies a server address. Throws a user-facing message when it can't
 * be used. Always returns it with a trailing slash so file names can be appended.
 */
export const normalizeServerUrl = (input: string): string => {
    const trimmed = input.trim();
    if (!trimmed) throw new WebDavUserError(t("Enter your server's WebDAV address."));
    let url: URL;
    try {
        url = new URL(trimmed);
    } catch {
        throw new WebDavUserError(t("That doesn't look like a web address. It should start with https://"));
    }
    if (url.protocol !== "https:" && url.protocol !== "http:") {
        throw new WebDavUserError(t("The WebDAV address must start with https://"));
    }
    if (url.username || url.password) {
        throw new WebDavUserError(t("Put the username and password in their own fields, not in the address."));
    }
    url.hash = "";
    url.search = "";
    if (!url.pathname.endsWith("/")) url.pathname += "/";
    return url.toString();
};

/** "Open Keep/Work" -> ["Open Keep", "Work"]; rejects "..", which would escape the server root. */
export const normalizeFolder = (input: string): string => {
    const segments = input.split("/").map((s) => s.trim()).filter(Boolean);
    if (segments.some((s) => s === "." || s === "..")) {
        throw new WebDavUserError(t("The folder name can't contain \".\" or \"..\"."));
    }
    return segments.join("/");
};

/** The folder's URL, with a trailing slash. Each folder segment is percent-encoded. */
export const folderUrlFor = (config: Pick<WebDavConfig, "serverUrl" | "folder">): string => {
    const folder = normalizeFolder(config.folder);
    if (!folder) return config.serverUrl;
    return config.serverUrl + folder.split("/").map(encodeURIComponent).join("/") + "/";
};

export const readWebDavConfig = (): WebDavConfig | null => {
    const serverUrl = localStorage.getItem(SERVER_URL_KEY);
    const username = localStorage.getItem(USERNAME_KEY);
    const password = localStorage.getItem(PASSWORD_KEY);
    if (!serverUrl || !username || !password) return null;
    return { serverUrl, folder: localStorage.getItem(FOLDER_KEY) ?? DEFAULT_WEBDAV_FOLDER, username, password };
};

/**
 * What to pre-fill the form with: the last connection's address, folder and
 * username (kept after a disconnect), else what a self-hosted server suggests
 * (lib/runtime-config.ts).
 */
export const readWebDavFormDefaults = (): Omit<WebDavConfig, "password"> => ({
    serverUrl: localStorage.getItem(SERVER_URL_KEY) ?? configuredWebDavUrl() ?? "",
    folder: localStorage.getItem(FOLDER_KEY) ?? getRuntimeConfig().webdavFolder ?? DEFAULT_WEBDAV_FOLDER,
    username: localStorage.getItem(USERNAME_KEY) ?? "",
});

export const saveWebDavConfig = (config: WebDavConfig): void => {
    localStorage.setItem(SERVER_URL_KEY, config.serverUrl);
    localStorage.setItem(FOLDER_KEY, config.folder);
    localStorage.setItem(USERNAME_KEY, config.username);
    localStorage.setItem(PASSWORD_KEY, config.password);
    window.dispatchEvent(new Event(WEBDAV_CONFIG_EVENT));
};

/**
 * Forgets the password, which is what makes the connection usable. The address,
 * folder and username stay to pre-fill the form; `everything` removes them too.
 */
export const clearWebDavConfig = (everything = false): void => {
    localStorage.removeItem(PASSWORD_KEY);
    if (everything) {
        localStorage.removeItem(SERVER_URL_KEY);
        localStorage.removeItem(FOLDER_KEY);
        localStorage.removeItem(USERNAME_KEY);
    }
    window.dispatchEvent(new Event(WEBDAV_CONFIG_EVENT));
};

// --- HTTP -------------------------------------------------------------------

type WebDavMethod = "GET" | "PUT" | "DELETE" | "MKCOL";

/** Android only: MKCOL, which CapacitorHttp can't send there (see the comment at the top). */
interface WebDavFolderPlugin {
    create(options: { url: string; authorization: string }): Promise<{ status: number }>;
}
const WebDavFolder = registerPlugin<WebDavFolderPlugin>("WebDavFolder");

interface WebDavResponse {
    status: number;
    body: string;
    etag: string | null;
    lastModified: string | null;
}

/** Basic auth, UTF-8 encoded so non-ASCII usernames and passwords survive btoa. */
const basicAuth = (username: string, password: string): string => {
    const bytes = new TextEncoder().encode(`${username}:${password}`);
    let binary = "";
    for (const byte of bytes) binary += String.fromCharCode(byte);
    return `Basic ${btoa(binary)}`;
};

const findHeader = (headers: Record<string, string> | undefined, name: string): string | null => {
    if (!headers) return null;
    const wanted = name.toLowerCase();
    for (const [key, value] of Object.entries(headers)) {
        if (key.toLowerCase() === wanted) return value;
    }
    return null;
};

/** Base64, as both files hold when they're a JSON string. `\n` escapes may be left in it (see below). */
const UNQUOTED_BASE64 = /^(?:[A-Za-z0-9+/=\s]|\\n)+$/;

/**
 * The file's text from a CapacitorHttp response (C1-30). Whatever `responseType`
 * says, CapacitorHttp parses a response labelled application/json, as Apache,
 * nginx and rclone label .json files, so a JSON string (the wrapped key, or
 * encrypted notes) arrives without its quotes. This puts them back.
 *
 * Android only cuts the quotes off and leaves escapes as they were, and its
 * wrapped key contains `\n` escapes, so JSON.stringify would escape them twice.
 * iOS really parses the string. Keep the content type check as narrow as
 * Capacitor's own: any other type arrives untouched.
 */
const nativeResponseBody = (data: unknown, contentType: string | null): string => {
    if (data == null) return "";
    if (typeof data !== "string") return JSON.stringify(data);
    const wasParsed = (contentType ?? "").toLowerCase().includes("application/json");
    if (!wasParsed || !UNQUOTED_BASE64.test(data)) return data;
    return Capacitor.getPlatform() === "android" ? `"${data}"` : JSON.stringify(data);
};

/**
 * One request. Never throws for an HTTP status: callers decide what each one
 * means. Throws only when the server can't be reached at all.
 */
const webDavRequest = async (
    config: WebDavConfig,
    method: WebDavMethod,
    url: string,
    options: { body?: string; headers?: Record<string, string> } = {}
): Promise<WebDavResponse> => {
    const headers: Record<string, string> = {
        Authorization: basicAuth(config.username, config.password),
        ...options.headers,
    };
    if (options.body !== undefined) {
        // CapacitorHttp on Android writes no body at all without a Content-Type, and
        // with application/json it may re-encode it. Octet-stream is sent as is.
        headers["Content-Type"] = "application/octet-stream";
    }

    if (Capacitor.isNativePlatform()) {
        // As cache: "no-store" below, for caches on the way to the server. iOS's own
        // cache is off for the whole app (AppDelegate.swift).
        if (method === "GET") headers["Cache-Control"] = "no-cache";
        if (method === "MKCOL" && Capacitor.getPlatform() === "android") {
            const { status } = await WebDavFolder.create({ url, authorization: headers.Authorization });
            return { status, body: "", etag: null, lastModified: null };
        }
        let response;
        try {
            response = await CapacitorHttp.request({
                url,
                method,
                headers,
                data: options.body,
                responseType: "text",
            });
        } catch (error) {
            if (method === "MKCOL") throw error;
            const detail = (error as Error | undefined)?.message;
            throw new WebDavUserError(
                detail ? t("Couldn't reach the WebDAV server. ({{detail}})", { detail }) : t("Couldn't reach the WebDAV server."),
                { cause: error }
            );
        }
        return {
            status: response.status,
            body: nativeResponseBody(response.data, findHeader(response.headers, "content-type")),
            etag: findHeader(response.headers, "etag"),
            lastModified: findHeader(response.headers, "last-modified"),
        };
    }

    // Desktop: the same fetch API, sent from Rust, so CORS doesn't apply and
    // MKCOL goes through. Loaded on demand to keep it out of the web bundle.
    const send = isDesktopApp() ? (await import("@tauri-apps/plugin-http")).fetch : fetch;
    let response: Response;
    try {
        response = await send(url, {
            method,
            headers,
            body: options.body,
            // Never answer from the browser cache: a stale notes file would undo edits.
            cache: "no-store",
            // Basic auth only. A session cookie from the same server (Nextcloud on the
            // same origin) would make it demand a CSRF token instead.
            credentials: "omit",
        });
    } catch (error) {
        if (isDesktopApp()) {
            throw new WebDavUserError(t("Couldn't reach the WebDAV server. Check the address and your connection."), { cause: error });
        }
        throw new WebDavBlockedError(
            t("Couldn't reach the WebDAV server. Check the address, and that the server allows requests from this site (CORS)."),
            { cause: error }
        );
    }
    return {
        status: response.status,
        body: await response.text(),
        etag: response.headers.get("ETag"),
        // Readable cross-origin without Access-Control-Expose-Headers (a CORS-safelisted header).
        lastModified: response.headers.get("Last-Modified"),
    };
};

const isOk = (status: number) => status >= 200 && status < 300;

/**
 * The ETag to send in If-Match, or null when there's none that can match. Weak
 * ones (W/"...") never do, so they're dropped.
 *
 * Apache adds the compression to the ETag of an answer it compresses
 * ("abc-gzip", or "abc"-gzip before 2.4), then refuses that very ETag in
 * If-Match, as it compares it with the file's own ("abc"). Android, iOS and
 * browsers all ask for compressed answers by themselves, so take it off (issue #5).
 */
const matchableEtag = (etag: string | null): string | null =>
    etag && !etag.startsWith("W/") ? etag.replace(/-(?:gzip|br|zstd|deflate)("?)$/, "$1") : null;

/** The header that makes a PUT apply only to the version that was read; none if the server gave nothing to check. */
const onlyIfUnchanged = (etag: string | null, lastModified: string | null): Record<string, string> => {
    if (etag) return { "If-Match": etag };
    if (lastModified) return { "If-Unmodified-Since": lastModified };
    return {};
};

// --- Folder -----------------------------------------------------------------

const missingFolderError = (config: WebDavConfig): Error =>
    new WebDavUserError(
        t("The folder \"{{folder}}\" doesn't exist on your WebDAV server. Create it there, then sync again.", {
            folder: normalizeFolder(config.folder) || "/",
        })
    );

/**
 * Creates the app's folder. Only its last segment: the parent has to exist,
 * as WebDAV doesn't create intermediate folders. When it can't, it explains
 * what to do instead.
 */
const createFolder = async (config: WebDavConfig): Promise<void> => {
    if (!normalizeFolder(config.folder)) throw missingFolderError(config);
    let response: WebDavResponse;
    try {
        response = await webDavRequest(config, "MKCOL", folderUrlFor(config));
    } catch (error) {
        console.warn("[WebDAV] MKCOL failed", error);
        throw missingFolderError(config);
    }
    // 405: it already exists (another device made it in the meantime).
    if (isOk(response.status) || response.status === 405) return;
    if (response.status === 401 || response.status === 403) throw new WebDavHttpError(response.status);
    throw missingFolderError(config);
};

/**
 * PUT that creates the folder and tries again once when the server reports it
 * missing: 409 per RFC 4918, though some servers answer 404.
 */
const putFile = async (
    config: WebDavConfig,
    fileName: string,
    body: string,
    headers?: Record<string, string>
): Promise<void> => {
    const url = folderUrlFor(config) + fileName;
    let response = await webDavRequest(config, "PUT", url, { body, headers });
    if (response.status === 409 || response.status === 404) {
        await createFolder(config);
        response = await webDavRequest(config, "PUT", url, { body, headers });
    }
    if (response.status === 412) throw new WebDavPreconditionError();
    if (!isOk(response.status)) throw new WebDavHttpError(response.status);
};

// --- Files ------------------------------------------------------------------

const requireConfig = (): WebDavConfig => {
    const config = readWebDavConfig();
    if (!config) throw new Error("WebDAV not connected");
    return config;
};

const wait = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

const PROBE_RETRY_MS = 1000;
/** Tries after a quick failure, in case iOS is about to show its local network prompt. */
const PROBE_RETRIES = 2;
/** Tries once that prompt is answered: the permission takes a moment to apply. */
const PROBE_RETRIES_AFTER_PROMPT = 5;
/** A slower failure is a timeout, not iOS refusing. */
const QUICK_FAILURE_MS = 5000;

/** Addresses only a home or office network has. A public name can point at one too, so this misses some. */
const isLocalNetworkAddress = (serverUrl: string): boolean => {
    const host = new URL(serverUrl).hostname;
    return /^(10\.|127\.|169\.254\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)/.test(host)
        || /^\[f(c|d|e80)/i.test(host)
        || /\.(local|lan|home|internal|home\.arpa)$/i.test(host)
        || !/[.:]/.test(host);
};

/**
 * The first request to a server on the local network makes iOS ask whether the app
 * may use that network, and fails straight away, before the question is answered.
 * So on iOS, wait for the answer and try again rather than report that failure.
 * The app is inactive while the question is up, which is how it's noticed.
 */
const requestThroughNetworkPrompt = async (send: () => Promise<WebDavResponse>, serverUrl: string): Promise<WebDavResponse> => {
    if (Capacitor.getPlatform() !== "ios") return send();

    let isActive = true;
    let wasAsked = false;
    let onActive: (() => void) | null = null;
    const listener = await CapacitorApp.addListener("appStateChange", (state) => {
        isActive = state.isActive;
        if (isActive) onActive?.();
        else wasAsked = true;
    });
    try {
        let retriesLeft = PROBE_RETRIES;
        let waitedForAnswer = false;
        for (;;) {
            const startedAt = Date.now();
            try {
                return await send();
            } catch (error) {
                const failedQuickly = Date.now() - startedAt < QUICK_FAILURE_MS;
                if (failedQuickly) await wait(PROBE_RETRY_MS);
                if (wasAsked && !waitedForAnswer) {
                    if (!isActive) await new Promise<void>((resolve) => { onActive = resolve; });
                    waitedForAnswer = true;
                    retriesLeft = PROBE_RETRIES_AFTER_PROMPT;
                } else if (!failedQuickly || retriesLeft === 0) {
                    if (!wasAsked && !isLocalNetworkAddress(serverUrl)) throw error;
                    throw new Error(
                        "Couldn't reach the WebDAV server. Check the address, and that Open Keep is on in the iPhone or iPad's Settings → Privacy & Security → Local Network.",
                        { cause: error }
                    );
                }
                retriesLeft--;
            }
        }
    } finally {
        void listener.remove();
    }
};

/**
 * Checks the address and credentials before they're saved: reads the cloud key
 * file, which is there (200) or not yet (404). Throws a user-facing message.
 */
export const probeWebDav = async (config: WebDavConfig): Promise<void> => {
    const response = await requestThroughNetworkPrompt(
        () => webDavRequest(config, "GET", folderUrlFor(config) + ENCRYPTED_KEY_FILE_NAME),
        config.serverUrl
    );
    if (isOk(response.status) || response.status === 404) return;
    if (response.status === 401) throw new WebDavUserError(t("The server didn't accept that username and password."));
    if (response.status === 403) throw new WebDavUserError(t("That account isn't allowed to use this folder."));
    if (response.status === 405 || response.status === 501) {
        throw new WebDavUserError(t("That address isn't a WebDAV folder. Check it in your server's settings."));
    }
    throw new WebDavUserError(t("The WebDAV server answered with an error ({{status}}).", { status: response.status }));
};

const savingError = (error: unknown): Error => {
    if (error instanceof WebDavBlockedError) {
        return new WebDavUserError(
            t("Open Keep can read from your WebDAV server, but your browser blocked saving to it. The server, or the proxy in front of it, has to allow PUT requests with these headers (CORS): {{headers}}", {
                headers: "Authorization, Content-Type, If-Match, If-None-Match, If-Unmodified-Since",
            }),
            { cause: error }
        );
    }
    if (error instanceof WebDavHttpError) {
        if (error.status === 401 || error.status === 403) return new WebDavUserError(t("That account isn't allowed to use this folder."));
        const known = describeWebDavError(error);
        return new WebDavUserError(known ?? t("The WebDAV server answered with an error ({{status}}).", { status: error.status }));
    }
    return error as Error;
};

/** Tries again once when a browser request fails: CORS blocks it every time, a dropped connection doesn't. */
const retryIfBlocked = async <T>(send: () => Promise<T>): Promise<T> => {
    try {
        return await send();
    } catch (error) {
        if (!(error instanceof WebDavBlockedError)) throw error;
        return send();
    }
};

/**
 * Checks that the server can be saved to, before the details are kept: reading
 * can work where saving doesn't, as with a CORS proxy that doesn't allow the
 * conditional headers. Writes a small test file the way uploadNotes writes the
 * notes, and throws a user-facing message when that can't be done.
 *
 * Then writes it again as if based on an older version, which the server should
 * refuse (412). Returns false when it doesn't: it ignores the headers (several
 * servers do) or a proxy drops them, so two devices saving at the same moment
 * can overwrite each other there. Sync still works, so that isn't an error.
 *
 * Last, writes it based on the version it really has. A server that refuses that
 * too would stop syncing at the first change, so that is an error.
 *
 * Only sends headers the next sync would, so a server that works isn't refused.
 */
export const checkWebDavSaving = async (config: WebDavConfig): Promise<boolean> => {
    const testUrl = folderUrlFor(config) + TEST_FILE_NAME;
    let written = false;
    try {
        const notes = await retryIfBlocked(() => webDavRequest(config, "GET", folderUrlFor(config) + NOTES_FILE_NAME));
        const notesExist = isOk(notes.status);
        try {
            await retryIfBlocked(() =>
                putFile(config, TEST_FILE_NAME, JSON.stringify({ test: 1 }), notesExist ? undefined : { "If-None-Match": "*" })
            );
        } catch (error) {
            // One is already there (from an earlier check, or a try whose answer was lost), and the server noticed.
            if (!(error instanceof WebDavPreconditionError)) throw error;
        }
        written = true;

        const overwriteTestFile = async (headers: Record<string, string>) =>
            (await retryIfBlocked(() => webDavRequest(config, "PUT", testUrl, { body: JSON.stringify({ test: 2 }), headers }))).status;

        const version = notesExist ? notes : await retryIfBlocked(() => webDavRequest(config, "GET", testUrl));
        const stale = onlyIfUnchanged(
            matchableEtag(version.etag) && '"open-keep-older-version"',
            version.lastModified && "Thu, 01 Jan 2015 00:00:00 GMT"
        );
        if (Object.keys(stale).length === 0) return false;
        if (isOk(await overwriteTestFile(stale))) return false;

        // Twice, as a write whose answer was lost changes the version. The ETag first, then Last-Modified, as the sync does.
        for (let round = 0; round < 2; round++) {
            const current = await retryIfBlocked(() => webDavRequest(config, "GET", testUrl));
            for (const headers of [onlyIfUnchanged(matchableEtag(current.etag), null), onlyIfUnchanged(null, current.lastModified)]) {
                if (Object.keys(headers).length > 0 && (await overwriteTestFile(headers)) !== 412) return true;
            }
        }
        throw new WebDavUserError(
            t("Your WebDAV server won't let Open Keep update files it has already saved, so your notes would stop syncing after the first change. Check the server's settings.")
        );
    } catch (error) {
        throw savingError(error);
    } finally {
        if (written) {
            await retryIfBlocked(() => webDavRequest(config, "DELETE", testUrl)).catch((error) => {
                console.warn("[WebDAV] Couldn't delete the connection test file", error);
            });
        }
    }
};

export const checkWebDavMasterKey = async (): Promise<{ exists: boolean; payload: string | null }> => {
    const config = requireConfig();
    const response = await webDavRequest(config, "GET", folderUrlFor(config) + ENCRYPTED_KEY_FILE_NAME);
    if (response.status === 404) return { exists: false, payload: null };
    if (!isOk(response.status)) throw new WebDavHttpError(response.status);
    const parsed = JSON.parse(response.body);
    const payload = typeof parsed === "string" ? parsed : JSON.stringify(parsed);
    return { exists: true, payload: normalizeCloudMasterKeyPayload(payload) };
};

/** The encryption password's key file as stored, or null when there is none. */
export const checkWebDavMasterKeyV2 = async (): Promise<string | null> => {
    const config = requireConfig();
    const response = await webDavRequest(config, "GET", folderUrlFor(config) + V2_KEY_FILE_NAME);
    if (response.status === 404) return null;
    if (!isOk(response.status)) throw new WebDavHttpError(response.status);
    return response.body;
};

const writeMasterKeyV2 = async (config: WebDavConfig, file: string | null): Promise<void> => {
    if (file !== null) {
        await putFile(config, V2_KEY_FILE_NAME, file);
        return;
    }
    const response = await webDavRequest(config, "DELETE", folderUrlFor(config) + V2_KEY_FILE_NAME);
    if (!isOk(response.status) && response.status !== 404) throw new WebDavHttpError(response.status);
};

interface RemoteNotes extends CloudNotes {
    /** False when the file isn't there yet. */
    exists: boolean;
    /** The version that was read, for a conditional write. Null when the server gave none usable. */
    etag: string | null;
    /** The file's Last-Modified, the fallback check when the ETag is weak or missing. */
    lastModified: string | null;
}

const downloadNotes = async (config: WebDavConfig): Promise<RemoteNotes> => {
    const response = await webDavRequest(config, "GET", folderUrlFor(config) + NOTES_FILE_NAME);
    if (response.status === 404) return { data: emptySyncData(), readable: false, exists: false, etag: null, lastModified: null };
    if (!isOk(response.status)) throw new WebDavHttpError(response.status);

    const text = response.body;
    let result: unknown;
    let readable = false;
    if (text.startsWith('"') && text.endsWith('"')) {
        const decryptedText = await decryptData(JSON.parse(text));
        try {
            result = JSON.parse(decryptedText);
        } catch (parseError) {
            throw new Error("Cannot parse synced data. Your vault might be locked or the master key does not match.", { cause: parseError });
        }
    } else {
        result = JSON.parse(text);
        readable = true;
    }
    return { data: await parseSyncData(result), readable, exists: true, etag: matchableEtag(response.etag), lastModified: response.lastModified };
};

/**
 * Writes the notes file. With `basedOn`, only if it's still the version that
 * was read, or still absent (If-None-Match), so a write from another device in
 * between is merged rather than overwritten.
 *
 * The version check is If-Match with the ETag. Many servers only hand out weak
 * ETags (W/"..."), typically because they compress responses, and If-Match
 * never matches those; then, or when the server refuses its own ETag, it falls
 * back to If-Unmodified-Since with the file's Last-Modified. That's only accurate to the second, so a write from
 * another device in the same second can still be overwritten, as it can with
 * no check at all.
 */
const uploadNotes = async (config: WebDavConfig, data: SyncData, basedOn?: RemoteNotes): Promise<void> => {
    let fileContent = await serializeSyncData(data);
    const encrypted = await encryptData(fileContent);
    if (encrypted && encrypted !== fileContent) {
        // Wrapped in a JSON string, as on every other provider.
        fileContent = JSON.stringify(encrypted);
    }

    let headers: Record<string, string> = {};
    if (basedOn) headers = basedOn.exists ? onlyIfUnchanged(basedOn.etag, basedOn.lastModified) : { "If-None-Match": "*" };

    await putFile(config, NOTES_FILE_NAME, fileContent, headers);
};

const uploadMasterKey = async (config: WebDavConfig, payload: string): Promise<void> => {
    await putFile(config, ENCRYPTED_KEY_FILE_NAME, JSON.stringify(payload));
};

/**
 * Deletes the files the app writes (notes + wrapped master key). Leaves the
 * folder, which may be the user's own. No-op when WebDAV isn't connected; a file
 * that is already gone isn't an error.
 */
export const deleteRemoteData = async (): Promise<void> => {
    const config = readWebDavConfig();
    if (!config) return;
    for (const fileName of [NOTES_FILE_NAME, ENCRYPTED_KEY_FILE_NAME, V2_KEY_FILE_NAME]) {
        const response = await webDavRequest(config, "DELETE", folderUrlFor(config) + fileName);
        if (!isOk(response.status) && response.status !== 404) throw new WebDavHttpError(response.status);
    }
};

export const syncNotesWithWebDav = async (
    local: SyncData,
    { masterKeyPayload, masterKeyV2, forceResolution, lastSyncStartedAt }: SyncNotesOptions
): Promise<SyncMergeResult> => {
    const config = requireConfig();

    if (forceResolution === "local") {
        if (local.notes.length === 0) {
            throw new Error("Refusing to overwrite cloud with an empty local set");
        }
        if (masterKeyPayload) await uploadMasterKey(config, masterKeyPayload);
        if (masterKeyV2 !== undefined) await writeMasterKeyV2(config, masterKeyV2);
        await uploadNotes(config, local);
        return takeSide(local);
    }

    if (forceResolution === "cloud") {
        return takeSide((await downloadNotes(config)).data);
    }

    let keyUploaded = false;
    let refusedEtag: string | null = null;
    let etagsWork = true;
    for (let attempt = 1; ; attempt++) {
        let remote: RemoteNotes;
        try {
            remote = await downloadNotes(config);
        } catch (e) {
            console.error("[WebDAV Sync] Could not download/parse remote notes, aborting sync to prevent data loss", e);
            throw e;
        }
        // Refused, yet it's still the file's ETag: nothing changed, the server just never
        // accepts it. Check Last-Modified instead, or every change would fail to sync.
        if (refusedEtag && remote.etag === refusedEtag && remote.lastModified) etagsWork = false;
        if (!etagsWork) remote.etag = null;

        const merged = mergeSyncData({ local, remote: remote.data, lastSyncStartedAt, now: Date.now(), logTag: "[WebDAV Sync]" });

        if (!keyUploaded) {
            if (masterKeyPayload) await uploadMasterKey(config, masterKeyPayload);
            if (masterKeyV2 !== undefined) await writeMasterKeyV2(config, masterKeyV2);
            keyUploaded = true;
        }
        if (isCloudCopyCurrent(merged, remote)) {
            console.log("[WebDAV Sync] Cloud already up to date, skipping upload");
            return { ...merged, remoteFormatVersion: remote.data.formatVersion };
        }
        try {
            await uploadNotes(config, merged, remote);
            return { ...merged, remoteFormatVersion: remote.data.formatVersion };
        } catch (e) {
            if (e instanceof WebDavPreconditionError && attempt < MAX_SYNC_ATTEMPTS) {
                console.log("[WebDAV Sync] Notes changed on the server during sync, merging again");
                refusedEtag = remote.etag;
                continue;
            }
            throw e;
        }
    }
};

/** A message worth showing the user for errors the generic "sync failed" would hide. */
export const describeWebDavError = (error: unknown): string | null => {
    if (error instanceof WebDavPreconditionError) {
        return t("Another device kept changing your notes during sync. Try again in a moment.");
    }
    if (error instanceof WebDavHttpError) {
        if (error.status === 404) return t("Couldn't find the folder on your WebDAV server. Check the address and folder.");
        if (error.status === 507) return t("Your WebDAV server is out of space.");
        return null;
    }
    // Already worded for the user: can't reach the server, missing folder.
    if (error instanceof WebDavUserError) return error.message;
    return null;
};
