// Copyright (c) 2026. Licensed under AGPLv3.
import { describe, it, expect, vi, beforeAll, beforeEach } from "vitest";
import type { SyncData, SyncNotesOptions } from "@/lib/sync-merge";
import type { Note } from "@/types/note";

// The encryption password across devices and app versions
// (docs/plans/encryption-password.md). Two or three devices share one cloud
// folder; each has its own localStorage and database. An older app version is
// played by writing the old key file the way it would.
//
// Runs the real sync runner, resolver, pin and key-file code over a stand-in for
// the native plugin. Wrapped keys are readable strings, but the keys that wrap
// them are the real ones: Argon2id for the password, PBKDF2 for the old file.

class MemoryStorage {
    map = new Map<string, string>();
    getItem(key: string) { return this.map.get(key) ?? null; }
    setItem(key: string, value: string) { this.map.set(key, String(value)); }
    removeItem(key: string) { this.map.delete(key); }
    clear() { this.map.clear(); }
}

interface Device {
    name: string;
    storage: MemoryStorage;
    /** The master key's id. */
    key: string;
    /** What the local copy of the key is locked with ("" = no PIN). */
    pin: string;
    notes: Note[];
    sessionPin: string | null;
}

const env = vi.hoisted(() => ({ device: null as unknown as Device }));

vi.stubGlobal("localStorage", {
    getItem: (key: string) => env.device.storage.getItem(key),
    setItem: (key: string, value: string) => env.device.storage.setItem(key, value),
    removeItem: (key: string) => env.device.storage.removeItem(key),
    clear: () => env.device.storage.clear(),
});
vi.stubGlobal("window", new EventTarget());

/**
 * Base64 of `w_<master key>_<the key it's wrapped with>_<nonce>`: base64, like a real
 * wrapped key, and different every time it's made, like AES-GCM's random IV.
 */
let nonce = 0;
const wrapWith = (key: string, kek: string) => btoa(`w_${key}_${kek}_${++nonce}`);
const unwrapWith = (payload: string, kek: string): string | null => {
    let text: string;
    try {
        text = atob(payload);
    } catch {
        return null;
    }
    // Base64 keys have no "_".
    const [tag, key, wrappedWith] = text.split("_");
    return tag === "w" && wrappedWith === kek ? key : null;
};

vi.mock("@capacitor/core", () => ({
    Capacitor: { isNativePlatform: () => true, getPlatform: () => "android" },
    registerPlugin: () => ({}),
}));
vi.mock("@/lib/biometrics", () => ({
    Biometrics: { setCredentials: async () => {}, deleteCredentials: async () => {} },
}));
vi.mock("@/lib/image-storage", () => ({
    deleteImage: async () => {},
    syncImageEncryption: async () => {},
    withImagesInPlaintext: async <T>(fn: () => Promise<T>) => fn(),
}));
const toasts = vi.hoisted(() => ({ errors: [] as string[] }));
vi.mock("@/utils/toast", () => ({ showSuccess: () => {}, showError: (m: string) => toasts.errors.push(m) }));
vi.mock("@/lib/note-storage", async () => {
    /** As every platform does it: PBKDF2 of the PIN for the old key file, or the key given. */
    const kekFor = async (pin: string, kek?: string) =>
        kek ?? (await import("@/lib/cloud-key-v2")).deriveOldCloudKek(pin);
    const own = (pin: string) => {
        if (pin !== env.device.pin) throw new Error("Wrong PIN");
        return env.device.key;
    };
    return {
        loadNotes: async () => env.device.notes.map((n) => ({ ...n })),
        saveNote: async (note: Note) => {
            env.device.notes = [...env.device.notes.filter((n) => n.id !== note.id), { ...note }];
        },
        deleteNote: async (id: string) => {
            env.device.notes = env.device.notes.filter((n) => n.id !== id);
        },
        wipeDatabaseButKeepKeys: async () => {
            env.device.notes = [];
        },
        changeEncryptionKey: async (from: string, to: string) => {
            own(from);
            env.device.pin = to;
        },
        verifyEncryptionPin: async (pin: string) => pin === env.device.pin,
        exportMasterKey: async (pin: string, kek?: string) => wrapWith(own(pin), await kekFor(pin, kek)),
        importMasterKey: async (payload: string, pin: string, kek?: string) => {
            const key = unwrapWith(payload, await kekFor(pin, kek));
            if (!key) throw new Error("Decryption failed");
            env.device.key = key;
            env.device.pin = pin;
        },
        canDecryptCloudMasterKey: async (payload: string, pin: string, kek?: string) =>
            unwrapWith(payload, await kekFor(pin, kek)) !== null,
        verifyCloudMasterKeyMatch: async (payload: string, pin: string, kek?: string) =>
            unwrapWith(payload, await kekFor(pin, kek)) === env.device.key,
    };
});

