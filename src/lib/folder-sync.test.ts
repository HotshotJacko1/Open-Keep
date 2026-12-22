// Copyright (c) 2026. Licensed under AGPLv3.
import { describe, it, expect, vi, beforeAll, beforeEach } from "vitest";
import type { Note } from "@/types/note";
import type { SyncData } from "@/lib/sync-merge";
import type { SyncResult } from "@/lib/note-storage";
import type { CloudSyncRequest } from "@/lib/cloud-sync-runner";

// Folder sync across devices (docs/plans/folder-sync.md). Every device has its own
// folder, and `syncthing()` copies between two of them the way Syncthing does: file
// by file, the newer copy winning and the older one kept as a conflict copy.
//
// Runs the real sync runner, merge, key-file and folder code over a stand-in for the
// notes database. A file is "encrypted" with the id of the key that opens it.

class MemoryStorage {
    map = new Map<string, string>();
    getItem(key: string) { return this.map.get(key) ?? null; }
    setItem(key: string, value: string) { this.map.set(key, String(value)); }
    removeItem(key: string) { this.map.delete(key); }
    clear() { this.map.clear(); }
}

interface File { text: string; modified: number }
type Folder = Map<string, File>;

interface Device {
    name: string;
    storage: MemoryStorage;
    key: string;
    notes: Note[];
    folder: Folder;
    /** The folder can't be opened (a drive that isn't connected). */
    unplugged: boolean;
}

const env = vi.hoisted(() => ({
    device: null as unknown as Device,
    /** Fails the nth write from now (0 = next), leaving the file as it was. */
    failWrite: null as number | null,
    beforeWrite: null as null | ((name: string) => void),
    writes: [] as string[],
}));

vi.stubGlobal("localStorage", {
    getItem: (key: string) => env.device.storage.getItem(key),
    setItem: (key: string, value: string) => env.device.storage.setItem(key, value),
    removeItem: (key: string) => env.device.storage.removeItem(key),
    clear: () => env.device.storage.clear(),
});
vi.stubGlobal("window", new EventTarget());

vi.mock("@capacitor/core", () => ({
    Capacitor: { isNativePlatform: () => true, getPlatform: () => "android" },
    registerPlugin: () => ({
        list: async () => {
            if (env.device.unplugged) throw Object.assign(new Error("gone"), { code: "FOLDER_UNAVAILABLE" });
            return { files: [...env.device.folder].map(([name, f]) => ({ name, size: f.text.length, modified: f.modified })) };
        },
        read: async ({ name }: { name: string }) => {
            if (env.device.unplugged) throw Object.assign(new Error("gone"), { code: "FOLDER_UNAVAILABLE" });
            return { data: env.device.folder.get(name)?.text };
        },
        write: async ({ name, data }: { name: string; data: string }) => {
            const hook = env.beforeWrite;
            env.beforeWrite = null;
            hook?.(name);
            if (env.failWrite !== null && env.failWrite-- === 0) {
                env.failWrite = null;
                throw new Error("disk full");
            }
            env.writes.push(name);
            env.device.folder.set(name, { text: data, modified: Date.now() });
        },
        remove: async ({ name }: { name: string }) => { env.device.folder.delete(name); },
        forget: async () => {},
    }),
}));
vi.mock("@/lib/biometrics", () => ({ Biometrics: {} }));
vi.mock("@/lib/image-storage", () => ({
    deleteImage: async () => {},
    syncImageEncryption: async () => {},
    withImagesInPlaintext: async <T>(fn: () => Promise<T>) => fn(),
    isValidImagePath: () => true,
    resolveImagesToBase64: async () => [],
    restoreImagesFromBase64: async () => [],
}));
vi.mock("@/utils/toast", () => ({ showSuccess: () => {}, showError: () => {} }));

