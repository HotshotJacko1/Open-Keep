// Copyright (c) 2026. Licensed under AGPLv3.

import { useCallback, useEffect, useMemo, useState } from "react";
import { t } from "@/i18n";
import { runCloudSync, clearKeepLocalPending, type ForceResolution } from "@/lib/cloud-sync-runner";
import { expectExternalActivity } from "@/lib/app-relock";
import { useCloudSyncState, useLastSynced } from "@/lib/cloud-sync-state";
import { folderAccess, FolderUserError } from "@/lib/folder-access";
import {
    checkFolderMasterKey,
    checkFolderMasterKeyV2,
    clearFolderConnection,
    describeFolderError,
    FOLDER_CONFIG_EVENT,
    FOLDER_LAST_SYNCED_KEY,
    folderHasCopy,
    isFolderPauseError,
    prepareFolder,
    readFolderName,
    readFolderStatus,
    saveFolderConnection,
    stopWaitingForFolder,
    syncNotesWithFolder,
} from "@/lib/folder-sync";
import type { SyncResult } from "@/lib/note-storage";
import { showError, showSuccess } from "@/utils/toast";

/** A folder the user picked but hasn't connected yet. */
export interface PickedFolder {
    name: string;
    /** It already holds synced notes, or part of them. */
    hasCopy: boolean;
}

export const useFolderSync = () => {
    const isSyncing = useCloudSyncState("folder");
    const [lastSynced, setLastSynced] = useLastSynced(FOLDER_LAST_SYNCED_KEY);
    const [folderName, setFolderName] = useState<string | null>(readFolderName);
    const [status, setStatus] = useState(readFolderStatus);

    // Every component that mounts this hook follows connects, disconnects and status changes made elsewhere.
    useEffect(() => {
        const handleUpdate = () => {
            setFolderName(readFolderName());
            setStatus(readFolderStatus());
        };
        window.addEventListener(FOLDER_CONFIG_EVENT, handleUpdate);
        return () => window.removeEventListener(FOLDER_CONFIG_EVENT, handleUpdate);
    }, []);

    const forgetSyncs = useCallback(() => {
        localStorage.removeItem(FOLDER_LAST_SYNCED_KEY);
        clearKeepLocalPending("folder");
        setLastSynced(null);
    }, [setLastSynced]);

    const disconnect = useCallback(() => {
        void clearFolderConnection();
        forgetSyncs();
        showSuccess(t("Disconnected from the folder. Its files are still there."));
    }, [forgetSyncs]);

    const doInternalSync = useCallback((forceResolution?: ForceResolution, cloudPayload?: string, providedPin?: string, silent: boolean = false): Promise<SyncResult> =>
        runCloudSync({
            provider: "folder",
            label: "Folder",
            lastSyncedKey: FOLDER_LAST_SYNCED_KEY,
            successMessage: t("Notes synced with your folder!"),
            failureMessage: t("Couldn't sync with your folder."),
            permissionMessage: t("Couldn't sync with your folder."),
            prepare: prepareFolder,
            checkMasterKey: checkFolderMasterKey,
            checkMasterKeyV2: checkFolderMasterKeyV2,
            syncNotes: syncNotesWithFolder,
            // No account, so there's never a sign-in to renew.
            classifyError: () => null,
            describeError: describeFolderError,
            isPause: isFolderPauseError,
            onSynced: setLastSynced,
        }, { forceResolution, cloudPayload, providedPin, silent }), [setLastSynced]);

    /** Asks for a folder. Null when cancelled, or when it can't be used (already shown). */
    const pick = useCallback(async (): Promise<PickedFolder | null> => {
        try {
            expectExternalActivity();
            const name = await folderAccess().pick();
            if (name === null) return null;
            return { name, hasCopy: await folderHasCopy() };
        } catch (error) {
            if (!(error instanceof FolderUserError)) console.error("Could not use the chosen folder:", error);
            showError(describeFolderError(error) ?? t("Couldn't use that folder. Choose another one."));
            return null;
        }
    }, []);

    /** Starts syncing with the folder just picked. */
    const connect = useCallback((picked: PickedFolder): Promise<SyncResult> => {
        // A sync time from an earlier folder says nothing about this one.
        forgetSyncs();
        saveFolderConnection(picked.name);
        return doInternalSync();
    }, [doInternalSync, forgetSyncs]);

    /** Backs out of a folder that was picked but not connected. */
    const cancelPick = useCallback(() => clearFolderConnection(), []);

    const sync = useCallback(async (forceResolution?: ForceResolution, cloudPayload?: string, providedPin?: string, silent: boolean = false): Promise<SyncResult> => {
        if (readFolderName() === null) {
            showError(t("Please choose a folder first."));
            return { status: "error", message: "Not connected" };
        }
        // Web: the browser closed the folder, and only a click may ask for it back.
        // Refused, the sync below says so.
        if (!silent && readFolderStatus() === "permission") {
            await folderAccess().requestAccess?.().catch((error) => console.warn("Could not ask for the folder again", error));
        }
        return doInternalSync(forceResolution, cloudPayload, providedPin, silent);
    }, [doInternalSync]);

    /** "Continue anyway", while files are still missing from the folder. */
    const syncWithoutWaiting = useCallback((): Promise<SyncResult> => {
        stopWaitingForFolder();
        return doInternalSync();
    }, [doInternalSync]);

    // Memoised so the object's identity only changes with its contents;
    // Index.tsx lists it in effect deps.
    return useMemo(() => ({
        pick,
        connect,
        cancelPick,
        sync,
        syncWithoutWaiting,
        disconnect,
        status,
        isSyncing,
        lastSynced,
        isConnected: folderName !== null,
        userEmail: folderName,
    }), [pick, connect, cancelPick, sync, syncWithoutWaiting, disconnect, status, isSyncing, lastSynced, folderName]);
};
