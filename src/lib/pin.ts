// Copyright (c) 2026. Licensed under AGPLv3.
//
// PIN state. The PIN itself is never persisted.
//
// - Encryption PIN: whether one is set is a flag. Whether a given PIN is right is
//   decided by unwrapping the master key with it (verifyEncryptionPin in
//   note-storage.ts), never by comparing against a stored copy.
// - App Lock PIN (encryption off): only a salted PBKDF2 verifier is kept. It gates
//   the UI and nothing else. The notes aren't protected by it, so a verifier that
//   is brute-forceable offline gives away nothing that isn't already readable.
//   "Forgot PIN?" therefore deletes this device's notes, as it does with
//   encryption on; otherwise anyone holding the device could remove it (C2-32).
// - Session PIN: kept in memory after the user types it (unlock, enable, change),
//   so cloud sync can wrap and check the cloud key without asking again.
//
// Up to 5.0.5 the raw PIN sat in localStorage under "app-passcode" and
// "app-lock-passcode". migrateLegacyPins() converts and removes those.
//
// The one exception is biometric unlock, which keeps the encryption PIN in the
// plugin's Keystore/Keychain credential. Anything that turns biometrics off goes
// through disableBiometrics(), so that copy goes too (C2-34).

import { t } from "@/i18n";
import { Biometrics } from "@/lib/biometrics";
import { normalizeCloudMasterKeyPayload } from "@/lib/cloud-master-key";

export const ENCRYPTION_ENABLED_KEY = "app-encryption-enabled";
export const APP_LOCK_ENABLED_KEY = "app-lock-enabled";
export const BIOMETRICS_ENABLED_KEY = "app-biometrics-enabled";
export const PIN_KEY_ENABLED_KEY = "app-pin-key";
const APP_LOCK_VERIFIER_KEY = "app-lock-verifier";
const LEGACY_ENCRYPTION_PIN_KEY = "app-passcode";
const LEGACY_APP_LOCK_PIN_KEY = "app-lock-passcode";

// ── Encryption and the PIN key ─────────────────────────────────────
//
// Two settings that were one before the encryption password
// (docs/plans/encryption-password.md):
//
// - Encryption: the cloud copy is end-to-end encrypted, its key locked with the
//   encryption password. Images on this device are encrypted too.
// - PIN key: this device's master key is locked with its App Lock PIN, so the
//   PIN unlocks the notes database (phones and desktop; on web only for vaults
//   set up before the split).
//
// Before the split, encryption always meant both, so a device that has never
// written the PIN key setting follows the encryption flag.

export const isEncryptionEnabled = (): boolean =>
    localStorage.getItem(ENCRYPTION_ENABLED_KEY) === "true";

/** Whether this device's key is locked with its PIN, so the PIN is needed to read or export it. */
export const isPinKeyEnabled = (): boolean => {
    const value = localStorage.getItem(PIN_KEY_ENABLED_KEY);
    return value === null ? isEncryptionEnabled() : value === "true";
};

export const setPinKeyEnabled = (enabled: boolean): void => {
    localStorage.setItem(PIN_KEY_ENABLED_KEY, String(enabled));
    window.dispatchEvent(new Event(ENCRYPTION_CHANGED_EVENT));
};

/**
 * Writes down what isPinKeyEnabled() says now, so it no longer follows the
 * encryption flag. Call before changing that flag.
 */
export const fixPinKeySetting = (): void => setPinKeyEnabled(isPinKeyEnabled());

/** Fired on window whenever the flag changes, e.g. from a sync conflict choice. */
export const ENCRYPTION_CHANGED_EVENT = "open-keep-encryption-changed";

export const setEncryptionEnabled = (enabled: boolean): void => {
    if (enabled) localStorage.setItem(ENCRYPTION_ENABLED_KEY, "true");
    else localStorage.removeItem(ENCRYPTION_ENABLED_KEY);
    window.dispatchEvent(new Event(ENCRYPTION_CHANGED_EVENT));
};

export const isAppLockEnabled = (): boolean =>
    localStorage.getItem(APP_LOCK_ENABLED_KEY) === "true";

/** Fired on window whenever App Lock is turned on or off (App.tsx keeps FLAG_SECURE in step). */
export const APP_LOCK_CHANGED_EVENT = "open-keep-app-lock-changed";

export const setAppLockEnabled = (enabled: boolean): void => {
    if (enabled) localStorage.setItem(APP_LOCK_ENABLED_KEY, "true");
    else localStorage.removeItem(APP_LOCK_ENABLED_KEY);
    window.dispatchEvent(new Event(APP_LOCK_CHANGED_EVENT));
};

// ── Session PIN (memory only) ──────────────────────────────────────

let sessionPin: string | null = null;

