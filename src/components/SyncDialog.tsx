// Copyright (c) 2026. Licensed under AGPLv3.
import React, { useMemo, useState, useRef } from "react";
import { dateLocale, t } from "@/i18n";
import { Rich } from "@/i18n/react";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
} from "@/components/ui/dialog";
import { Label } from "@/components/ui/label";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { useGoogleDrive } from "@/hooks/use-google-drive";
import { useOneDrive } from "@/hooks/use-one-drive";
import { useDropbox } from "@/hooks/use-dropbox";
import { useWebDav, type WebDavConnectInput } from "@/hooks/use-webdav";
import { useFolderSync, type PickedFolder } from "@/hooks/use-folder-sync";
import { isFolderSyncAvailable } from "@/lib/folder-access";
import EnableEncryptionDialog from "@/components/EnableEncryptionDialog";
import WebDavConnectForm from "@/components/WebDavConnectForm";
import { FULL_BUILD_PLAY_URL, FULL_BUILD_GITHUB_URL, areOAuthSyncProvidersAvailable, isSelfHosted } from "@/lib/build-flavor";

import { Loader2, Server, ArrowLeft, AlertCircle, Check, FolderSync } from "lucide-react";
import { GoogleDriveIcon, OneDriveIcon, DropboxIcon } from "@/components/icons/SyncProviderIcons";
import { showSuccess, showError } from "@/utils/toast";
import { loadNotes, type SyncConflictReason, type SyncResult } from "@/lib/note-storage";
import { disableEncryption } from "@/lib/encryption-pin";
import { isEncryptionEnabled, setCloudKeyCache, setCloudKeyPushPending } from "@/lib/pin";
import { getOwnV2File, setV2Push } from "@/lib/cloud-key-v2";
import { deleteProviderData, type CloudProviderName } from "@/lib/cloud-reset";
import { hasRecentOldWriter } from "@/lib/sync-data";
import { useBackToClose } from "@/hooks/use-back-to-close";
import { encryptionOffWording, pinRequiredText, providerInText } from "@/lib/sync-conflict-wording";

interface SyncDialogProps {
  isOpen: boolean;
  onClose: () => void;
}

type SyncService =
  | ReturnType<typeof useGoogleDrive>
  | ReturnType<typeof useOneDrive>
  | ReturnType<typeof useDropbox>
  | ReturnType<typeof useWebDav>
  | ReturnType<typeof useFolderSync>;

/**
 * When the last sync happened, in the app's language. Stored as an ISO time;
 * versions before 6.5 stored the device's own wording, which is shown as it is.
 */
const formatLastSynced = (stored: string): string => {
  if (!/^\d{4}-\d{2}-\d{2}T/.test(stored)) return stored;
  const date = new Date(stored);
  if (Number.isNaN(date.getTime())) return stored;
  return date.toLocaleString(dateLocale(), { dateStyle: "medium", timeStyle: "short" });
};

/** Typed to confirm "Start over". English in every language, like the app's other typed confirmations. */
const START_OVER_WORD = "DELETE";

