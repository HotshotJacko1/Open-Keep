// Copyright (c) 2026. Licensed under AGPLv3.

import { t } from "@/i18n";
import { readCustomTags } from "@/lib/custom-tags";
import {
    loadNotes,
    saveNote,
    deleteNote,
    exportMasterKey,
    importMasterKey,
    verifyCloudMasterKeyMatch,
    canDecryptCloudMasterKey,
    wipeDatabaseButKeepKeys,
    verifyEncryptionPin,
    SyncResult,
} from "@/lib/note-storage";
import { normalizeCloudMasterKeyPayload } from "@/lib/cloud-master-key";
import { resolveCloudKeyImport } from "@/lib/cloud-sync-resolver";
import {
    getCloudKeyCache,
    getCloudKeyPushFromPin,
    getCloudKeyPushRevision,
    getSessionPin,
    isCloudKeyPushPending,
    isEncryptionEnabled,
    isPinKeyEnabled,
    setCloudKeyCache,
    setCloudKeyPushPending,
    setSessionPin,
} from "@/lib/pin";
import { setCloudSyncState, CloudSyncProvider } from "@/lib/cloud-sync-state";
import {
    buildKeyFiles,
    buildV2File,
    deriveOldCloudKek,
    getOwnOldKeyFile,
    getOwnV2File,
    getSeenV2File,
    getTriedV2File,
    getV2Push,
    getV2Revision,
    isOwnV2File,
    isV2Migrated,
    normalizePassword,
    parseV2File,
    serializeV2File,
    setOwnOldKeyFile,
    setOwnV2File,
    setSeenV2File,
    setTriedV2File,
    setV2Push,
    type V2KeyFile,
} from "@/lib/cloud-key-v2";
import { showSuccess, showError } from "@/utils/toast";
import { deleteImage, withImagesInPlaintext } from "@/lib/image-storage";
import { mergeTagChanges, mergeTombstones, pruneTagChanges, readTagChanges, readTombstones, writeTagChanges, writeTombstones } from "@/lib/tombstones";
import { withLatestPosition } from "@/lib/note-order";
import { isSameNote, type SyncData, type SyncMergeResult, type SyncNotesOptions } from "@/lib/sync-merge";
import { noteCloudWriter } from "@/lib/sync-data";
import type { Note } from "@/types/note";

export type ForceResolution = "local" | "cloud" | "merge";

export interface CloudSyncRequest {
    forceResolution?: ForceResolution;
    cloudPayload?: string;
    providedPin?: string;
    silent?: boolean;
}

/**
 * What a cloud provider plugs into the shared sync pipeline. Everything
 * provider-specific — auth, transport, error classification and recovery —
 * lives here; the key-conflict and write-back logic is shared.
 */
export interface CloudSyncAdapter {
    provider: CloudSyncProvider;
    /** The provider's name, used in logs and toasts ("Dropbox", "Google Drive"). Not translated. */
    label: string;
    /** localStorage key holding the last successful sync time. */
    lastSyncedKey: string;
    /** These three are shown as they are: translate them (t) when building the adapter. */
    successMessage: string;
    failureMessage: string;
    /** Shown when the provider denies access to the files the app needs (missing scope/consent). */
    permissionMessage: string;

    /** Runs before anything else (init, token acquisition). Throw an auth error to abort. */
    prepare?: (silent: boolean) => Promise<void>;
    checkMasterKey: () => Promise<{ exists: boolean; payload: string | null }>;
    /** The encryption password's key file (cloud-key-v2.ts) as stored, or null when there is none. */
    checkMasterKeyV2: () => Promise<string | null>;
    syncNotes: (local: SyncData, options: SyncNotesOptions) => Promise<SyncMergeResult>;

    /**
     * Sorts a thrown error into the failure kinds every provider must handle:
     * "auth" (token expired/revoked, sign-in needed) or "permission" (the
     * account is signed in but hasn't granted the access the app needs).
     */
    classifyError: (error: unknown) => "auth" | "permission" | null;
    /** A specific message for an error that would otherwise show `failureMessage`; null to keep that. */
    describeError?: (error: unknown) => string | null;
    /**
     * Whether an error only means "not now" (a sync folder whose files are still
     * arriving, or that isn't there). Shown when the user asked for the sync, never logged as an error.
     */
    isPause?: (error: unknown) => boolean;
    /** Recovery for an auth failure; the default just asks the user to reconnect. */
    onAuthError?: (silent: boolean) => SyncResult;
    /** Called after a successful sync with the timestamp stored under lastSyncedKey. */
    onSynced: (syncedAt: string) => void;
}

