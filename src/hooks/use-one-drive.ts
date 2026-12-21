// Copyright (c) 2026. Licensed under AGPLv3.

import { useState, useCallback, useEffect, useMemo } from "react";
import { t } from "@/i18n";
import { usesAppSignInRedirect } from "@/lib/platform";
import { completeOneDriveWebRedirect, setupOneDriveOAuthRedirect } from "@/lib/one-drive-oauth";
import { classifyOneDriveError, hasOneDriveWebSignIn, oneDriveUnreachable } from "@/lib/one-drive-web-auth";
import type { SyncResult } from "@/lib/note-storage";
import { runCloudSync, runOAuthSuccessSync, ForceResolution, clearKeepLocalPending } from "@/lib/cloud-sync-runner";
import { useCloudSyncState, useLastSynced } from "@/lib/cloud-sync-state";
import { showSuccess, showError } from "@/utils/toast";

// The OneDrive client (MSAL) is a large part of the bundle and most people never
// connect OneDrive, so it's loaded only when OneDrive is actually used.
const loadOneDrive = () => import("@/lib/one-drive");

export const useOneDrive = () => {
    const isSyncing = useCloudSyncState("onedrive");
    const [lastSynced, setLastSynced] = useLastSynced("onedrive-last-synced");
    const [userEmail, setUserEmail] = useState<string | null>(localStorage.getItem("onedrive-user-email"));

    useEffect(() => {
        const handleUserUpdated = () => {
            setUserEmail(localStorage.getItem("onedrive-user-email"));
        };
        window.addEventListener("onedrive-user-updated", handleUserUpdated);
        return () => window.removeEventListener("onedrive-user-updated", handleUserUpdated);
    }, []);

    // Check for active account on load; OAuth deep links handled once app-wide.
    useEffect(() => {
        setupOneDriveOAuthRedirect();

        const handleOAuthSuccess = (event: Event) =>
            runOAuthSuccessSync("onedrive", () => {
                const username = (event as CustomEvent<{ username: string }>).detail?.username;
                if (username) {
                    setUserEmail(username);
                }
                // eslint-disable-next-line react-hooks/immutability -- only called asynchronously after render, when doInternalSync is declared
                return doInternalSync(undefined, undefined, undefined, true);
            });

        window.addEventListener("onedrive-oauth-success", handleOAuthSuccess);

        const checkExistingAccount = async () => {
            if (!usesAppSignInRedirect()) {
                // Web: the return from a OneDrive sign-in, if this page load is one.
                await completeOneDriveWebRedirect();
                // Signed in through the web flow: MSAL has nothing to add.
                if (hasOneDriveWebSignIn()) return;
            }
            // Native: nothing to restore unless OneDrive was connected. (Web always
            // loads it: MSAL has to process a sign-in redirect in the page URL.)
            if (usesAppSignInRedirect() && !localStorage.getItem("onedrive-user-email")) return;
            const { initOneDrive, msalInstance } = await loadOneDrive();
            await initOneDrive();
            const account = msalInstance.getActiveAccount();
            if (account?.username) {
                setUserEmail(account.username);
                localStorage.setItem("onedrive-user-email", account.username);
            }
        };

        checkExistingAccount();

        return () => {
            window.removeEventListener("onedrive-oauth-success", handleOAuthSuccess);
        };
    }, []);

    const login = useCallback(async () => {
        try {
            const { loginToOneDrive } = await loadOneDrive();
            await loginToOneDrive();
            // In a redirect flow, this will navigate away and reload the application natively
        } catch (error) {
            console.error("OneDrive Login failed:", error);
            showError(t("Failed to connect to OneDrive."));
        }
    }, []);

    const doInternalSync = (forceResolution?: ForceResolution, cloudPayload?: string, providedPin?: string, silent: boolean = false): Promise<SyncResult> =>
        runCloudSync({
            provider: "onedrive",
            label: "OneDrive",
            lastSyncedKey: "onedrive-last-synced",
            successMessage: t("Notes synced with {{provider}}!", { provider: "OneDrive" }),
            failureMessage: t("{{provider}} sync failed. Please reconnect.", { provider: "OneDrive" }),
            permissionMessage: t("OneDrive denied Open Keep access to its folder. Disconnect OneDrive in Settings, then reconnect and allow access."),
            prepare: async () => (await loadOneDrive()).initOneDrive(),
            checkMasterKey: async () => (await loadOneDrive()).checkOneDriveMasterKey(),
            checkMasterKeyV2: async () => (await loadOneDrive()).checkOneDriveMasterKeyV2(),
            syncNotes: async (local, options) => (await loadOneDrive()).syncNotesWithOneDrive(local, options),
            classifyError: classifyOneDriveError,
            describeError: (error) => {
                switch (oneDriveUnreachable(error)) {
                    case "sign-in": return t("Couldn't reach OneDrive's sign-in service. Check your connection and try again.");
                    case "onedrive": return t("Couldn't reach OneDrive. Check your connection and try again.");
                    default: return null;
                }
            },
            onSynced: setLastSynced,
        }, { forceResolution, cloudPayload, providedPin, silent });

    const sync = useCallback(async (forceResolution?: "local" | "cloud" | "merge", cloudPayload?: string, providedPin?: string, silent: boolean = false): Promise<SyncResult> => {
        if (!userEmail) {
            showError(t("Please connect to OneDrive first."));
            return { status: "error", message: "Not connected" };
        }
        return await doInternalSync(forceResolution, cloudPayload, providedPin, silent);
    }, [userEmail]);

    const disconnect = useCallback(async () => {
        await (await loadOneDrive()).logoutFromOneDrive();
        setUserEmail(null);
        localStorage.removeItem("onedrive-user-email");
        localStorage.removeItem("onedrive-last-synced");
        clearKeepLocalPending("onedrive");
        setLastSynced(null);
        window.dispatchEvent(new Event("onedrive-user-updated"));
        showSuccess(t("Disconnected from OneDrive."));
    }, [setLastSynced]);

    // Memoised so the object's identity only changes with its contents;
    // Index.tsx lists it in effect deps.
    return useMemo(() => ({
        login,
        sync,
        disconnect,
        isSyncing,
        lastSynced,
        userEmail,
        isConnected: !!userEmail
    }), [login, sync, disconnect, isSyncing, lastSynced, userEmail]);
};