let pin: typeof import("@/lib/pin");
let v2: typeof import("@/lib/cloud-key-v2");
let merge: typeof import("@/lib/sync-merge");
let encryption: typeof import("@/lib/encryption-pin");
let runner: typeof import("@/lib/cloud-sync-runner");
let syncData: typeof import("@/lib/sync-data");

beforeAll(async () => {
    pin = await import("@/lib/pin");
    v2 = await import("@/lib/cloud-key-v2");
    merge = await import("@/lib/sync-merge");
    encryption = await import("@/lib/encryption-pin");
    runner = await import("@/lib/cloud-sync-runner");
    syncData = await import("@/lib/sync-data");
    vi.spyOn(console, "log").mockImplementation(() => {});
    vi.spyOn(console, "warn").mockImplementation(() => {});
});

const note = (id: string): Note => {
    const at = Date.now() - 60_000;
    return { id, title: id, content: "", tags: [], createdAt: at, updatedAt: at } as Note;
};

let current: Device | null = null;
const switchTo = (device: Device) => {
    if (current) current.sessionPin = pin.getSessionPin();
    current = device;
    env.device = device;
    pin.setSessionPin(device.sessionPin);
};

/**
 * A device on this version. With `pin`, set up before the update: encryption on,
 * the key under that PIN, entered this session. Without, encryption is off.
 */
const makeDevice = (name: string, key: string, devicePin: string, notes: Note[]): Device => {
    const device: Device = { name, storage: new MemoryStorage(), key, pin: devicePin, notes, sessionPin: devicePin || null };
    if (devicePin) device.storage.setItem(pin.ENCRYPTION_ENABLED_KEY, "true");
    return device;
};

/** A device on this version with App Lock on: its key under `appLockPin`, encryption off. */
const makeLockedDevice = (name: string, key: string, appLockPin: string, notes: Note[]): Device => {
    const device: Device = { name, storage: new MemoryStorage(), key, pin: appLockPin, notes, sessionPin: appLockPin };
    device.storage.setItem(pin.PIN_KEY_ENABLED_KEY, "true");
    device.storage.setItem(pin.APP_LOCK_ENABLED_KEY, "true");
    return device;
};

/** A device that synced with this folder before the update. */
const syncedBefore = (device: Device) => device.storage.setItem("test-last-synced", new Date(Date.now() - 3_600_000).toISOString());

/** One cloud folder. Notes are readable only with the key they were uploaded under. */
const cloud = {
    key: null as string | null,
    v2: null as string | null,
    notes: null as SyncData | null,
    notesKey: null as string | null,
    /** The notes file's formatVersion. */
    format: null as number | null,
};
const oldKek = (secret: string) => v2.deriveOldCloudKek(secret);
/** What every platform, and every version, wraps the "no password" file with: never PBKDF2 of "". */
const noPasswordKek = () => v2.deriveOldCloudKek("OPENKEEP_DEFAULT_UNENCRYPTED_PIN");