/** The PIN this device's key is locked with (see isPinKeyEnabled), typed this session; null if it hasn't been. */
export const getSessionPin = (): string | null => sessionPin;
export const setSessionPin = (pin: string | null): void => {
    sessionPin = pin;
};

// ── PIN rules (shared by every dialog that sets a PIN) ────────────

/**
 * Returns a translated error message, or null if the new PIN is acceptable.
 * Given `currentPin` (a PIN change), the messages say "New PIN".
 *
 * A new PIN is exactly 4 digits: it only opens the app, and the encryption
 * password protects the cloud copy. PINs set before that (4-6 digits) keep
 * working until they're changed.
 */
export const validateNewPin = (
    newPin: string,
    confirmPin: string,
    options: { currentPin?: string } = {}
): string | null => {
    const changing = options.currentPin !== undefined;
    if (newPin.length !== 4) {
        return changing ? t("New PIN must be 4 digits long") : t("PIN must be 4 digits long");
    }
    if (!/^\d+$/.test(newPin)) {
        return changing ? t("New PIN must contain only numbers") : t("PIN must contain only numbers");
    }
    if (newPin !== confirmPin) return changing ? t("New PINs do not match") : t("PINs do not match");
    if (changing && newPin === options.currentPin) {
        return t("New PIN must be different from current PIN");
    }
    return null;
};

// ── App Lock verifier (encryption off) ────────────────────────────

const VERIFIER_ITERATIONS = 150_000;

type AppLockVerifier = { v: 1; salt: string; hash: string; iterations: number };

const toBase64 = (bytes: Uint8Array): string => btoa(String.fromCharCode(...bytes));
const fromBase64 = (b64: string): Uint8Array => Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));

const derive = async (pin: string, salt: Uint8Array, iterations: number): Promise<Uint8Array> => {
    const material = await crypto.subtle.importKey("raw", new TextEncoder().encode(pin), "PBKDF2", false, ["deriveBits"]);
    const bits = await crypto.subtle.deriveBits({ name: "PBKDF2", hash: "SHA-256", salt, iterations }, material, 256);
    return new Uint8Array(bits);
};

const readVerifier = (): AppLockVerifier | null => {
    try {
        const parsed = JSON.parse(localStorage.getItem(APP_LOCK_VERIFIER_KEY) ?? "null");
        return parsed && parsed.v === 1 ? parsed : null;
    } catch {
        return null;
    }
};

export const hasAppLockPin = (): boolean => readVerifier() !== null;

export const setAppLockPin = async (pin: string): Promise<void> => {
    const salt = crypto.getRandomValues(new Uint8Array(16));
    const hash = await derive(pin, salt, VERIFIER_ITERATIONS);
    const verifier: AppLockVerifier = { v: 1, salt: toBase64(salt), hash: toBase64(hash), iterations: VERIFIER_ITERATIONS };
    localStorage.setItem(APP_LOCK_VERIFIER_KEY, JSON.stringify(verifier));
};

export const verifyAppLockPin = async (pin: string): Promise<boolean> => {
    const verifier = readVerifier();
    if (!verifier) return false;
    const actual = await derive(pin, fromBase64(verifier.salt), verifier.iterations);
    const expected = fromBase64(verifier.hash);
    if (actual.length !== expected.length) return false;
    let diff = 0;
    for (let i = 0; i < actual.length; i++) diff |= actual[i] ^ expected[i];
    return diff === 0;
};

export const clearAppLockPin = (): void => {
    localStorage.removeItem(APP_LOCK_VERIFIER_KEY);
};

// ── Cloud key cache ────────────────────────────────────────────────
//
// The old cloud key file (encrypted_master_key.json) last proven to wrap this
// device's master key: under the encryption password, or under the empty one with
// encryption off. Before the split that was the PIN, and for existing users the
// password still is their old PIN. It is the same public blob that sits in the
// cloud, so caching it adds no exposure. Sync uses it to recognise an unchanged
// cloud key without needing anything typed.
//
// "Push pending" means this device changed how the key is wrapped (encryption on
// or off, a new password) and the cloud copy still needs re-uploading. It is only
// honoured while the cloud copy equals the cache, i.e. nobody else changed it.

const CLOUD_KEY_CACHE_KEY = "cloud-key-verified-payload";
const CLOUD_KEY_PUSH_PENDING_KEY = "cloud-key-push-pending";

// Normalized on reading too: Android versions up to 6.4.3 stored it with line breaks.
export const getCloudKeyCache = (): string | null =>
    normalizeCloudMasterKeyPayload(localStorage.getItem(CLOUD_KEY_CACHE_KEY));
export const setCloudKeyCache = (payload: string | null): void => {
    if (payload) localStorage.setItem(CLOUD_KEY_CACHE_KEY, payload);
    else localStorage.removeItem(CLOUD_KEY_CACHE_KEY);
};

