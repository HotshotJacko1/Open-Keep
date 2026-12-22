// Copyright (c) 2026. Licensed under AGPLv3.
//
// Sync through a folder the user picked (docs/plans/folder-sync.md). Open Keep
// reads and writes the same three files as on every other provider; Syncthing,
// or any other tool, copies the folder between devices.
//
// What differs from a server is that nothing arrives together or in order. The
// key files and notes.json are copied one by one, two devices can each have
// written their own, and Syncthing keeps the losing copy beside the winner as
// "notes.sync-conflict-...json". So a file that is missing or doesn't open is
// first taken to be on its way (FolderWaitingError), never to be empty.

import { t } from "@/i18n";
import { V2_KEY_FILE_NAME } from "@/lib/cloud-key-v2";
import { normalizeCloudMasterKeyPayload } from "@/lib/cloud-master-key";
import {
    folderAccess,
    FolderPermissionError,
    FolderUnavailableError,
    FolderUserError,
    type FolderFile,
} from "@/lib/folder-access";
import { decryptData, encryptData } from "@/lib/note-storage";
import { isCloudCopyCurrent, parseSyncData, serializeSyncData, type CloudNotes } from "@/lib/sync-data";
import { emptySyncData, mergeSyncData, takeSide, type SyncData, type SyncMergeResult, type SyncNotesOptions } from "@/lib/sync-merge";

const NOTES_FILE_NAME = "notes.json";
const KEY_FILE_NAME = "encrypted_master_key.json";
const NOTES_CONFLICT_RE = /^notes\.sync-conflict-/;
const LOG_TAG = "[Folder Sync]";

export const FOLDER_LAST_SYNCED_KEY = "folder-last-synced";
/** The folder's name, shown in Settings. Set = connected. The folder itself is kept by folder-access.ts. */
const FOLDER_NAME_KEY = "folder-sync-name";
/** Set while this device writes the folder's first files: notes.json without a key file is then its own unfinished work. */
const FIRST_WRITE_KEY = "folder-first-write";
export const FOLDER_CONFIG_EVENT = "folder-config-updated";

/** How many times a sync re-reads and re-merges when the notes changed in between. */
const MAX_SYNC_ATTEMPTS = 3;
/** How long files that don't fit together may be still arriving before that's taken as final. */
export const ARRIVING_MS = 2 * 60 * 1000;

/** The folder's files aren't all here yet, or don't belong together yet. Nothing was written. */
export class FolderWaitingError extends Error {
    constructor(options?: ErrorOptions) {
        super("Waiting for the notes to arrive in the sync folder", options);
        this.name = "FolderWaitingError";
    }
}

/** notes.json kept changing under the sync. */
class FolderBusyError extends Error {
    constructor() {
        super("The notes file kept changing in the sync folder");
        this.name = "FolderBusyError";
    }
}

// --- Connection and status ----------------------------------------------------

export const readFolderName = (): string | null => localStorage.getItem(FOLDER_NAME_KEY);

export type FolderStatus = "ok" | "waiting" | "unavailable" | "permission";

let status: FolderStatus = "ok";
/** The user chose to go on although files are missing. Until the next successful sync. */
let ignoreMissing = false;
/** Files that didn't fit together, and since when. */
let arriving: { signature: string; since: number } | null = null;
/** The folder as the last sync attempt left it, to notice changes. */
let lastSeen: string | null = null;

const announce = (): void => {
    window.dispatchEvent(new Event(FOLDER_CONFIG_EVENT));
};
const setStatus = (next: FolderStatus): void => {
    if (status === next) return;
    status = next;
    announce();
};
export const readFolderStatus = (): FolderStatus => status;

const resetSession = (): void => {
    status = "ok";
    ignoreMissing = false;
    arriving = null;
    lastSeen = null;
};

export const saveFolderConnection = (name: string): void => {
    resetSession();
    localStorage.removeItem(FIRST_WRITE_KEY);
    localStorage.setItem(FOLDER_NAME_KEY, name);
    announce();
};