let nonce = 0;
vi.mock("@/lib/note-storage", async () => {
    const kekFor = async (pin: string, kek?: string) => kek ?? (await import("@/lib/cloud-key-v2")).deriveOldCloudKek(pin);
    const wrap = (key: string, kek: string) => btoa(`w_${key}_${kek}_${++nonce}`);
    const unwrap = (payload: string, kek: string): string | null => {
        const [tag, key, wrappedWith] = atob(payload).split("_");
        return tag === "w" && wrappedWith === kek ? key : null;
    };
    const encrypting = () => env.device.storage.getItem("app-encryption-enabled") === "true";
    return {
        loadNotes: async () => env.device.notes.map((n) => ({ ...n })),
        saveNote: async (note: Note) => {
            env.device.notes = [...env.device.notes.filter((n) => n.id !== note.id), { ...note }];
        },
        deleteNote: async (id: string) => { env.device.notes = env.device.notes.filter((n) => n.id !== id); },
        wipeDatabaseButKeepKeys: async () => { env.device.notes = []; },
        verifyEncryptionPin: async () => true,
        encryptData: async (text: string) => (encrypting() ? `locked:${env.device.key}:${++nonce}:${text}` : text),
        decryptData: async (text: string) => {
            const match = /^locked:([^:]+):\d+:([\s\S]*)$/.exec(text);
            if (!match || match[1] !== env.device.key) throw new Error("AEADBadTagException");
            return match[2];
        },
        exportMasterKey: async (pin: string, kek?: string) => wrap(env.device.key, await kekFor(pin, kek)),
        importMasterKey: async (payload: string, pin: string, kek?: string) => {
            const key = unwrap(payload, await kekFor(pin, kek));
            if (!key) throw new Error("Decryption failed");
            env.device.key = key;
        },
        canDecryptCloudMasterKey: async (payload: string, pin: string, kek?: string) => unwrap(payload, await kekFor(pin, kek)) !== null,
        verifyCloudMasterKeyMatch: async (payload: string, pin: string, kek?: string) =>
            unwrap(payload, await kekFor(pin, kek)) === env.device.key,
    };
});

let folder: typeof import("@/lib/folder-sync");
let runner: typeof import("@/lib/cloud-sync-runner");
let encryption: typeof import("@/lib/encryption-pin");
let tombstones: typeof import("@/lib/tombstones");
let access: typeof import("@/lib/folder-access");

const PASSWORD = "correct horse";
const DAY = 24 * 60 * 60 * 1000;
const NOTES = "notes.json";
const KEY = "encrypted_master_key.json";
const KEY_V2 = "encrypted_master_key_v2.json";

beforeAll(async () => {
    folder = await import("@/lib/folder-sync");
    runner = await import("@/lib/cloud-sync-runner");
    encryption = await import("@/lib/encryption-pin");
    tombstones = await import("@/lib/tombstones");
    access = await import("@/lib/folder-access");
    vi.spyOn(console, "log").mockImplementation(() => {});
    vi.spyOn(console, "warn").mockImplementation(() => {});
    vi.spyOn(console, "error").mockImplementation(() => {});
});

let clock = 0;
const later = (ms = 1000) => { clock += ms; vi.setSystemTime(clock); };

const note = (id: string, title = id): Note =>
    ({ id, title, content: "", tags: [], createdAt: Date.now(), updatedAt: Date.now() }) as unknown as Note;

const on = (device: Device) => { env.device = device; later(); };
const newDevice = (name: string, notes: string[] = []): Device => {
    const device: Device = { name, storage: new MemoryStorage(), key: `key-${name}`, notes: [], folder: new Map(), unplugged: false };
    on(device);
    device.notes = notes.map((id) => note(id));
    return device;
};
const connect = (device: Device) => { on(device); folder.saveFolderConnection("Open Keep"); };