const isLocalDatabaseError = (message: string): boolean =>
    message.includes("database") ||
    message.includes("Database not initialized") ||
    message.includes("INSTANCE") ||
    message.includes("sqlcipher");

const isDecryptError = (message: string): boolean =>
    message.includes("BAD_DECRYPT") ||
    message.includes("Decryption failed") ||
    message.includes("Cannot parse synced data");

/**
 * When this device's last successful sync with a provider *started*, in ms (C3-01 §4.4).
 * The start, not the end: a note created while a sync is in flight must not look
 * "unchanged since the last sync" next time. Only trusted while the provider's
 * last-synced display key exists, so every reset/disconnect path that clears that
 * key (LockScreen, ChangePinDialog, each hook's disconnect) invalidates this too.
 */
const syncStartedKey = (provider: CloudSyncProvider): string => `${provider}-last-sync-started-ms`;

const readLastSyncStartedAt = (adapter: CloudSyncAdapter): number | null => {
    if (!localStorage.getItem(adapter.lastSyncedKey)) return null;
    const value = Number(localStorage.getItem(syncStartedKey(adapter.provider)));
    return Number.isFinite(value) && value > 0 ? value : null;
};

/**
 * The cloud key a "Keep local" choice uploaded, kept until its notes have landed
 * too (C1-28). The key and the notes are two uploads, so a failure between them
 * leaves this device's key in the cloud next to notes under the old one, and the
 * next sync would ask the same question again. Instead it finishes the upload, but
 * only while the cloud key is still exactly this payload: if another device or
 * account has written since, that stands and the normal checks run. It's the same
 * public blob as the cloud key cache (see pin.ts), so keeping it exposes nothing.
 */
const keepLocalPendingKey = (provider: CloudSyncProvider): string => `${provider}-keep-local-pending`;

/** Forget an unfinished "Keep local" (disconnect, reset). No `provider`: all of them. */
export const clearKeepLocalPending = (provider?: CloudSyncProvider): void => {
    const providers: CloudSyncProvider[] = provider ? [provider] : ["google-drive", "onedrive", "dropbox", "webdav", "folder"];
    for (const p of providers) localStorage.removeItem(keepLocalPendingKey(p));
};

/**
 * Local notes a failed "merge" or "Use cloud" couldn't put back after its wipe (C1-20). Kept for
 * the rest of the session so the next sync attempt can save them before reading
 * local notes. An app kill still loses them; only a persisted snapshot would fix
 * that, and on web it would be plaintext (C1-21).
 */
let unrestoredNotes: Note[] | null = null;

/**
 * Puts `notes` back into the local database after a wipe, skipping any the user
 * has since saved a newer copy of. Returns false if the database won't take them.
 */
const restoreLocalNotes = async (notes: Note[], logTag: string): Promise<boolean> => {
    try {
        const current = new Map((await loadNotes()).map((n) => [n.id, n]));
        for (const note of notes) {
            const existing = current.get(note.id);
            if (existing && existing.updatedAt >= note.updatedAt) continue;
            await saveNote(note, { skipLimits: true });
        }
        console.log(`${logTag} Restored ${notes.length} local notes after a failed sync`);
        window.dispatchEvent(new Event("notes-updated"));
        return true;
    } catch (error) {
        console.error(`${logTag} Could not restore local notes after a failed sync`, error);
        return false;
    }
};

/**
 * The old key file this device puts in the cloud: its key under the encryption
 * password (made when the password was set), or with encryption off under the
 * empty one, which needs this device's PIN key (`pin`) to make. null when it
 * can't be had right now.
 */
const oldKeyFileToUpload = async (pin: string | null): Promise<string | null> => {
    if (isEncryptionEnabled()) return getOwnOldKeyFile();
    if (pin === null) return null;
    return exportMasterKey(pin, pin === "" ? undefined : await deriveOldCloudKek(""));
};