/** Forgets the folder on this device. Its files stay. */
export const clearFolderConnection = async (): Promise<void> => {
    localStorage.removeItem(FOLDER_NAME_KEY);
    localStorage.removeItem(FIRST_WRITE_KEY);
    resetSession();
    announce();
    try {
        await folderAccess().forget();
    } catch (error) {
        console.warn(`${LOG_TAG} Could not forget the folder`, error);
    }
};

/** "Continue anyway": the next sync stops waiting for missing files. */
export const stopWaitingForFolder = (): void => {
    ignoreMissing = true;
};

/** Errors that say "not now" rather than "something broke": no error report, no toast on a background sync. */
export const isFolderPauseError = (error: unknown): boolean =>
    error instanceof FolderWaitingError || error instanceof FolderUnavailableError || error instanceof FolderPermissionError;

/** Runs a step against the folder, keeping the status up to date when it can't go on. */
const withFolder = async <T>(run: () => Promise<T>): Promise<T> => {
    try {
        return await run();
    } catch (error) {
        if (error instanceof FolderWaitingError) setStatus("waiting");
        else if (error instanceof FolderUnavailableError) setStatus("unavailable");
        else if (error instanceof FolderPermissionError) setStatus("permission");
        throw error;
    }
};

const signatureOf = (files: FolderFile[]): string =>
    files.map((f) => `${f.name}:${f.size}:${f.modified}`).sort().join("|");

/**
 * Whether the folder needs a sync: its files differ from what the last attempt
 * left, or that attempt is still waiting for some. Cheap: it lists, and reads nothing.
 */
export const hasFolderChanged = async (): Promise<boolean> => {
    if (status === "waiting") return true;
    try {
        const signature = signatureOf(await withFolder(() => folderAccess().list()));
        // Back after it couldn't be opened (a drive plugged in again).
        if (status !== "ok") {
            setStatus("ok");
            return true;
        }
        return signature !== lastSeen;
    } catch {
        return false;
    }
};

/** Whether a folder just picked already holds a synced copy, or part of one. */
export const folderHasCopy = async (): Promise<boolean> => (await folderAccess().list()).length > 0;

// --- Waiting for files --------------------------------------------------------

/**
 * For files that are here but don't fit together: a wait while the rest may still
 * be arriving, then the error itself, which leads to the usual choices.
 */
const stillArriving = async (error: Error): Promise<Error> => {
    if (ignoreMissing) return error;
    const signature = signatureOf(await folderAccess().list());
    if (arriving?.signature !== signature) arriving = { signature, since: Date.now() };
    return Date.now() - arriving.since < ARRIVING_MS ? new FolderWaitingError({ cause: error }) : error;
};

/**
 * Before each sync: opens the folder, and stops if a file is clearly still on
 * its way. notes.json is always written before the key files (except by "Keep
 * local", which replaces a copy), so a key without notes, or notes without a key
 * on a device that hasn't synced here, means the rest is still being copied.
 */
export const prepareFolder = (): Promise<void> =>
    withFolder(async () => {
        const files = await folderAccess().list();
        lastSeen = signatureOf(files);
        const has = (name: string) => files.some((f) => f.name === name);
        if (!ignoreMissing) {
            const hasNotes = has(NOTES_FILE_NAME);
            // An interrupted "Keep local" left this device's key here; the runner finishes it.
            const ownKey = localStorage.getItem("folder-keep-local-pending") !== null;
            if ((has(KEY_FILE_NAME) || has(V2_KEY_FILE_NAME)) && !hasNotes && !ownKey) throw new FolderWaitingError();
            const syncedHere = localStorage.getItem(FOLDER_LAST_SYNCED_KEY) ?? localStorage.getItem(FIRST_WRITE_KEY);
            if (hasNotes && !has(KEY_FILE_NAME) && !syncedHere) throw new FolderWaitingError();
        }
        setStatus("ok");
    });

// --- Files --------------------------------------------------------------------