const sync = (request?: Parameters<typeof runner.runCloudSync>[1]) => runner.runCloudSync({
    provider: "dropbox",
    label: "Test",
    lastSyncedKey: "test-last-synced",
    successMessage: "",
    failureMessage: "",
    permissionMessage: "",
    checkMasterKey: async () => ({ exists: cloud.key !== null, payload: cloud.key }),
    checkMasterKeyV2: async () => cloud.v2,
    syncNotes: async (local: SyncData, options: SyncNotesOptions) => {
        const keepLocal = options.forceResolution === "local";
        const readable = cloud.notesKey === null || cloud.notesKey === env.device.key;
        if (!keepLocal && !readable) throw new Error("BAD_DECRYPT");
        // Keys go up once the cloud notes have been read (or first, for Keep local).
        if (options.masterKeyPayload) cloud.key = options.masterKeyPayload;
        if (options.masterKeyV2 !== undefined) cloud.v2 = options.masterKeyV2;
        const remote = keepLocal || !cloud.notes ? merge.emptySyncData() : cloud.notes;
        const mine = options.forceResolution === "cloud" ? merge.emptySyncData() : local;
        const result = merge.mergeSyncData({ local: mine, remote, lastSyncStartedAt: options.lastSyncStartedAt ?? null, now: Date.now(), logTag: "" });
        const remoteFormatVersion = keepLocal ? undefined : cloud.format ?? undefined;
        cloud.notes = result;
        cloud.notesKey = pin.isEncryptionEnabled() ? env.device.key : null;
        cloud.format = 3;
        return { ...result, remoteFormatVersion };
    },
    classifyError: () => null,
    onSynced: () => {},
}, request);

const ids = (notes: { id: string }[]) => notes.map((n) => n.id).sort();
/** The master key the cloud's password file holds, opened with `password`; null if it doesn't open. */
const v2KeyFor = async (password: string): Promise<string | null> => {
    const file = v2.parseV2File(cloud.v2);
    if (!file) return null;
    const kek = await v2.openV2File(file, password);
    return kek ? unwrapWith(file.key, kek) : null;
};

beforeEach(() => {
    Object.assign(cloud, { key: null, v2: null, notes: null, notesKey: null, format: null });
    toasts.errors = [];
    current = null;
});

describe("an existing user's first sync after the update", () => {
    it("makes the password file from their PIN, and leaves the old file as it was", async () => {
        const phone = makeDevice("phone", "KA", "123456", [note("a")]);
        switchTo(phone);
        // What 6.4.6 left in the cloud.
        cloud.key = wrapWith("KA", await oldKek("123456"));
        syncedBefore(phone);
        const oldFile = cloud.key;

        expect((await sync()).status).toBe("success");
        expect(cloud.key).toBe(oldFile);
        expect(await v2KeyFor("123456")).toBe("KA");
        expect(await v2KeyFor("654321")).toBeNull();
    });

    it("does the same when the PIN is only entered later", async () => {
        const phone = makeDevice("phone", "KA", "123456", [note("a")]);
        phone.sessionPin = null;
        syncedBefore(phone);
        switchTo(phone);
        cloud.key = wrapWith("KA", await oldKek("123456"));
        await sync();
        expect(cloud.v2).toBeNull();

        pin.setSessionPin("123456");
        expect((await sync()).status).toBe("success");
        expect(await v2KeyFor("123456")).toBe("KA");
    });
});

describe("an older version alongside", () => {
    const setUp = async () => {
        const phone = makeDevice("phone", "KA", "1234", [note("a")]);
        syncedBefore(phone);
        switchTo(phone);
        cloud.key = wrapWith("KA", await oldKek("1234"));
        expect((await sync()).status).toBe("success");
        expect((await sync()).status).toBe("success");
        return phone;
    };

    it("changing its PIN doesn't ask this device for that PIN", async () => {
        await setUp();
        // The tablet, still on 6.4.6, changes its PIN: it re-wraps the old file.
        const rewrapped = wrapWith("KA", await oldKek("999999"));
        cloud.key = rewrapped;

        expect((await sync()).status).toBe("success");
        expect((await sync()).status).toBe("success");
        // Left for the tablet, which can still open it.
        expect(cloud.key).toBe(rewrapped);
        expect(await v2KeyFor("1234")).toBe("KA");
    });

    it("asks when a newer version has replaced the account's key and notes", async () => {
        await setUp();
        cloud.key = wrapWith("KB", await oldKek("999999"));
        cloud.v2 = v2.serializeV2File({ ...v2.parseV2File(cloud.v2)!, salt: "MDEyMzQ1Njc4OWFiY2RlZg==" });
        cloud.notes = { ...merge.emptySyncData(), notes: [note("b")] };
        cloud.notesKey = "KB";
        const result = await sync();
        expect(result).toMatchObject({ status: "conflict", reason: "key_mismatch" });
    });

    it("asks when the old file holds another key and the notes don't open", async () => {
        const phone = await setUp();
        // An older version with another key did "Keep local", under its PIN.
        const theirs = wrapWith("KB", await oldKek("999999"));
        cloud.key = theirs;
        cloud.notes = { ...merge.emptySyncData(), notes: [note("b")] };
        cloud.notesKey = "KB";
        // The notes are tried with this device's key; they don't open, so it asks.
        const first = await sync();
        expect(first).toMatchObject({ status: "conflict", reason: "key_mismatch" });
        expect(cloud.key).toBe(theirs);
        expect(ids(phone.notes)).toEqual(["a"]);

        // That device's PIN opens it; this one keeps its own.
        const result = await sync({ forceResolution: "merge", cloudPayload: theirs, providedPin: "999999" });
        expect(result.status).toBe("success");
        expect(phone.key).toBe("KB");
        expect(phone.pin).toBe("1234");
        expect(ids(phone.notes)).toEqual(["a", "b"]);
        expect(ids(cloud.notes!.notes)).toEqual(["a", "b"]);
    });
});

