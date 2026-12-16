// Copyright (c) 2026. Licensed under AGPLv3.
//
// Turning encryption on changes no note, so the merge finds nothing new to upload.
// Every provider used to stop there and leave the notes readable in the cloud until
// the next edit. Each one's real sync code runs here, over a stand-in for its server.
import { describe, it, expect, vi, beforeEach } from "vitest";
import type { Note } from "@/types/note";
import type { SyncData, SyncMergeResult, SyncNotesOptions } from "@/lib/sync-merge";

class MemoryStorage {
    private map = new Map<string, string>();
    get length() { return this.map.size; }
    key(i: number) { return [...this.map.keys()][i] ?? null; }
    getItem(key: string) { return this.map.get(key) ?? null; }
    setItem(key: string, value: string) { this.map.set(key, String(value)); }
    removeItem(key: string) { this.map.delete(key); }
    clear() { this.map.clear(); }
}
vi.stubGlobal("localStorage", new MemoryStorage());
vi.stubGlobal("window", Object.assign(new EventTarget(), { location: { origin: "http://localhost" } }));

/** The connected account's files by name, and how often the notes were written. */
const cloud = vi.hoisted(() => ({
    files: new Map<string, string>(),
    notesWrites: 0,
    write(name: string, body: string) {
        this.files.set(name, body);
        if (name === "notes.json") this.notesWrites++;
    },
}));

vi.mock("@capacitor/core", () => ({
    Capacitor: { isNativePlatform: () => false, getPlatform: () => "web" },
    registerPlugin: () => ({}),
    CapacitorHttp: {},
}));
vi.mock("@/lib/biometrics", () => ({ Biometrics: {} }));
vi.mock("@/lib/app-relock", () => ({ expectExternalActivity: () => {} }));
vi.mock("@/lib/platform", () => ({
    isDesktopApp: () => false,
    hasNativeStorage: () => false,
    usesAppSignInRedirect: () => false,
    openInSystemBrowser: async () => {},
}));
vi.mock("@/lib/image-storage", () => ({
    isValidImagePath: () => true,
    resolveImagesToBase64: async () => [],
    restoreImagesFromBase64: async () => [],
}));
// Stands in for encryption, which is base64 too. Off: the text comes back as it went in.
vi.mock("@/lib/note-storage", () => ({
    encryptData: async (text: string) =>
        localStorage.getItem("app-encryption-enabled") === "true" ? Buffer.from(text, "utf8").toString("base64") : text,
    decryptData: async (text: string) => Buffer.from(text, "base64").toString("utf8"),
}));

vi.mock("dropbox", () => ({
    DropboxAuth: class {},
    Dropbox: class {
        async filesDownload({ path }: { path: string }) {
            const body = cloud.files.get(path.slice(1));
            if (body === undefined) throw { status: 409, error: { error_summary: "path/not_found/" } };
            return { result: { fileBlob: new Blob([body]) } };
        }
        async filesUpload({ path, contents }: { path: string; contents: string }) {
            cloud.write(path.slice(1), contents);
        }
        async filesDeleteV2({ path }: { path: string }) {
            if (!cloud.files.delete(path.slice(1))) throw { status: 409, error: { error_summary: "path_lookup/not_found/" } };
        }
    },
}));
vi.mock("@azure/msal-browser", () => ({
    PublicClientApplication: class {
        getActiveAccount() { return {}; }
        async acquireTokenSilent() { return { accessToken: "token" }; }
    },
    NavigationClient: class {},
    InteractionRequiredAuthError: class extends Error {},
    LogLevel: {},
}));

const json = (value: unknown) => new Response(JSON.stringify(value), { status: 200 });

/** Google Drive, Microsoft Graph and WebDAV, with file names standing in for file ids. */
const fakeFetch = async (input: string, init: RequestInit = {}): Promise<Response> => {
    const url = decodeURIComponent(input);
    const name = /encrypted_master_key(_v2)?\.json|notes\.json/.exec(url)?.[0];
    const isSearch = /[?&](q|\$filter)=/.test(url);

    switch (init.method ?? "GET") {
        case "GET": {
            const found = name !== undefined && cloud.files.has(name);
            if (isSearch) {
                const files = found ? [{ id: name, name }] : [];
                return json({ files, value: files });
            }
            return found
                ? new Response(cloud.files.get(name), { status: 200, headers: { ETag: `"v${cloud.notesWrites}"` } })
                : new Response("", { status: 404 });
        }
        case "POST":
            return json({ id: JSON.parse(String(init.body)).name });
        case "PATCH":
        case "PUT":
            cloud.write(name!, String(init.body));
            return json({ id: name });
        case "DELETE":
            return new Response(null, { status: name !== undefined && cloud.files.delete(name) ? 204 : 404 });
        default:
            throw new Error(`unexpected ${init.method} ${url}`);
    }
};
vi.stubGlobal("fetch", vi.fn(fakeFetch));

type Sync = (local: SyncData, options: SyncNotesOptions) => Promise<SyncMergeResult>;

const providers: Array<{ name: string; connect: () => Promise<Sync> }> = [
    {
        name: "Dropbox",
        connect: async () => {
            const { initDropbox, syncNotesWithDropbox } = await import("./dropbox");
            initDropbox("token");
            return syncNotesWithDropbox;
        },
    },
    {
        name: "Google Drive",
        connect: async () => {
            const { setAccessToken, syncNotesWithDrive } = await import("./google-drive");
            setAccessToken("token");
            localStorage.setItem("gdrive-folder-id", "folder");
            return syncNotesWithDrive;
        },
    },
    { name: "OneDrive", connect: async () => (await import("./one-drive")).syncNotesWithOneDrive },
    {
        name: "WebDAV",
        connect: async () => {
            const { saveWebDavConfig, syncNotesWithWebDav } = await import("./webdav");
            saveWebDavConfig({ serverUrl: "https://dav.example.com/", folder: "Open Keep", username: "alice", password: "pw" });
            return syncNotesWithWebDav;
        },
    },
];