const sync = (device: Device, request?: CloudSyncRequest): Promise<SyncResult> => {
    on(device);
    return runner.runCloudSync({
        provider: "folder",
        label: "Folder",
        lastSyncedKey: folder.FOLDER_LAST_SYNCED_KEY,
        successMessage: "",
        failureMessage: "",
        permissionMessage: "",
        prepare: folder.prepareFolder,
        checkMasterKey: folder.checkFolderMasterKey,
        checkMasterKeyV2: folder.checkFolderMasterKeyV2,
        syncNotes: folder.syncNotesWithFolder,
        classifyError: () => null,
        describeError: folder.describeFolderError,
        isPause: folder.isFolderPauseError,
        onSynced: () => {},
    }, request);
};
/** Answers the choice a second device gets on its first connect. */
const join = async (device: Device, choice: "merge" | "cloud" | "local" = "merge", password = ""): Promise<SyncResult> => {
    const first = await sync(device);
    if (first.status !== "conflict") return first;
    return sync(device, { forceResolution: choice, cloudPayload: first.cloudPayload, providedPin: password });
};

const edit = (device: Device, id: string, title: string) => {
    on(device);
    device.notes = [...device.notes.filter((n) => n.id !== id), { ...note(id, title) }];
};
const titles = (device: Device) => device.notes.filter((n) => !n.isDeleted).map((n) => n.title).sort();
const copies = (device: Device) => [...device.folder.keys()].filter((n) => n.includes("sync-conflict"));

/** What each pair of folders last agreed on. */
let agreed = new Map<string, string | undefined>();
/** One round of Syncthing between two folders, optionally for some files only. */
const syncthing = (a: Device, b: Device, { only, keepConflicts = true }: { only?: string[]; keepConflicts?: boolean } = {}) => {
    for (const name of new Set([...a.folder.keys(), ...b.folder.keys(), ...agreed.keys()])) {
        if (only && !only.includes(name)) continue;
        const [inA, inB] = [a.folder.get(name), b.folder.get(name)];
        const base = agreed.get(name);
        const copy = (from: File | undefined, to: Device) => {
            if (from) to.folder.set(name, { ...from });
            else to.folder.delete(name);
        };
        if (inA?.text === inB?.text) { /* the same already */ }
        else if (inA?.text === base) copy(inB, a);
        else if (inB?.text === base) copy(inA, b);
        else if (!inA) copy(inB, a);
        else if (!inB) copy(inA, b);
        else {
            const [winner, loser, to] = inA.modified > inB.modified ? [inA, inB, b] : [inB, inA, a];
            if (keepConflicts) {
                const kept = name.replace(".json", `.sync-conflict-20261221-164300-ABCDEF${copies(to).length}.json`);
                a.folder.set(kept, { ...loser });
                b.folder.set(kept, { ...loser });
                agreed.set(kept, loser.text);
            }
            copy(winner, to);
        }
        agreed.set(name, a.folder.get(name)?.text);
    }
};

/** A phone and a computer that have synced once, with Syncthing up to date. */
const pair = async ({ encrypted }: { encrypted: boolean }) => {
    const phone = newDevice("phone", ["milk"]);
    if (encrypted) await encryption.enableEncryption("", PASSWORD);
    connect(phone);
    expect(await sync(phone)).toEqual({ status: "success" });
    const computer = newDevice("computer", ["work"]);
    syncthing(phone, computer);
    connect(computer);
    expect(await join(computer, "merge", encrypted ? PASSWORD : "")).toEqual({ status: "success" });
    await sync(computer);
    syncthing(phone, computer);
    expect(await sync(phone)).toEqual({ status: "success" });
    syncthing(phone, computer);
    expect(titles(phone)).toEqual(["milk", "work"]);
    expect(titles(computer)).toEqual(["milk", "work"]);
    return { phone, computer };
};

beforeEach(() => {
    vi.useFakeTimers({ toFake: ["Date"] });
    clock = Date.UTC(2026, 11, 21, 12);
    later();
    agreed = new Map();
    env.failWrite = null;
    env.beforeWrite = null;
    env.writes = [];
});

