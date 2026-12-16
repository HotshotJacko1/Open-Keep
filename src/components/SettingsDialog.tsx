// Copyright (c) 2026. Licensed under AGPLv3.
import React, { useState, useRef, useEffect } from "react";
import { formatNumber, t } from "@/i18n";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { safeRandomUUID } from "@/lib/utils";
import { Label } from "@/components/ui/label";
import { Button } from "@/components/ui/button";
import { useTheme } from "@/context/theme-provider";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import {
  Sun,
  Moon,
  Monitor,
  Upload,
  Download,
  Loader2,
  Shield,
  FileText,
  Mail,
  ArrowLeft,
  Sparkles,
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
import { desktopOs, isDesktopApp } from "@/lib/platform";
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
import { ENCRYPTION_CHANGED_EVENT, isEncryptionEnabled as readEncryptionEnabled, isPinKeyEnabled } from "@/lib/pin";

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
}

const SettingsDialog: React.FC<SettingsDialogProps> = ({ isOpen, onClose, notes, onImportNotes, aiBridge }) => {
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
PIN code: ${pinCode || 'Not set'}`;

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
          className="w-full h-full max-w-full sm:max-w-[425px] sm:h-auto sm:max-h-[85vh] sm:rounded-dialog !rounded-none sm:!rounded-dialog flex flex-col overflow-hidden bg-background sm:bg-surface-container-high text-text-primary border-0 sm:border pt-[max(var(--safe-area-inset-top,env(safe-area-inset-top,0px)),1.5rem)] pb-[max(var(--safe-area-inset-bottom,env(safe-area-inset-bottom,0px)),1.5rem)] px-6"
        >
          <DialogHeader className="flex flex-row items-center gap-2 space-y-0 text-start">
            <Button variant="ghost" size="icon" onClick={onClose} className="touch-target shrink-0 mt-0 h-8 w-8">
              <ArrowLeft className="h-5 w-5 text-secondary rtl:-scale-x-100" />
              <span className="sr-only">{t("Back")}</span>
            </Button>
            <DialogTitle>{t("Settings")}</DialogTitle>
          </DialogHeader>
          <div className="grid gap-4 py-4 min-h-0 overflow-y-auto -mx-6 px-6">
            <div className="flex flex-col gap-2">
              <Label htmlFor="theme">{t("Theme")}</Label>
              <ToggleGroup
                type="single"
                value={theme}
                onValueChange={(value: "light" | "dark" | "system") => {
                  if (value) setTheme(value);
                }}
                className="justify-start"
              >
                <ToggleGroupItem value="light"
                  aria-label={t("Toggle light theme")}>
                  <Sun className="h-4 w-4 me-2" />{" "}{t("Light")}
                </ToggleGroupItem>
                <ToggleGroupItem value="dark"
                  aria-label={t("Toggle dark theme")}>
                  <Moon className="h-4 w-4 me-2" />{" "}{t("Dark")}
                </ToggleGroupItem>
                <ToggleGroupItem value="system"
                  aria-label={t("Toggle system theme")}>
                  <Monitor className="h-4 w-4 me-2" />{" "}{t("System")}
                </ToggleGroupItem>
              </ToggleGroup>
            </div>

            <LanguageSettings />

            {Capacitor.isNativePlatform() && (
              <div className="flex flex-col gap-2 mt-4">
                <Label htmlFor="widget-theme">{t("Widget Theme")}</Label>
                <ToggleGroup
                  id="widget-theme"
                  type="single"
                  value={widgetTheme}
                  onValueChange={(value: WidgetTheme) => {
                    if (!value) return;
                    setWidgetTheme(value);
                    setWidgetThemeState(value);
                  }}
                  className="justify-start"
                >
                  <ToggleGroupItem value="light"
                    aria-label={t("Light widgets")}>
                    <Sun className="h-4 w-4 me-2" />{" "}{t("Light")}
                  </ToggleGroupItem>
                  <ToggleGroupItem value="dark"
                    aria-label={t("Dark widgets")}>
                    <Moon className="h-4 w-4 me-2" />{" "}{t("Dark")}
                  </ToggleGroupItem>
                  <ToggleGroupItem value="system"
                    aria-label={t("Widgets follow the phone's theme")}>
                    <Monitor className="h-4 w-4 me-2" />{" "}{t("System")}
                  </ToggleGroupItem>
                </ToggleGroup>
              </div>
            )}

            <div className="flex flex-col gap-2 mt-4">
              <Label>{t("Security")}</Label>
              <div className="flex flex-col gap-2">
                <Button
                  variant="outline"
                  onClick={() => {
                    setIsAppLockDialogOpen(true);
                  }}
                  className="w-full justify-start"
                >
                  <Fingerprint className="h-4 w-4 me-2" />
                  {t("App Lock & Biometrics")}
                </Button>
                {hasDevicePin && (
                  <Button variant="outline" onClick={() => setIsChangePinDialogOpen(true)} className="w-full justify-start">
                    <Hash className="h-4 w-4 me-2" />
                    {t("Change PIN")}
                  </Button>
                )}
                {hasDevicePin && noKeyring && (
                  <p className="text-xs text-muted-foreground">
                    {t("No system keyring was found, so Open Keep asks for your PIN each time it starts.")}
                  </p>
                )}
                {isEncryptionEnabled ? (
                  <>
                    <Button variant="outline" onClick={() => setIsChangePasswordDialogOpen(true)} className="w-full justify-start">
                      <KeyRound className="h-4 w-4 me-2" />
                      {t("Change encryption password")}
                    </Button>
                    <Button variant="outline" onClick={() => setIsDisableEncryptionDialogOpen(true)} className="w-full justify-start text-destructive hover:text-destructive">
                      <Shield className="h-4 w-4 me-2" />
                      {t("Disable Encryption")}
                    </Button>
                  </>
                ) : (
                  <Button variant="outline" onClick={() => setIsEnableEncryptionDialogOpen(true)} className="w-full justify-start">
                    <Shield className="h-4 w-4 me-2" />
                    {t("Enable Encryption")}
                  </Button>
                )}
              </div>
            </div>

            {/* Data Management */}
            <div className="flex flex-col gap-2 mt-4">
              <Label>{t("Data Management")}</Label>
              <div className="flex flex-col gap-2">
                <input
                  type="file"
                  ref={fileInputRef}
                  onChange={handleFileChange}
                  multiple
                  accept=".md,.json,.zip,application/zip,application/x-zip-compressed,application/json"
                  className="hidden"
                />
                <Button
                  variant="outline"
                  onClick={() => setIsKeepGuideOpen(true)}
                  className="justify-start"
                >
                  <FileText className="h-4 w-4 me-2" />
                  {t("Google Keep Import Guide")}
                </Button>
                <Button
                  variant="outline"
                  onClick={handleImportClick}
                  disabled={isImporting}
                  className="justify-start"
                >
                  {isImporting ? <Loader2 className="h-4 w-4 me-2 animate-spin" /> : <Download className="h-4 w-4 me-2" />}
                  {t("Import Notes")}
                </Button>
                <Button
                  variant="outline"
                  onClick={handleExportAll}
                  disabled={isExporting || notes.length === 0}
                  className="justify-start"
                >
                  {isExporting ? <Loader2 className="h-4 w-4 me-2 animate-spin" /> : <Upload className="h-4 w-4 me-2" />}
                  {t("Export All Notes")}
                </Button>
              </div>
            </div>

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

            <div className="flex flex-col gap-2 mt-4">
              <Label>{t("Sync")}</Label>
              <Button variant="outline" onClick={() => setIsSyncDialogOpen(true)} className="w-full justify-start text-start">
                <CloudSync className="h-4 w-4 me-2" />
                {t("Open Sync Options")}
              </Button>
            </div>

            {/* Desktop browsers only: the bridge needs a local MCP server on
                the same machine, which a phone can't provide. */}
            {!Capacitor.isNativePlatform() && (
              <div className="flex flex-col gap-2 mt-4">
                <Label>{t("AI")}</Label>
                <Button variant="outline" onClick={() => setIsAiAssistantOpen(true)} className="w-full justify-start text-start">
                  <Bot className="h-4 w-4 me-2" />
                  {t("AI Assistant Access")}
                </Button>
              </div>
            )}

            <div className="flex flex-col gap-2 mt-4">
              <Label>{t("Options")}</Label>
              <div className="flex items-center justify-between w-full rounded-md border border-input bg-transparent px-4 py-2 h-10 text-sm font-medium">
                <span className="flex items-center gap-2">
                  <Type className="h-4 w-4 me-2" />
                  {t("Default Typing Area")}
                </span>
                <ToggleGroup
                  type="single"
                  value={defaultTypingArea}
                  onValueChange={(value: "title" | "body") => {
                    if (value) setDefaultTypingArea(value);
                  }}
                >
                  <ToggleGroupItem value="title" className="h-7 px-3 text-xs">
                    {t("Title")}
                  </ToggleGroupItem>
                  <ToggleGroupItem value="body" className="h-7 px-3 text-xs">
                    {t("Body")}
                  </ToggleGroupItem>
                </ToggleGroup>
              </div>
            </div>

            <InstallAppSettings />

            {isDesktopApp() && <DesktopStartupSettings />}
            {isDesktopApp() && (
              <Button variant="outline" onClick={() => void quitDesktopApp()} className="w-full justify-start mt-2">
                <Power className="h-4 w-4 me-2" />
                {t("Quit Open Keep")}
                <span className="ms-auto text-xs text-muted-foreground" dir="ltr">Ctrl+Q</span>
              </Button>
            )}

            <div className="flex flex-col gap-2 mt-4">
              <Label>{t("About")}</Label>
              <Button
                variant="outline"
                onClick={handleFeedbackEmail}
                className="w-full justify-start"
              >
                <Mail className="h-4 w-4 me-2" />{" "}{t("Feedback, Suggestions, & Support")}
              </Button>
              <ChangelogDialog />
              <Button
                variant="outline"
                onClick={() => window.open("https://www.reddit.com/r/OpenKeep/", "_blank")}
                className="w-full justify-start"
              >
                <MessageSquare className="h-4 w-4 me-2" />{" "}{t("Join the Reddit Community")}
              </Button>
              {/* Play's payments policy: in the Play build, support goes through Play Billing. */}
              {isPlayBillingAvailable() ? (
                <SupportDialog />
              ) : canLinkToKofi() && (
                <Button
                  variant="outline"
                  onClick={() => window.open(KOFI_URL, "_blank")}
                  className="w-full justify-start"
                >
                  <img
                    src={kofiLogo}
                    alt="Ko-fi"
                    className="h-4 w-4 me-2 object-contain"
                  />
                  {t("Donate to Support the Project")}
                </Button>
              )}
              <Button
                variant="outline"
                onClick={() => window.open("https://openkeep.net/", "_blank")}
                className="w-full justify-start"
              >
                <Laptop className="h-4 w-4 me-2" />{" "}{t("Website")}
              </Button>
              <LegalDialog docId="privacy" />
              <LegalDialog docId="terms" />
            </div>

            {/* Supabase User PIN */}
            {pinCode && (
              <div className="flex items-center justify-between mt-4">
                <Label className="text-sm font-medium">{t("PIN Code")}</Label>
                <span className="text-sm font-mono font-semibold tracking-widest text-foreground bg-muted px-2 py-1 rounded">
                  {pinCode}
                </span>
              </div>
            )}

            <div className="flex items-center justify-between mt-2">
              <Label className="text-sm text-text-primary font-medium">{t("App Version")}</Label>
              <span className="text-xs text-text-primary max-w-[60%] truncate">
                {appVersion}
              </span>
            </div>
            <CheckForUpdatesButton />

            {/* Supabase User ID */}
            {user?.id && (
              <div className="flex items-center justify-between mt-2">
                <Label className="text-sm text-text-primary font-medium">{t("User ID")}</Label>
                <span className="text-xs text-text-primary max-w-[60%] truncate">
                  {user.id}
                </span>
              </div>
            )}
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