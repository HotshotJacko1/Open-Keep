// Copyright (c) 2026. Licensed under AGPLv3.
import { describe, it, expect, vi, beforeAll, beforeEach } from "vitest";

// The encryption password's key file: Argon2id, the file format, and the web
// side of wrapping the master key with a given key (web-crypto.ts).

class MemoryStorage {
    private map = new Map<string, string>();
    getItem(key: string) { return this.map.get(key) ?? null; }
    setItem(key: string, value: string) { this.map.set(key, String(value)); }
    removeItem(key: string) { this.map.delete(key); }
    clear() { this.map.clear(); }
}
vi.stubGlobal("localStorage", new MemoryStorage());
vi.stubGlobal("window", Object.assign(new EventTarget(), { btoa, atob }));

let v2: typeof import("@/lib/cloud-key-v2");
let web: typeof import("@/lib/web-crypto");

beforeAll(async () => {
    v2 = await import("@/lib/cloud-key-v2");
    web = await import("@/lib/web-crypto");
});

beforeEach(() => localStorage.clear());

// Shared with src-tauri/src/storage/keys.rs: master key 0..31 wrapped with key
// 100..131 and IV 200..211. Every platform must open the same blob.
const VECTOR_KEK = "ZGVmZ2hpamtsbW5vcHFyc3R1dnd4eXp7fH1+f4CBgoM=";
const VECTOR_BLOB = "yMnKy8zNzs/Q0dLTbEOYhltTY3WtsFytCfMsZZBZNrG9pniPnwHjCXBftNBGNwWoCP7CSG+wLlzqB9iM";

const validFile = {
    v: 2, kdf: "argon2id", m: 47104, t: 1, p: 1,
    salt: "MDEyMzQ1Njc4OWFiY2RlZg==",
    key: VECTOR_BLOB,
};

describe("Argon2id", () => {
    it("gives the same key as Node's own Argon2id", async () => {
        // node: crypto.argon2Sync("argon2id", { message: "correct horse",
        //   nonce: "0123456789abcdef", parallelism: 1, tagLength: 32, memory: 47104, passes: 1 })
        expect(await v2.deriveV2Kek("correct horse", validFile)).toBe("mHib0oJhulgRRhujGCSbatBZgMc8EMY5ncGz/E3yQTg=");
    });

    it("ignores spaces at either end, and how an accented letter was typed", async () => {
        const plain = await v2.deriveV2Kek("café au lait", validFile);
        expect(await v2.deriveV2Kek("  café au lait ", validFile)).toBe(plain);
        expect(await v2.deriveV2Kek("café au lait", validFile)).toBe(plain);
        expect(await v2.deriveV2Kek("cafe au lait", validFile)).not.toBe(plain);
    });
});

describe("the key file", () => {
    it("reads a valid file and writes it back the same", () => {
        const text = JSON.stringify(validFile);
        const file = v2.parseV2File(text);
        expect(file).toEqual(validFile);
        expect(v2.parseV2File(v2.serializeV2File(file!))).toEqual(validFile);
    });

    it("reads the same file however its JSON is laid out", () => {
        const spaced = JSON.stringify({ ...validFile, extra: 1 }, null, 4);
        expect(v2.serializeV2File(v2.parseV2File(spaced)!)).toBe(v2.serializeV2File(validFile as never));
    });

    it.each([
        ["a later version", { ...validFile, v: 3 }],
        ["another KDF", { ...validFile, kdf: "scrypt" }],
        ["too much memory for a phone", { ...validFile, m: 1_048_576 }],
        ["too little memory", { ...validFile, m: 1024 }],
        ["a short salt", { ...validFile, salt: "c2hvcnQ=" }],
        ["no key", { ...validFile, key: "" }],
        ["a key that isn't base64", { ...validFile, key: "not base64!" }],
    ])("refuses %s", (_name, file) => {
        expect(v2.parseV2File(JSON.stringify(file))).toBeNull();
    });

    it("refuses text that isn't JSON", () => {
        expect(v2.parseV2File("eyJ2IjoyfQ")).toBeNull();
        expect(v2.parseV2File(null)).toBeNull();
    });
});