export const checkFolderMasterKey = (): Promise<{ exists: boolean; payload: string | null }> =>
    withFolder(async () => {
        const text = await folderAccess().read(KEY_FILE_NAME);
        if (text === null) return { exists: false, payload: null };
        let parsed: unknown;
        try {
            parsed = JSON.parse(text);
        } catch (error) {
            throw await stillArriving(new Error("The key file in the sync folder is damaged", { cause: error }));
        }
        const payload = typeof parsed === "string" ? parsed : JSON.stringify(parsed);
        return { exists: true, payload: normalizeCloudMasterKeyPayload(payload) };
    });

export const checkFolderMasterKeyV2 = (): Promise<string | null> =>
    withFolder(() => folderAccess().read(V2_KEY_FILE_NAME));

/** Opens a notes file's text. Throws "Cannot parse synced data" when it isn't whole or has another key. */
const openNotes = async (text: string): Promise<{ data: SyncData; readable: boolean }> => {
    let result: unknown;
    let readable = false;
    try {
        if (text.startsWith('"') && text.endsWith('"')) {
            result = JSON.parse(await decryptData(JSON.parse(text)));
        } else {
            result = JSON.parse(text);
            readable = true;
        }
    } catch (error) {
        throw new Error("Cannot parse synced data. The file is incomplete, or locked with another key.", { cause: error });
    }
    return { data: await parseSyncData(result), readable };
};

interface FolderNotes extends CloudNotes {
    exists: boolean;
    /** Exactly what was read, to tell whether it changed since. */
    text: string | null;
}

const readNotes = async (): Promise<FolderNotes> => {
    const text = await folderAccess().read(NOTES_FILE_NAME);
    if (text === null) return { data: emptySyncData(), readable: false, exists: false, text: null };
    try {
        return { ...(await openNotes(text)), exists: true, text };
    } catch (error) {
        throw await stillArriving(error as Error);
    }
};

/** When the latest change in a copy was made. */
const newestChange = (data: SyncData): number => {
    let newest = 0;
    for (const note of data.notes) newest = Math.max(newest, note.updatedAt);
    for (const tombstone of data.tombstones) newest = Math.max(newest, tombstone.deletedAt);
    return newest;
};

/**
 * Adds Syncthing's conflict copies of notes.json to what notes.json holds.
 * `used` are the ones that opened, which can go once the result is written; one
 * locked with another key, or damaged, is left where it is.
 *
 * The device that wrote a copy still has those notes and merges them back when
 * it next syncs. This brings them to the others sooner, and saves them if that
 * device never comes back. A copy is treated like a device last synced at its
 * newest change, so an old one can't bring back notes deleted long since: they
 * go to the Bin (sync-merge.ts, rule 3).
 */
const addConflictCopies = async (base: SyncData): Promise<{ data: SyncData; used: string[] }> => {
    let data = base;
    const used: string[] = [];
    for (const { name } of await folderAccess().list()) {
        if (!NOTES_CONFLICT_RE.test(name)) continue;
        const text = await folderAccess().read(name);
        if (text === null) continue;
        let copy: SyncData;
        try {
            copy = (await openNotes(text)).data;
        } catch {
            console.warn(`${LOG_TAG} Leaving a conflict copy that doesn't open`);
            continue;
        }
        data = mergeSyncData({
            local: copy,
            remote: data,
            lastSyncStartedAt: newestChange(copy),
            now: Date.now(),
            logTag: LOG_TAG,
        });
        used.push(name);
    }
    return { data, used };
};

const writeNotes = async (data: SyncData): Promise<void> => {
    let text = await serializeSyncData(data);
    const encrypted = await encryptData(text);
    // Wrapped in a JSON string, as on every other provider.
    if (encrypted && encrypted !== text) text = JSON.stringify(encrypted);
    await folderAccess().write(NOTES_FILE_NAME, text);
};

const writeKeys = async (masterKeyPayload: string | undefined, masterKeyV2: string | null | undefined): Promise<void> => {
    if (masterKeyV2 === null) await folderAccess().remove(V2_KEY_FILE_NAME);
    else if (masterKeyV2 !== undefined) await folderAccess().write(V2_KEY_FILE_NAME, masterKeyV2);
    if (masterKeyPayload) await folderAccess().write(KEY_FILE_NAME, JSON.stringify(masterKeyPayload));
};

