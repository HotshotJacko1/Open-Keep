// Copyright (c) 2026. Licensed under AGPLv3.
import React, { useState, useRef, useEffect } from "react";
import { formatNumber, t, timeAgo } from "@/i18n";
import {
  Dialog,
  DialogContent,
} from "@/components/ui/dialog";
import { safeRandomUUID } from "@/lib/utils";
import { Switch } from "@/components/ui/switch";
import { useTheme } from "@/context/theme-provider";
import PageHeader from "@/components/PageHeader";
import { ConnectedButtons, SettingsGroup, SettingsLabel, SettingsRow } from "@/components/SettingsList";
import {
  Upload,
  Download,
  Loader2,
  Shield,
  FileText,
  Mail,
  MessageSquare,
  Fingerprint,
  Hash,
  CloudSync,
  Laptop,
  Type,
  Bot,
  Power,
  KeyRound,
} from "lucide-react";
import SyncDialog from "./SyncDialog";
import LanguageSettings from "./LanguageSettings";
import AiAssistantDialog from "./AiAssistantDialog";
import { McpBridgeState } from "@/hooks/use-mcp-bridge";
import ChangePinDialog from "./ChangePinDialog";
import ChangeEncryptionPasswordDialog from "./ChangeEncryptionPasswordDialog";
import AppLockDialog from "./AppLockDialog";
import { usesIosBranding } from "@/lib/ios-branding";
import GoogleKeepMigrationGuide from "./GoogleKeepMigrationGuide";
import ChangelogDialog from "./ChangelogDialog";
import LegalDialog from "./LegalDialog";
import DesktopStartupSettings from "./DesktopStartupSettings";
import CheckForUpdatesButton from "./CheckForUpdatesButton";
import InstallAppSettings from "./InstallAppSettings";
import SupportDialog from "./SupportDialog";
import { isPlayBillingAvailable } from "@/lib/play-billing";
import { KOFI_URL, canLinkToKofi } from "@/lib/launch-prompts";
import kofiLogo from "@/Assets/kofi-logo.png";
import EnableEncryptionDialog from "./EnableEncryptionDialog";
import DisableEncryptionDialog from "./DisableEncryptionDialog";
import { useSession } from "@/context/session-provider";
import { Note } from "@/types/note";
import JSZip from "jszip";
import { saveFile } from "@/lib/save-file";
import { showSuccess, showError } from "@/utils/toast";
import { Capacitor } from "@capacitor/core";
import { desktopOs, hasNativeStorage, isDesktopApp } from "@/lib/platform";
import { getDesktopInfo, quitDesktopApp } from "@/lib/desktop-info";
import { getWidgetTheme, setWidgetTheme, type WidgetTheme } from "@/lib/widget-options";
import { Filesystem, Directory, Encoding } from "@capacitor/filesystem";
import { clearExportCache, exportCachePath } from "@/lib/export-cache";
import { Share } from "@capacitor/share";
import { ImportManager } from "@/utils/import-manager";
import { addNotesToZip } from "@/utils/note-export";
import { ImportInput, ImportInputFile } from "@/types/import";
import { App } from "@capacitor/app";
import { Device } from "@capacitor/device";
import { supabase } from "@/integrations/supabase/client";
import { useBackToClose } from "@/hooks/use-back-to-close";
import { ENCRYPTION_CHANGED_EVENT, isAppLockEnabled, isEncryptionEnabled as readEncryptionEnabled, isPinKeyEnabled } from "@/lib/pin";

// Import limits. Generous next to the note limits in lib/note-limits.ts:
// a real Keep Takeout is thousands of small JSON files.
const IMPORT_MAX_FILES = 20_000;
const IMPORT_MAX_FILE_CHARS = 5 * 1024 * 1024;
const IMPORT_MAX_TOTAL_CHARS = 200 * 1024 * 1024;

interface SettingsDialogProps {
  isOpen: boolean;
  onClose: () => void;
  notes: Note[];
  onImportNotes: (notes: Note[]) => void;
  aiBridge: McpBridgeState;
  /** The connected sync provider, or null when sync is off. */
  syncService: { name: string; userEmail?: string | null; lastSynced: string | null } | null;
}

/** "Dropbox, synced 2 minutes ago". */
const syncStatus = (service: SettingsDialogProps["syncService"]): string => {
  if (!service) return t("Off");
  // A folder is shown by its own name.
  const provider = (service.name === "Folder" && service.userEmail) || service.name;
  // Versions before 6.5 stored the time in the device's own wording, which isn't a date.
  const synced = service.lastSynced ? Date.parse(service.lastSynced) : NaN;
  return Number.isNaN(synced)
    ? t("Connected to {{provider}}", { provider })
    : t("{{provider}}, synced {{when}}", { provider, when: timeAgo(synced) });
};

