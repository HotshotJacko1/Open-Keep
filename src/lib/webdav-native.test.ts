// Copyright (c) 2026. Licensed under AGPLv3.
import { describe, it, expect, vi, beforeAll, beforeEach } from "vitest";
import type { Note } from "@/types/note";
import type { SyncData } from "@/lib/sync-merge";

// WebDAV on the phone apps, where requests go through CapacitorHttp (C1-30).
// webdav.test.ts covers the sync rules themselves, through fetch.

class MemoryStorage {
    private map = new Map<string, string>();
    getItem(key: string) { return this.map.has(key) ? this.map.get(key)! : null; }
    setItem(key: string, value: string) { this.map.set(key, String(value)); }
    removeItem(key: string) { this.map.delete(key); }
    clear() { this.map.clear(); }
}
vi.stubGlobal("localStorage", new MemoryStorage());
vi.stubGlobal("window", new EventTarget());

const device = vi.hoisted(() => ({ platform: "android", encryptionOn: true }));
const server = vi.hoisted(() => ({ contentType: "application/json", files: new Map<string, string>(), version: 0, getHeaders: [] as Array<Record<string, string>> }));

/** What Capacitor 8.6.3 hands back for a body labelled application/json. */
const capacitorParse = (text: string): unknown => {
    if (device.platform === "ios") return JSON.parse(text);
    // Android's HttpRequestHandler.parseJSON only cuts a string's quotes off; escapes stay.
    if (/^".*"$/.test(text.trim())) return text.trim().slice(1, -1);
    try {
        return JSON.parse(text);
    } catch {
        return text;
    }
};

vi.mock("@capacitor/core", () => ({
    Capacitor: { isNativePlatform: () => true, getPlatform: () => device.platform },
    registerPlugin: () => ({}),
    CapacitorHttp: {
        request: async ({ method, url, data, headers }: { method: string; url: string; data?: string; headers: Record<string, string> }) => {
            if (method === "GET") server.getHeaders.push(headers);
            if (method === "PUT") {
                server.files.set(url, data ?? "");
                server.version++;
                return { status: 201, headers: {}, data: "" };
            }
            const file = server.files.get(url);
            if (file === undefined) return { status: 404, headers: { "Content-Type": "text/plain" }, data: "Not Found" };
            return {
                status: 200,
                headers: { "Content-Type": server.contentType, ETag: `"v${server.version}"` },
                data: server.contentType.includes("application/json") ? capacitorParse(file) : file,
            };
        },
    },
}));
// Stands in for encryption: the real thing is base64 too.
vi.mock("@/lib/note-storage", () => ({
    encryptData: async (text: string) => (device.encryptionOn ? Buffer.from(text, "utf8").toString("base64") : text),
    decryptData: async (text: string) => Buffer.from(text, "base64").toString("utf8"),
}));
vi.mock("@/lib/image-storage", () => ({
    isValidImagePath: () => true,
    resolveImagesToBase64: async () => [],
    restoreImagesFromBase64: async () => [],
}));

let webdav: typeof import("@/lib/webdav");

beforeAll(async () => {
    webdav = await import("@/lib/webdav");
    vi.spyOn(console, "log").mockImplementation(() => {});
    vi.spyOn(console, "error").mockImplementation(() => {});
});

beforeEach(() => {
    server.files.clear();
    server.version = 0;
    server.getHeaders = [];
    webdav.saveWebDavConfig({ serverUrl: "https://dav.example.com/", folder: "Open Keep", username: "alice", password: "secret" });
});

const note = {
    id: "1",
    title: "Café \"quoted\" \\n 😀",
    content: "- [ ] milk\nand/or eggs",
    tags: [],
    isPinned: false,
    createdAt: 1765700000000,
    updatedAt: 1765700000123,
} as unknown as Note;

const syncData = (notes: Note[]): SyncData => ({ notes, customTags: [], tombstones: [], tagChanges: [] });

const KEY = "QUJD+/Zx".repeat(11) + "QUI=";
// Android exports the key as line-wrapped base64 (KeyManager.kt, Base64.DEFAULT); iOS and web on one line.
const WRAPPED_KEY = `${KEY.slice(0, 76)}\n${KEY.slice(76)}\n`;

describe.each(["android", "ios"])("WebDAV on %s", (platform) => {
    // Apache, nginx and rclone send the first two; Nextcloud's source sends text/plain.
    describe.each(["application/json", "application/json; charset=utf-8", "text/plain;charset=UTF-8"])("files served as %s", (contentType) => {
        it.each([
            { notes: "encrypted", encryptionOn: true, key: "line-wrapped", payload: WRAPPED_KEY },
            { notes: "encrypted", encryptionOn: true, key: "one-line", payload: KEY },
            { notes: "plaintext", encryptionOn: false, key: "line-wrapped", payload: WRAPPED_KEY },
        ])("reads back $notes notes and a $key key on the next sync", async ({ encryptionOn, payload }) => {
            device.platform = platform;
            device.encryptionOn = encryptionOn;
            server.contentType = contentType;

            await webdav.syncNotesWithWebDav(syncData([note]), { masterKeyPayload: payload, lastSyncStartedAt: null });

            expect(await webdav.checkWebDavMasterKey()).toEqual({ exists: true, payload: payload.replace(/\n/g, "") });
            const { notes } = await webdav.syncNotesWithWebDav(syncData([]), { lastSyncStartedAt: null });
            expect(notes).toEqual([note]);
        });
    });

    it("never accepts a cached copy of the cloud files", async () => {
        device.platform = platform;
        await webdav.syncNotesWithWebDav(syncData([note]), { masterKeyPayload: KEY, lastSyncStartedAt: null });
        await webdav.checkWebDavMasterKey();
        expect(server.getHeaders.length).toBeGreaterThan(1);
        for (const headers of server.getHeaders) expect(headers["Cache-Control"]).toBe("no-cache");
    });
});
