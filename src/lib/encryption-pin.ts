// Copyright (c) 2026. Licensed under AGPLv3.
//
// Encryption (the cloud copy, locked with the encryption password) and the
// device PIN (App Lock's PIN, which on phones and desktop also locks this
// device's key). See docs/plans/encryption-password.md.
//
// Ordering is what makes the PIN changes safe to interrupt (C2-02). There is no
// stored PIN to fall out of step with the key, only the "PIN key" flag, and each
// flow orders its writes so that a crash can only ever leave "flag on, key
// wrapped under the empty PIN". The unlock path in App.tsx recovers from that
// state (it retries with the empty PIN and clears the flag). The reverse, "flag
// off, key under a real PIN", would lock a user out for good, so it is never
// allowed to arise.

import { Biometrics } from "@/lib/biometrics";
import { requestCloudSync } from "@/lib/cloud-sync-state";
import { changeEncryptionKey, verifyEncryptionPin } from "@/lib/note-storage";
import { syncImageEncryption } from "@/lib/image-storage";
import { hasNativeStorage } from "@/lib/platform";
import {
    buildKeyFiles,
    isV2Migrated,
    markV2Migrated,
    setNewOwnV2File,
    setOwnOldKeyFile,
    setOwnV2File,
    setV2Push,
} from "@/lib/cloud-key-v2";
import {
    BIOMETRICS_ENABLED_KEY,
    clearAppLockPin,
    fixPinKeySetting,
    getSessionPin,
    isAppLockEnabled,
    isEncryptionEnabled,
    isPinKeyEnabled,
    setAppLockPin,
    setCloudKeyPushPending,
    setEncryptionEnabled,
    setPinKeyEnabled,
    setSessionPin,
} from "@/lib/pin";

export { verifyEncryptionPin };

/** Keeps the PIN held for biometric unlock (Keystore/Keychain-backed) current. */
const updateBiometricPin = async (pin: string): Promise<void> => {
    if (localStorage.getItem(BIOMETRICS_ENABLED_KEY) !== "true") return;
    try {
        await Biometrics.setCredentials({ username: "app-pin", password: pin, server: "open-keep" });
    } catch (e) {
        // Not fatal: biometric unlock then reports a PIN mismatch and asks for it.
        console.error("Failed to update biometrics credentials", e);
    }
};

/**
 * Turns encryption on with `password`. `pin` is what this device's key is locked
 * with ("" without a PIN key); it isn't changed. Both key files are made first,
 * so a failure there changes nothing; the next sync uploads them and encrypts
 * the cloud copy.
 */
export const enableEncryption = async (pin: string, password: string): Promise<void> => {
    const files = await buildKeyFiles(pin, password);
    // The PIN key no longer follows the encryption flag from here on.
    fixPinKeySetting();
    setEncryptionEnabled(true);
    setOwnOldKeyFile(files.old);
    // The cloud's key file is the empty-password wrap of the same key: replace it.
    setCloudKeyPushPending(true, "");
    setNewOwnV2File(files.v2);
    // The notes already in the cloud stay readable until a sync replaces them.
    requestCloudSync();
    // Not awaited: images read correctly in either form meanwhile.
    syncImageEncryption().catch((e) => console.error("Could not encrypt stored images", e));
};

/**
 * A new encryption password. Other devices keep syncing (the key is the same);
 * a new device, or an older app version asking again, needs the new one.
 */
export const changeEncryptionPassword = async (pin: string, password: string): Promise<void> => {
    const files = await buildKeyFiles(pin, password);
    setOwnOldKeyFile(files.old);
    setCloudKeyPushPending(true);
    setNewOwnV2File(files.v2);
    requestCloudSync();
};

/**
 * Turns encryption off: the next sync uploads the cloud copy unencrypted. App Lock is left as it is.
 * Doesn't ask for a sync: SyncDialog starts its own, and two at once would collide.
 * Settings' dialog asks for one itself.
 */
export const disableEncryption = async (): Promise<void> => {
    // A browser vault set up before the split has its key under the PIN, which
    // only made sense with encryption on: there it asks for the PIN at every
    // launch. Take the PIN off the key (known: the browser always asks for it),
    // keeping App Lock on with the same PIN if it was on. Key first, then the flag.
    const pin = getSessionPin();
    if (!hasNativeStorage() && isPinKeyEnabled() && pin) {
        await changeEncryptionKey(pin, "");
        if (isAppLockEnabled()) await setAppLockPin(pin);
        setPinKeyEnabled(false);
        setSessionPin(null);
    }
    fixPinKeySetting();
    setEncryptionEnabled(false);
    // The cloud's key file is our password wrap: replace it with the empty one.
    setCloudKeyPushPending(true);
    setOwnOldKeyFile(null);
    // The cloud copy is about to be unencrypted, so the password no longer protects anything.
    setOwnV2File(null);
    setV2Push("delete");
    // Not awaited: images read correctly in either form meanwhile.
    syncImageEncryption().catch((e) => console.error("Could not decrypt stored images", e));
};

/**
 * Locks this device's key with a new App Lock PIN (phones and desktop). Before,
 * the key had no PIN. Doesn't touch the cloud copy or the encryption password.
 */
export const setDevicePin = async (newPin: string): Promise<void> => {
    // Flag first: see the ordering note at the top.
    setPinKeyEnabled(true);
    try {
        await changeEncryptionKey("", newPin);
    } catch (e) {
        setPinKeyEnabled(false);
        throw e;
    }
    setSessionPin(newPin);
    clearAppLockPin(); // the key's PIN is the lock PIN from now on
    await updateBiometricPin(newPin);
};

/**
 * Caller has already verified `currentPin`. The re-key is one native write, so it
 * is atomic. The cloud copy is left alone: it's locked with the encryption
 * password, not the PIN.
 */
export const changeDevicePin = async (currentPin: string, newPin: string): Promise<void> => {
    await keepLegacyPassword(currentPin);
    await changeEncryptionKey(currentPin, newPin);
    setSessionPin(newPin);
    await updateBiometricPin(newPin);
};

/**
 * Takes the PIN off this device's key (App Lock turned off on a phone or the
 * desktop app). Caller has already verified `pin`. Key first, then the flag:
 * see the ordering note at the top.
 */
export const removeDevicePin = async (pin: string): Promise<void> => {
    await keepLegacyPassword(pin);
    await changeEncryptionKey(pin, "");
    setPinKeyEnabled(false);
    setSessionPin(null);
};

/**
 * Set up before the split, the encryption password is still the PIN. Writes the
 * key files for it before the PIN changes: afterwards the old one can't unlock
 * the key to make them.
 */
const keepLegacyPassword = async (pin: string): Promise<void> => {
    if (!isEncryptionEnabled() || isV2Migrated()) return;
    const files = await buildKeyFiles(pin, pin);
    setOwnOldKeyFile(files.old);
    setOwnV2File(files.v2);
    markV2Migrated();
};

/**
 * Pre-V2 native installs derive the DB key from the PIN directly, and the
 * native exportMasterKey then accepts any PIN, which would defeat
 * verifyEncryptionPin. Re-keying to the same PIN upgrades them to a wrapped key.
 * Detected by probing with a PIN nobody can type: only a pre-V2 install accepts it.
 */
export const upgradeLegacyNativeKey = async (pin: string): Promise<void> => {
    const acceptsAnyPin = await verifyEncryptionPin("\u0000probe");
    if (!acceptsAnyPin) return;
    await changeEncryptionKey(pin, pin);
};