interface CloudV2 {
    exists: boolean;
    /** In one fixed form when this version can read it, so it compares equal however a provider returns it. */
    text: string | null;
    file: V2KeyFile | null;
}

const readCloudV2 = async (adapter: CloudSyncAdapter): Promise<CloudV2> => {
    const text = await adapter.checkMasterKeyV2();
    if (text === null) return { exists: false, text: null, file: null };
    const file = parseV2File(text);
    return { exists: true, text: file ? serializeV2File(file) : text, file };
};

interface V2Plan {
    /** For syncNotes: text to upload, null to delete, undefined to leave. */
    upload: string | null | undefined;
    /** What the cloud holds once the sync lands, to remember as seen. */
    after: string | null;
}

/**
 * What to do with the password's key file, once the old key file has settled
 * whose key the cloud uses (this device's, from here on). Older versions never
 * read it, so nothing here can lock one of them out.
 */
const planV2 = async (
    adapter: CloudSyncAdapter,
    pin: string | null,
    resolution: "local" | undefined,
    /** The old key file the cloud holds once this sync lands. */
    cloudOld: string | null
): Promise<V2Plan> => {
    const cloud = await readCloudV2(adapter);
    const own = getOwnV2File();
    const push = getV2Push();

    if (!isEncryptionEnabled()) {
        // Turned off here, or this device's unencrypted notes replace the cloud's:
        // a password file left behind would offer a key nothing uses any more.
        const remove = cloud.exists && (resolution === "local" || (push === "delete" && cloud.text === getSeenV2File()));
        return remove ? { upload: null, after: null } : { upload: undefined, after: cloud.text };
    }

    // Existing users: the PIN becomes the encryption password, once.
    const migrate = async (): Promise<string | null> => {
        if (!pin || isV2Migrated()) return null;
        const file = await buildV2File(pin, pin);
        setOwnV2File(file);
        return file;
    };

    if (resolution === "local") {
        // This device's key replaces the cloud's, so its file does too.
        const file = own ?? (await migrate());
        if (file) return { upload: file, after: file };
        return cloud.exists ? { upload: null, after: null } : { upload: undefined, after: null };
    }
    if (!cloud.exists) {
        const file = own ?? (await migrate());
        return file ? { upload: file, after: file } : { upload: undefined, after: null };
    }
    // A later version's format: never overwritten.
    if (!cloud.file) return { upload: undefined, after: cloud.text };
    if (cloud.text === own) {
        // Already there (uploaded by a sync that started before it was set): nothing owed.
        if (push === "upload") setV2Push(null);
        return { upload: undefined, after: cloud.text };
    }
    if (push === "upload" && own && cloud.text === getSeenV2File()) return { upload: own, after: own };

    // Another device wrote it: its password stands, and the one this device knew is out of date.
    if (push === "upload") {
        setV2Push(null);
        showError(t("Another device has changed the encryption password, so the one you chose here wasn't saved. Change it again here if you want."));
    }
    setOwnV2File(null);
    // A new password there re-wrapped the old file too. This device's wrap is of the
    // password it knew, so it must never go back up over the new one.
    const ownOld = getOwnOldKeyFile();
    if (cloudOld !== ownOld) setOwnOldKeyFile(null);
    // An existing user's other device made it from the same PIN: then it's ours too.
    // One try per file, as it takes a moment.
    if (pin && !isV2Migrated() && cloud.text !== null && getTriedV2File() !== cloud.text) {
        setTriedV2File(cloud.text);
        try {
            if (await isOwnV2File(cloud.file, pin, pin)) {
                setOwnV2File(cloud.text);
                // The password is still this device's PIN, so its wrap of it still stands
                // (it differs from the cloud's only by its random IV).
                if (ownOld) setOwnOldKeyFile(ownOld);
            }
        } catch (error) {
            console.warn("Could not check the cloud's encryption password file", error);
        }
    }
    return { upload: undefined, after: cloud.text };
};

const pinRequired = (cloudPayload: string): SyncResult =>
    ({ status: "conflict", cloudPayload, reason: "pin_required" });

/**
 * No key file to upload. Without the PIN, it's the PIN that's missing. With it,
 * encryption is on and this device no longer has a wrap of the current password
 * (it was changed elsewhere): the PIN can't help, so say what will.
 */