const note = { id: "n1", title: "Private", content: "my secret", type: "text", createdAt: 1, updatedAt: 1, tags: [] } as unknown as Note;
const local: SyncData = { notes: [note], customTags: [], tombstones: [], tagChanges: [] };
const options: SyncNotesOptions = { lastSyncStartedAt: null };

const setEncryption = (on: boolean) => localStorage.setItem("app-encryption-enabled", String(on));
const readableInCloud = () => cloud.files.get("notes.json")!.includes("my secret");

describe.each(providers)("$name: the cloud copy after turning encryption on", ({ connect }) => {
    let sync: Sync;

    beforeEach(async () => {
        localStorage.clear();
        cloud.files.clear();
        cloud.notesWrites = 0;
        vi.spyOn(console, "log").mockImplementation(() => {});
        sync = await connect();
    });

    it("is encrypted on the next sync, though no note changed", async () => {
        setEncryption(false);
        await sync(local, options);
        expect(readableInCloud()).toBe(true);

        setEncryption(true);
        const result = await sync(local, options);

        expect(readableInCloud()).toBe(false);
        expect(result.notes).toEqual([note]);
    });

    it("is written once, then left alone while nothing changes", async () => {
        setEncryption(false);
        await sync(local, options);
        setEncryption(true);
        await sync(local, options);
        expect(cloud.notesWrites).toBe(2);

        const again = await sync(local, options);
        await sync(local, options);

        expect(cloud.notesWrites).toBe(2);
        expect(again.notes).toEqual([note]);
    });

    it("isn't rewritten while encryption stays off", async () => {
        setEncryption(false);
        await sync(local, options);
        await sync(local, options);
        expect(cloud.notesWrites).toBe(1);
    });

    it("isn't turned back into readable text by turning encryption off", async () => {
        setEncryption(true);
        await sync(local, options);
        setEncryption(false);
        await sync(local, options);
        expect(cloud.notesWrites).toBe(1);
        expect(readableInCloud()).toBe(false);
    });
});

// A device whose key can't open the cloud notes must leave the cloud key alone.
// Google Drive used to upload its key first, so the cloud ended up with a key that
// no longer opened the notes, and another device choosing "Use cloud" imported it.
describe.each(providers)("$name: a key that can't open the cloud notes", ({ connect }) => {
    let sync: Sync;

    beforeEach(async () => {
        localStorage.clear();
        cloud.files.clear();
        cloud.notesWrites = 0;
        vi.spyOn(console, "log").mockImplementation(() => {});
        vi.spyOn(console, "error").mockImplementation(() => {});
        sync = await connect();
    });

    it("isn't uploaded when the cloud notes can't be read", async () => {
        setEncryption(true);
        cloud.files.set("notes.json", "%%% locked under another key %%%");
        cloud.files.set("encrypted_master_key.json", "their-key");

        await expect(sync(local, { masterKeyPayload: "my-key", lastSyncStartedAt: null })).rejects.toThrow();

        expect(cloud.files.get("encrypted_master_key.json")).toBe("their-key");
        expect(cloud.files.get("notes.json")).toBe("%%% locked under another key %%%");
    });

    it("is uploaded once the cloud notes have been read", async () => {
        setEncryption(true);
        await sync(local, { masterKeyPayload: "my-key", lastSyncStartedAt: null });
        expect(cloud.files.get("encrypted_master_key.json")).toContain("my-key");
    });
});

// The encryption password's key file goes with the old one: never ahead of notes it can't open.
describe.each(providers)("$name: the encryption password's key file", ({ connect }) => {
    let sync: Sync;
    const V2 = "encrypted_master_key_v2.json";

    beforeEach(async () => {
        localStorage.clear();
        cloud.files.clear();
        cloud.notesWrites = 0;
        vi.spyOn(console, "log").mockImplementation(() => {});
        vi.spyOn(console, "error").mockImplementation(() => {});
        sync = await connect();
    });

    it("isn't uploaded when the cloud notes can't be read", async () => {
        setEncryption(true);
        cloud.files.set("notes.json", "%%% locked under another key %%%");
        cloud.files.set(V2, "their-file");
        await expect(sync(local, { masterKeyV2: "my-file", lastSyncStartedAt: null })).rejects.toThrow();
        expect(cloud.files.get(V2)).toBe("their-file");
    });

    it("is uploaded once the cloud notes have been read, and read back as it was", async () => {
        setEncryption(true);
        await sync(local, { masterKeyV2: "my-file", lastSyncStartedAt: null });
        expect(cloud.files.get(V2)).toBe("my-file");
        // Untouched when the sync leaves it alone.
        await sync(local, { lastSyncStartedAt: null });
        expect(cloud.files.get(V2)).toBe("my-file");
    });

    it("is deleted when asked, and a missing one is no error", async () => {
        setEncryption(true);
        await sync(local, { masterKeyV2: "my-file", lastSyncStartedAt: null });
        await sync(local, { masterKeyV2: null, lastSyncStartedAt: null });
        expect(cloud.files.has(V2)).toBe(false);
        await sync(local, { masterKeyV2: null, lastSyncStartedAt: null });
        expect(cloud.files.has(V2)).toBe(false);
    });
});