const SettingsDialog: React.FC<SettingsDialogProps> = ({ isOpen, onClose, notes, onImportNotes, aiBridge, syncService }) => {
  const { theme, setTheme } = useTheme();
  const [widgetTheme, setWidgetThemeState] = useState<WidgetTheme>(getWidgetTheme);
  const [isSyncDialogOpen, setIsSyncDialogOpen] = useState(false);
  const [isAiAssistantOpen, setIsAiAssistantOpen] = useState(false);
  const [defaultTypingArea, setDefaultTypingArea] = useState<"title" | "body">(
    () => (localStorage.getItem("default-typing-area") as "title" | "body") || "body"
  );

  useEffect(() => {
    localStorage.setItem("default-typing-area", defaultTypingArea);
  }, [defaultTypingArea]);
  const [isAppLockDialogOpen, setIsAppLockDialogOpen] = useState(false);
  const [isChangePinDialogOpen, setIsChangePinDialogOpen] = useState(false);
  const [isChangePasswordDialogOpen, setIsChangePasswordDialogOpen] = useState(false);
  const [isEnableEncryptionDialogOpen, setIsEnableEncryptionDialogOpen] = useState(false);
  const [isDisableEncryptionDialogOpen, setIsDisableEncryptionDialogOpen] = useState(false);
  const [isEncryptionEnabled, setIsEncryptionEnabled] = useState(false);
  // Linux with no system keyring: the PIN is asked at each start (desktop.rs).
  const [noKeyring, setNoKeyring] = useState(false);
  // The PIN locks this device's key (App Lock on a phone or desktop, or encryption set up before the split).
  const [hasDevicePin, setHasDevicePin] = useState(false);
  // In the browser, a PIN that locks the key is asked for at every launch.
  // Read at render: closing the App Lock dialog re-renders this one.
  const isAppLockOn = isAppLockEnabled() || (hasDevicePin && !hasNativeStorage());
  const [isKeepGuideOpen, setIsKeepGuideOpen] = useState(false);
  const [isImporting, setIsImporting] = useState(false);
  const [isExporting, setIsExporting] = useState(false);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const { session } = useSession();
  const user = session?.user;
  const [appVersion, setAppVersion] = useState<string>("...");
  const [pinCode, setPinCode] = useState<string | null>(null);

  useEffect(() => {
    if (!isDesktopApp()) return;
    let cancelled = false;
    getDesktopInfo()
      .then((info) => { if (!cancelled) setNoKeyring(!info.keyringAvailable); })
      .catch((e) => console.warn("Could not read the desktop info:", e));
    return () => { cancelled = true; };
  }, []);

  useEffect(() => {
    const fetchPin = async () => {
      if (user?.id) {
        const { data, error } = await supabase
          .from('open_keep_user_entitlements')
          .select('pin_code')
          .eq('user_id', user.id)
          .single();
        if (data && data.pin_code) {
          setPinCode(data.pin_code.toString());
        } else if (error && error.code !== 'PGRST116') {
          console.error('Error fetching pin:', error);
        }
      }
    };
    if (isOpen) {
      fetchPin();
      // eslint-disable-next-line react-hooks/set-state-in-effect -- refreshes settings state from storage each time the dialog opens (intentional)
      setIsEncryptionEnabled(readEncryptionEnabled());
      setHasDevicePin(isPinKeyEnabled());
    }
  }, [user?.id, isOpen]);

  // A sync conflict choice can turn encryption on or off while Settings is open.
  useEffect(() => {
    const handleChange = () => {
      setIsEncryptionEnabled(readEncryptionEnabled());
      setHasDevicePin(isPinKeyEnabled());
    };
    window.addEventListener(ENCRYPTION_CHANGED_EVENT, handleChange);
    return () => window.removeEventListener(ENCRYPTION_CHANGED_EVENT, handleChange);
  }, []);

  useEffect(() => {
    const getAppInfo = async () => {
      if (!Capacitor.isNativePlatform()) {
        setAppVersion(__APP_VERSION__);
        return;
      }
      try {
        const info = await App.getInfo();
        setAppVersion(info.version);
      } catch (error) {
        console.error("Failed to get app info:", error);
        setAppVersion("1.0.2"); // Fallback
      }
    };
    getAppInfo();
  }, []);

  useBackToClose("settings", isOpen, onClose);

  React.useEffect(() => {
    const handleGlobalConflict = () => {
      setIsSyncDialogOpen(true);
    };
    window.addEventListener('open-sync-conflict', handleGlobalConflict);
    return () => window.removeEventListener('open-sync-conflict', handleGlobalConflict);
  }, []);

  const handleImportClick = () => {
    fileInputRef.current?.click();
  };

  const handleFileChange = async (event: React.ChangeEvent<HTMLInputElement>) => {
    const files = event.target.files;
    if (!files || files.length === 0) return;

    setIsImporting(true);
    try {
      const inputFiles: ImportInputFile[] = [];
      let totalBytes = 0;

      // Bounds on what an import may pull into memory, so a zip bomb or a huge
      // archive fails with a clear message instead of freezing the WebView.
      const addInputFile = (name: string, content: string) => {
        if (inputFiles.length >= IMPORT_MAX_FILES) {
          throw new Error(t("Too many files to import (limit {{limit}}).", { limit: formatNumber(IMPORT_MAX_FILES) }));
        }
        if (content.length > IMPORT_MAX_FILE_CHARS) {
          throw new Error(t("\"{{file}}\" is too large to import.", { file: name }));
        }
        totalBytes += content.length;
        if (totalBytes > IMPORT_MAX_TOTAL_CHARS) {
          throw new Error(t("Import is too large. Try importing it in smaller parts."));
        }
        inputFiles.push({ name, content });
      };

      // We need to read zip contents or direct file contents
      for (let i = 0; i < files.length; i++) {
        const file = files[i];
        if (file.name.endsWith('.md') || file.name.endsWith('.json')) {
          if (file.size > IMPORT_MAX_FILE_CHARS) {
            throw new Error(t("\"{{file}}\" is too large to import.", { file: file.name }));
          }
          addInputFile(file.name, await file.text());
        } else if (file.name.endsWith('.zip')) {
          const zip = await JSZip.loadAsync(file);
          const entries = Object.values(zip.files).filter(
            (zipEntry) => !zipEntry.dir
              && (zipEntry.name.endsWith('.md') || zipEntry.name.endsWith('.json'))
              // macOS metadata copies, not notes (C3-37)
              && !/(^|\/)(__MACOSX\/|\._)/.test(zipEntry.name)
          );
          if (inputFiles.length + entries.length > IMPORT_MAX_FILES) {
            throw new Error(t("Too many files to import (limit {{limit}}).", { limit: formatNumber(IMPORT_MAX_FILES) }));
          }

          // Reject on the sizes the zip declares before inflating anything.
          // JSZip keeps them on the private _data field; the post-read checks
          // in addInputFile still catch an archive that lies about them.
          const declaredSize = (zipEntry: JSZip.JSZipObject) =>
            (zipEntry as unknown as { _data?: { uncompressedSize?: number } })._data?.uncompressedSize ?? 0;
          let declaredTotal = totalBytes;
          for (const zipEntry of entries) {
            const size = declaredSize(zipEntry);
            if (size > IMPORT_MAX_FILE_CHARS) {
              throw new Error(t("\"{{file}}\" is too large to import.", { file: zipEntry.name }));
            }
            declaredTotal += size;
          }
          if (declaredTotal > IMPORT_MAX_TOTAL_CHARS) {
            throw new Error(t("Import is too large. Try importing it in smaller parts."));
          }

          for (const zipEntry of entries) {
            const content = await zipEntry.async("string");
            addInputFile(zipEntry.name.split('/').pop() || zipEntry.name, content);
          }
        }
      }

      const inputData: ImportInput = { files: inputFiles };
      const manager = new ImportManager();
      const result = await manager.run(inputData);

      if (result.notes.length > 0) {
        // We ensure a valid ID for notes just in case
        const mappedNotes: Note[] = result.notes.map(n => ({
          ...n,
          id: n.id || safeRandomUUID(),
          // Stored and synced, so English like the rest of a note.
          title: n.title || "Untitled",
          content: n.content || "",
          tags: n.tags || [],
          isPinned: !!n.isPinned,
          isArchived: !!n.isArchived,
          createdAt: n.createdAt || Date.now(),
          updatedAt: n.updatedAt || Date.now()
        }));

        onImportNotes(mappedNotes);
        const sentences = [
          t("Imported {{count}} notes from {{source}}.", { count: result.report.notesImported, source: result.report.source }),
          t("Created {{count}} tags.", { count: result.report.tagsCreated }),
        ];
        if (result.report.filesSkipped > 0) {
          sentences.push(t("Skipped {{count}} unrecognised files.", { count: result.report.filesSkipped }));
        }
        showSuccess(sentences.join(" "));
      } else {
        showError(t("No valid notes found to import."));
      }
    } catch (error: unknown) {
      console.error("Import error:", error);
      showError(t("Import Error: {{message}}", { message: (error as Error).message || t("Failed to import notes") }));
    } finally {
      setIsImporting(false);
      // Reset input
      if (fileInputRef.current) {
        fileInputRef.current.value = '';
      }
    }
  };


  const handleExportAll = async () => {
    // Binned notes are excluded here for the same reason as Index.tsx's
    // handleExportAllNotes: the frontmatter carries no "deleted" flag, so an
    // exported bin note is indistinguishable from a live one and comes back as
    // a live note on re-import.
    const exportableNotes = notes.filter((note) => !note.isDeleted);
    const binnedCount = notes.length - exportableNotes.length;

    if (exportableNotes.length === 0) {
      showError(t("No notes to export"));
      return;
    }

    setIsExporting(true);
    try {
      const zip = new JSZip();

      await addNotesToZip(zip, exportableNotes);

      const filename = `open-keep-export-${new Date().toISOString().split('T')[0]}.zip`;

      if (Capacitor.isNativePlatform()) {
        const contentBase64 = await zip.generateAsync({ type: "base64" });

        await clearExportCache();
        const result = await Filesystem.writeFile({
          path: exportCachePath(filename),
          data: contentBase64,
          directory: Directory.Cache,
          recursive: true
        });

        await Share.share({
          title: t("Export All Notes"),
          text: t("Exporting all notes"),
          url: result.uri,
          dialogTitle: t("Export All Notes")
        });

        showSuccess(
          binnedCount > 0
            ? t("Export ready ({{count}} in the bin were not included)", { count: binnedCount })
            : t("Export ready")
        );
      } else {
        const content = await zip.generateAsync({ type: "blob" });
        // False when the desktop Save As dialog was cancelled: nothing was exported.
        if (!await saveFile(content, filename, [{ name: t("Zip archive"), extensions: ["zip"] }])) return;
        showSuccess(
          binnedCount > 0
            ? t("All notes exported ({{count}} in the bin were not included)", { count: binnedCount })
            : t("All notes exported successfully")
        );
      }
    } catch (error) {
      console.error("Export error:", error);
      showError(t("Failed to export notes"));
    } finally {
      setIsExporting(false);
    }
  };

  const handleFeedbackEmail = async () => {
    try {
      const platformString = isDesktopApp() ? `${desktopOs()}-desktop` : Capacitor.getPlatform();
      const isNative = Capacitor.isNativePlatform();
      const info = isNative ? await Device.getInfo() : null;
      const appInfo = isNative ? await App.getInfo() : null;
      // The email stays English: the developer reads it.
      const subject = "Open Keep App";
      const emailRecipient = "jack@openkeep.net";

      const emailBody = `Platform: ${platformString}
Device make: ${info?.manufacturer || 'Unknown'}
Device model: ${info?.model || 'Unknown'}
App version: ${appInfo?.version || (isDesktopApp() ? __APP_VERSION__ : 'Web')}
Support code: ${pinCode || 'Not set'}`;

      const mailtoUrl = `mailto:${emailRecipient}?subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(emailBody)}`;

      // Copy to clipboard
      await navigator.clipboard.writeText(emailRecipient);
      showSuccess(t("Email address copied to clipboard"));

      // Open mail client
      window.location.href = mailtoUrl;
    } catch (error) {
      console.error("Feedback error:", error);
      // Fallback if device info fails
      window.location.href = "mailto:jack@openkeep.net?subject=Open%20Keep%20App";
    }
  };


  return (
    <>
      <Dialog open={isOpen} onOpenChange={onClose}>
        <DialogContent
          aria-describedby={undefined}
          className="page-dialog w-full h-full max-w-full sm:max-w-[425px] sm:h-auto sm:max-h-[85vh] sm:rounded-dialog !rounded-none sm:!rounded-dialog flex flex-col overflow-hidden bg-background sm:bg-surface-container-high text-text-primary border-0 sm:border pt-[max(var(--safe-area-inset-top,env(safe-area-inset-top,0px)),0.75rem)] sm:pt-4 pb-[max(var(--safe-area-inset-bottom,env(safe-area-inset-bottom,0px)),1.5rem)] px-6"
        >
          <PageHeader title={t("Settings")} onBack={onClose} />
          <div className="flex min-h-0 flex-col gap-6 overflow-y-auto -mx-6 px-4 pb-4 pt-2 sm:px-6">
            <div className="flex flex-col gap-2">
              <SettingsLabel>{t("Theme")}</SettingsLabel>
              <ConnectedButtons
                label={t("Theme")}
                value={theme}
                onChange={setTheme}
                options={[
                  { value: "light", label: t("Light"), ariaLabel: t("Toggle light theme") },
                  { value: "dark", label: t("Dark"), ariaLabel: t("Toggle dark theme") },
                  { value: "system", label: t("System"), ariaLabel: t("Toggle system theme") },
                ]}
              />
            </div>

            {Capacitor.isNativePlatform() && (
              <div className="flex flex-col gap-2">
                <SettingsLabel>{t("Widget Theme")}</SettingsLabel>
                <ConnectedButtons
                  label={t("Widget Theme")}
                  value={widgetTheme}
                  onChange={(value) => {
                    setWidgetTheme(value);
                    setWidgetThemeState(value);
                  }}
                  options={[
                    { value: "light", label: t("Light"), ariaLabel: t("Light widgets") },
                    { value: "dark", label: t("Dark"), ariaLabel: t("Dark widgets") },
                    { value: "system", label: t("System"), ariaLabel: t("Widgets follow the phone's theme") },
                  ]}
                />
              </div>
            )}

            <SettingsGroup label={t("Options")}>
              <LanguageSettings />
              <SettingsRow
                icon={<Type />}
                title={t("Default Typing Area")}
                trailing={
                  <ConnectedButtons
                    compact
                    label={t("Default Typing Area")}
                    value={defaultTypingArea}
                    onChange={(value) => setDefaultTypingArea(value)}
                    options={[
                      { value: "title", label: t("Title") },
                      { value: "body", label: t("Body") },
                    ]}
                  />
                }
              />
            </SettingsGroup>

            <SettingsGroup label={t("Sync and security")}>
              <SettingsRow
                icon={<CloudSync />}
                title={t("Sync")}
                supporting={syncStatus(syncService)}
                onClick={() => setIsSyncDialogOpen(true)}
              />
              <SettingsRow
                icon={<Fingerprint />}
                title={t("App Lock")}
                supporting={isAppLockOn ? t("On") : t("Off")}
                onClick={() => setIsAppLockDialogOpen(true)}
              />
              {hasDevicePin && (
                <SettingsRow
                  icon={<Hash />}
                  title={t("Change PIN")}
                  supporting={noKeyring && t("No system keyring was found, so Open Keep asks for your PIN each time it starts.")}
                  onClick={() => setIsChangePinDialogOpen(true)}
                />
              )}
              {/* The switch opens the dialog that turns it on or off; it moves once that's done. */}
              <SettingsRow
                icon={<Shield />}
                title={<label htmlFor="encryption" className="cursor-pointer">{t("Encryption")}</label>}
                supporting={isEncryptionEnabled ? t("On") : t("Off")}
                trailing={
                  <Switch
                    id="encryption"
                    checked={isEncryptionEnabled}
                    onCheckedChange={(on) => (on ? setIsEnableEncryptionDialogOpen(true) : setIsDisableEncryptionDialogOpen(true))}
                  />
                }
              />
              {isEncryptionEnabled && (
                <SettingsRow icon={<KeyRound />} title={t("Change encryption password")} onClick={() => setIsChangePasswordDialogOpen(true)} />
              )}
            </SettingsGroup>

            <input
              type="file"
              ref={fileInputRef}
              onChange={handleFileChange}
              multiple
              accept=".md,.json,.zip,application/zip,application/x-zip-compressed,application/json"
              className="hidden"
            />
            <SettingsGroup label={t("Your notes")}>
              <SettingsRow
                icon={isImporting ? <Loader2 className="animate-spin" /> : <Download />}
                title={t("Import Notes")}
                supporting={usesIosBranding() ? t(".zip, Markdown or JSON") : t("Google Keep, Markdown or JSON")}
                onClick={handleImportClick}
                disabled={isImporting}
              />
              <SettingsRow
                icon={isExporting ? <Loader2 className="animate-spin" /> : <Upload />}
                title={t("Export All Notes")}
                onClick={handleExportAll}
                disabled={isExporting || notes.length === 0}
              />
              {!usesIosBranding() && (
                <SettingsRow icon={<FileText />} title={t("Google Keep Import Guide")} onClick={() => setIsKeepGuideOpen(true)} />
              )}
            </SettingsGroup>

            <ChangePinDialog
              isOpen={isChangePinDialogOpen}
              onClose={() => setIsChangePinDialogOpen(false)}
            />

            <ChangeEncryptionPasswordDialog
              isOpen={isChangePasswordDialogOpen}
              onClose={() => setIsChangePasswordDialogOpen(false)}
            />

            <EnableEncryptionDialog
              isOpen={isEnableEncryptionDialogOpen}
              onClose={() => {
                setIsEnableEncryptionDialogOpen(false);
                setIsEncryptionEnabled(readEncryptionEnabled());
              }}
            />

            <DisableEncryptionDialog
              isOpen={isDisableEncryptionDialogOpen}
              onClose={() => setIsDisableEncryptionDialogOpen(false)}
              onSuccess={() => {
                setIsEncryptionEnabled(false);
                setHasDevicePin(isPinKeyEnabled());
              }}
            />

            <AppLockDialog
              isOpen={isAppLockDialogOpen}
              onClose={() => {
                setIsAppLockDialogOpen(false);
                setHasDevicePin(isPinKeyEnabled());
              }}
            />

            {/* Desktop browsers only: the bridge needs a local MCP server on
                the same machine, which a phone can't provide. */}
            {!Capacitor.isNativePlatform() && (
              <SettingsGroup label={t("AI")}>
                <SettingsRow icon={<Bot />} title={t("AI Assistant Access")} onClick={() => setIsAiAssistantOpen(true)} />
              </SettingsGroup>
            )}

            <InstallAppSettings />

            {isDesktopApp() && <DesktopStartupSettings />}
            {isDesktopApp() && (
              <SettingsGroup>
                <SettingsRow
                  icon={<Power />}
                  title={t("Quit Open Keep")}
                  trailing={<span className="text-body-sm text-muted-foreground" dir="ltr">Ctrl+Q</span>}
                  onClick={() => void quitDesktopApp()}
                />
              </SettingsGroup>
            )}

            <SettingsGroup label={t("About")}>
              <SettingsRow icon={<Mail />} title={t("Feedback, Suggestions, & Support")} onClick={handleFeedbackEmail} />
              <ChangelogDialog />
              <SettingsRow
                icon={<MessageSquare />}
                title={t("Join the Reddit Community")}
                onClick={() => window.open("https://www.reddit.com/r/OpenKeep/", "_blank")}
              />
              {/* Play's payments policy: in the Play build, support goes through Play Billing. */}
              {isPlayBillingAvailable() ? (
                <SupportDialog />
              ) : canLinkToKofi() && (
                <SettingsRow
                  icon={<img src={kofiLogo} alt="" className="h-6 w-6 object-contain" />}
                  title={t("Donate to Support the Project")}
                  onClick={() => window.open(KOFI_URL, "_blank")}
                />
              )}
              <SettingsRow icon={<Laptop />} title={t("Website")} onClick={() => window.open("https://openkeep.net/", "_blank")} />
              <LegalDialog docId="privacy" />
              <LegalDialog docId="terms" />
            </SettingsGroup>

            <SettingsGroup>
              <SettingsRow title={t("App Version")} trailing={<span className="text-body-md">{appVersion}</span>} />
              <CheckForUpdatesButton />
              {/* Supabase user PIN. Called a support code so it isn't taken for the App Lock PIN. */}
              {pinCode && (
                <SettingsRow
                  title={t("Support code")}
                  trailing={<span className="font-mono text-sm font-semibold tracking-widest">{pinCode}</span>}
                />
              )}
              {/* Supabase User ID */}
              {user?.id && <SettingsRow title={t("User ID")} supporting={<span dir="ltr">{user.id}</span>} />}
            </SettingsGroup>
          </div>
        </DialogContent>
      </Dialog>

      <SyncDialog
        isOpen={isSyncDialogOpen}
        onClose={() => setIsSyncDialogOpen(false)}
      />

      <AiAssistantDialog
        isOpen={isAiAssistantOpen}
        onClose={() => setIsAiAssistantOpen(false)}
        aiBridge={aiBridge}
      />

      <GoogleKeepMigrationGuide
        isOpen={isKeepGuideOpen}
        onClose={() => setIsKeepGuideOpen(false)}
      />
    </>
  );
};

export default SettingsDialog;