// Copyright (c) 2026. Licensed under AGPLv3.
import type { Note } from "@/types/note";
import { isValidImagePath, resolveImagesToBase64, restoreImagesFromBase64 } from "@/lib/image-storage";
import { normalizeTagChanges, normalizeTombstones } from "@/lib/tombstones";
import { isEncryptionEnabled } from "@/lib/pin";
import { isSameSyncData, type SyncData } from "@/lib/sync-merge";
import { sanitizePosition } from "@/lib/note-order";

/**
 * The cloud notes file format, shared by every provider. Each provider owns only
 * the transport and the outer encryption wrapping; the JSON inside is built here.
 *
 * Version 2 (C3-01) adds `tombstones` and `tombstonesPrunedBefore`, and (C1-19)
 * `tagChanges`. Earlier app versions ignore these fields and re-upload without
 * them, which is safe: devices on version 2 keep their own copy and put them
 * back (see lib/tombstones.ts).
 *
 * Version 3 changes nothing in the file. It marks a file written by a version that
 * also keeps the encryption password's key file (cloud-key-v2.ts). A sync that
 * finds an older file where this device last left a version 3 one knows an older
 * app version still writes here, and asks for it to be updated (see
 * noteCloudWriter). Older versions ignore it.
 */
export const FORMAT_VERSION = 3;

/** The cloud notes file as a provider read it. */
export interface CloudNotes {
    data: SyncData;
    /** True when the file was plain JSON rather than encrypted. False when there is no file. */
    readable: boolean;
}

/**
 * Whether the cloud already holds `merged`, so the upload can be skipped. Not while
 * encryption is on and the file is still readable: turning encryption on changes no
 * note, so comparing the notes alone would leave them unprotected until the next edit.
 */
export const isCloudCopyCurrent = (merged: SyncData, remote: CloudNotes): boolean =>
    !(remote.readable && isEncryptionEnabled()) &&
    // An older version's file is rewritten once, so a later one from an older version stands out.
    !((remote.data.formatVersion ?? FORMAT_VERSION) < FORMAT_VERSION) &&
    isSameSyncData(merged, remote.data);

/** When a sync last found a file an older app version wrote over this device's (ms). */
export const OLD_WRITER_SEEN_AT_KEY = "cloud-old-writer-seen-at";
const wroteCurrentKey = (provider: string) => `${provider}-cloud-format-current`;

/**
 * After a sync that leaves a current file in the cloud: records whether the file
 * it read was an older version's, written since this device last left a current one.
 */
export const noteCloudWriter = (provider: string, remoteFormatVersion: number | undefined): void => {
    if (
        remoteFormatVersion !== undefined &&
        remoteFormatVersion < FORMAT_VERSION &&
        localStorage.getItem(wroteCurrentKey(provider)) === "true"
    ) {
        localStorage.setItem(OLD_WRITER_SEEN_AT_KEY, String(Date.now()));
    }
    localStorage.setItem(wroteCurrentKey(provider), "true");
};

/** Whether an older app version wrote to the cloud copy in the last two weeks. */
export const hasRecentOldWriter = (): boolean => {
    const at = Number(localStorage.getItem(OLD_WRITER_SEEN_AT_KEY));
    return Number.isFinite(at) && at > 0 && Date.now() - at < 14 * 24 * 60 * 60 * 1000;
};

type NoteImages = Record<string, Array<{ id: string; data: string }>>;

export const serializeSyncData = async (data: SyncData): Promise<string> => {
    const noteImages: NoteImages = {};
    for (const note of data.notes) {
        if (note.images && note.images.length > 0) {
            noteImages[note.id] = await resolveImagesToBase64(note.images);
        }
    }
    return JSON.stringify({
        formatVersion: FORMAT_VERSION,
        notes: data.notes,
        customTags: data.customTags,
        noteImages,
        tombstones: data.tombstones,
        tagChanges: data.tagChanges,
        ...(data.tombstonesPrunedBefore !== undefined && { tombstonesPrunedBefore: data.tombstonesPrunedBefore }),
    });
};

/** Parses a decrypted cloud file: a bare notes array (oldest format) or the object format. */
export const parseSyncData = async (result: unknown): Promise<SyncData> => {
    let notes: Note[] = [];
    let customTags: string[] = [];
    let noteImages: NoteImages = {};
    let tombstones: SyncData["tombstones"] = [];
    let tombstonesPrunedBefore: number | undefined;
    let tagChanges: SyncData["tagChanges"] = [];
    let formatVersion = 0;

    if (Array.isArray(result)) {
        notes = result as Note[];
    } else if (result && typeof result === "object" && "notes" in result) {
        const payload = result as {
            notes?: Note[];
            customTags?: string[];
            noteImages?: NoteImages;
            tombstones?: unknown;
            tombstonesPrunedBefore?: unknown;
            tagChanges?: unknown;
            formatVersion?: unknown;
        };
        if (typeof payload.formatVersion === "number" && Number.isFinite(payload.formatVersion)) {
            formatVersion = payload.formatVersion;
        }
        notes = payload.notes || [];
        customTags = payload.customTags || [];
        noteImages = payload.noteImages || {};
        tombstones = normalizeTombstones(payload.tombstones);
        tagChanges = normalizeTagChanges(payload.tagChanges);
        if (typeof payload.tombstonesPrunedBefore === "number" && Number.isFinite(payload.tombstonesPrunedBefore)) {
            tombstonesPrunedBefore = payload.tombstonesPrunedBefore;
        }
    }

    for (const note of notes) {
        // Untrusted like the image paths below: a malformed position counts as none.
        sanitizePosition(note);
        if (noteImages[note.id] && noteImages[note.id].length > 0) {
            note.images = await restoreImagesFromBase64(noteImages[note.id]);
        } else if (note.images !== undefined) {
            // Untrusted paths from the cloud file (C1-23): keep only real image paths
            // and inline data URIs, never a path to some other app-private file.
            note.images = Array.isArray(note.images)
                ? (note.images as unknown[]).filter(
                    (p): p is string => isValidImagePath(p) || (typeof p === "string" && p.startsWith("data:image/"))
                )
                : [];
        }
    }

    return { notes, customTags, tombstones, tombstonesPrunedBefore, tagChanges, formatVersion };
};
