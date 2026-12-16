// Copyright (c) 2026. Licensed under AGPLv3.
import { describe, it, expect, beforeEach } from "vitest";
import { keepMsalCacheKey, MSAL_CACHE_KEY_COOKIE, MSAL_CACHE_KEY_STORAGE } from "@/lib/msal-cache-key";

/** A tiny cookie jar with document.cookie's string interface (session cookies only). */
const makeJar = () => {
    const cookies = new Map<string, string>();
    const descriptor: PropertyDescriptor = {
        configurable: true,
        get() {
            return [...cookies].map(([name, value]) => `${name}=${value}`).join("; ");
        },
        set(text: string) {
            const [pair, ...attributes] = text.split(";");
            const eq = pair.indexOf("=");
            const name = pair.slice(0, eq).trim();
            const expires = attributes.map((a) => a.trim()).find((a) => a.toLowerCase().startsWith("expires="));
            if (expires && Date.parse(expires.slice(8)) <= Date.now()) cookies.delete(name);
            else cookies.set(name, pair.slice(eq + 1).trim());
        },
    };
    return { cookies, descriptor };
};

const makeStorage = () => {
    const items = new Map<string, string>();
    return {
        items,
        getItem: (key: string) => items.get(key) ?? null,
        setItem: (key: string, value: string) => void items.set(key, value),
        removeItem: (key: string) => void items.delete(key),
    };
};

/** MSAL's CookieStorage.getItem, as in @azure/msal-browser v4. */
const msalRead = (doc: { cookie: string }, key: string): string => {
    for (const cookie of doc.cookie.split(";")) {
        const [name, ...rest] = decodeURIComponent(cookie).trim().split("=");
        if (name === encodeURIComponent(key)) return rest.join("=");
    }
    return "";
};

/** MSAL's CookieStorage.setItem with no lifetime (a browser-session cookie). */
const msalWrite = (doc: { cookie: string }, key: string, value: string) => {
    doc.cookie = `${encodeURIComponent(key)}=${encodeURIComponent(value)};path=/;SameSite=Lax;Secure;`;
};

// Real keys are base64, so they hold "+", "/" and "=", which must survive the round trip.
const KEY = JSON.stringify({ id: "3f2a-41c9", key: "q+Lm/9Zx0w==" });

describe("OneDrive sign-in survives an app restart (MSAL cache key)", () => {
    let storage: ReturnType<typeof makeStorage>;

    beforeEach(() => {
        storage = makeStorage();
    });

    it("keeps the key MSAL writes and hands it back after a restart", () => {
        const first = makeJar();
        const doc1 = {} as { cookie: string };
        keepMsalCacheKey(doc1, first.descriptor, storage);
        msalWrite(doc1, MSAL_CACHE_KEY_COOKIE, KEY);
        expect(msalRead(doc1, MSAL_CACHE_KEY_COOKIE)).toBe(KEY);
        // It went to app storage, not the WebView's session cookies.
        expect(first.cookies.has(MSAL_CACHE_KEY_COOKIE)).toBe(false);

        // App process ends: session cookies are gone, localStorage stays.
        const doc2 = {} as { cookie: string };
        keepMsalCacheKey(doc2, makeJar().descriptor, storage);
        expect(msalRead(doc2, MSAL_CACHE_KEY_COOKIE)).toBe(KEY);
    });

    it("leaves other cookies to the WebView", () => {
        const jar = makeJar();
        const doc = {} as { cookie: string };
        keepMsalCacheKey(doc, jar.descriptor, storage);
        doc.cookie = "theme=dark;path=/";
        msalWrite(doc, MSAL_CACHE_KEY_COOKIE, KEY);
        expect(jar.cookies.get("theme")).toBe("dark");
        expect(msalRead(doc, "theme")).toBe("dark");
        expect(msalRead(doc, MSAL_CACHE_KEY_COOKIE)).toBe(KEY);
    });

    it("saves a key MSAL had already put in the WebView's cookies", () => {
        const jar = makeJar();
        msalWrite({ get cookie() { return ""; }, set cookie(v: string) { jar.descriptor.set!(v); } }, MSAL_CACHE_KEY_COOKIE, KEY);
        const doc = {} as { cookie: string };
        keepMsalCacheKey(doc, jar.descriptor, storage);
        expect(storage.getItem(MSAL_CACHE_KEY_STORAGE)).toBe(KEY);
        // Only one copy is ever reported.
        expect(doc.cookie.split(";").filter((c) => c.trim().startsWith(MSAL_CACHE_KEY_COOKIE))).toHaveLength(1);
    });

    it("forgets the key when it is expired", () => {
        const doc = {} as { cookie: string };
        keepMsalCacheKey(doc, makeJar().descriptor, storage);
        msalWrite(doc, MSAL_CACHE_KEY_COOKIE, KEY);
        doc.cookie = `${MSAL_CACHE_KEY_COOKIE}=;path=/;expires=Thu, 01 Jan 1970 00:00:00 GMT;`;
        expect(storage.getItem(MSAL_CACHE_KEY_STORAGE)).toBeNull();
        expect(msalRead(doc, MSAL_CACHE_KEY_COOKIE)).toBe("");
    });
});
