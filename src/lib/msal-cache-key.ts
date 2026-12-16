// Copyright (c) 2026. Licensed under AGPLv3.

/**
 * Keeps the OneDrive sign-in across app restarts on phones and desktop.
 *
 * MSAL v4 encrypts its localStorage cache (account, refresh token) with a key it
 * keeps in a browser-session cookie, `msal.cache.encryption`. In the apps that
 * session is the app process: once Android kills the app in the background, or
 * the Windows app is closed, the cookie is gone. MSAL then deletes the tokens
 * it can no longer read, and OneDrive asks the user to sign in again, typically
 * about a day after they last did. (On iOS the app runs on capacitor://, where
 * the WebView doesn't keep cookies at all, so the key only lasts for one launch.)
 *
 * MSAL reads and writes that cookie only through `document.cookie`, so on the
 * apps it is kept in localStorage instead, next to the data it unlocks. That is
 * the same protection the Dropbox and Google Drive refresh tokens already have:
 * app storage that only Open Keep can read. Every other cookie is left alone.
 *
 * The saved key is not removed on disconnect: MSAL keeps using the same key for
 * the rest of the process and never writes the cookie again, so a reconnect in
 * that session would otherwise be lost on the next restart. With MSAL's cache
 * cleared, the key on its own unlocks nothing.
 */

export const MSAL_CACHE_KEY_COOKIE = "msal.cache.encryption";
export const MSAL_CACHE_KEY_STORAGE = "onedrive-msal-cache-key";

type KeyStorage = Pick<Storage, "getItem" | "setItem" | "removeItem">;

const decode = (text: string): string => {
    try {
        return decodeURIComponent(text);
    } catch {
        return text;
    }
};

/** Splits a `document.cookie` string into its entries, without the MSAL key. */
const withoutKey = (cookies: string): string[] =>
    cookies
        .split(";")
        .map((part) => part.trim())
        .filter((part) => part && decode(part.split("=")[0]) !== MSAL_CACHE_KEY_COOKIE);

/** The MSAL key's value in a `document.cookie` string, decoded; "" if absent. */
const keyIn = (cookies: string): string => {
    for (const part of cookies.split(";")) {
        const entry = part.trim();
        const eq = entry.indexOf("=");
        if (eq > 0 && decode(entry.slice(0, eq)) === MSAL_CACHE_KEY_COOKIE) return decode(entry.slice(eq + 1));
    }
    return "";
};

/**
 * Handles one write to `document.cookie`. Returns true when it was the MSAL key
 * (now saved in, or removed from, `storage`), false for any other cookie.
 */
const saveKeyWrite = (cookie: string, storage: KeyStorage): boolean => {
    const [pair, ...attributes] = cookie.split(";");
    const eq = pair.indexOf("=");
    if (eq < 0 || decode(pair.slice(0, eq).trim()) !== MSAL_CACHE_KEY_COOKIE) return false;

    const value = decode(pair.slice(eq + 1).trim());
    const expires = attributes
        .map((attribute) => attribute.trim())
        .find((attribute) => attribute.toLowerCase().startsWith("expires="));
    const expired = !!expires && Date.parse(expires.slice("expires=".length)) <= Date.now();
    if (!value || expired) storage.removeItem(MSAL_CACHE_KEY_STORAGE);
    else storage.setItem(MSAL_CACHE_KEY_STORAGE, value);
    return true;
};

const installed = new WeakSet<object>();

/**
 * Makes `target.cookie` (normally `document`) keep the MSAL key in `storage`,
 * passing every other cookie through to `base` (normally Document.prototype's
 * `cookie`). Call before MSAL initializes. Installing twice does nothing.
 */
export const keepMsalCacheKey = (target: object, base: PropertyDescriptor, storage: KeyStorage): void => {
    if (installed.has(target) || !base.get || !base.set) return;
    const readCookies = () => String(base.get!.call(target) ?? "");

    // A key MSAL already wrote this process (or one the WebView did keep): save it
    // rather than let MSAL start over with a new one.
    const existing = keyIn(readCookies());
    if (existing && !storage.getItem(MSAL_CACHE_KEY_STORAGE)) storage.setItem(MSAL_CACHE_KEY_STORAGE, existing);

    Object.defineProperty(target, "cookie", {
        configurable: true,
        enumerable: base.enumerable,
        get() {
            const others = withoutKey(readCookies());
            const saved = storage.getItem(MSAL_CACHE_KEY_STORAGE);
            if (saved) others.push(`${encodeURIComponent(MSAL_CACHE_KEY_COOKIE)}=${encodeURIComponent(saved)}`);
            return others.join("; ");
        },
        set(value: string) {
            if (!saveKeyWrite(String(value), storage)) base.set!.call(target, value);
        },
    });
    installed.add(target);
};

/** Installs keepMsalCacheKey on the page's document. */
export const keepMsalCacheKeyInApp = (): void => {
    if (typeof document === "undefined" || typeof Document === "undefined") return;
    const base = Object.getOwnPropertyDescriptor(Document.prototype, "cookie");
    if (!base) return;
    try {
        keepMsalCacheKey(document, base, localStorage);
    } catch (e) {
        console.warn("[OneDrive] Couldn't keep the MSAL cache key across restarts", e);
    }
};
