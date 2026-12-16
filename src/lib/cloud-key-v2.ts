// Copyright (c) 2026. Licensed under AGPLv3.
//
// The encryption password's key file, encrypted_master_key_v2.json
// (docs/plans/encryption-password.md). It sits next to the old
// encrypted_master_key.json and wraps the same master key, but with a key
// derived from the encryption password by Argon2id and a random salt, instead
// of PBKDF2 from the PIN and one fixed salt. Older versions never read it; this
// version keeps writing the old file exactly as before, so they carry on as they
// are.
//
// The wrapped key ("key") uses the same format as the old file on every platform:
// base64(12-byte IV || AES-256-GCM ciphertext+tag). Only the wrapping key differs,
// and it is derived here and handed to the native code (note-storage.ts `kek`).

import { argon2id } from "hash-wasm";
import { t } from "@/i18n";
import { normalizeCloudMasterKeyPayload } from "@/lib/cloud-master-key";
import { canDecryptCloudMasterKey, exportMasterKey, verifyCloudMasterKeyMatch } from "@/lib/note-storage";

export const V2_KEY_FILE_NAME = "encrypted_master_key_v2.json";
export const MIN_PASSWORD_LENGTH = 8;

/** OWASP's Argon2id minimum (46 MiB, 1 pass): about half a second on a mid-range phone. */
export const DEFAULT_V2_PARAMS = { m: 47104, t: 1, p: 1 } as const;

export interface V2KeyFile {
    v: 2;
    kdf: "argon2id";
    /** Memory in KiB, passes, lanes. */
    m: number;
    t: number;
    p: number;
    /** base64, 16 bytes or more. */
    salt: string;
    /** The wrapped master key. */
    key: string;
}

/** Spaces at either end are dropped, and accented letters compared in one form, everywhere. */
export const normalizePassword = (password: string): string => password.trim().normalize("NFC");

/** For a new or changed password: a translated message to show, or null when it will do. */
export const validateNewPassword = (password: string, confirm: string): string | null => {
    const value = normalizePassword(password);
    if ([...value].length < MIN_PASSWORD_LENGTH) return t("The encryption password must be at least 8 characters");
    if (value !== normalizePassword(confirm)) return t("The passwords don't match");
    return null;
};

const toBase64 = (bytes: Uint8Array): string => {
    let binary = "";
    for (let i = 0; i < bytes.length; i++) binary += String.fromCharCode(bytes[i]);
    return btoa(binary);
};

const fromBase64 = (value: string): Uint8Array | null => {
    try {
        const binary = atob(value.replace(/\s/g, ""));
        const bytes = new Uint8Array(binary.length);
        for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
        return bytes;
    } catch {
        return null;
    }
};

const isWholeNumber = (value: unknown, min: number, max: number): value is number =>
    typeof value === "number" && Number.isInteger(value) && value >= min && value <= max;

/**
 * The file's contents, or null for anything this version doesn't understand
 * (a later version's format, or damage). Such a file is never overwritten.
 * Memory is capped at 256 MiB so a hostile file can't exhaust a phone.
 */
export const parseV2File = (text: string | null | undefined): V2KeyFile | null => {
    if (!text) return null;
    let value: unknown;
    try {
        value = JSON.parse(text);
    } catch {
        return null;
    }
    if (!value || typeof value !== "object") return null;
    const file = value as Record<string, unknown>;
    if (file.v !== 2 || file.kdf !== "argon2id") return null;
    if (!isWholeNumber(file.m, 8192, 262144) || !isWholeNumber(file.t, 1, 10) || !isWholeNumber(file.p, 1, 4)) return null;
    if (typeof file.salt !== "string" || typeof file.key !== "string") return null;
    const salt = fromBase64(file.salt);
    if (!salt || salt.length < 16 || salt.length > 64) return null;
    const key = normalizeCloudMasterKeyPayload(file.key);
    if (!key || !fromBase64(key)) return null;
    return { v: 2, kdf: "argon2id", m: file.m, t: file.t, p: file.p, salt: file.salt, key };
};