// The PIN the cloud copy was wrapped under before the local change, for when
// there is no cache to compare against yet (e.g. PIN changed before the first
// sync since updating). An empty PIN is public, so that case is persisted; a
// real PIN is kept in memory only, and is simply unknown after a restart.
let pushFromPin: string | null = null;

/**
 * Goes up with every re-wrap. A sync compares it before and after, so one that was
 * already running when the PIN changed doesn't mark the new wrap as uploaded.
 */
let pushRevision = 0;
export const getCloudKeyPushRevision = (): number => pushRevision;

export const isCloudKeyPushPending = (): boolean => localStorage.getItem(CLOUD_KEY_PUSH_PENDING_KEY) !== null;
export const getCloudKeyPushFromPin = (): string | null =>
    localStorage.getItem(CLOUD_KEY_PUSH_PENDING_KEY) === "from-empty" ? "" : pushFromPin;

/** `fromPin`: the PIN the key was wrapped under before this change. */
export const setCloudKeyPushPending = (pending: boolean, fromPin?: string): void => {
    if (pending) pushRevision++;
    // Two changes before a sync: the cloud copy still has the wrap from before the first.
    if (pending && isCloudKeyPushPending()) return;
    pushFromPin = pending ? (fromPin ?? null) : null;
    if (!pending) localStorage.removeItem(CLOUD_KEY_PUSH_PENDING_KEY);
    else localStorage.setItem(CLOUD_KEY_PUSH_PENDING_KEY, fromPin === "" ? "from-empty" : "true");
};

// ── Reset & migration ─────────────────────────────────────────────

/** Forget every PIN-related setting on this device (for "Reset & Delete All"). */
/**
 * Turns biometric unlock off and deletes the PIN it kept (C2-34). Leaving the
 * credential behind kept an old PIN that can still unwrap the earlier cloud key
 * revisions providers keep as file history.
 */
export const disableBiometrics = async (): Promise<void> => {
    localStorage.removeItem(BIOMETRICS_ENABLED_KEY);
    await deleteBiometricCredential();
};

/**
 * Deletes the stored PIN but leaves biometric unlock on. For App Lock without
 * encryption, which unlocks on the biometric check alone and never reads it.
 */
export const deleteBiometricCredential = async (): Promise<void> => {
    try {
        await Biometrics.deleteCredentials({ server: "open-keep" });
    } catch {
        // No credentials stored, or no biometrics on this platform.
    }
};

export const clearAllPinState = (): void => {
    [
        ENCRYPTION_ENABLED_KEY,
        PIN_KEY_ENABLED_KEY,
        APP_LOCK_ENABLED_KEY,
        BIOMETRICS_ENABLED_KEY,
        APP_LOCK_VERIFIER_KEY,
        CLOUD_KEY_CACHE_KEY,
        CLOUD_KEY_PUSH_PENDING_KEY,
        LEGACY_ENCRYPTION_PIN_KEY,
        LEGACY_APP_LOCK_PIN_KEY,
    ].forEach((key) => localStorage.removeItem(key));
    sessionPin = null;
    // The native call is sent now; a reload straight after doesn't cancel it.
    void disableBiometrics();
    window.dispatchEvent(new Event(APP_LOCK_CHANGED_EVENT));
};

/**
 * One-time conversion from the cleartext PIN keys. Runs before anything reads PIN
 * state. Returns the legacy encryption PIN, if there was one, so the caller can
 * finish the native half (see upgradeLegacyNativeKey), and seeds the session
 * PIN with it so this launch keeps syncing without a prompt.
 */
export const migrateLegacyPins = async (): Promise<{ legacyEncryptionPin: string | null }> => {
    const encryptionPin = localStorage.getItem(LEGACY_ENCRYPTION_PIN_KEY);
    const appLockPin = localStorage.getItem(LEGACY_APP_LOCK_PIN_KEY);

    if (encryptionPin) {
        setEncryptionEnabled(true);
        setSessionPin(encryptionPin);
    } else if (appLockPin && !hasAppLockPin()) {
        await setAppLockPin(appLockPin);
    }
    // Only once the replacement is in place.
    localStorage.removeItem(LEGACY_ENCRYPTION_PIN_KEY);
    localStorage.removeItem(LEGACY_APP_LOCK_PIN_KEY);

    // A launch lock with no PIN behind it can never be opened. That shouldn't
    // happen, but an interrupted flow could leave it, so repair rather than brick.
    if (isAppLockEnabled() && !isPinKeyEnabled() && !hasAppLockPin()) {
        setAppLockEnabled(false);
        localStorage.removeItem(BIOMETRICS_ENABLED_KEY);
    }

    return { legacyEncryptionPin: encryptionPin };
};
