// Copyright (c) 2026. Licensed under AGPLv3.
import { t } from "@/i18n";
import {
  canDecryptCloudMasterKey,
  exportMasterKey,
  importMasterKey,
  wipeDatabaseButKeepKeys,
  verifyCloudMasterKeyMatch,
} from "@/lib/note-storage";
import { fixPinKeySetting, setEncryptionEnabled } from "@/lib/pin";
import {
  buildV2File,
  deriveOldCloudKek,
  markV2Migrated,
  normalizePassword,
  openV2File,
  serializeV2File,
  setOwnOldKeyFile,
  setOwnV2File,
  setSeenV2File,
  setTriedV2File,
  setV2Push,
  type V2KeyFile,
} from "@/lib/cloud-key-v2";
import { showError } from "@/utils/toast";
import { withImagesInPlaintext } from "@/lib/image-storage";

export type CloudKeyImportResult =
  /**
   * `wiped`: the local database was emptied and re-keyed to the cloud key.
   * `effectivePin`: this device's PIN key, unchanged ("" without one).
   */
  | { ok: true; effectivePin: string; wiped: boolean }
  | { ok: false; reason: "missing_pin" | "invalid_pin" };

export interface CloudKeyImportOptions {
  /** The encryption password's key file in the cloud, if there is one this version can read. */
  cloudV2?: V2KeyFile | null;
  /** Whether the cloud has a key file of that name at all (even one this version can't read). */
  cloudV2Exists?: boolean;
}

/** What opened the cloud key, and with which secret ("" for a copy with encryption off). */
interface Opened {
  payload: string;
  kek: string | undefined;
  secret: string;
  viaV2: boolean;
}

/**
 * Validate and apply cloud master key import for conflict resolution flows.
 * `localPin` is what this device's key is locked with ("" without a PIN key); it
 * stays that way. `providedSecret` is what was typed in the conflict dialog: the
 * encryption password, which for anyone who set up encryption before it had one
 * is the PIN they used then (on any device).
 *
 * The cloud key is opened with the old key file first: older versions keep it
 * current, while the password's key file may lag behind a change one of them
 * made. Afterwards encryption here follows the cloud copy's.
 */
export const resolveCloudKeyImport = async (
  forceResolution: "local" | "cloud" | "merge" | undefined,
  cloudPayload: string | undefined,
  localPin: string,
  providedSecret?: string,
  { cloudV2 = null, cloudV2Exists = false }: CloudKeyImportOptions = {}
): Promise<CloudKeyImportResult> => {
  if (!forceResolution || !cloudPayload || forceResolution === "local") {
    return { ok: true, effectivePin: localPin, wiped: false };
  }

  const typed = normalizePassword(providedSecret ?? "");
  // Nothing typed: this device's own PIN, which is the password for a device set up before the split.
  const secret = typed || localPin;
  const oldKek = async (s: string) => (s === "" && localPin === "" ? undefined : deriveOldCloudKek(s));

  let opened: Opened | null = null;
  if (await canDecryptCloudMasterKey(cloudPayload, "")) {
    opened = { payload: cloudPayload, kek: await oldKek(""), secret: "", viaV2: false };
  } else if (secret !== "") {
    const kek = await deriveOldCloudKek(secret);
    if (await canDecryptCloudMasterKey(cloudPayload, localPin, kek)) {
      opened = { payload: cloudPayload, kek, secret, viaV2: false };
    } else if (cloudV2) {
      const v2Kek = await openV2File(cloudV2, secret);
      if (v2Kek) opened = { payload: cloudV2.key, kek: v2Kek, secret, viaV2: true };
    }
  }

  if (opened === null) {
    if (!typed && !localPin) {
      showError(t("Enter your encryption password to restore your cloud notes."));
      return { ok: false, reason: "missing_pin" };
    }
    showError(t("That password didn't open your cloud notes."));
    return { ok: false, reason: "invalid_pin" };
  }

  let keysAlreadyMatch = false;
  try {
    keysAlreadyMatch = await verifyCloudMasterKeyMatch(opened.payload, localPin, opened.kek);
  } catch (error) {
    console.warn("Cloud master key match check failed; importing it instead", error);
  }

  // Same master key on both sides: a merge needs no re-key, so don't wipe (C1-20).
  // The normal union merge and write-back do the job, and local notes never leave
  // the database. "cloud" still wipes: write-back never deletes local-only notes,
  // so the wipe is what makes "replace local with cloud" replace.
  const wiped = !(forceResolution === "merge" && keysAlreadyMatch);
  if (wiped) {
    // cloud: replace local with cloud. merge: existing local notes are captured
    // in memory before this call and are merged and saved during sync write-back
    // (or put back by runCloudSync if the sync fails after this wipe).
    // Images stay on disk through the wipe, so they must move to the new key too.
    const { payload, kek } = opened;
    await withImagesInPlaintext(async () => {
      await wipeDatabaseButKeepKeys();
      await importMasterKey(payload, localPin, kek);
    });
  }

  // Encryption here follows the cloud copy. The dialog has said so ("this turns
  // encryption on here too"); the PIN key stays as it was.
  const encrypted = opened.secret !== "";
  fixPinKeySetting();
  setEncryptionEnabled(encrypted);
  if (!encrypted) {
    setOwnOldKeyFile(null);
    setOwnV2File(null);
    return { ok: true, effectivePin: localPin, wiped };
  }

  // The key files this device uploads from now on, for the password that opened the copy.
  markV2Migrated();
  try {
    const oldFile = opened.viaV2
      ? await exportMasterKey(localPin, await deriveOldCloudKek(opened.secret))
      : cloudPayload;
    setOwnOldKeyFile(oldFile);
  } catch (error) {
    console.error("Could not make the old key file for the password", error);
  }
  // Opened with the old file: the password's file may be for the same password and key.
  let v2IsOurs = opened.viaV2;
  if (!v2IsOurs && cloudV2) {
    try {
      const v2Kek = await openV2File(cloudV2, opened.secret);
      v2IsOurs = v2Kek !== null && (await verifyCloudMasterKeyMatch(cloudV2.key, localPin, v2Kek));
    } catch (error) {
      console.warn("Could not check the cloud's encryption password file", error);
    }
  }
  if (v2IsOurs && cloudV2) {
    const file = serializeV2File(cloudV2);
    setOwnV2File(file);
    setSeenV2File(file);
    setV2Push(null);
    setTriedV2File(null);
  } else if (!cloudV2Exists) {
    // A copy only older versions have touched: the secret that opened it (their
    // PIN) becomes the encryption password, as for every existing user.
    try {
      setOwnV2File(await buildV2File(localPin, opened.secret));
      setV2Push("upload");
    } catch (error) {
      // Not needed for this sync. Without a file to upload, this device leaves the
      // cloud's alone until the password is set again.
      console.error("Could not make the encryption password's key file", error);
      setOwnV2File(null);
    }
  } else {
    // The cloud's file is under a password this device doesn't know: leave it.
    setOwnV2File(null);
  }
  return { ok: true, effectivePin: localPin, wiped };
};