const SyncDialog: React.FC<SyncDialogProps> = ({ isOpen, onClose }) => {
  const googleDrive = useGoogleDrive();
  const oneDrive = useOneDrive();
  const dropbox = useDropbox();
  const webDav = useWebDav();
  const folderSync = useFolderSync();
  const [showWebDavForm, setShowWebDavForm] = useState(false);
  // An empty folder picked while encryption is off: asks how to save the notes there.
  const [pickedFolder, setPickedFolder] = useState<PickedFolder | null>(null);
  const [isPasswordDialogOpen, setIsPasswordDialogOpen] = useState(false);

  const [conflictData, setConflictData] = useState<{ activeService: SyncService, cloudPayload: string, reason?: SyncConflictReason } | null>(null);
  const [providedPin, setProvidedPin] = useState("");
  // The field belongs to one kind of conflict: "Enter your PIN to sync" asks for
  // this device's PIN, a key mismatch for the encryption password. Start it empty
  // whenever the kind changes or the panel closes, so one is never offered as the other.
  const conflictKind = conflictData ? conflictData.reason ?? "conflict" : null;
  const [pinFieldKind, setPinFieldKind] = useState(conflictKind);
  if (pinFieldKind !== conflictKind) {
    setPinFieldKind(conflictKind);
    setProvidedPin("");
  }
  // "Start over": the typed confirmation, shown once the button is pressed.
  const [startOverText, setStartOverText] = useState<string | null>(null);
  const [localNotesCount, setLocalNotesCount] = useState<number | null>(null);

  // The count belongs to one conflict. Clear it first, so "Keep Local" stays off
  // until this conflict's count has loaded rather than trusting the last one's (C2-38).
  React.useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- resets per-conflict state (intentional)
    setLocalNotesCount(null);
    if (!conflictData) return;
    let cancelled = false;
    loadNotes()
      .then(notes => { if (!cancelled) setLocalNotesCount(notes.length); })
      .catch(() => { if (!cancelled) setLocalNotesCount(0); });
    return () => { cancelled = true; };
  }, [conflictData]);

  React.useEffect(() => {
    const handleGlobalConflict = ((e: CustomEvent) => {
      const { service, payload, reason } = e.detail;
      let activeSvc;
      if (service === 'onedrive') activeSvc = { ...oneDrive, name: "OneDrive" };
      else if (service === 'dropbox') activeSvc = { ...dropbox, name: "Dropbox" };
      else if (service === 'webdav') activeSvc = { ...webDav, name: "WebDAV" };
      else if (service === 'folder') activeSvc = { ...folderSync, name: "Folder" };
      else activeSvc = { ...googleDrive, name: "Google Drive" };
      
      setConflictData({ activeService: activeSvc, cloudPayload: payload, reason });
    }) as EventListener;

    window.addEventListener('open-sync-conflict', handleGlobalConflict);
    return () => window.removeEventListener('open-sync-conflict', handleGlobalConflict);
  }, [oneDrive, dropbox, googleDrive, webDav, folderSync]);
  useBackToClose("sync", isOpen, onClose, () => {
      // Back from the conflict view returns to the main sync view.
      if (!conflictData) return false;
      setConflictData(null);
      return true;
  });

  // Determine which service is active
  const activeService = useMemo(() => {
    if (googleDrive.isConnected) return { ...googleDrive, name: "Google Drive" };
    if (oneDrive.isConnected) return { ...oneDrive, name: "OneDrive" };
    if (dropbox.isConnected) return { ...dropbox, name: "Dropbox" };
    if (webDav.isConnected) return { ...webDav, name: "WebDAV" };
    if (folderSync.isConnected) return { ...folderSync, name: "Folder" };
    return null;
  }, [googleDrive.isConnected, oneDrive.isConnected, dropbox.isConnected, webDav.isConnected, folderSync.isConnected, googleDrive, oneDrive, dropbox, webDav, folderSync]);

  // Never synced with this provider on this device (no last-synced time yet).
  const isFirstConnect = !activeService?.lastSynced;
  const encryptionOff = encryptionOffWording(providerInText(activeService?.name ?? ""), isFirstConnect);

  const isAnySyncing = googleDrive.isSyncing || oneDrive.isSyncing || dropbox.isSyncing || webDav.isSyncing || folderSync.isSyncing;
  // Folder sync isn't a cloud, so the conflict panel words it differently.
  const isFolder = activeService?.name === "Folder";

  const connectWebDav = async (input: WebDavConnectInput) => {
    const result = await webDav.connect(input);
    if (result.status === "error") return;
    setShowWebDavForm(false);
    if (result.status === "conflict") {
      setConflictData({ activeService: webDav, cloudPayload: result.cloudPayload, reason: result.reason });
    }
  };

  const connectFolder = async (picked: PickedFolder) => {
    setPickedFolder(null);
    const result = await folderSync.connect(picked);
    if (result.status === "conflict") {
      setConflictData({ activeService: folderSync, cloudPayload: result.cloudPayload, reason: result.reason });
    }
  };

  const chooseFolder = async () => {
    const picked = await folderSync.pick();
    if (!picked) return;
    // A folder that already has a copy keeps that copy's setting: the sync asks for its password.
    if (picked.hasCopy || isEncryptionEnabled() || folderSync.isConnected) await connectFolder(picked);
    else setPickedFolder(picked);
  };

  const cancelFolder = () => {
    setPickedFolder(null);
    void folderSync.cancelPick();
  };

  const [justSynced, setJustSynced] = useState(false);
  const justSyncedTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  React.useEffect(() => {
    return () => {
      if (justSyncedTimeoutRef.current) clearTimeout(justSyncedTimeoutRef.current);
    };
  }, []);

  const runSync = async (sync: () => Promise<SyncResult | undefined>) => {
    if (!activeService) return;
    const result = await sync();
    if (result && result.status === "conflict" && 'cloudPayload' in result) {
      setConflictData({ activeService, cloudPayload: result.cloudPayload, reason: result.reason });
    } else if (result && result.status === "success") {
      if (justSyncedTimeoutRef.current) clearTimeout(justSyncedTimeoutRef.current);
      setJustSynced(true);
      justSyncedTimeoutRef.current = setTimeout(() => setJustSynced(false), 1200);
    }
  };

  const handleSync = () => runSync(async () => activeService?.sync());

  const applyResult = (result: SyncResult | undefined, service: SyncService) => {
    if (result?.status === "success") {
      setConflictData(null);
      setProvidedPin("");
      setStartOverText(null);
    } else if (result?.status === "conflict") {
      setConflictData({ activeService: service, cloudPayload: result.cloudPayload, reason: result.reason });
    }
  };

  const syncWithOwnPin = async () => {
    if (!conflictData) return;
    const result = await conflictData.activeService.sync(undefined, undefined, providedPin.trim());
    applyResult(result, conflictData.activeService);
  };

  // C2-22. Cloud encryption is one setting shared by every synced device, so the
  // only choices are to match the other device or to put the password back for everyone.
  const turnEncryptionOffHere = async () => {
    if (!conflictData) return;
    try {
      await disableEncryption();
    } catch (e) {
      console.error(e);
      showError(t("Failed to turn off encryption. Please try again."));
      return;
    }
    showSuccess(t("Encryption turned off on this device"));
    applyResult(await conflictData.activeService.sync(), conflictData.activeService);
  };

  const reEnableForAllDevices = async () => {
    if (!conflictData) return;
    // Treat the unencrypted copy's key file as this device's previous wrap, so the
    // next sync replaces it with this device's password wrap, and puts the
    // password's own file back. Other devices then get asked for the password.
    setCloudKeyCache(conflictData.cloudPayload);
    setCloudKeyPushPending(true);
    if (getOwnV2File()) setV2Push("upload");
    applyResult(await conflictData.activeService.sync(), conflictData.activeService);
  };

  // For when neither the cloud copy's password nor this device's notes can be had:
  // deletes the copy in this provider, then syncs this device's notes as a new one.
  const startOver = async () => {
    if (!conflictData || !activeService) return;
    try {
      await deleteProviderData(activeService.name as CloudProviderName);
    } catch (e) {
      console.error(e);
      showError(t("Couldn't delete the notes in {{provider}}. Please try again.", { provider: providerInText(activeService.name) }));
      return;
    }
    setStartOverText(null);
    applyResult(await conflictData.activeService.sync(), conflictData.activeService);
  };

  const resolveConflict = async (resolution: "local" | "cloud" | "merge") => {
    if (!conflictData) return;
    const result = await conflictData.activeService.sync(
      resolution,
      conflictData.cloudPayload,
      providedPin !== undefined ? providedPin.trim() : ""
    );
    if (result?.status === "success") {
      setConflictData(null);
      setProvidedPin("");
      setStartOverText(null);
    } else if (result?.status === "conflict") {
      setConflictData({
        activeService: conflictData.activeService,
        cloudPayload: result.cloudPayload,
        reason: result.reason
      });
    }
  };

  return (
    <Dialog open={isOpen} onOpenChange={onClose}>
      <DialogContent className="w-full h-full max-w-full sm:max-w-[425px] sm:h-auto sm:max-h-[85vh] sm:rounded-dialog !rounded-none sm:!rounded-dialog flex flex-col overflow-hidden bg-background sm:bg-surface-container-high text-text-primary border-0 sm:border pt-[max(var(--safe-area-inset-top,env(safe-area-inset-top,0px)),3.5rem)] sm:pt-6 pb-[max(var(--safe-area-inset-bottom,env(safe-area-inset-bottom,0px)),1.5rem)] px-6">
        <DialogHeader className="flex flex-row items-start gap-2 space-y-0 text-start">
          <Button variant="ghost" size="icon" onClick={onClose} className="touch-target shrink-0 mt-0 h-8 w-8">
              <ArrowLeft className="h-5 w-5 text-secondary rtl:-scale-x-100" />
              <span className="sr-only">{t("Back")}</span>
          </Button>
          <div className="flex flex-col gap-1">
            <DialogTitle>{t("Sync Options")}</DialogTitle>
            <DialogDescription>
              {t("Manage your cloud sync connections and settings.")}
            </DialogDescription>
          </div>
        </DialogHeader>
        <div className="grid gap-4 py-4 min-h-0 overflow-y-auto -mx-6 px-6">
          <div className="flex flex-col gap-4">
            <Label>{t("Cloud Sync")}</Label>



            <p className="text-sm text-text-primary">
              {t("Sync your notes to a cloud provider to keep them backed up and accessible.")}
            </p>

            {!activeService && showWebDavForm ? (
              <WebDavConnectForm onConnect={connectWebDav} onCancel={() => setShowWebDavForm(false)} />
            ) : !activeService && pickedFolder ? (
              <div className="flex flex-col gap-4 border rounded-md p-4 bg-muted/50">
                <div className="flex flex-col gap-1">
                  <h3 className="font-semibold text-lg text-text-primary">{t("Protect the notes in this folder?")}</h3>
                  <span className="text-sm break-all" dir="auto">{pickedFolder.name}</span>
                </div>
                <p className="text-sm text-muted-foreground leading-relaxed">
                  {t("Without an encryption password, anyone who can open this folder can read your notes, on every device it's copied to.")}
                </p>
                <p className="text-sm text-muted-foreground leading-relaxed">
                  {t("Already syncing this folder from another device? Cancel, wait until its files have been copied here, then choose the folder again.")}
                </p>
                <div className="flex flex-col gap-3 mt-2">
                  <Button onClick={() => setIsPasswordDialogOpen(true)}>{t("Set an Encryption Password")}</Button>
                  <Button variant="outline" onClick={() => connectFolder(pickedFolder)}>{t("Continue Without Encryption")}</Button>
                  <Button variant="ghost" onClick={cancelFolder}>{t("Cancel")}</Button>
                </div>
              </div>
            ) : !activeService ? (
              <div className="flex flex-col gap-2">
                {/* Self-hosted: WebDAV only (see lib/build-flavor.ts). */}
                {isSelfHosted ? null : googleDrive.isAvailable ? (
                  <Button
                    onClick={async () => {
                      showSuccess(t("Initiating Google Login..."));
                      const result = await googleDrive.login();
                      if (result && result.status === "conflict" && 'cloudPayload' in result) {
                        setConflictData({ activeService: googleDrive, cloudPayload: result.cloudPayload, reason: result.reason });
                      }
                    }}
                    className="w-full justify-start whitespace-normal h-auto min-h-10 py-2 text-start"
                    variant="outline"
                    type="button"
                  >
                    <GoogleDriveIcon className="me-2 h-4 w-4" />{" "}{t("Sync with Google Drive")}
                  </Button>
                ) : (
                  <div className="flex flex-col gap-1">
                    <Button className="w-full justify-start whitespace-normal h-auto min-h-10 py-2 text-start" variant="outline" type="button" disabled>
                      <GoogleDriveIcon className="me-2 h-4 w-4" />{" "}{t("Sync with Google Drive")}
                    </Button>
                    <p className="text-xs text-muted-foreground px-1">
                      <Rich
                        text={t("Google Drive sync is available in the full build at <play>Google Play</play> or <github>GitHub</github>.")}
                        tags={{
                          play: (text) => (
                            <a href={FULL_BUILD_PLAY_URL} target="_blank" rel="noreferrer" className="underline">{text}</a>
                          ),
                          github: (text) => (
                            <a href={FULL_BUILD_GITHUB_URL} target="_blank" rel="noreferrer" className="underline">{text}</a>
                          ),
                        }}
                      />
                    </p>
                  </div>
                )}
                {areOAuthSyncProvidersAvailable && (
                  <>
                    <Button onClick={() => oneDrive.login()} className="w-full justify-start whitespace-normal h-auto min-h-10 py-2 text-start" variant="outline" type="button">
                      <OneDriveIcon className="me-2 h-4 w-4" />{" "}{t("Sync with OneDrive")}
                    </Button>
                    <Button onClick={() => dropbox.login()} className="w-full justify-start whitespace-normal h-auto min-h-10 py-2 text-start" variant="outline" type="button">
                      <DropboxIcon className="me-2 h-4 w-4" />{" "}{t("Sync with Dropbox")}
                    </Button>
                  </>
                )}
                <Button onClick={() => setShowWebDavForm(true)} className="w-full justify-start whitespace-normal h-auto min-h-10 py-2 text-start" variant="outline" type="button">
                  <Server className="me-2 h-4 w-4" />{" "}{t("Sync with WebDAV (Nextcloud, etc.)")}
                </Button>
                <div className="flex flex-col gap-1">
                  <Button onClick={chooseFolder} disabled={!isFolderSyncAvailable()} className="w-full justify-start whitespace-normal h-auto min-h-10 py-2 text-start" variant="outline" type="button">
                    <FolderSync className="me-2 h-4 w-4" />{" "}{t("Sync with a Folder (Syncthing, etc.)")}
                  </Button>
                  <p className="text-xs text-muted-foreground px-1">
                    {isFolderSyncAvailable()
                      ? t("Saves your notes in a folder you choose. Use Syncthing or another app to copy it between your devices.")
                      : window.isSecureContext
                        ? t("This browser can't sync with a folder. Use Chrome or Edge, the Open Keep app, or WebDAV.")
                        : t("Syncing with a folder needs an HTTPS address.")}
                  </p>
                </div>
              </div>
            ) : conflictData?.reason === "pin_required" ? (
              <div className="flex flex-col gap-4 py-2 border rounded-md p-4 bg-muted/50">
                <div className="flex items-center gap-2">
                  <AlertCircle className="h-5 w-5 text-warning" />
                  <h3 className="font-semibold text-lg text-text-primary">{t("Enter your PIN to sync")}</h3>
                </div>
                <p className="text-sm text-muted-foreground leading-relaxed">
                  {pinRequiredText(providerInText(activeService.name), isFirstConnect)}
                </p>
                {/* iOS zooms the page in on a focused field smaller than 16px, and can stay
                    zoomed. Keep these PIN and password fields at text-body-lg. */}
                <input
                  type="password"
                  inputMode="numeric"
                  pattern="[0-9]*"
                  value={providedPin}
                  onChange={e => setProvidedPin(e.target.value)}
                  onKeyDown={e => { if (e.key === "Enter" && providedPin) syncWithOwnPin(); }}
                  placeholder={t("PIN")}
                  className="border rounded px-2 py-1 bg-background text-body-lg"
                  autoFocus
                />
                <div className="flex flex-col gap-3 mt-2">
                  <Button onClick={syncWithOwnPin} disabled={isAnySyncing || !providedPin}>
                    {isAnySyncing && <Loader2 className="me-2 h-4 w-4 animate-spin" />}
                    {t("Sync")}
                  </Button>
                  <Button variant="ghost" onClick={() => setConflictData(null)} disabled={isAnySyncing}>
                    {t("Cancel")}
                  </Button>
                </div>
              </div>
            ) : conflictData?.reason === "encryption_disabled_elsewhere" ? (
              <div className="flex flex-col gap-4 py-2 border rounded-md p-4 bg-muted/50">
                <div className="flex items-center gap-2">
                  <AlertCircle className="h-5 w-5 text-warning" />
                  <h3 className="font-semibold text-lg text-text-primary">{encryptionOff.title}</h3>
                </div>
                <p className="text-sm text-muted-foreground leading-relaxed">
                  {encryptionOff.explanation}
                </p>
                <ul className="text-sm text-muted-foreground list-disc ps-5 space-y-1">
                  <li><Rich text={encryptionOff.turnOffHere} tags={{ b: (text) => <strong>{text}</strong> }} /></li>
                  <li><Rich text={encryptionOff.turnOnForAll} tags={{ b: (text) => <strong>{text}</strong> }} /></li>
                </ul>
                <div className="flex flex-col gap-3 mt-2">
                  <Button variant="outline" onClick={turnEncryptionOffHere} disabled={isAnySyncing}>
                    {isAnySyncing && <Loader2 className="me-2 h-4 w-4 animate-spin" />}
                    {t("Turn Off Encryption Here Too")}
                  </Button>
                  <Button onClick={reEnableForAllDevices} disabled={isAnySyncing}>
                    {isAnySyncing && <Loader2 className="me-2 h-4 w-4 animate-spin" />}
                    {encryptionOff.turnOnForAllButton}
                  </Button>
                  <Button variant="ghost" onClick={() => setConflictData(null)} disabled={isAnySyncing}>
                    {t("Cancel")}
                  </Button>
                </div>
              </div>
            ) : conflictData ? (
              <div className="flex flex-col gap-4 py-2 border rounded-md p-4 bg-muted/50">
                <div className="flex items-center gap-2 text-destructive">
                  <AlertCircle className="h-5 w-5" />
                  <h3 className="font-semibold text-lg text-text-primary">{t("Sync Conflict Detected")}</h3>
                </div>
                <p className="text-sm text-muted-foreground leading-relaxed">
                  {isFolder ? t("Notes were found in this folder. Which version would you like to keep?") : t("Cloud data was found. Which version would you like to keep?")}{" "}
                  <Rich
                    text={isFolder
                      ? t("Choosing <b>Folder</b> will replace the notes on this device with the folder's.")
                      : t("Choosing <b>Cloud</b> will replace your local notes with the cloud backup.")}
                    tags={{ b: (text) => <strong>{text}</strong> }}
                  />{" "}
                  <Rich
                    text={isFolder
                      ? t("Choosing <b>Local</b> will replace the folder's notes with this device's.")
                      : t("Choosing <b>Local</b> will overwrite the cloud with your device's notes.")}
                    tags={{ b: (text) => <strong>{text}</strong> }}
                  />
                  {localNotesCount !== null && (
                    <span className="block mt-2 font-semibold">
                      {t("Local notes: {{number}}", { number: localNotesCount })}
                    </span>
                  )}
                </p>
                <p className="text-sm font-medium text-text-primary">{t("How would you like to resolve this?")}</p>
                
                {conflictData.reason === "key_mismatch" && (
                  <div className="flex flex-col gap-2 mt-2 p-3 bg-warning/10 border border-warning/50 rounded-md">
                    <Label className="text-warning">{isFolder ? t("🔐 The folder's notes are encrypted") : t("🔐 Cloud notes are encrypted")}</Label>
                    <p className="text-xs text-warning/90 mb-1">
                      {isFolder
                        ? isEncryptionEnabled()
                          ? t("Enter the encryption password you use on your other device.")
                          : t("Enter the encryption password you use on your other device. This turns encryption on here too.")
                        : isEncryptionEnabled()
                        ? t("Enter your encryption password to open your cloud notes. If you set up encryption before it had a password, it's the PIN you used then.")
                        : t("Enter your encryption password to open your cloud notes. This turns encryption on here too. If you set up encryption before it had a password, it's the PIN you used then.")}
                    </p>
                    <input
                      type="password"
                      autoComplete="current-password"
                      value={providedPin}
                      onChange={e => setProvidedPin(e.target.value)}
                      placeholder={t("Encryption password")}
                      className="border rounded px-2 py-1 bg-background text-body-lg"
                      autoFocus
                    />
                  </div>
                )}
                
                <div className="flex flex-col gap-3 mt-2">
                  <Button 
                    variant="default" 
                    onClick={() => resolveConflict("merge")}
                    disabled={isAnySyncing}
                  >
                     {isAnySyncing && <Loader2 className="me-2 h-4 w-4 animate-spin" />}
                    {t("Merge Both Together (Keep All Notes)")}
                  </Button>
                  <Button 
                    variant="destructive" 
                    onClick={() => resolveConflict("cloud")}
                    disabled={isAnySyncing}
                  >
                     {isAnySyncing && <Loader2 className="me-2 h-4 w-4 animate-spin" />}
                    {isFolder ? t("Keep Folder Data (Deletes Local Notes)") : t("Keep Cloud Data (Deletes Local Notes)")}
                  </Button>
                  <Button 
                    variant="outline" 
                    onClick={() => resolveConflict("local")}
                    // Off until the count has loaded (null), not only when it's 0 (C1-27).
                    disabled={isAnySyncing || !localNotesCount}
                  >
                     {isAnySyncing && <Loader2 className="me-2 h-4 w-4 animate-spin" />}
                    {isFolder ? t("Keep Local Data (Overwrites Folder)") : t("Keep Local Data (Overwrites Cloud)")}
                  </Button>
                  {conflictData.reason === "key_mismatch" && (startOverText === null ? (
                    <Button
                      variant="ghost"
                      className="text-destructive hover:text-destructive"
                      onClick={() => setStartOverText("")}
                      disabled={isAnySyncing}
                    >
                      {t("Forgot your encryption password? Start over")}
                    </Button>
                  ) : (
                    <div className="flex flex-col gap-2 p-3 border border-destructive/50 rounded-md">
                      <p className="text-sm text-destructive">
                        {isFolder
                          ? t("This permanently deletes your notes in this folder, on every device it's copied to, then saves the notes on this device there. Notes that are only in the folder are lost.")
                          : t("This permanently deletes your notes in {{provider}}, then uploads the notes on this device. Notes that are only in the cloud are lost.", { provider: activeService.name })}{" "}
                        <Rich
                          text={t("Please type <b>{{word}}</b> to confirm this action.", { word: START_OVER_WORD })}
                          tags={{ b: (word) => <strong dir="ltr">{word}</strong> }}
                        />
                      </p>
                      <input
                        value={startOverText}
                        onChange={e => setStartOverText(e.target.value)}
                        dir="ltr"
                        autoCapitalize="characters"
                        placeholder={START_OVER_WORD}
                        className="border rounded px-2 py-1 bg-background text-body-lg rtl:text-right"
                      />
                      <Button
                        variant="destructive"
                        onClick={startOver}
                        disabled={isAnySyncing || startOverText !== START_OVER_WORD}
                      >
                        {isAnySyncing && <Loader2 className="me-2 h-4 w-4 animate-spin" />}
                        {isFolder ? t("Delete the Folder's Notes and Start Over") : t("Delete Cloud Notes and Start Over")}
                      </Button>
                    </div>
                  ))}
                  <Button 
                    variant="ghost" 
                    onClick={() => { setConflictData(null); setStartOverText(null); }}
                    disabled={isAnySyncing}
                  >
                    {t("Cancel")}
                  </Button>
                </div>
              </div>
            ) : (
              <div className="flex flex-col gap-3 border rounded-md p-4 bg-muted/50 text-text-primary">
                <div className="flex flex-col gap-1">
                  <span className="text-sm font-medium">{isFolder ? t("Syncing with a folder") : t("Connected to {{provider}}", { provider: activeService.name })}</span>
                  {/* An account email keeps its own direction. WebDAV's is a translated
                      sentence ("alice on cloud.example.com"), so it follows the app's. */}
                  <span className="text-sm break-all" dir={activeService.name === "WebDAV" ? undefined : "auto"}>
                    {activeService.userEmail || t("Connected")}
                  </span>
                </div>

                <div className="flex flex-col gap-1">
                  <span className="text-sm font-medium">{t("Last Synced")}</span>
                  <span className="text-sm text-text-primary">
                    {activeService.lastSynced ? formatLastSynced(activeService.lastSynced) : t("Never")}
                  </span>
                </div>

                {isFolder && folderSync.status !== "ok" && (
                  <div className="flex flex-col gap-2 p-3 bg-warning/10 border border-warning/50 rounded-md text-sm">
                    <p>
                      {folderSync.status === "waiting"
                        ? t("Waiting for your notes to arrive in this folder. They sync here once all the files have been copied.")
                        : folderSync.status === "permission"
                          ? t("Your browser needs your permission to open the sync folder again.")
                          : t("Open Keep can't open your sync folder. If you moved or renamed it, choose it again in Sync Options.")}
                    </p>
                    {folderSync.status === "waiting" && (
                      <Button variant="outline" size="sm" className="self-start" onClick={() => runSync(folderSync.syncWithoutWaiting)} disabled={isAnySyncing}>
                        {t("Continue Anyway")}
                      </Button>
                    )}
                    {folderSync.status === "permission" && (
                      <Button variant="outline" size="sm" className="self-start" onClick={handleSync} disabled={isAnySyncing}>
                        {t("Reconnect Folder")}
                      </Button>
                    )}
                    {folderSync.status === "unavailable" && (
                      <Button variant="outline" size="sm" className="self-start" onClick={chooseFolder} disabled={isAnySyncing}>
                        {t("Choose Folder Again")}
                      </Button>
                    )}
                  </div>
                )}

                {/* Read at render: a sync re-renders the dialog (lastSynced changes). */}
                {hasRecentOldWriter() && (
                  <p className="text-sm text-muted-foreground flex gap-2">
                    <AlertCircle className="h-4 w-4 shrink-0 mt-0.5 text-warning" />
                    {t("Another device synced here with an older version of Open Keep. Update Open Keep on all your devices, so they can use your encryption password.")}
                  </p>
                )}

                <div className="flex gap-2 mt-2">
                  <Button
                    variant="outline"
                    onClick={handleSync}
                    disabled={isAnySyncing}
                    className={cn(
                      "flex-1 text-text-primary transition-colors duration-md3-short4 ease-md3-standard",
                      justSynced && "bg-success hover:bg-success border-success text-success-foreground"
                    )}
                  >
                    {activeService.isSyncing ? (
                      <Loader2 className="me-2 h-4 w-4 animate-spin" />
                    ) : justSynced ? (
                      <Check className="me-2 h-4 w-4" />
                    ) : null}
                    {activeService.isSyncing ? t("Syncing...") : justSynced ? t("Synced") : t("Sync Now")}
                  </Button>
                  <Button
                    variant="outline"
                    className="bg-secondary"
                    onClick={activeService.disconnect}
                    disabled={isAnySyncing}
                  >
                    {t("Disconnect")}
                  </Button>
                </div>
              </div>
            )}
          </div>
        </div>
      </DialogContent>
      <EnableEncryptionDialog
        isOpen={isPasswordDialogOpen}
        onClose={() => {
          setIsPasswordDialogOpen(false);
          // Closed without setting one: back to the choice.
          if (pickedFolder && isEncryptionEnabled()) void connectFolder(pickedFolder);
        }}
      />
    </Dialog>
  );
};

export default SyncDialog;