describe("joining from another device", () => {
    /** The phone turned encryption on with this version and synced. */
    const setUp = async () => {
        const phone = makeDevice("phone", "KA", "", [note("a")]);
        switchTo(phone);
        expect((await sync()).status).toBe("success");
        await encryption.enableEncryption("", "correct horse");
        expect(phone.pin).toBe("");
        expect((await sync()).status).toBe("success");
        // Older versions open the old file by typing the password as "the other device's PIN".
        expect(unwrapWith(cloud.key!, await oldKek("correct horse"))).toBe("KA");
        expect(await v2KeyFor("correct horse")).toBe("KA");
        return phone;
    };
    const payloadOf = (result: Awaited<ReturnType<typeof sync>>) => result.status === "conflict" ? result.cloudPayload : "";

    it("opens the cloud copy with the password, with no PIN asked for", async () => {
        const phone = await setUp();
        const laptop = makeDevice("laptop", "KB", "", [note("b")]);
        switchTo(laptop);
        const first = await sync();
        expect(first).toMatchObject({ status: "conflict", reason: "key_mismatch" });

        const result = await sync({ forceResolution: "merge", cloudPayload: payloadOf(first), providedPin: "correct horse" });
        expect(result.status).toBe("success");
        expect(laptop.key).toBe("KA");
        expect(laptop.pin).toBe("");
        expect(pin.isEncryptionEnabled()).toBe(true);
        expect(pin.isPinKeyEnabled()).toBe(false);
        expect(ids(laptop.notes)).toEqual(["a", "b"]);
        expect(ids(cloud.notes!.notes)).toEqual(["a", "b"]);
        // It knows the password's file is the account's.
        expect(v2.getOwnV2File()).toBe(cloud.v2);

        // And keeps syncing without asking again, on both.
        expect((await sync()).status).toBe("success");
        switchTo(phone);
        expect((await sync()).status).toBe("success");
        expect(ids(phone.notes)).toEqual(["a", "b"]);
        expect(await v2KeyFor("correct horse")).toBe("KA");
    });

    it("keeps its App Lock PIN on the key", async () => {
        await setUp();
        const laptop = makeLockedDevice("laptop", "KB", "5678", [note("b")]);
        switchTo(laptop);
        const first = await sync();
        expect(first).toMatchObject({ status: "conflict", reason: "key_mismatch" });
        const result = await sync({ forceResolution: "merge", cloudPayload: payloadOf(first), providedPin: "correct horse" });
        expect(result.status).toBe("success");
        expect(laptop.key).toBe("KA");
        expect(laptop.pin).toBe("5678");
        expect(pin.isPinKeyEnabled()).toBe(true);
        expect(pin.isAppLockEnabled()).toBe(true);
        expect(ids(laptop.notes)).toEqual(["a", "b"]);
        expect((await sync()).status).toBe("success");
    });

    it("keeps its notes and asks again after a wrong password", async () => {
        await setUp();
        const laptop = makeDevice("laptop", "KB", "", [note("b")]);
        switchTo(laptop);
        const first = await sync();
        const result = await sync({ forceResolution: "merge", cloudPayload: payloadOf(first), providedPin: "wrong horse" });
        expect(result).toMatchObject({ status: "conflict", reason: "key_mismatch" });
        expect(ids(laptop.notes)).toEqual(["b"]);
        expect(laptop.key).toBe("KB");
        expect(pin.isEncryptionEnabled()).toBe(false);
    });

    it("brings every note back after Forgot PIN (an empty device)", async () => {
        await setUp();
        const fresh = makeDevice("phone after reset", "KC", "", []);
        switchTo(fresh);
        const first = await sync();
        expect(first).toMatchObject({ status: "conflict", reason: "key_mismatch" });
        const result = await sync({ forceResolution: "cloud", cloudPayload: payloadOf(first), providedPin: "correct horse" });
        expect(result.status).toBe("success");
        expect(ids(fresh.notes)).toEqual(["a"]);
        expect(fresh.key).toBe("KA");
    });

    it("opens a copy only older versions have touched with the old PIN, and makes the password file from it", async () => {
        const tablet = makeDevice("tablet", "KA", "123456", [note("a")]);
        switchTo(tablet);
        cloud.key = wrapWith("KA", await oldKek("123456"));
        cloud.notes = { ...merge.emptySyncData(), notes: [note("a")] };
        cloud.notesKey = "KA";

        const laptop = makeDevice("laptop", "KB", "", [note("b")]);
        switchTo(laptop);
        const first = await sync();
        const result = await sync({ forceResolution: "merge", cloudPayload: payloadOf(first), providedPin: "123456" });
        expect(result.status).toBe("success");
        expect(laptop.pin).toBe("");
        expect(ids(laptop.notes)).toEqual(["a", "b"]);
        expect(await v2KeyFor("123456")).toBe("KA");
        // The old file stays as the tablet left it.
        expect(unwrapWith(cloud.key!, await oldKek("123456"))).toBe("KA");
    });

    it("an older version joins by typing the password as the other device's PIN", async () => {
        await setUp();
        // What 6.4.6's resolver does with a typed "PIN": PBKDF2 of it opens the old file.
        expect(await v2.deriveOldCloudKek("correct horse")).toBe(await oldKek("correct horse"));
        expect(unwrapWith(cloud.key!, await oldKek("correct horse"))).toBe("KA");
    });
});