describe.each([{ encrypted: false }, { encrypted: true }])("two devices, encrypted: $encrypted", ({ encrypted }) => {
    it("share their notes through the folder", async () => {
        const { phone, computer } = await pair({ encrypted });
        const text = phone.folder.get(NOTES)!.text;
        expect(text.startsWith('"locked:')).toBe(encrypted);
        expect(phone.folder.has(KEY_V2)).toBe(encrypted);
        expect(computer.key).toBe(phone.key);
    });

    it("writes nothing when nothing changed", async () => {
        const { phone, computer } = await pair({ encrypted });
        env.writes = [];
        await sync(phone);
        await sync(computer);
        expect(env.writes).toEqual([]);
    });

    it("keep both edits made while apart, and clear the conflict copy", async () => {
        const { phone, computer } = await pair({ encrypted });
        edit(phone, "a", "from phone");
        await sync(phone);
        edit(computer, "b", "from computer");
        await sync(computer);
        syncthing(phone, computer);
        expect(copies(phone)).toHaveLength(1);
        // The phone lost: its edit reaches the computer from the copy alone.
        await sync(computer);
        expect(titles(computer)).toEqual(["from computer", "from phone", "milk", "work"]);
        expect(copies(computer)).toEqual([]);
        syncthing(phone, computer);
        await sync(phone);
        expect(titles(phone)).toEqual(titles(computer));
        expect(copies(phone)).toEqual([]);
    });

    it("keep both edits with Syncthing's conflict copies switched off", async () => {
        const { phone, computer } = await pair({ encrypted });
        edit(phone, "a", "from phone");
        await sync(phone);
        edit(computer, "b", "from computer");
        await sync(computer);
        syncthing(phone, computer, { keepConflicts: false });
        for (const device of [phone, computer]) {
            await sync(device);
            syncthing(phone, computer, { keepConflicts: false });
        }
        expect(titles(phone)).toEqual(["from computer", "from phone", "milk", "work"]);
        expect(titles(computer)).toEqual(titles(phone));
    });

    it("carry a permanent delete across", async () => {
        const { phone, computer } = await pair({ encrypted });
        on(phone);
        phone.notes = phone.notes.filter((n) => n.id !== "work");
        tombstones.writeTombstones([{ id: "work", deletedAt: Date.now() }]);
        await sync(phone);
        syncthing(phone, computer);
        await sync(computer);
        expect(titles(computer)).toEqual(["milk"]);
    });
});