const noKeyFile = (pin: string | null, cloudPayload: string): SyncResult =>
    pin === null
        ? pinRequired(cloudPayload)
        : { status: "error", message: t("Change the encryption password on this device, then sync again.") };

/**
 * Whether `cloudPayload` is the wrap this device had in the cloud before its
 * pending re-wrap: either the cached payload, or (no cache yet) one that opens
 * under the PIN it was wrapped with before the change.
 */
const isOurPreviousWrap = async (cloudPayload: string, cache: string | null): Promise<boolean> => {
    if (cache) return cloudPayload === cache;
    const fromPin = getCloudKeyPushFromPin();
    return fromPin !== null && await canDecryptCloudMasterKey(cloudPayload, fromPin);
};

export const runCloudSync = async (
    adapter: CloudSyncAdapter,
    { forceResolution, cloudPayload, providedPin, silent = false }: CloudSyncRequest = {}
): Promise<SyncResult> => {
    const logTag = `[${adapter.label} Sync]`;
    setCloudSyncState(adapter.provider, true);
    // Set while a "merge" or "Use cloud" may have wiped the local DB: the local notes to put back if the sync fails.
    let restoreOnFailure: Note[] | null = null;
    try {
        // Before prepare: putting notes back is purely local, so it mustn't wait on a
        // token refresh or the network, which may be what failed last time (C1-29).
        if (unrestoredNotes) {
            const pending = unrestoredNotes;
            if (await restoreLocalNotes(pending, logTag)) unrestoredNotes = null;
        }

        await adapter.prepare?.(silent);

        const keyRevision = getCloudKeyPushRevision();
        const v2Revision = getV2Revision();
        const encryptionOn = isEncryptionEnabled();
        // What this device's key is locked with: its PIN ("" without a PIN key).
        // null: the PIN hasn't been entered this session. It isn't stored
        // anywhere, so without it the key can't be read to wrap or check it.
        let pin: string | null = isPinKeyEnabled() ? getSessionPin() : "";

        // Answer to a pin_required prompt: this device's own PIN, not another's.
        if (pin === null && providedPin && !forceResolution) {
            if (!(await verifyEncryptionPin(providedPin))) {
                showError(t("Incorrect PIN"));
                return pinRequired(cloudPayload ?? "");
            }
            pin = providedPin;
            setSessionPin(pin);
        }

        // Set up before the split: the PIN is the encryption password. Keep its old
        // key file now, as a later change of PIN can't make it any more.
        if (encryptionOn && pin && !getOwnOldKeyFile() && !isV2Migrated()) {
            setOwnOldKeyFile(await exportMasterKey(pin));
        }

        // Taken before reading local notes; see syncStartedKey.
        const syncStartedAt = Date.now();
        const lastSyncStartedAt = readLastSyncStartedAt(adapter);

        // Read local notes and custom tags BEFORE any database wipe or key import
        const localNotes = await loadNotes();
        const localCustomTags = readCustomTags();

        let masterKeyPayload: string | undefined;
        // The cloud key payload that will be known to match this device once the sync lands.
        let verifiedPayload: string | null = null;
        // What the provider does with the notes. "merge" only decides the key; the notes then merge as usual.
        let resolution: "local" | "cloud" | undefined = forceResolution === "merge" ? undefined : forceResolution;

        if (forceResolution) {
            if (pin === null) return pinRequired(cloudPayload ?? "");
            // Set before the import: importMasterKey can throw after the wipe has run.
            // "Use cloud" too: it wipes before the cloud notes have been read, so a cloud key
            // that doesn't open them (or a failed download) would otherwise leave nothing here.
            if (forceResolution === "merge" || forceResolution === "cloud") restoreOnFailure = localNotes;
            const cloudV2 = forceResolution === "local" ? null : await readCloudV2(adapter);
            const keyImport = await resolveCloudKeyImport(forceResolution, cloudPayload, pin, providedPin, {
                cloudV2: cloudV2?.file ?? null,
                cloudV2Exists: cloudV2?.exists ?? false,
            });
            if (keyImport.ok === true && !keyImport.wiped) restoreOnFailure = null;
            if (keyImport.ok === false) {
                if (cloudPayload) {
                    return { status: "conflict", cloudPayload, reason: "key_mismatch" };
                }
                return { status: "error", message: keyImport.reason };
            }
            pin = keyImport.effectivePin;
            if (forceResolution === "local") {
                let file = await oldKeyFileToUpload(pin);
                // Encrypted, but the password this device knew has since been changed
                // elsewhere: the one typed in the dialog becomes the account's.
                if (!file && encryptionOn && pin !== null && providedPin?.trim()) {
                    // Only the password the cloud copy has now (it re-wrapped the old file
                    // too), so a typo never becomes the account's password.
                    if (cloudPayload && !(await canDecryptCloudMasterKey(cloudPayload, pin, await deriveOldCloudKek(normalizePassword(providedPin))))) {
                        return { status: "error", message: t("That password didn't open your cloud notes.") };
                    }
                    const files = await buildKeyFiles(pin, providedPin);
                    setOwnOldKeyFile(files.old);
                    setOwnV2File(files.v2);
                    file = files.old;
                }
                if (!file) return { status: "error", message: t("Enter your encryption password to keep this device's notes.") };
                masterKeyPayload = file;
            } else {
                verifiedPayload = cloudPayload ?? null;
            }
        } else {
            const cloudKey = await adapter.checkMasterKey();
            const cache = getCloudKeyCache();
            const pushPending = isCloudKeyPushPending();

            // Normalized like the cache: Android versions up to 6.4.3 stored it with line breaks.
            let keepLocalPending = normalizeCloudMasterKeyPayload(localStorage.getItem(keepLocalPendingKey(adapter.provider)));
            if (keepLocalPending !== null && (cloudKey.payload !== keepLocalPending || localNotes.length === 0)) {
                // The cloud key has changed since (or the key upload never happened), or
                // there's nothing here to upload: drop it and let the checks below decide.
                clearKeepLocalPending(adapter.provider);
                keepLocalPending = null;
            }

            if (keepLocalPending !== null) {
                // A "Keep local" got its key into the cloud but not its notes (C1-28), and
                // nobody has written since: finish it rather than ask the question again.
                console.log(`${logTag} Finishing an interrupted "Keep local" upload`);
                resolution = "local";
                if (!pushPending) verifiedPayload = keepLocalPending;
                // Re-wrapped since (encryption or password changed): upload the new wrap.
                else {
                    const file = await oldKeyFileToUpload(pin);
                    if (!file) return noKeyFile(pin, keepLocalPending);
                    masterKeyPayload = file;
                }
            } else if (!cloudKey.exists || !cloudKey.payload) {
                // Nothing in the cloud yet: upload ours.
                const file = await oldKeyFileToUpload(pin);
                if (file) masterKeyPayload = file;
                else if (cache && !pushPending) masterKeyPayload = cache;
                else return noKeyFile(pin, "");
            } else if (cloudKey.payload === cache && !pushPending) {
                // Unchanged since it was last proven to match: nothing to check or upload.
                verifiedPayload = cache;
            } else if (pushPending && await isOurPreviousWrap(cloudKey.payload, cache)) {
                // This device re-wrapped its key (encryption on or off, a new password)
                // and the cloud copy is still the old wrap of it: replace it.
                const file = await oldKeyFileToUpload(pin);
                if (!file) return noKeyFile(pin, cloudKey.payload);
                masterKeyPayload = file;
            } else if (encryptionOn && cloudKey.payload === getOwnOldKeyFile()) {
                // The file this device made for its password (the cache was lost).
                verifiedPayload = cloudKey.payload;
            } else if (
                encryptionOn &&
                localStorage.getItem(adapter.lastSyncedKey) &&
                !(await canDecryptCloudMasterKey(cloudKey.payload, ""))
            ) {
                // The key file changed under a password this device doesn't know: a new
                // password on another device, or a new PIN on an older version. Keep
                // syncing rather than ask for it; the notes opening with this device's
                // key proves the account's key is still this one. If they don't, the
                // download fails and asks then.
                console.log(`${logTag} Key file re-wrapped elsewhere; trying the notes with this device's key`);
                verifiedPayload = cloudKey.payload;
            } else {
                if (pin === null) return pinRequired(cloudKey.payload);

                const isFirstConnect = !localStorage.getItem(adapter.lastSyncedKey);
                // The key that opens the cloud key file without asking, if any.
                let kek: string | undefined;
                if (await canDecryptCloudMasterKey(cloudKey.payload, "")) {
                    // The empty password opens it. With encryption on here, another
                    // device turned it off: that's a choice to offer (C2-22), not a
                    // password to ask for, since there is none to enter.
                    if (encryptionOn) {
                        return { status: "conflict", cloudPayload: cloudKey.payload, reason: "encryption_disabled_elsewhere" };
                    }
                    kek = pin === "" ? undefined : await deriveOldCloudKek("");
                } else if (encryptionOn && pin !== "" && !isV2Migrated() && await canDecryptCloudMasterKey(cloudKey.payload, pin)) {
                    // Set up before the split, where the PIN is the password.
                    kek = undefined;
                } else {
                    // Locked with a password this device doesn't know: ask for it.
                    return { status: "conflict", cloudPayload: cloudKey.payload, reason: "key_mismatch" };
                }
                const isMatch = await verifyCloudMasterKeyMatch(cloudKey.payload, pin, kek);

                if (localNotes.length === 0) {
                    // Local is empty and we can decrypt the cloud key — auto-restore from cloud
                    const devicePin = pin;
                    await withImagesInPlaintext(async () => {
                        await wipeDatabaseButKeepKeys();
                        await importMasterKey(cloudKey.payload, devicePin, kek);
                    });
                    verifiedPayload = cloudKey.payload;
                } else if (!isMatch) {
                    // Keys differ and we have local notes — conflict resolution required
                    return { status: "conflict", cloudPayload: cloudKey.payload, reason: "first_connect" };
                } else if (isFirstConnect) {
                    // Keys match but this is first connect — ask user which data to keep
                    return { status: "conflict", cloudPayload: cloudKey.payload, reason: "first_connect" };
                } else {
                    // Same key under the same PIN: no need to re-upload it.
                    verifiedPayload = cloudKey.payload;
                }
            }
        }

        // "Use cloud" only downloads, so the password's file waits for the next sync.
        const v2Plan: V2Plan = resolution === "cloud"
            ? { upload: undefined, after: getSeenV2File() }
            : await planV2(adapter, pin, resolution, masterKeyPayload ?? verifiedPayload);

        console.log(`${logTag} Loaded ${localNotes.length} local notes for sync`);
        if (resolution === "local") {
            // Recorded before the uploads start, and cleared only once both are done.
            const keyInCloud = masterKeyPayload ?? verifiedPayload;
            if (keyInCloud) localStorage.setItem(keepLocalPendingKey(adapter.provider), keyInCloud);
        }
        // Not pruned here: the merge applies them first, then prunes. On a device unopened
        // for months, one just recorded for an old Bin note can already be past the cutoff.
        const localTombstones = readTombstones();
        const tombstonesAtStart = new Map(localTombstones.map((t) => [t.id, t.deletedAt]));
        const {
            notes: mergedNotes,
            customTags: mergedTags,
            tombstones: mergedTombstones,
            tagChanges: mergedTagChanges,
            removeIds,
            remoteFormatVersion,
        } = await adapter.syncNotes(
            {
                notes: localNotes,
                customTags: localCustomTags,
                tombstones: localTombstones,
                tagChanges: pruneTagChanges(readTagChanges(), syncStartedAt),
            },
            { masterKeyPayload, masterKeyV2: v2Plan.upload, forceResolution: resolution, lastSyncStartedAt }
        );
        // Both uploads have landed; nothing to finish next time.
        if (resolution === "local") clearKeepLocalPending(adapter.provider);

        // Re-read local DB state now that sync is complete. Local notes may have changed
        // while the sync was in-flight (e.g. user deleted a note during a long sync).
        // Only write back a merged note if it is still newer than (or equal to) the
        // current local copy — this prevents a stale sync from resurrecting deleted notes.
        const currentLocalNotes = await loadNotes();
        const currentLocalMap = new Map(currentLocalNotes.map((n) => [n.id, n]));

        // Deletes and label changes recorded on this device while the sync ran (C1-22).
        // They aren't in the merge result, which was built from the state at sync start,
        // so overwriting the local stores with it would drop them. Label changes are
        // recorded with Date.now(), so anything at or after syncStartedAt is new. Deleting
        // from the Bin records an earlier time (binnedNoteTombstoneTime), so tombstones are
        // also compared with the ones there at the start.
        const tombstonesDuringSync = readTombstones().filter(
            (t) => t.deletedAt >= syncStartedAt || tombstonesAtStart.get(t.id) !== t.deletedAt
        );
        const tombstonedDuringSync = new Set(tombstonesDuringSync.map((t) => t.id));
        const tagChangesDuringSync = readTagChanges().filter((c) => c.at >= syncStartedAt);
        const currentCustomTags = readCustomTags();
        const tagsAddedDuringSync = currentCustomTags.filter((t) => !localCustomTags.includes(t));
        const tagsRemovedDuringSync = new Set(localCustomTags.filter((t) => !currentCustomTags.includes(t)));
        let savedCount = 0;
        let skippedCount = 0;
        let unchangedCount = 0;
        await Promise.all(
            mergedNotes.map(async (mergedNote) => {
                const current = currentLocalMap.get(mergedNote.id);
                // A drag on this device while the sync ran changed only the position
                // (custom order), which merges on its own timestamp: keep the later one.
                const note = current ? withLatestPosition(mergedNote, current) : mergedNote;
                // Permanently deleted here while this sync ran (C1-22): don't bring it back.
                // Its tombstone is kept below and removes it from the cloud next sync.
                if (!current && tombstonedDuringSync.has(note.id)) {
                    console.log(`${logTag} Write-back skipped for note ${note.id}: deleted during sync`);
                    skippedCount++;
                    return;
                }
                if (current && current.updatedAt > note.updatedAt) {
                    // Keep the local edit, but take a later move from the cloud.
                    const moved = withLatestPosition(current, note);
                    if (moved !== current) {
                        await saveNote(moved, { skipLimits: true });
                        savedCount++;
                        return;
                    }
                    console.log(`${logTag} Write-back skipped for note ${note.id}: local is newer (${new Date(current.updatedAt).toISOString()} > ${new Date(note.updatedAt).toISOString()})`);
                    skippedCount++;
                    return;
                }
                // Most syncs change nothing; rewriting every note cost a DB write and a
                // native bridge call each.
                if (current && isSameNote(current, note)) {
                    unchangedCount++;
                    return;
                }
                await saveNote(note, { skipLimits: true });
                savedCount++;
            })
        );
        console.log(`${logTag} Write-back complete: ${savedCount} saved, ${unchangedCount} unchanged, ${skippedCount} skipped (local was newer)`);
        // Only now does the local DB hold the merged notes. Until the write-back
        // finished, a merge that wiped it had local-only notes in memory alone (C1-29).
        restoreOnFailure = null;

        // Notes another device permanently deleted (C3-01). Same guard as above: a note
        // edited here after the delete (including during this sync) is kept, and the next
        // sync keeps it everywhere, since a note edited after its tombstone wins.
        const deletedAtById = new Map(mergedTombstones.map((t) => [t.id, t.deletedAt]));
        let removedCount = 0;
        for (const id of removeIds) {
            const current = currentLocalMap.get(id);
            if (!current) continue;
            if (current.updatedAt > (deletedAtById.get(id) ?? Infinity)) {
                console.log(`${logTag} Removal skipped for note ${id}: edited after it was deleted`);
                continue;
            }
            if (current.images && current.images.length > 0) {
                await Promise.all(current.images.map(deleteImage));
            }
            await deleteNote(id);
            removedCount++;
        }
        if (removedCount > 0) console.log(`${logTag} Removed ${removedCount} notes deleted on another device`);
        writeTombstones(mergeTombstones(mergedTombstones, tombstonesDuringSync));
        const finalTagChanges = mergeTagChanges(mergedTagChanges, tagChangesDuringSync);
        writeTagChanges(finalTagChanges);
        const deletedDuringSync = new Set(tagChangesDuringSync.filter((c) => c.deleted).map((c) => c.name));
        const finalTags = Array.from(new Set([...mergedTags, ...tagsAddedDuringSync]))
            .filter((t) => !tagsRemovedDuringSync.has(t) && !deletedDuringSync.has(t))
            .sort();
        localStorage.setItem("custom-tags", JSON.stringify(finalTags));
        setCloudKeyCache(masterKeyPayload ?? verifiedPayload ?? getCloudKeyCache());
        // Unless the PIN changed while this sync ran: what it uploaded has the old wrap.
        if (getCloudKeyPushRevision() === keyRevision) setCloudKeyPushPending(false);
        if (resolution !== "cloud") {
            setSeenV2File(v2Plan.after);
            if (getV2Revision() === v2Revision) setV2Push(null);
            // The cloud file is current now ("Use cloud" only downloads).
            noteCloudWriter(adapter.provider, remoteFormatVersion);
        }

        // ISO, so it can be shown in whatever language the app is in later (SyncDialog).
        const now = new Date().toISOString();
        localStorage.setItem(adapter.lastSyncedKey, now);
        localStorage.setItem(syncStartedKey(adapter.provider), String(syncStartedAt));
        adapter.onSynced(now);
        window.dispatchEvent(new Event("notes-updated"));
        if (!silent) {
            showSuccess(adapter.successMessage);
        }
        return { status: "success" };
    } catch (error) {
        if (restoreOnFailure && restoreOnFailure.length > 0) {
            // A "merge" or "Use cloud" wiped the local DB and the sync then failed: put the local
            // notes back, under whichever key the DB now has.
            if (!(await restoreLocalNotes(restoreOnFailure, logTag))) {
                unrestoredNotes = restoreOnFailure;
                showError(t("Sync failed and your local notes couldn't be saved back yet. Keep the app open and sync again."));
            }
        }
        const message = (error as Error)?.message || "";
        if (adapter.isPause?.(error)) {
            console.log(`${logTag} Not synced: ${message}`);
            if (!silent) showError(adapter.describeError?.(error) ?? adapter.failureMessage);
            return { status: "error", message };
        }
        const kind = adapter.classifyError(error);

        if (!isDecryptError(message) && kind !== "auth") {
            console.error(`${adapter.label} sync failed:`, error);
        }
        // Check for local DB errors first — don't confuse them with cloud issues
        if (isLocalDatabaseError(message)) {
            if (!silent) showError(t("Local database access failed. Notes are safe — please restart the app."));
            return { status: "error", message: "Local database access failed" };
        }
        if (kind === "permission") {
            // Not transient — retrying won't help until the user re-consents, so say so even on silent syncs.
            showError(adapter.permissionMessage);
            return { status: "error", message: adapter.permissionMessage };
        }
        if (kind === "auth") {
            console.warn(`${adapter.label} sync needs re-authentication:`, error);
            if (adapter.onAuthError) return adapter.onAuthError(silent);
            if (!silent) showError(t("{{provider}} session expired. Please reconnect.", { provider: adapter.label }));
            return { status: "error", message: "Auth required" };
        }
        if (isDecryptError(message)) {
            if (!silent) showError(t("Cloud notes could not be decrypted. They may be locked with an old, unknown key."));
            try {
                const cloudKey = await adapter.checkMasterKey();
                if (cloudKey.payload) {
                    return { status: "conflict", cloudPayload: cloudKey.payload, reason: "key_mismatch" };
                }
            } catch (keyError) {
                console.error(`${logTag} Could not re-read cloud master key after decrypt failure`, keyError);
            }
            return { status: "error", message };
        }
        if (!silent) showError(adapter.describeError?.(error) ?? adapter.failureMessage);
        return { status: "error", message };
    } finally {
        setCloudSyncState(adapter.provider, false);
    }
};

// Module-level, not per hook instance: several components mount each provider's
// hook, and only one of them should sync when the OAuth-success event fires.
const oauthSuccessInFlight = new Set<CloudSyncProvider>();

/**
 * Handles a provider's "<provider>-oauth-success" event: runs `syncAfterAuth`
 * once across all hook instances, and hands a conflict to the global resolver.
 */
export const runOAuthSuccessSync = async (
    provider: CloudSyncProvider,
    syncAfterAuth: () => Promise<SyncResult>
): Promise<void> => {
    if (oauthSuccessInFlight.has(provider)) return;
    oauthSuccessInFlight.add(provider);
    try {
        const syncResult = await syncAfterAuth();
        if (syncResult.status === "conflict") {
            window.dispatchEvent(new CustomEvent("open-sync-conflict", {
                detail: { service: provider, payload: syncResult.cloudPayload, reason: syncResult.reason },
            }));
        }
    } finally {
        oauthSuccessInFlight.delete(provider);
    }
};