describe("password rules", () => {
    it("needs at least 8 characters, typed the same twice", () => {
        expect(v2.validateNewPassword("1234567", "1234567")).not.toBeNull();
        expect(v2.validateNewPassword("12345678", "12345679")).not.toBeNull();
        expect(v2.validateNewPassword("12345678", "12345678")).toBeNull();
        expect(v2.validateNewPassword(" 1234567 ", "1234567")).not.toBeNull();
        expect(v2.validateNewPassword("correct horse", "correct horse ")).toBeNull();
    });
});

describe("wrapping the master key with a given key (web)", () => {
    it("opens the blob every platform must open", async () => {
        expect(await web.canDecryptCloudMasterKeyWeb(VECTOR_BLOB, "", VECTOR_KEK)).toBe(true);
        const other = btoa(String.fromCharCode(...new Uint8Array(32).fill(7)));
        expect(await web.canDecryptCloudMasterKeyWeb(VECTOR_BLOB, "", other)).toBe(false);
        expect(await web.canDecryptCloudMasterKeyWeb(VECTOR_BLOB, "", "c2hvcnQ=")).toBe(false);
    });

    it("wraps this device's key with the given key instead of the PIN's", async () => {
        await web.initializeDatabaseWeb("1234");
        const withKek = await web.exportCloudMasterKeyWeb("1234", VECTOR_KEK);
        expect(await web.verifyCloudMasterKeyMatchWeb(withKek, "1234", VECTOR_KEK)).toBe(true);
        expect(await web.canDecryptCloudMasterKeyWeb(withKek, "1234")).toBe(false);

        const withPin = await web.exportCloudMasterKeyWeb("1234");
        expect(await web.canDecryptCloudMasterKeyWeb(withPin, "1234")).toBe(true);
        expect(await web.canDecryptCloudMasterKeyWeb(withPin, "1234", VECTOR_KEK)).toBe(false);
    });

    it("makes the old key file's key for a PIN in JS, as every platform does", async () => {
        await web.initializeDatabaseWeb("1234");
        const oldFile = await web.exportCloudMasterKeyWeb("1234");
        expect(await web.canDecryptCloudMasterKeyWeb(oldFile, "", await v2.deriveOldCloudKek("1234"))).toBe(true);
        expect(await web.canDecryptCloudMasterKeyWeb(oldFile, "", await v2.deriveOldCloudKek("4321"))).toBe(false);
    });

    it("makes the no-password file's key as every platform does (an empty PIN is the default secret)", async () => {
        // note-storage's getEffectivePin turns "" into this before every platform call,
        // and 6.4.6 did the same: the "no password" file is under this secret.
        expect(v2.NO_PIN_SECRET).toBe("OPENKEEP_DEFAULT_UNENCRYPTED_PIN");
        await web.initializeDatabaseWeb("OPENKEEP_DEFAULT_UNENCRYPTED_PIN");
        const noPasswordFile = await web.exportCloudMasterKeyWeb("OPENKEEP_DEFAULT_UNENCRYPTED_PIN");
        expect(await web.canDecryptCloudMasterKeyWeb(noPasswordFile, "", await v2.deriveOldCloudKek(""))).toBe(true);
    });

    it("imports a key under this device's own PIN, not the one that locked it", async () => {
        await web.initializeDatabaseWeb("123456");
        const fromOtherDevice = await web.exportCloudMasterKeyWeb("123456");
        const kek = await v2.deriveOldCloudKek("123456");

        web.clearWebCryptoKeys();
        await web.initializeDatabaseWeb("1111");
        await web.importCloudMasterKeyWeb(fromOtherDevice, "1111", kek);
        expect(await web.verifyCloudMasterKeyMatchWeb(fromOtherDevice, "1111", kek)).toBe(true);
        await expect(web.getMasterKeyForPinWeb("123456")).rejects.toThrow();
    });
});