describe("files that arrive in pieces", () => {
    it("waits while the keys are here and the notes aren't, then syncs", async () => {
        const phone = newDevice("phone", ["milk"]);
        await encryption.enableEncryption("", PASSWORD);
        connect(phone);
        await sync(phone);
        const computer = newDevice("computer");
        syncthing(phone, computer, { only: [KEY, KEY_V2] });
        connect(computer);
        expect((await sync(computer)).status).toBe("error");
        expect(folder.readFolderStatus()).toBe("waiting");
        expect(computer.folder.has(NOTES)).toBe(false);
        expect(await folder.hasFolderChanged()).toBe(true);

        syncthing(phone, computer);
        expect(await join(computer, "merge", PASSWORD)).toEqual({ status: "success" });
        expect(folder.readFolderStatus()).toBe("ok");
        expect(titles(computer)).toEqual(["milk"]);
    });

    it("waits while the notes are here and the key isn't, rather than adding its own", async () => {
        const phone = newDevice("phone", ["milk"]);
        connect(phone);
        await sync(phone);
        const computer = newDevice("computer", ["work"]);
        syncthing(phone, computer, { only: [NOTES] });
        connect(computer);
        expect((await sync(computer)).status).toBe("error");
        expect(folder.readFolderStatus()).toBe("waiting");
        expect(computer.folder.has(KEY)).toBe(false);
    });

    it("goes on without waiting when asked, keeping this device's notes", async () => {
        const phone = newDevice("phone", ["milk"]);
        connect(phone);
        await sync(phone);
        const computer = newDevice("computer", ["work"]);
        syncthing(phone, computer, { only: [KEY] });
        connect(computer);
        await sync(computer);
        folder.stopWaitingForFolder();
        expect(await join(computer, "merge")).toEqual({ status: "success" });
        expect(titles(computer)).toEqual(["work"]);
        expect(computer.folder.has(NOTES)).toBe(true);
    });

    it("never replaces this device's notes with a folder that has none yet", async () => {
        const phone = newDevice("phone", ["milk"]);
        connect(phone);
        await sync(phone);
        const computer = newDevice("computer", ["work"]);
        syncthing(phone, computer, { only: [KEY] });
        connect(computer);
        folder.stopWaitingForFolder();
        expect((await join(computer, "cloud")).status).toBe("error");
        expect(titles(computer)).toEqual(["work"]);
    });

    it("waits for notes that don't open, then offers the choices", async () => {
        const { phone, computer } = await pair({ encrypted: true });
        const damaged = computer.folder.get(NOTES)!.text.slice(0, 60);
        computer.folder.set(NOTES, { text: damaged, modified: 1 });
        env.writes = [];
        expect((await sync(computer)).status).toBe("error");
        expect(folder.readFolderStatus()).toBe("waiting");
        later(folder.ARRIVING_MS + 1);
        expect((await sync(computer)).status).toBe("conflict");
        expect(env.writes).toEqual([]);
        expect(computer.folder.get(NOTES)!.text).toBe(damaged);
        expect(titles(computer)).toEqual(titles(phone));
    });
});

describe("two devices set up at once, each with its own key", () => {
    it("ends with every note on both, once one of them merges", async () => {
        const phone = newDevice("phone", ["milk"]);
        await encryption.enableEncryption("", PASSWORD);
        connect(phone);
        await sync(phone);
        const computer = newDevice("computer", ["work"]);
        await encryption.enableEncryption("", "another password");
        connect(computer);
        await sync(computer);
        syncthing(phone, computer);

        // The computer wrote last, so its files won. The phone is asked for the computer's password.
        const asked = await sync(phone);
        later(folder.ARRIVING_MS + 1);
        const conflict = asked.status === "conflict" ? asked : await sync(phone);
        expect(conflict.status).toBe("conflict");
        expect(titles(phone)).toEqual(["milk"]);
        if (conflict.status !== "conflict") return;
        expect(await sync(phone, { forceResolution: "merge", cloudPayload: conflict.cloudPayload, providedPin: "another password" }))
            .toEqual({ status: "success" });
        syncthing(phone, computer);
        expect(await sync(computer)).toEqual({ status: "success" });
        expect(titles(phone)).toEqual(["milk", "work"]);
        expect(titles(computer)).toEqual(["milk", "work"]);
    });
});