export const serializeV2File = (file: V2KeyFile): string =>
    JSON.stringify({ v: 2, kdf: "argon2id", m: file.m, t: file.t, p: file.p, salt: file.salt, key: file.key });

/** The wrapping key for `password` with the file's salt and settings, as base64. */
export const deriveV2Kek = async (password: string, params: Pick<V2KeyFile, "m" | "t" | "p" | "salt">): Promise<string> => {
    const salt = fromBase64(params.salt);
    if (!salt) throw new Error("Invalid salt");
    const hash = await argon2id({
        password: normalizePassword(password),
        salt,
        parallelism: params.p,
        iterations: params.t,
        memorySize: params.m,
        hashLength: 32,
        outputType: "binary",
    });
    return toBase64(hash);
};

/**
 * The old key file's wrapping key for `pin`: PBKDF2-SHA256 with the fixed salt,
 * as every platform's deriveExportKEK makes it. Lets this device open a copy
 * wrapped under another device's PIN while keeping its own PIN.
 *
 * An empty PIN ("no password": encryption off) becomes NO_PIN_SECRET first, as
 * note-storage's getEffectivePin does before every platform call, so the
 * "no password" file this makes is the one every version opens.
 */
export const NO_PIN_SECRET = "OPENKEEP_DEFAULT_UNENCRYPTED_PIN";
export const deriveOldCloudKek = async (pin: string): Promise<string> => {
    const secret = pin === "" ? NO_PIN_SECRET : pin;
    const material = await crypto.subtle.importKey("raw", new TextEncoder().encode(secret), { name: "PBKDF2" }, false, ["deriveBits"]);
    const bits = await crypto.subtle.deriveBits(
        { name: "PBKDF2", salt: new TextEncoder().encode("OpenKeepCloudExp"), iterations: 10000, hash: "SHA-256" },
        material,
        256
    );
    return toBase64(new Uint8Array(bits));
};

/**
 * A new key file wrapping this device's master key under `password`, with a new
 * salt. `pin` is this device's own PIN, which unlocks its copy of the key.
 */
export const buildV2File = async (pin: string, password: string): Promise<string> => {
    const salt = new Uint8Array(16);
    crypto.getRandomValues(salt);
    const params = { ...DEFAULT_V2_PARAMS, salt: toBase64(salt) };
    const kek = await deriveV2Kek(password, params);
    const key = await exportMasterKey(pin, kek);
    // Proves the wrap before it goes anywhere: a platform that ignored the key
    // would otherwise upload a file the password can't open.
    if (!(await verifyCloudMasterKeyMatch(key, pin, kek))) throw new Error("The new key file could not be checked");
    return serializeV2File({ v: 2, kdf: "argon2id", ...params, key });
};

/**
 * The old key file (encrypted_master_key.json) for `password`: this device's
 * master key under the PBKDF2 key older versions derive from a PIN. Older
 * versions open it by typing the password as "the PIN from your other device".
 */
export const buildOldKeyFile = async (pin: string, password: string): Promise<string> => {
    const kek = await deriveOldCloudKek(normalizePassword(password));
    const key = await exportMasterKey(pin, kek);
    if (!(await verifyCloudMasterKeyMatch(key, pin, kek))) throw new Error("The new key file could not be checked");
    return key;
};

/** Both key files for a new password. Neither is stored or uploaded here. */
export const buildKeyFiles = async (pin: string, password: string): Promise<{ old: string; v2: string }> => ({
    old: await buildOldKeyFile(pin, password),
    v2: await buildV2File(pin, password),
});

/** The wrapping key if `password` opens the file, otherwise null. */
export const openV2File = async (file: V2KeyFile, password: string): Promise<string | null> => {
    const kek = await deriveV2Kek(password, file);
    return (await canDecryptCloudMasterKey(file.key, "", kek)) ? kek : null;
};

/** True if `password` opens the file and it holds this device's master key. */
export const isOwnV2File = async (file: V2KeyFile, password: string, pin: string): Promise<boolean> => {
    const kek = await deriveV2Kek(password, file);
    return await verifyCloudMasterKeyMatch(file.key, pin, kek);
};