const removeAll = async (names: string[]): Promise<void> => {
    for (const name of names) await folderAccess().remove(name);
};

/** The sync is done: what's in the folder now is what the next check compares with. */
const settle = async (wrote: boolean): Promise<void> => {
    ignoreMissing = false;
    arriving = null;
    if (wrote) lastSeen = signatureOf(await folderAccess().list());
    setStatus("ok");
};

export const syncNotesWithFolder = (
    local: SyncData,
    { masterKeyPayload, masterKeyV2, forceResolution, lastSyncStartedAt }: SyncNotesOptions
): Promise<SyncMergeResult> =>
    withFolder(async () => {
        if (forceResolution === "local") {
            if (local.notes.length === 0) throw new Error("Refusing to overwrite cloud with an empty local set");
            // The next sync would merge these and undo the choice. Ones that don't open are never merged.
            const { used } = await addConflictCopies(emptySyncData());
            // Key first here: after an interruption, the runner finishes the job when it finds its own key.
            await writeKeys(masterKeyPayload, masterKeyV2);
            await writeNotes(local);
            await removeAll(used);
            await settle(true);
            return takeSide(local);
        }

        if (forceResolution === "cloud") {
            const remote = await readNotes();
            // This device's notes are about to be replaced: never with nothing.
            if (!remote.exists) {
                throw new FolderUserError(t("Your notes haven't arrived in this folder yet, so there's nothing to replace this device's notes with."));
            }
            const { data } = await addConflictCopies(remote.data);
            await settle(false);
            return takeSide(data);
        }

        for (let attempt = 1; ; attempt++) {
            const remote = await readNotes();
            const { data: inFolder, used } = await addConflictCopies(remote.data);
            const merged = mergeSyncData({ local, remote: inFolder, lastSyncStartedAt, now: Date.now(), logTag: LOG_TAG });

            // An empty folder gets its notes.json even with no notes yet, so other devices don't wait for it.
            const writeNeeded = !remote.exists || !isCloudCopyCurrent(merged, remote);
            if (writeNeeded) {
                // Syncthing may have put another device's copy there while this one was merging.
                if ((await folderAccess().read(NOTES_FILE_NAME)) !== remote.text) {
                    if (attempt < MAX_SYNC_ATTEMPTS) continue;
                    throw new FolderBusyError();
                }
                if (!remote.exists) localStorage.setItem(FIRST_WRITE_KEY, "true");
                await writeNotes(merged);
            }
            // After the notes, so a key never shows up in the folder before the notes it opens.
            await writeKeys(masterKeyPayload, masterKeyV2);
            localStorage.removeItem(FIRST_WRITE_KEY);
            await removeAll(used);
            await settle(writeNeeded || used.length > 0 || !!masterKeyPayload || masterKeyV2 !== undefined);
            return { ...merged, remoteFormatVersion: remote.exists ? remote.data.formatVersion : undefined };
        }
    });

/**
 * Deletes every file the app keeps in the folder, conflict copies included, for
 * "Reset & Delete All" and "Start over". Syncthing then deletes them on the other
 * devices too. No-op when no folder is connected.
 */
export const deleteRemoteData = async (): Promise<void> => {
    if (readFolderName() === null) return;
    await removeAll((await folderAccess().list()).map((f) => f.name));
};

/** A message worth showing for errors the generic "sync failed" would hide. */
export const describeFolderError = (error: unknown): string | null => {
    if (error instanceof FolderWaitingError) return t("Waiting for your notes to arrive in this folder.");
    if (error instanceof FolderUnavailableError) return t("Open Keep can't open your sync folder. If you moved or renamed it, choose it again in Sync Options.");
    if (error instanceof FolderPermissionError) return t("Your browser needs your permission to open the sync folder again.");
    if (error instanceof FolderBusyError) return t("Another device kept changing your notes during sync. Try again in a moment.");
    if (error instanceof FolderUserError) return error.message;
    return null;
};