describe("interruptions", () => {
    it.each([0, 1, 2])("finishes setting up a folder after write %i fails", async (nth) => {
        const phone = newDevice("phone", ["milk"]);
        await encryption.enableEncryption("", PASSWORD);
        connect(phone);
        env.failWrite = nth;
        expect((await sync(phone)).status).toBe("error");
        expect(await sync(phone)).toEqual({ status: "success" });
        expect([...phone.folder.keys()].sort()).toEqual([KEY, KEY_V2, NOTES]);
    });

    /** A computer with its own notes, asked what to do about the phone's folder. */
    const conflictOnComputer = async () => {
        const phone = newDevice("phone", ["milk"]);
        connect(phone);
        await sync(phone);
        const computer = newDevice("computer", ["work"]);
        syncthing(phone, computer);
        connect(computer);
        const conflict = await sync(computer);
        if (conflict.status !== "conflict") throw new Error("expected a conflict");
        return { computer, keepLocal: { forceResolution: "local", cloudPayload: conflict.cloudPayload, providedPin: "" } as CloudSyncRequest };
    };

    it("asks again when \"Keep local\" failed before its key was written", async () => {
        const { computer, keepLocal } = await conflictOnComputer();
        env.failWrite = 0;
        expect((await sync(computer, keepLocal)).status).toBe("error");
        expect((await sync(computer)).status).toBe("conflict");
        expect(titles(computer)).toEqual(["work"]);
    });

    it("finishes \"Keep local\" when only its key was written", async () => {
        const { computer, keepLocal } = await conflictOnComputer();
        env.failWrite = 1;
        expect((await sync(computer, keepLocal)).status).toBe("error");
        expect(await sync(computer)).toEqual({ status: "success" });
        const written = JSON.parse(computer.folder.get(NOTES)!.text) as SyncData;
        expect(written.notes.map((n) => n.id)).toEqual(["work"]);
    });

    it("keeps the conflict copy when the merged notes couldn't be written", async () => {
        const { phone, computer } = await pair({ encrypted: false });
        edit(phone, "a", "from phone");
        await sync(phone);
        edit(computer, "b", "from computer");
        await sync(computer);
        syncthing(phone, computer);
        env.failWrite = 0;
        expect((await sync(computer)).status).toBe("error");
        expect(copies(computer)).toHaveLength(1);
        expect(await sync(computer)).toEqual({ status: "success" });
        expect(titles(computer)).toContain("from phone");
    });

    it("merges again when another copy lands during the merge", async () => {
        const { phone, computer } = await pair({ encrypted: false });
        edit(phone, "a", "from phone");
        await sync(phone);
        edit(computer, "b", "from computer");
        on(computer);
        // Arrives between reading notes.json and the check before writing it.
        const original = computer.folder.get(NOTES)!;
        let reads = 0;
        const get = computer.folder.get.bind(computer.folder);
        computer.folder.get = (name: string) => {
            if (name === NOTES && ++reads === 2) computer.folder.set(NOTES, { ...phone.folder.get(NOTES)! });
            return get(name);
        };
        expect(await sync(computer)).toEqual({ status: "success" });
        computer.folder.get = get;
        expect(original.text).not.toBe(phone.folder.get(NOTES)!.text);
        const written = JSON.parse(computer.folder.get(NOTES)!.text) as SyncData;
        expect(written.notes.map((n) => n.id).sort()).toEqual(["a", "b", "milk", "work"]);
    });
});

describe("a folder that can't be opened", () => {
    it("is an error, not an empty folder", async () => {
        const { phone } = await pair({ encrypted: false });
        env.writes = [];
        phone.unplugged = true;
        expect((await sync(phone)).status).toBe("error");
        expect(folder.readFolderStatus()).toBe("unavailable");
        expect(await folder.hasFolderChanged()).toBe(false);
        expect(titles(phone)).toEqual(["milk", "work"]);
        expect(env.writes).toEqual([]);

        phone.unplugged = false;
        expect(await folder.hasFolderChanged()).toBe(true);
        expect(await sync(phone)).toEqual({ status: "success" });
        expect(folder.readFolderStatus()).toBe("ok");
    });
});