// ── What this device knows about the key file ─────────────────────
//
// Like the old key cache (pin.ts), these hold only the public file, never the
// password or its key.
//
// - own: a key file known to wrap this device's master key under the account's
//   encryption password (made here, or opened here with the password).
// - seen: the key file in the cloud at the last successful sync, to tell
//   whether another device has changed it since.
// - push: "upload" when `own` changed here (password set or changed) and should
//   replace the cloud's copy; "delete" when encryption was turned off here.
//   Either is honoured only while the cloud copy is still `seen`.
// - migrated: this device has had a key file. Until then, an existing user's
//   PIN becomes the password the first time one is written; afterwards a
//   missing file is not recreated from the PIN, which may no longer be it.
// - own old: the old key file this device uploads while encryption is on (its
//   key under the password). With encryption off the old file is made at sync
//   time, as it needs no password.

const OWN_KEY = "cloud-key-v2-own";
const SEEN_KEY = "cloud-key-v2-seen";
const PUSH_KEY = "cloud-key-v2-push";
const MIGRATED_KEY = "cloud-key-v2-migrated";
const TRIED_KEY = "cloud-key-v2-tried";
const OWN_OLD_KEY = "cloud-key-own-old";

export const getOwnV2File = (): string | null => localStorage.getItem(OWN_KEY);
export const getSeenV2File = (): string | null => localStorage.getItem(SEEN_KEY);
export const getV2Push = (): "upload" | "delete" | null => {
    const value = localStorage.getItem(PUSH_KEY);
    return value === "upload" || value === "delete" ? value : null;
};
export const isV2Migrated = (): boolean => localStorage.getItem(MIGRATED_KEY) === "true";
/** This device's password is settled: its PIN is never taken for it again. */
export const markV2Migrated = (): void => localStorage.setItem(MIGRATED_KEY, "true");
export const getOwnOldKeyFile = (): string | null => localStorage.getItem(OWN_OLD_KEY);
export const setOwnOldKeyFile = (file: string | null): void => {
    if (file === null) localStorage.removeItem(OWN_OLD_KEY);
    else localStorage.setItem(OWN_OLD_KEY, file);
};

const setOrRemove = (key: string, value: string | null) => {
    if (value === null) localStorage.removeItem(key);
    else localStorage.setItem(key, value);
};

/** Goes up with every local change, so a sync that started before one doesn't mark it done. */
let v2Revision = 0;
export const getV2Revision = (): number => v2Revision;

export const setOwnV2File = (file: string | null): void => {
    setOrRemove(OWN_KEY, file);
    if (file) localStorage.setItem(MIGRATED_KEY, "true");
};
export const setSeenV2File = (file: string | null): void => setOrRemove(SEEN_KEY, file);
export const setV2Push = (push: "upload" | "delete" | null): void => {
    if (push) v2Revision++;
    setOrRemove(PUSH_KEY, push);
};

/** The cloud file this device last tried its PIN on, so it tries each one once. */
export const getTriedV2File = (): string | null => localStorage.getItem(TRIED_KEY);
export const setTriedV2File = (file: string | null): void => setOrRemove(TRIED_KEY, file);

/** A new password chosen here (encryption turned on, or the password changed). */
export const setNewOwnV2File = (file: string): void => {
    setOwnV2File(file);
    setV2Push("upload");
};

/**
 * Whether `password` is this device's encryption password, checked against the
 * key files it holds. null when it holds none to check against.
 */
export const checkEncryptionPassword = async (password: string): Promise<boolean | null> => {
    const own = parseV2File(getOwnV2File());
    if (own) return (await openV2File(own, password)) !== null;
    const old = getOwnOldKeyFile();
    if (old) return await canDecryptCloudMasterKey(old, "", await deriveOldCloudKek(normalizePassword(password)));
    return null;
};

export const clearV2State = (): void => {
    [OWN_KEY, SEEN_KEY, PUSH_KEY, MIGRATED_KEY, TRIED_KEY, OWN_OLD_KEY].forEach((key) => localStorage.removeItem(key));
};