describe("changing the password", () => {
    const twoDevices = async () => {
        const phone = makeDevice("phone", "KA", "", [note("a")]);
        switchTo(phone);
        await sync();
        await encryption.enableEncryption("", "correct horse");
        await sync();
        const laptop = makeDevice("laptop", "KB", "", []);
        switchTo(laptop);
        const first = await sync();
        await sync({ forceResolution: "cloud", cloudPayload: first.status === "conflict" ? first.cloudPayload : "", providedPin: "correct horse" });
        expect(laptop.key).toBe("KA");
        return { phone, laptop };
    };

    it("replaces both files, and other devices keep syncing", async () => {
        const { phone, laptop } = await twoDevices();
        switchTo(phone);
        await encryption.changeEncryptionPassword("", "battery staple");
        expect((await sync()).status).toBe("success");
        expect(await v2KeyFor("battery staple")).toBe("KA");
        expect(await v2KeyFor("correct horse")).toBeNull();
        expect(unwrapWith(cloud.key!, await oldKek("battery staple"))).toBe("KA");

        switchTo(laptop);
        expect((await sync()).status).toBe("success");
        expect(await v2KeyFor("battery staple")).toBe("KA");
        // The laptop's wrap is of the old password, so it never goes back up.
        expect(v2.getOwnOldKeyFile()).toBeNull();
        expect(unwrapWith(cloud.key!, await oldKek("battery staple"))).toBe("KA");
    });

    it("never overwrites another device's newer change", async () => {
        const { phone, laptop } = await twoDevices();
        switchTo(phone);
        await encryption.changeEncryptionPassword("", "phone password");
        switchTo(laptop);
        await encryption.changeEncryptionPassword("", "laptop password");
        expect((await sync()).status).toBe("success");

        switchTo(phone);
        expect((await sync()).status).toBe("success");
        expect(await v2KeyFor("laptop password")).toBe("KA");
        expect(unwrapWith(cloud.key!, await oldKek("laptop password"))).toBe("KA");
        expect(toasts.errors.some((m) => m.includes("Another device has changed the encryption password"))).toBe(true);
        expect(v2.getV2Push()).toBeNull();
    });

    it("Keep local on a device that missed the change takes only the new password, never a typo", async () => {
        const { phone, laptop } = await twoDevices();
        switchTo(phone);
        await encryption.changeEncryptionPassword("", "battery staple");
        await sync();
        switchTo(laptop);
        await sync();
        expect(v2.getOwnOldKeyFile()).toBeNull();

        const typo = await sync({ forceResolution: "local", cloudPayload: cloud.key!, providedPin: "batery staple" });
        expect(typo.status).toBe("error");
        expect(unwrapWith(cloud.key!, await oldKek("battery staple"))).toBe("KA");
        expect(await v2KeyFor("battery staple")).toBe("KA");

        expect((await sync({ forceResolution: "local", cloudPayload: cloud.key!, providedPin: "battery staple" })).status).toBe("success");
        expect(unwrapWith(cloud.key!, await oldKek("battery staple"))).toBe("KA");
        expect(await v2KeyFor("battery staple")).toBe("KA");
    });
});