describe("conflict copies", () => {
    const copyName = "notes.sync-conflict-20261221-164300-ABCDEFG.json";

    it("leaves one it can't open, and still syncs", async () => {
        const { phone } = await pair({ encrypted: true });
        phone.folder.set(copyName, { text: JSON.stringify("locked:someone-else:1:{}"), modified: 1 });
        edit(phone, "a", "new");
        expect(await sync(phone)).toEqual({ status: "success" });
        expect(phone.folder.has(copyName)).toBe(true);
    });

    it("doesn't bring back a note deleted so long ago that its record is gone", async () => {
        const { phone } = await pair({ encrypted: false });
        const old = Date.now() - 400 * DAY;
        const stale = { ...note("ghost"), createdAt: old, updatedAt: old };
        phone.folder.set(copyName, { text: JSON.stringify({ formatVersion: 3, notes: [stale], customTags: [], tombstones: [], tagChanges: [] }), modified: 1 });
        const current = JSON.parse(phone.folder.get(NOTES)!.text);
        phone.folder.set(NOTES, { text: JSON.stringify({ ...current, tombstonesPrunedBefore: Date.now() - 180 * DAY }), modified: 2 });
        expect(await sync(phone)).toEqual({ status: "success" });
        expect(titles(phone)).toEqual(["milk", "work"]);
        // In the Bin, not gone.
        expect(phone.notes.find((n) => n.id === "ghost")?.isDeleted).toBe(true);
    });

    it("are removed by \"Keep local\", so the next sync doesn't undo it", async () => {
        const { phone } = await pair({ encrypted: false });
        phone.folder.set(copyName, { text: JSON.stringify({ formatVersion: 3, notes: [note("other")], customTags: [], tombstones: [], tagChanges: [] }), modified: 1 });
        const payload = JSON.parse(phone.folder.get(KEY)!.text) as string;
        expect(await sync(phone, { forceResolution: "local", cloudPayload: payload, providedPin: "" })).toEqual({ status: "success" });
        expect(copies(phone)).toEqual([]);
        await sync(phone);
        expect(titles(phone)).toEqual(["milk", "work"]);
    });

    it("are deleted with everything else by a reset", async () => {
        const { phone } = await pair({ encrypted: true });
        phone.folder.set(copyName, { text: "{}", modified: 1 });
        phone.folder.set("encrypted_master_key.sync-conflict-20261221-164300-ABCDEFG.json", { text: "{}", modified: 1 });
        phone.folder.set("holiday.jpg", { text: "x", modified: 1 });
        await folder.deleteRemoteData();
        expect([...phone.folder.keys()]).toEqual(["holiday.jpg"]);
    });
});

describe("noticing changes", () => {
    it("only when a file differs from what the last sync left", async () => {
        const { phone, computer } = await pair({ encrypted: false });
        await sync(phone);
        expect(await folder.hasFolderChanged()).toBe(false);
        // Its own edit in the folder isn't news either.
        edit(phone, "a", "from phone");
        await sync(phone);
        expect(await folder.hasFolderChanged()).toBe(false);
        phone.folder.set(NOTES, { ...computer.folder.get(NOTES)!, modified: Date.now() + 1 });
        expect(await folder.hasFolderChanged()).toBe(true);
    });
});

describe("encryption changed on one device", () => {
    it("a new password doesn't stop the other device", async () => {
        const { phone, computer } = await pair({ encrypted: true });
        on(phone);
        await encryption.changeEncryptionPassword("", "a longer password");
        expect(await sync(phone)).toEqual({ status: "success" });
        syncthing(phone, computer);
        edit(computer, "b", "from computer");
        expect(await sync(computer)).toEqual({ status: "success" });
    });

    it("turning it off removes the password's file and offers the other device the choice", async () => {
        const { phone, computer } = await pair({ encrypted: true });
        on(phone);
        await encryption.disableEncryption();
        expect(await sync(phone)).toEqual({ status: "success" });
        expect(phone.folder.has(KEY_V2)).toBe(false);
        syncthing(phone, computer);
        expect(await sync(computer)).toMatchObject({ status: "conflict", reason: "encryption_disabled_elsewhere" });
    });
});

describe("file names", () => {
    it.each([
        [NOTES, true],
        [KEY, true],
        [KEY_V2, true],
        [copyNameOf("notes"), true],
        [copyNameOf("encrypted_master_key_v2"), true],
        ["../notes.json", false],
        ["notes.json/../../secret", false],
        ["notes (1).json", false],
        ["other.json", false],
        ["notes.json\n", false],
    ])("%j: %s", (name, allowed) => {
        expect(access.isFolderFileName(name)).toBe(allowed);
    });
});

function copyNameOf(base: string) {
    return `${base}.sync-conflict-20261221-164300-ABCDEFG.json`;
}