describe("App Lock's PIN", () => {
    it("changing it leaves the cloud copy and the password alone", async () => {
        const phone = makeDevice("phone", "KA", "", [note("a")]);
        switchTo(phone);
        await sync();
        await encryption.setDevicePin("1111");
        expect(phone.pin).toBe("1111");
        expect(pin.isPinKeyEnabled()).toBe(true);
        await encryption.enableEncryption("1111", "correct horse");
        await sync();
        const before = cloud.key;

        await encryption.changeDevicePin("1111", "2222");
        expect(phone.pin).toBe("2222");
        expect((await sync()).status).toBe("success");
        expect(cloud.key).toBe(before);
        expect(await v2KeyFor("correct horse")).toBe("KA");
    });

    it("an existing user's PIN stays their password after they change the PIN", async () => {
        const phone = makeDevice("phone", "KA", "123456", [note("a")]);
        syncedBefore(phone);
        switchTo(phone);
        cloud.key = wrapWith("KA", await oldKek("123456"));
        // Changed before syncing since the update: the files are made from the old PIN first.
        await encryption.changeDevicePin("123456", "4321");
        expect((await sync()).status).toBe("success");
        expect(unwrapWith(cloud.key!, await oldKek("123456"))).toBe("KA");
        expect(await v2KeyFor("123456")).toBe("KA");
        expect(await v2KeyFor("4321")).toBeNull();
    });

    it("turning App Lock off takes the PIN off the key, keeping encryption", async () => {
        const phone = makeDevice("phone", "KA", "123456", [note("a")]);
        syncedBefore(phone);
        switchTo(phone);
        cloud.key = wrapWith("KA", await oldKek("123456"));
        expect((await sync()).status).toBe("success");
        await encryption.removeDevicePin("123456");
        expect(phone.pin).toBe("");
        expect(pin.isPinKeyEnabled()).toBe(false);
        expect(pin.isEncryptionEnabled()).toBe(true);
        expect((await sync()).status).toBe("success");
        expect(unwrapWith(cloud.key!, await oldKek("123456"))).toBe("KA");
    });
});

describe("turning encryption off", () => {
    it("removes the password file, and other devices are offered the choice", async () => {
        const phone = makeDevice("phone", "KA", "", [note("a")]);
        switchTo(phone);
        await sync();
        await encryption.enableEncryption("", "correct horse");
        await sync();
        const laptop = makeDevice("laptop", "KB", "", []);
        switchTo(laptop);
        const first = await sync();
        await sync({ forceResolution: "cloud", cloudPayload: first.status === "conflict" ? first.cloudPayload : "", providedPin: "correct horse" });
        expect((await sync()).status).toBe("success");

        switchTo(phone);
        await encryption.disableEncryption();
        expect((await sync()).status).toBe("success");
        expect(cloud.v2).toBeNull();
        expect(unwrapWith(cloud.key!, await noPasswordKek())).toBe("KA");

        switchTo(laptop);
        expect(await sync()).toMatchObject({ status: "conflict", reason: "encryption_disabled_elsewhere" });
        expect(ids(laptop.notes)).toEqual(["a"]);
    });

    it("keeps an existing user's PIN on the key", async () => {
        const phone = makeDevice("phone", "KA", "1234", [note("a")]);
        syncedBefore(phone);
        switchTo(phone);
        cloud.key = wrapWith("KA", await oldKek("1234"));
        await sync();
        await encryption.disableEncryption();
        expect(phone.pin).toBe("1234");
        expect(pin.isPinKeyEnabled()).toBe(true);
        expect((await sync()).status).toBe("success");
        expect(unwrapWith(cloud.key!, await noPasswordKek())).toBe("KA");
    });

    it("an App Lock device joins a copy an older version left unencrypted, and its own upload opens everywhere", async () => {
        const tablet = makeDevice("tablet", "KA", "", [note("a")]);
        switchTo(tablet);
        expect((await sync()).status).toBe("success");
        // As 6.4.6 writes it with encryption off.
        cloud.key = wrapWith("KA", await noPasswordKek());

        const phone = makeLockedDevice("phone", "KB", "1111", []);
        switchTo(phone);
        expect((await sync()).status).toBe("success");
        expect(phone.key).toBe("KA");
        expect(phone.pin).toBe("1111");
        expect(ids(phone.notes)).toEqual(["a"]);

        // Its own key file in an empty folder: the one older versions and new devices open.
        Object.assign(cloud, { key: null, v2: null, notes: null, notesKey: null, format: null });
        const other = makeLockedDevice("other", "KC", "2222", [note("c")]);
        switchTo(other);
        expect((await sync()).status).toBe("success");
        expect(unwrapWith(cloud.key!, await noPasswordKek())).toBe("KC");
    });

    it("an existing user's second device can turn it back on for all devices", async () => {
        const phone = makeDevice("phone", "KA", "1234", [note("a")]);
        const tablet = makeDevice("tablet", "KA", "1234", [note("b")]);
        syncedBefore(phone);
        syncedBefore(tablet);
        cloud.key = wrapWith("KA", await oldKek("1234"));
        switchTo(phone);
        expect((await sync()).status).toBe("success");
        switchTo(tablet);
        expect((await sync()).status).toBe("success");
        expect((await sync()).status).toBe("success");
        expect(await v2KeyFor("1234")).toBe("KA");

        switchTo(phone);
        await encryption.disableEncryption();
        expect((await sync()).status).toBe("success");

        switchTo(tablet);
        const offElsewhere = await sync();
        expect(offElsewhere).toMatchObject({ status: "conflict", reason: "encryption_disabled_elsewhere" });
        // As SyncDialog's "Turn back on for all devices".
        pin.setCloudKeyCache(offElsewhere.status === "conflict" ? offElsewhere.cloudPayload : "");
        pin.setCloudKeyPushPending(true);
        if (v2.getOwnV2File()) v2.setV2Push("upload");
        expect((await sync()).status).toBe("success");
        expect(unwrapWith(cloud.key!, await oldKek("1234"))).toBe("KA");
        expect(await v2KeyFor("1234")).toBe("KA");
        expect(ids(tablet.notes)).toEqual(["a", "b"]);
    });
});

describe("a password file from a later version", () => {
    it("is never overwritten", async () => {
        const phone = makeDevice("phone", "KA", "1234", [note("a")]);
        syncedBefore(phone);
        switchTo(phone);
        cloud.key = wrapWith("KA", await oldKek("1234"));
        const later = JSON.stringify({ v: 3, kdf: "something-new", key: "abc" });
        cloud.v2 = later;
        expect((await sync()).status).toBe("success");
        expect((await sync()).status).toBe("success");
        expect(cloud.v2).toBe(later);
    });
});

describe("an older version writing to the same folder", () => {
    it("isn't flagged for the file this device's previous version left", async () => {
        const phone = makeDevice("phone", "KA", "", [note("a")]);
        syncedBefore(phone);
        switchTo(phone);
        cloud.notes = { ...merge.emptySyncData(), notes: [note("a")] };
        cloud.format = 2;
        expect((await sync()).status).toBe("success");
        expect(syncData.hasRecentOldWriter()).toBe(false);
    });

    it("is flagged once it writes over a current file", async () => {
        const phone = makeDevice("phone", "KA", "", [note("a")]);
        switchTo(phone);
        expect((await sync()).status).toBe("success");
        expect((await sync()).status).toBe("success");
        expect(syncData.hasRecentOldWriter()).toBe(false);
        // 6.4.6 on the tablet writes the file, without formatVersion 3.
        cloud.format = 2;
        expect((await sync()).status).toBe("success");
        expect(syncData.hasRecentOldWriter()).toBe(true);
    });
});
