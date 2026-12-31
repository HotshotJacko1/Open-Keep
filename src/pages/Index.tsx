// Copyright (c) 2026. Licensed under AGPLv3.
import React, { useState, useEffect, useLayoutEffect, useMemo, useRef, useCallback, lazy, Suspense } from "react";
import { readsRightToLeft, t } from "@/i18n";
import { Note } from "@/types/note";
import { loadNotes, saveNote as localSaveNote, deleteNote as localDeleteNote, getLegacyWebNotes, migrateWebNotes, isWebReadFailed } from "@/lib/note-storage";
import { deleteImage } from "@/lib/image-storage";
import { Capacitor } from "@capacitor/core";
import { hasNativeStorage } from "@/lib/platform";
import NoteCard from "@/components/NoteCard";
import EmptyNotes, { type EmptyNotesView } from "@/components/EmptyNotes";
import SortableNoteCard from "@/components/SortableNoteCard";
import { createPortal } from "react-dom";
import { DndContext, DragOverlay } from "@dnd-kit/core";
import { SortableContext } from "@dnd-kit/sortable";
import { useNoteReorder } from "@/hooks/use-note-reorder";
import type { SortingStrategy } from "@dnd-kit/sortable";
import { compareNotes, isSortMode, planMove, positionForNewNote, withLatestPosition, type SortMode } from "@/lib/note-order";
import { useGoogleDrive, isGoogleDriveAuthBusy, isGoogleDriveScopeBlocked } from "@/hooks/use-google-drive";
import { useOneDrive } from "@/hooks/use-one-drive";
import { useWebDav } from "@/hooks/use-webdav";
import { useFolderSync } from "@/hooks/use-folder-sync";
import { hasFolderChanged } from "@/lib/folder-sync";
import { providerInText } from "@/lib/sync-conflict-wording";
import { useDropbox } from "@/hooks/use-dropbox";
import { Loader2 } from "lucide-react";
import SidebarNav from "@/components/SidebarNav";
import EditLabels from "@/components/EditLabels";
import EmptyBinDialog from "@/components/EmptyBinDialog";
import AddNoteOptions from "@/components/AddNoteOptions";
import WelcomeMessage from "@/components/WelcomeMessage";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { cn, safeRandomUUID } from "@/lib/utils";
import { Menu, Lightbulb, Settings } from "lucide-react";
import { useSearchParams } from "react-router-dom";
import DesktopSidebar from "@/components/DesktopSidebar";
import { Sheet, SheetContent, SheetTitle, SheetTrigger } from "@/components/ui/sheet";
import { readCustomTags } from "@/lib/custom-tags";
import { useIsMobile } from "@/hooks/use-mobile";
import { useFlipLayout, useViewFade } from "@/hooks/use-flip-layout";
import { NoteContainerTransform } from "@/lib/container-transform";
import TopBar from "@/components/TopBar";
import { BulbIcon } from "@/components/BulbIcon";
import { usesIosBranding } from "@/lib/ios-branding";

import { showSuccess, showError } from "@/utils/toast";
import { SelectionActionBar } from "@/components/SelectionActionBar";
import FileInfo from "@/components/FileInfo";
import { toggleCheckboxInContent } from "@/utils/markdown";
import { syncWidgetOptions } from "@/lib/widget-options";
import { rescheduleAllReminders, syncReminderWithBin } from "@/utils/reminder";
import { App as CapacitorApp } from "@capacitor/app";
import { useWidgetDeepLink } from "@/hooks/use-widget-deep-link";
import { finishSharedNote, subscribeSharedNote, takeSharedNote, type SharedNote } from "@/lib/share-intent";
import { useMcpBridge } from "@/hooks/use-mcp-bridge";
import { hasBackToClose } from "@/hooks/use-back-to-close";
import { binnedNoteTombstoneTime, recordTagChange, recordTombstone } from "@/lib/tombstones";
import { CLOUD_SYNC_REQUESTED_EVENT } from "@/lib/cloud-sync-state";
import LaunchCard from "@/components/LaunchCard";

// How long a note sits in the Bin (isDeleted) before it's hard-removed, either
// by the auto-cleanup sweep below or by a manual "Delete Forever". Manual
// permanent delete is gated on this too. Since C3-01 a hard delete records a
// tombstone that stops other devices merging the note back in, but app versions
// before that ignore tombstones, so the gate stays until few devices run them.
// "Empty bin" isn't gated: it asks first, and on those old versions the notes only
// stay in that device's own Bin until its 30 days are up.
// Split out of the startup bundle so the note list appears sooner. The editor
// (TipTap/ProseMirror) and Settings load once the notes are on screen.
const loadSettingsDialog = () => import("@/components/SettingsDialog");
const SettingsDialog = lazy(loadSettingsDialog);
const NoteEditor = lazy(() => import("@/components/NoteEditor"));
const InlineNoteCreator = lazy(() =>
  import("@/components/InlineNoteCreator").then((m) => ({ default: m.InlineNoteCreator }))
);

/** False if the user cancelled the desktop Save As dialog. */
const downloadNotesZip = async (notesToExport: Note[]): Promise<boolean> => {
  const [{ default: JSZip }, { saveFile }, { addNotesToZip }] = await Promise.all([
    import("jszip"),
    import("@/lib/save-file"),
    import("@/utils/note-export"),
  ]);
  const zip = new JSZip();
  await addNotesToZip(zip, notesToExport);
  return saveFile(await zip.generateAsync({ type: "blob" }), "notes_export.zip", [{ name: t("Zip archive"), extensions: ["zip"] }]);
};

const BIN_RETENTION_MS = 30 * 24 * 60 * 60 * 1000;

// Mid-drag, the grid is really reordered and useFlipLayout animates it
// (use-note-reorder.ts), so dnd-kit mustn't also shift the cards.
const noSortingTransforms: SortingStrategy = () => null;
const noop = () => {};
// Every note's grid slot has padding above and below (SortableNoteCard); this keeps the
// first row, and whatever follows the grid, where they'd be without it.
const NOTE_GRID_OFFSET = "-mt-[5px] -mb-[3px] md:-my-2";

const matchesNoteSearch = (note: Note, lowerCaseSearchTerm: string) =>
  note.title.toLowerCase().includes(lowerCaseSearchTerm) ||
  note.tags.some((tag) => tag.toLowerCase().includes(lowerCaseSearchTerm)) ||
  note.content.toLowerCase().includes(lowerCaseSearchTerm);

/** How often a connected sync folder is checked while the app is on screen. */
const FOLDER_CHECK_MS = 30_000;

const Index = () => {
  const [notes, setNotes] = useState<Note[]>([]);
  // Starts true: Index now mounts BEFORE the database has been opened, so an empty
  // `notes` array means "not read yet", not "you have no notes". Rendering the real
  // empty state during this window would look identical to data loss.
  const [isLoading, setIsLoading] = useState(true);
  const [dbUnavailable, setDbUnavailable] = useState(false);
  const [isEditorOpen, setIsEditorOpen] = useState(false);
  // M3 container transform: a note opened from its card grows out of it and
  // shrinks back into it on close (lib/container-transform.ts).
  const [containerTransform] = useState(() => new NoteContainerTransform());
  const [editorMorph, setEditorMorph] = useState(false);
  const [shouldAutoFocus, setShouldAutoFocus] = useState(false);
  const [editingNote, setEditingNote] = useState<Note | undefined>(undefined);
  // The notes as last re-read after a widget or the MCP bridge may have written to
  // the database, so an open editor can pick up a newer version of its note.
  const [reloadedNotes, setReloadedNotes] = useState<Note[]>();
  const [searchTerm, setSearchTerm] = useState("");
  const [searchParams] = useSearchParams();
  const [selectedTag, setSelectedTag] = useState<string | null>(searchParams.get("tag"));
  const isMobile = useIsMobile();
  // Keeps a draft in progress on screen if the window shrinks to mobile width.
  const [isInlineCreatorExpanded, setIsInlineCreatorExpanded] = useState(false);
  const [sortMode, setSortMode] = useState<SortMode>(() => {
    const stored = localStorage.getItem("sort-mode");
    return isSortMode(stored) ? stored : "recent";
  });
  const [viewMode, setViewMode] = useState<"grid" | "list">(
    () => (localStorage.getItem("view-mode") === "list" ? "list" : "grid")
  );
  const [isSheetOpen, setIsSheetOpen] = useState(false);
  const [isSettingsOpen, setIsSettingsOpen] = useState(false);
  const [isEditLabelsOpen, setIsEditLabelsOpen] = useState(false);
  const [isEmptyBinOpen, setIsEmptyBinOpen] = useState(false);
  const [selectedNoteIds, setSelectedNoteIds] = useState<Set<string>>(new Set());
  const [exitingNoteIds, setExitingNoteIds] = useState<Set<string>>(new Set());
  const [isFileInfoOpen, setIsFileInfoOpen] = useState(false);
  const [isSidebarCollapsed, setIsSidebarCollapsed] = useState(false);
  const [customTags, setCustomTags] = useState<string[]>(readCustomTags);
  const [showEarlyAccessDialog, setShowEarlyAccessDialog] = useState(false);
  const scrollContainerRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    localStorage.setItem("custom-tags", JSON.stringify(customTags));
  }, [customTags]);

  useEffect(() => {
    localStorage.setItem("sort-mode", sortMode);
    syncWidgetOptions();
  }, [sortMode]);

  useEffect(() => {
    localStorage.setItem("view-mode", viewMode);
  }, [viewMode]);

  // Derive selection mode from selected count
    const isSelectionMode = selectedNoteIds.size > 0;
  
    // Sync selectedTag with URL search params
    useEffect(() => {
      // eslint-disable-next-line react-hooks/set-state-in-effect -- mirrors the ?tag= URL search param into state
      setSelectedTag(searchParams.get("tag"));
    }, [searchParams]);
  
    // Widget deep link handling — pending URL is kept until clearAction().
        const { action: widgetAction, clearAction } = useWidgetDeepLink();
        const notesLoadedRef = useRef(false);

        useEffect(() => {
          if (!widgetAction) return;

          if (widgetAction.type === "new-text") {
            // eslint-disable-next-line react-hooks/immutability -- widget-action effect runs after render, when the handler is declared; reordering would change effect order
            handleNewTextNote();
            clearAction();
            return;
          }

          if (widgetAction.type === "new-list") {
            // eslint-disable-next-line react-hooks/immutability -- widget-action effect runs after render, when the handler is declared; reordering would change effect order
            handleNewListNote();
            clearAction();
            return;
          }

          if (widgetAction.type === "open-note") {
            // Wait until notes have loaded at least once before giving up.
            if (!notesLoadedRef.current) return;
            // Read the note again first: the widget that was tapped may have just
            // changed it, and opening the copy in memory would write that change away.
            // The action stays pending until then, so locking meanwhile doesn't lose it.
            const { noteId } = widgetAction;
            let cancelled = false;
            void loadNotes().catch(() => null).then((stored) => {
              if (cancelled) return;
              if (stored) {
                setNotes(stored);
                setReloadedNotes(stored);
              }
              const note = (stored ?? notes).find((n) => n.id === noteId);
              // eslint-disable-next-line react-hooks/immutability -- widget-action effect runs after render, when the handler is declared; reordering would change effect order
              if (note && !note.isDeleted) handleEditNote(note);
              clearAction();
            });
            return () => { cancelled = true; };
          }
          // isLoading is a dep so a still-pending action is re-evaluated once
          // notesLoadedRef flips, even if that load produced no new notes array.
        }, [widgetAction, notes, isLoading]);

  const getHeaderContent = () => {
    if (selectedTag === "archive") {
      return <span className="text-header-foreground line-clamp-2 leading-tight">{t("Archive", { context: "section" })}</span>;
    }
    if (selectedTag === "bin") {
      return <span className="text-header-foreground line-clamp-2 leading-tight">{t("Bin")}</span>;
    }
    if (selectedTag) {
      return <span dir="auto" className="text-header-foreground truncate max-w-[150px]">{selectedTag}</span>;
    }
    return (
      !Capacitor.isNativePlatform() && (
        // Hidden below lg (phones/tablets) to give the search bar the room.
        <div className="hidden lg:flex items-center">
          <BulbIcon className="me-2 h-6 w-6 flex-shrink-0" />
          <span className="text-header-foreground">Keep</span>
        </div>
      )
    );
  };

  // Cloud Sync Hooks
  const googleDrive = useGoogleDrive();
  const oneDrive = useOneDrive();
  const dropbox = useDropbox();
  const webDav = useWebDav();
  const folderSync = useFolderSync();

  const activeService = useMemo(() => {
    if (googleDrive.isConnected) return { ...googleDrive, name: "Google Drive" };
    if (oneDrive.isConnected) return { ...oneDrive, name: "OneDrive" };
    if (dropbox.isConnected) return { ...dropbox, name: "Dropbox" };
    if (webDav.isConnected) return { ...webDav, name: "WebDAV" };
    if (folderSync.isConnected) return { ...folderSync, name: "Folder" };
    return null;
  }, [googleDrive.isConnected, oneDrive.isConnected, dropbox.isConnected, webDav.isConnected, folderSync.isConnected, googleDrive, oneDrive, dropbox, webDav, folderSync]);

  // Pull to Refresh State
  const [pullStartPoint, setPullStartPoint] = useState(0);
  const [pullChange, setPullChange] = useState(0);
  const [isRefreshing, setIsRefreshing] = useState(false);
  const PULL_THRESHOLD = 150; // px to trigger refresh

  // Auto-Sync Logic
  const autoSyncTimerRef = useRef<NodeJS.Timeout | null>(null);
  const hasInitialSynced = useRef(false);
  // DB writes started by saveNote/deleteNote that haven't settled yet. Lets the
  // editor-close sync wait for the editor's final save before uploading.
  const pendingWritesRef = useRef<Set<Promise<unknown>>>(new Set());

  // Pull the notes list back from the database, which is the source of truth.
  //
  // The app is not the only writer: the home-screen widgets and the MCP bridge
  // write straight to the same Room database while the app is backgrounded, so
  // `notes` in React state can be stale at any moment.
  const refreshNotesFromDb = useCallback(async () => {
    try {
      const stored = await loadNotes();
      setNotes(stored);
      setReloadedNotes(stored);
      setDbUnavailable(false);
    } catch (error) {
      console.error("Failed to reload notes from the database:", error);
      // Keep existing notes in state — don't clear them
      setDbUnavailable(true);
    }

    // Guard kept deliberately: when the key is absent (a reset flow removes it)
    // the previous behaviour was to leave in-memory tags alone, not clear them.
    if (localStorage.getItem("custom-tags") !== null) {
      setCustomTags(readCustomTags());
    }
  }, []);

  // Resolves true if a sync was attempted, false if it was skipped.
  const performAutoSync = useCallback(async (): Promise<boolean> => {
    if (!activeService) return false;
    if (activeService.isSyncing) return false;
    if (
      activeService.name === "Google Drive" &&
      (isGoogleDriveAuthBusy() || isGoogleDriveScopeBlocked())
    ) {
      console.log("Auto-sync: skipping Google Drive (auth in progress or scope blocked)");
      return false;
    }
    console.log("Auto-sync: performAutoSync started for", activeService.name);
    try {
      const syncResult = await activeService.sync(undefined, undefined, undefined, true);
      console.log("Auto-sync: result", syncResult);
      if (syncResult && syncResult.status === "success") {
        const loadedNotes = await loadNotes();
        setNotes(loadedNotes);
        // Silently succeeded
      } else if (syncResult && syncResult.status === "conflict") {
        window.dispatchEvent(new CustomEvent("open-sync-conflict", {
          detail: {
            service: activeService.name.toLowerCase().replace(" ", ""),
            payload: syncResult.cloudPayload,
            reason: syncResult.reason
          }
        }));
        setIsSettingsOpen(true);
      }
    } catch (error) {
      console.error("Auto-sync failed", error);
    }
    return true;
  }, [activeService]);

  const triggerEditAutoSync = useCallback(() => {
    if (!activeService) return;
    if (autoSyncTimerRef.current) {
      clearTimeout(autoSyncTimerRef.current);
    }
    autoSyncTimerRef.current = setTimeout(() => {
      // Null once fired, so a non-null ref always means "an edit is waiting to sync".
      autoSyncTimerRef.current = null;
      performAutoSync();
    }, 30000); // 30 seconds
  }, [activeService, performAutoSync]);

  const handleExportAllNotes = async () => {
    // Binned notes are excluded, matching handleBulkExport (whose selection can
    // only ever come from the non-binned list). Exporting them unmarked meant a
    // re-import silently resurrected deleted notes as live ones -- the frontmatter
    // carries no "deleted" flag, so nothing downstream could tell them apart.
    const exportableNotes = notes.filter((note) => !note.isDeleted);
    const binnedCount = notes.length - exportableNotes.length;

    if (exportableNotes.length === 0) {
      showError(t("No notes to export"));
      return;
    }

    if (!await downloadNotesZip(exportableNotes)) return;
    // Say so rather than dropping them silently -- this path is reachable from the
    // storage-full toast, where the user is trying to rescue their data.
    showSuccess(
      binnedCount > 0
        ? t("Exported all notes ({{count}} in the bin were not included)", { count: binnedCount })
        : t("Exported all notes")
    );
  };

  const persistNote = async (note: Note) => {
    try {
      const wasTrimmed = await localSaveNote(note);
      triggerEditAutoSync();
      return wasTrimmed;
    } catch (error) {
      console.error("Failed to save note:", error);
      if (error instanceof Error && error.message.includes("Browser storage is full")) {
        showError(t("Storage is full. Your change was not saved."), {
          action: {
            label: t("Export All"),
            onClick: () => handleExportAllNotes()
          },
          duration: 10000
        });
      } else {
        showError(t("Failed to save note. Your change was not persisted."));
      }
      // Revert: reload notes from truth to undo optimistic UI
      try {
        const truthNotes = await loadNotes();
        setNotes(truthNotes);
      } catch {
        // DB is unavailable
        setDbUnavailable(true);
      }
    }
  };

  /** Permanently deletes a note in the Bin. False if it couldn't be deleted. */
  const persistDelete = async (note: Note): Promise<boolean> => {
    try {
      // Every permanent delete comes through here. Record it first, so a sync that
      // runs straight after can't merge a remote copy back in (C3-01).
      recordTombstone(note.id, binnedNoteTombstoneTime(note));
      await localDeleteNote(note.id);
      triggerEditAutoSync();
      return true;
    } catch (error) {
      console.error("Failed to delete note:", error);
      showError(t("Failed to delete note."));
      // Revert: reload notes from truth
      try {
        const truthNotes = await loadNotes();
        setNotes(truthNotes);
      } catch {
        setDbUnavailable(true);
      }
      return false;
    }
  };

  // Tracks the whole wrapper (write + triggerEditAutoSync), so once it settles
  // the 30s timer is already armed for that change.
  const trackWrite = <T,>(write: Promise<T>): Promise<T> => {
    const pending = pendingWritesRef.current;
    pending.add(write);
    const settle = () => { pending.delete(write); };
    write.then(settle, settle);
    return write;
  };

  const saveNote = (note: Note) => trackWrite(persistNote(note));
  const deleteNote = (note: Note) => trackWrite(persistDelete(note));

  // Sync as soon as the editor closes (done, delete or archive), instead of
  // waiting out the 30s timer. Only when there's something to send: the timer
  // being armed means an edit hasn't synced yet, so just opening a note to read
  // it and closing it costs no network round-trip.
  const handleEditorClose = async () => {
    if (editorMorph) containerTransform.beginClose();
    setIsEditorOpen(false);
    // NoteEditor calls onSave()/onDelete() and then onClose() in the same tick
    // without awaiting, so the final save may still be writing. Uploading now
    // would miss it.
    await Promise.allSettled([...pendingWritesRef.current]);
    if (!autoSyncTimerRef.current) return;
    clearTimeout(autoSyncTimerRef.current);
    autoSyncTimerRef.current = null;
    const attempted = await performAutoSync();
    // Skipped (a sync already running, or Drive auth busy): keep the 30s backstop
    // so the change isn't stranded until the next launch/resume.
    if (!attempted) triggerEditAutoSync();
  };

  // Auto-sync on App Launch, once the local notes are on screen: starting it
  // earlier made it compete with the first read for the JS thread and bridge.
  useEffect(() => {
    if (activeService && !isLoading && !hasInitialSynced.current) {
      console.log("Auto-sync: App Launch triggered");
      hasInitialSynced.current = true;
      // SettingsDialog listens for "open-sync-conflict"; make sure its code has
      // loaded (it's lazy) before a sync can raise one.
      void loadSettingsDialog().then(() => performAutoSync());
    }
  }, [activeService, isLoading, performAutoSync]);

  // A sync asked for elsewhere, e.g. by turning encryption on. One that's already
  // running may have started too early to include the change, so wait it out.
  const [isSyncRequested, setIsSyncRequested] = useState(false);
  useEffect(() => {
    const handleRequest = () => setIsSyncRequested(true);
    window.addEventListener(CLOUD_SYNC_REQUESTED_EVENT, handleRequest);
    return () => window.removeEventListener(CLOUD_SYNC_REQUESTED_EVENT, handleRequest);
  }, []);
  useEffect(() => {
    if (!isSyncRequested || activeService?.isSyncing) return;
    // eslint-disable-next-line react-hooks/set-state-in-effect -- the request is taken once no sync is running
    setIsSyncRequested(false);
    // Skipped (Drive auth busy): retry on the edit timer. Both do nothing with no service connected.
    void performAutoSync().then((attempted) => { if (!attempted) triggerEditAutoSync(); });
  }, [isSyncRequested, activeService, performAutoSync, triggerEditAutoSync]);

  // Reload on App Resume, then auto-sync if a cloud service is connected.
  //
  // The reload is deliberately NOT gated on `activeService`. It used to be, and
  // that was the bug: with no cloud provider connected nothing ever re-read the
  // database, so ticking a checkbox in a widget left the app showing the old
  // content, and the next in-app edit wrote that stale copy back over it — the
  // tick silently reverted. This is a row scan on an already-open Room instance
  // (~60ms), not the ~610ms SQLCipher open, which happens once at startup.
  //
  // Safe while the editor is open: NoteEditor takes over a newer stored version of
  // its note only when it has no unsaved edits, so those are not clobbered.
  useEffect(() => {
    const setupResumeListener = async () => {
      const listener = await CapacitorApp.addListener('appStateChange', ({ isActive }) => {
        if (!isActive) return;
        void refreshNotesFromDb();
        if (activeService) {
          performAutoSync();
        }
      });
      return listener;
    };

    const listenerPromise = setupResumeListener();

    return () => {
      listenerPromise.then(listener => listener.remove());
    };
  }, [activeService, performAutoSync, refreshNotesFromDb]);

  // A sync folder changes on its own, when Syncthing brings another device's notes,
  // so look at it while the app is on screen. Looking only lists the files.
  const isFolderActive = activeService?.name === "Folder";
  useEffect(() => {
    if (!isFolderActive || isLoading) return;
    const timer = setInterval(() => {
      if (document.visibilityState !== "visible") return;
      void hasFolderChanged().then((changed) => { if (changed) void performAutoSync(); });
    }, FOLDER_CHECK_MS);
    return () => clearInterval(timer);
  }, [isFolderActive, isLoading, performAutoSync]);

  // The phone apps have no sync button up here to say that the folder can't be
  // opened, and Android takes access away for good when a folder is moved or
  // renamed. Said once each time it's lost; Sync Options has the way back.
  const isFolderLost = isFolderActive && folderSync.status === "unavailable";
  useEffect(() => {
    if (isFolderLost && Capacitor.isNativePlatform()) {
      showError(t("Open Keep can't open your sync folder. If you moved or renamed it, choose it again in Sync Options."), { duration: 10000 });
    }
  }, [isFolderLost]);

  // Warn before closing the tab/window if a cloud provider is connected and an
  // edit hasn't made it out yet — otherwise closing right after an edit can
  // silently drop it before the 30s debounce timer (or an in-flight upload)
  // gets to run. Native builds don't get "closed" this way, so skip there; nor
  // does the desktop app, where a "Leave site?" prompt on closing would be odd.
  useEffect(() => {
    if (hasNativeStorage()) return;
    if (!activeService) return;

    const handleBeforeUnload = (event: BeforeUnloadEvent) => {
      const hasUnsyncedEdits =
        autoSyncTimerRef.current !== null ||
        activeService.isSyncing ||
        pendingWritesRef.current.size > 0;
      if (!hasUnsyncedEdits) return;
      event.preventDefault();
      event.returnValue = "";
    };

    window.addEventListener("beforeunload", handleBeforeUnload);
    return () => window.removeEventListener("beforeunload", handleBeforeUnload);
  }, [activeService]);

  const handleTouchStart = (e: React.TouchEvent) => {
    // Check if we are at the top of the scroll container
    if (reorder.isDraggingRef.current) return;
    if (activeService && (!scrollContainerRef.current || scrollContainerRef.current.scrollTop <= 1) && !isSelectionMode) {
      setPullStartPoint(e.targetTouches[0].clientY);
    }
  };

  const handleTouchMove = (e: React.TouchEvent) => {
    // Dragging a note down from the top of the list isn't a pull to refresh.
    if (reorder.isDraggingRef.current) {
      if (pullChange !== 0) setPullChange(0);
      return;
    }
    if (activeService && pullStartPoint > 0 && (!scrollContainerRef.current || scrollContainerRef.current.scrollTop <= 1) && !isSelectionMode) {
      const pullY = e.targetTouches[0].clientY;
      const dist = pullY - pullStartPoint;
      if (dist > 0) {
        // Resistance effect
        setPullChange(dist < PULL_THRESHOLD ? dist : PULL_THRESHOLD + (dist - PULL_THRESHOLD) * 0.3);
      }
    }
  };

  const handleTouchEnd = async () => {
    if (pullChange > PULL_THRESHOLD / 1.5 && activeService) {
      setIsRefreshing(true);
      setPullChange(60); // Hold position
      try {
        const syncResult = await activeService.sync();
        if (syncResult && syncResult.status === "success") {
          const loadedNotes = await loadNotes(); // Reload local notes after sync
          setNotes(loadedNotes);
          showSuccess(t("Synced with {{service}}", { service: providerInText(activeService.name) }));
        } else if (syncResult && syncResult.status === "conflict") {
          // Open Sync Dialog to handle conflict
          window.dispatchEvent(new CustomEvent("open-sync-conflict", {
            detail: {
              service: activeService.name.toLowerCase().replace(" ", ""),
              payload: syncResult.cloudPayload,
              reason: syncResult.reason
            }
          }));
          setIsSettingsOpen(true); // Ensure settings is open so sync dialog can show
        }
      } catch (error) {
        console.error("Sync failed", error);
      } finally {
        setIsRefreshing(false);
        setPullChange(0);
        setPullStartPoint(0);
      }
    } else {
      setPullChange(0);
      setPullStartPoint(0);
    }
  };

  // Load notes on mount + Migration Logic
  useEffect(() => {
    const runStartupHousekeeping = async (loadedNotes: Note[]) => {
      // Reschedule any pending reminders (isolated so one bad reminder doesn't
      // break the cleanup below). rescheduleAllReminders rolls past-due recurring
      // reminders forward in place, so give it copies and merge the new times
      // into state, skipping any note the user has changed in the meantime.
      const copies = loadedNotes.map(n => ({ ...n }));
      try {
        await rescheduleAllReminders(copies);
        const rolled = new Map<string, { from: Note; to: Note }>();
        copies.forEach((c, i) => {
          if (c.reminder !== loadedNotes[i].reminder) rolled.set(c.id, { from: loadedNotes[i], to: c });
        });
        if (rolled.size > 0) {
          setNotes(prev => prev.map(n => {
            const r = rolled.get(n.id);
            if (!r || n.reminder !== r.from.reminder) return n;
            return { ...n, reminder: r.to.reminder, recurrence: r.to.recurrence };
          }));
        }
      } catch (reminderError) {
        console.error("Failed to reschedule reminders:", reminderError);
      }

      // AUTO-DELETE CLEANUP (30 days)
      const now = Date.now();
      const isExpired = (n: Note) => n.isDeleted && n.deletedAt && (now - n.deletedAt > BIN_RETENTION_MS);
      if (!loadedNotes.some(isExpired)) return;

      try {
        // Read again: a sync may have brought in a restore from another device since.
        const notesToPermanentlyDelete = (await loadNotes()).filter(isExpired);
        console.log(`Cleaning up ${notesToPermanentlyDelete.length} old deleted notes`);
        await Promise.all(notesToPermanentlyDelete.map(async n => {
          if (n.images && n.images.length > 0) {
            await Promise.all(n.images.map(deleteImage));
          }
          await deleteNote(n);
        }));
        const idsToDelete = new Set(notesToPermanentlyDelete.map(n => n.id));
        setNotes(prev => prev.filter(n => !idsToDelete.has(n.id)));
      } catch (cleanupError) {
        console.error("Failed to clean up old deleted notes:", cleanupError);
      }
    };

    const initNotes = async () => {
      try {
        // MIGRATION CHECK
        const MIGRATION_KEY = 'migrated_to_native_v1';
        const hasMigrated = localStorage.getItem(MIGRATION_KEY);

        if (!hasMigrated) {
          const legacyNotes = getLegacyWebNotes();
          if (legacyNotes.length > 0) {
            console.log("Migrating notes to native database...", legacyNotes.length);
            await migrateWebNotes(legacyNotes);
          }
          localStorage.setItem(MIGRATION_KEY, 'true');
        }

        const loadedNotes = await loadNotes();
        setNotes(loadedNotes);
        // Show the notes first; reminders and Bin cleanup don't affect what's
        // on screen, and on slow phones they used to hold the list back.
        void runStartupHousekeeping(loadedNotes);
        setDbUnavailable(false);
      } catch (error) {
        console.error("Failed to load notes:", error);
        if (hasNativeStorage()) {
          // This read is now what proves the stored encryption key works -- checkStatus
          // no longer opens the database. A failure here means a wrong key or an
          // unreadable DB, so hand back to the lock screen: exactly where a failed
          // checkStatus verification used to land the user. App.tsx listens for this.
          window.dispatchEvent(new CustomEvent("open-keep-db-unverified", { detail: error }));
        } else {
          setDbUnavailable(true);
        }
      } finally {
        notesLoadedRef.current = true;
        setIsLoading(false);
        // After the list has painted: main.tsx starts error reporting on this.
        requestAnimationFrame(() => setTimeout(() => window.dispatchEvent(new Event("open-keep-notes-shown"))));
      }
    };

    initNotes();
  }, []);

  // Reload notes whenever cloud sync writes to the DB
  useEffect(() => {
    window.addEventListener("notes-updated", refreshNotesFromDb);
    return () => window.removeEventListener("notes-updated", refreshNotesFromDb);
  }, [refreshNotesFromDb]);


  // Back Button Handler (Mobile)
  useEffect(() => {
    const setupBackButton = async () => {
      const listener = await CapacitorApp.addListener("backButton", ({ canGoBack }) => {
        if (hasBackToClose()) {
          // The topmost open menu, dialog or note (use-back-to-close.ts)
          window.history.back();
        } else if (isEditLabelsOpen) {
          setIsEditLabelsOpen(false);
        } else if (isSheetOpen) {
          setIsSheetOpen(false);
        } else if (isFileInfoOpen) {
          setIsFileInfoOpen(false); // Opened from the selection bar: keep the selection
        } else if (selectedNoteIds.size > 0) {
          setSelectedNoteIds(new Set()); // Clear selection
        } else if (canGoBack) {
          // Defer to browser history for Settings, NoteEditor, and nested dialogs
          window.history.back();
        } else {
          // If none of the above, exit app
          CapacitorApp.exitApp();
        }
      });

      return listener;
    };

    const listenerPromise = setupBackButton();

    return () => {
      listenerPromise.then(listener => listener.remove());
    };
  }, [isEditLabelsOpen, isSheetOpen, isFileInfoOpen, selectedNoteIds]);

  const handleSaveNote = async (noteToSave: Note): Promise<boolean> => {
    // `!isLoading` matters: during the initial open `notes` is [] but unread, and a user
    // fast enough to create a note in that window would otherwise trip the first-run branch.
    if (!isLoading && notes.length === 0 && !localStorage.getItem('has_seen_early_access_dialog_v1')) {
      if (!hasNativeStorage()) {
        setShowEarlyAccessDialog(true);
        if (navigator.storage && navigator.storage.persist) {
          navigator.storage.persist().catch(console.error);
        }
      } else {
        localStorage.setItem('has_seen_early_access_dialog_v1', 'true');
      }
    }

    // A new note goes on top of the custom order, and stays there when edited
    // (docs/plans/custom-note-order.md §4.1). Unplaced until anyone drags.
    const existing = notes.find((n) => n.id === noteToSave.id);
    if (existing) {
      // A copy saved from the editor can be older than a move made since (or
      // the shared-note copy opened before its position was set): keep the later.
      noteToSave = withLatestPosition(noteToSave, existing);
    } else if (noteToSave.position === undefined) {
      const position = positionForNewNote(notes);
      if (position !== undefined) noteToSave = { ...noteToSave, position, positionAt: Date.now() };
    }

    // Optimistic Update
    setNotes((prevNotes) => {
      const existingNoteIndex = prevNotes.findIndex((n) => n.id === noteToSave.id);
      if (existingNoteIndex > -1) {
        const updatedNotes = [...prevNotes];
        updatedNotes[existingNoteIndex] = noteToSave;
        return updatedNotes;
      } else {
        return [noteToSave, ...prevNotes];
      }
    });

    // Write to DB. Returns whether note-limits.ts trimmed the content, so
    // callers (e.g. the MCP bridge) can report that back instead of it
    // being silently invisible outside the Settings-import toast path.
    return await saveNote(noteToSave);
  };

  const handleEditNote = (note: Note) => {
    // Enter also drops a note being moved with the keyboard; that isn't an open.
    if (reorder.isDraggingRef.current) return;
    setEditorMorph(containerTransform.beginOpen(note.id));
    setEditingNote(note);
    setShouldAutoFocus(false);
    setIsEditorOpen(true);
  };

  const handlePinToggle = async (id: string) => {
    const note = notes.find(n => n.id === id);
    if (!note) return;

    const updatedNote = { ...note, isPinned: !note.isPinned, updatedAt: Date.now() }; // User requested auto update time

    // UI Update
    setNotes((prevNotes) =>
      prevNotes.map((n) => (n.id === id ? updatedNote : n))
    );

    // DB Update
    await saveNote(updatedNote);
  };

  const handleArchiveToggle = async (id: string) => {
    const note = notes.find(n => n.id === id);
    if (!note) return;

    setExitingNoteIds(prev => new Set(prev).add(id));

    const updatedNote = { ...note, isArchived: !note.isArchived, updatedAt: Date.now() };

    void saveNote(updatedNote);

    setTimeout(() => {
      setNotes((prevNotes) =>
        prevNotes.map((n) => (n.id === id ? updatedNote : n))
      );
      setExitingNoteIds(prev => {
        const next = new Set(prev);
        next.delete(id);
        return next;
      });
      if (updatedNote.isArchived) {
        showSuccess(t("Note archived"), {
          action: {
            label: t("Undo"),
            onClick: async () => {
              const restoredNote = { ...note, isArchived: false, updatedAt: Date.now() };
              setNotes((prevNotes) =>
                prevNotes.map((n) => (n.id === id ? restoredNote : n))
              );
              await saveNote(restoredNote);
            }
          }
        });
      } else {
        showSuccess(t("Note unarchived"), {
          action: {
            label: t("Undo"),
            onClick: async () => {
              const restoredNote = { ...note, isArchived: true, updatedAt: Date.now() };
              setNotes((prevNotes) =>
                prevNotes.map((n) => (n.id === id ? restoredNote : n))
              );
              await saveNote(restoredNote);
            }
          }
        });
      }
    }, 320);
  };

  const handleDeleteNote = async (id: string) => {
    const note = notes.find((n) => n.id === id);
    if (!note) return;

    if (note.isDeleted && note.deletedAt && Date.now() - note.deletedAt < BIN_RETENTION_MS) {
      showError(t("Notes in the Bin are deleted automatically after 30 days."));
      return;
    }

    setExitingNoteIds(prev => new Set(prev).add(id));

    if (note.isDeleted) {
      // Permanent Delete
      if (note.images && note.images.length > 0) {
        await Promise.all(note.images.map(deleteImage));
      }
      void deleteNote(note);
      setTimeout(() => {
        setNotes((prevNotes) => prevNotes.filter((n) => n.id !== id));
        setExitingNoteIds(prev => {
          const next = new Set(prev);
          next.delete(id);
          return next;
        });
        showSuccess(t("Note permanently deleted"));
      }, 320);
    } else {
      // Soft Delete
      const updatedNote = {
        ...note,
        isDeleted: true,
        deletedAt: Date.now(),
        isPinned: false, // Unpin when deleting
        updatedAt: Math.max(Date.now(), note.updatedAt + 1)
      };

      void saveNote(updatedNote);
      void syncReminderWithBin(updatedNote);
      setTimeout(() => {
        setNotes((prevNotes) =>
          prevNotes.map((n) => (n.id === id ? updatedNote : n))
        );
        setExitingNoteIds(prev => {
          const next = new Set(prev);
          next.delete(id);
          return next;
        });
        showSuccess(t("Note moved to Bin"), {
          action: {
            label: t("Undo"),
            onClick: async () => {
              const restoredNote: Note = {
                ...note,
                isDeleted: false,
                deletedAt: undefined,
                updatedAt: Date.now()
              };
              setNotes((prevNotes) =>
                prevNotes.map((n) => (n.id === id ? restoredNote : n))
              );
              await saveNote(restoredNote);
              await syncReminderWithBin(restoredNote);
            }
          }
        });
      }, 320);
    }
  };

  const handleRestoreNote = async (id: string) => {
    const note = notes.find((n) => n.id === id);
    if (!note) return;

    setExitingNoteIds(prev => new Set(prev).add(id));

    const updatedNote = {
      ...note,
      isDeleted: false,
      deletedAt: undefined,
      updatedAt: Date.now()
    };

    void saveNote(updatedNote);
    void syncReminderWithBin(updatedNote);
    setTimeout(() => {
      setNotes((prevNotes) =>
        prevNotes.map((n) => (n.id === id ? updatedNote : n))
      );
      setExitingNoteIds(prev => {
        const next = new Set(prev);
        next.delete(id);
        return next;
      });
      showSuccess(t("Note restored"));
    }, 320);
  };

  const handleToggleListItem = async (noteId: string, itemId: string) => {
    // Extract line index from "line-{index}"
    const match = itemId.match(/^line-(\d+)$/);
    if (!match) return;
    const lineIndex = parseInt(match[1], 10);
    if (isNaN(lineIndex)) return;

    const note = notes.find(n => n.id === noteId);
    if (!note) return;

    const newContent = toggleCheckboxInContent(note.content, lineIndex);

    const updatedNote = {
      ...note,
      content: newContent,
      updatedAt: Date.now(),
    };

    setNotes((prevNotes) =>
      prevNotes.map((n) => (n.id === noteId ? updatedNote : n))
    );
    await saveNote(updatedNote);
  };

  const uniqueTags = useMemo(() => {
    const noteTags = notes.flatMap((note) => note.tags);
    return Array.from(new Set([...noteTags, ...customTags])).sort();
  }, [notes, customTags]);

  const filteredNotes = useMemo(() => {
    const isArchiveView = selectedTag === "archive";
    const compare = compareNotes(sortMode);
    const lowerCaseSearchTerm = searchTerm.toLowerCase();

    return notes
      .filter((note) => {
        // Bin View
        if (selectedTag === "bin") {
          return note.isDeleted && (
            note.title.toLowerCase().includes(lowerCaseSearchTerm) ||
            note.content.toLowerCase().includes(lowerCaseSearchTerm)
          );
        }

        // Hide deleted notes in other views
        if (note.isDeleted) return false;

        const matchesSearch = matchesNoteSearch(note, lowerCaseSearchTerm);

        if (isArchiveView) {
          return note.isArchived && matchesSearch;
        }

        const matchesTag = selectedTag ? note.tags.includes(selectedTag) : true;
        // Archived notes are left out of the main view, and listed last in tag views (labelArchivedNotes)
        return !note.isArchived && matchesSearch && matchesTag;
      })
      .sort((a, b) => {
        if (a.isPinned && !b.isPinned) return -1;
        if (!a.isPinned && b.isPinned) return 1;
        return compare(a, b);
      });
  }, [notes, searchTerm, selectedTag, sortMode]);

  // A label also lists its archived notes, in a section after all the others,
  // pinned or not, as Google Keep does.
  const labelArchivedNotes = useMemo(() => {
    if (!selectedTag || selectedTag === "archive" || selectedTag === "bin") return [];
    const lowerCaseSearchTerm = searchTerm.toLowerCase();
    return notes
      .filter((note) =>
        note.isArchived && !note.isDeleted &&
        note.tags.includes(selectedTag) && matchesNoteSearch(note, lowerCaseSearchTerm))
      .sort(compareNotes(sortMode));
  }, [notes, searchTerm, selectedTag, sortMode]);

  const { pinnedNotes, otherNotes } = useMemo(() => {
    const pinned: Note[] = [];
    const others: Note[] = [];
    for (const note of filteredNotes) {
      if (note.isPinned) {
        pinned.push(note);
      } else {
        others.push(note);
      }
    }
    return { pinnedNotes: pinned, otherNotes: others };
  }, [filteredNotes]);

  // The bin says what it's for whether or not it has notes in it.
  const emptyView: EmptyNotesView | null = searchTerm ? "search"
    : selectedTag === "archive" ? "archive"
    : selectedTag === "bin" ? null
    : selectedTag ? "label" : "notes";
  const showPinnedSections = pinnedNotes.length > 0 && selectedTag !== "archive" && selectedTag !== "bin";

  // Drag and drop into a custom order (docs/plans/custom-note-order.md). Not in
  // search results, Archive or the Bin.
  const canReorder = !isLoading && !searchTerm && selectedTag !== "archive" && selectedTag !== "bin";
  const notesRef = useRef(notes);
  useEffect(() => { notesRef.current = notes; }, [notes]);
  const getNote = useCallback((id: string) => notesRef.current.find((n) => n.id === id), []);
  const selectedIdsRef = useRef(selectedNoteIds);
  useEffect(() => { selectedIdsRef.current = selectedNoteIds; }, [selectedNoteIds]);
  const isNoteSelected = useCallback((id: string) => selectedIdsRef.current.has(id), []);

  const handleReorderDrop = (visibleIds: string[], movedId: string) => {
    // The order on screen, with the move, becomes the custom order. In Custom
    // mode that rewrites only the moved note; from Recent or Alphabetical it
    // rewrites the notes that order puts out of place. A move never changes
    // updatedAt: it isn't an edit, and Recent order mustn't see it as one.
    const changes = planMove(notes, sortMode, visibleIds, movedId);
    if (sortMode !== "custom") {
      setSortMode("custom");
      showSuccess(t("Sorted by your custom order"));
    }
    if (changes.size === 0) return;
    const now = Date.now();
    const moved = notes
      .filter((n) => changes.has(n.id))
      .map((n) => ({ ...n, position: changes.get(n.id), positionAt: now }));
    const byId = new Map(moved.map((n) => [n.id, n]));
    setNotes((prev) => prev.map((n) => {
      const next = byId.get(n.id);
      return next ? { ...n, position: next.position, positionAt: now } : n;
    }));
    for (const note of moved) void saveNote(note);
  };

  const reorder = useNoteReorder({
    getNote,
    isSelected: isNoteSelected,
    onSelect: (id, selected) => handleSelectNote(id, selected),
    onDrop: handleReorderDrop,
  });
  const pinnedOrdered = reorder.orderFor("pinned", pinnedNotes);
  const otherOrdered = reorder.orderFor("others", otherNotes);
  const allOrdered = reorder.orderFor("all", filteredNotes);
  const draggedNote = reorder.activeId ? notes.find((n) => n.id === reorder.activeId) : undefined;

  // The editor dialog mounts in the same commit that opens it, so its final
  // rect is measurable here, before the first paint.
  useLayoutEffect(() => {
    if (isEditorOpen && editorMorph) containerTransform.playOpen();
  }, [isEditorOpen, editorMorph, containerTransform]);
  useEffect(() => () => containerTransform.reset(), [containerTransform]);

  // Let the remaining cards glide into place when notes are removed, added,
  // reordered or the view mode changes (M3 motion). One per grid container.
  const pinnedGridRef = useRef<HTMLDivElement>(null);
  const otherGridRef = useRef<HTMLDivElement>(null);
  const allGridRef = useRef<HTMLDivElement>(null);
  const archivedGridRef = useRef<HTMLDivElement>(null);
  const layoutKey = (list: Note[]) => viewMode + "|" + list.map((n) => n.id).join(",");
  const viewKey = selectedTag ?? "";
  useFlipLayout(pinnedGridRef, layoutKey(pinnedOrdered), viewKey);
  useFlipLayout(otherGridRef, layoutKey(otherOrdered), viewKey);
  useFlipLayout(allGridRef, layoutKey(allOrdered), viewKey);
  useFlipLayout(archivedGridRef, layoutKey(labelArchivedNotes), viewKey);
  useViewFade(scrollContainerRef, viewKey);

  const handleNewTextNote = () => {
    const newNoteSkeleton: Note = {
      id: safeRandomUUID(),
      title: "",
      content: "",
      type: "text",
      tags: [],
      isPinned: false,
      isArchived: false,
      createdAt: Date.now(),
      updatedAt: Date.now()
    };
    containerTransform.reset();
    setEditorMorph(false);
    setEditingNote(newNoteSkeleton);
    setShouldAutoFocus(true);
    setIsEditorOpen(true);
  };

  const handleNewListNote = () => {
    // We want to initialize the editor in Checklist mode.
    // The Editor component detects checklist mode by content content.
    // So we pass a dummy checklist item to start?
    // Or we rely on Editor's internal state?
    // Editor uses `initialNote?.content` to decide.
    // If I pass `undefined` (new note), Editor defaults to empty text.
    // I should pass an empty checklist string "- [ ] " to start in list mode?
    // Or just let user can switch.
    // User expects "New List Note" to open in List Mode.
    // Let's seed it.
    const newNoteSkeleton: Note = {
      id: safeRandomUUID(),
      title: "",
      content: "- [ ] ", // Seed with one empty item triggers list mode in Editor
      type: "list",
      tags: [],
      isPinned: false,
      isArchived: false,
      createdAt: Date.now(),
      updatedAt: Date.now()
    };
    containerTransform.reset();
    setEditorMorph(false);
    setEditingNote(newNoteSkeleton);
    setShouldAutoFocus(true);
    setIsEditorOpen(true);
  };

  // Text shared from another app (lib/share-intent.ts). It's saved straight
  // away, as the editor only saves a note that was changed, and then opened so
  // it can be added to. A note already open stays open, and so does the list on
  // iOS, where the text was shared before the app was opened.
  const handleSharedNote = async (shared: SharedNote) => {
    // Saved before, but the app was closed before the waiting share was deleted.
    if (shared.id && notes.some((n) => n.id === shared.id)) {
      await finishSharedNote(shared, true);
      return;
    }
    const now = shared.createdAt ?? Date.now();
    const note: Note = {
      id: shared.id ?? safeRandomUUID(),
      title: shared.title,
      content: shared.content,
      type: "text",
      tags: [],
      isPinned: false,
      isArchived: false,
      createdAt: now,
      updatedAt: now
    };
    try {
      await handleSaveNote(note);
    } catch (error) {
      // Out of the list again: it isn't stored, and left there the next try
      // would take it for saved and delete the waiting share.
      if (shared.id) setNotes((prev) => prev.filter((n) => n.id !== shared.id));
      await finishSharedNote(shared, false);
      throw error;
    }
    await finishSharedNote(shared, true);
    // Coming back to the app reloads the notes, and that read can finish after
    // this write and leave the new note out of the list. Read again after it.
    if (Capacitor.isNativePlatform()) void refreshNotesFromDb();
    if (isEditorOpen || shared.id) {
      showSuccess(t("Shared text saved as a new note"));
      return;
    }
    containerTransform.reset();
    setEditorMorph(false);
    setEditingNote(note);
    setShouldAutoFocus(false);
    setIsEditorOpen(true);
  };

  // Waits for the notes to load, so the save sees the real list.
  const [shareSignal, setShareSignal] = useState(0);
  useEffect(() => subscribeSharedNote(() => setShareSignal((n) => n + 1)), []);
  useEffect(() => {
    if (isLoading) return;
    const shared = takeSharedNote();
    if (!shared) return;
    // One at a time: the next is taken after a render, so it sees this one in the list.
    // eslint-disable-next-line react-hooks/set-state-in-effect -- takes shared text from outside React (share sheet / share target) once the notes have loaded
    void handleSharedNote(shared)
      .catch((error) => console.error("Could not save the shared text:", error))
      .finally(() => setShareSignal((n) => n + 1));
  }, [shareSignal, isLoading]);

  // Selection Handlers
  const handleSelectNote = (id: string, selected: boolean) => {
    setSelectedNoteIds((prev) => {
      const next = new Set(prev);
      if (selected) {
        next.add(id);
      } else {
        next.delete(id);
      }
      return next;
    });
  };

  const handleClearSelection = () => {
    setSelectedNoteIds(new Set());
  };

  // Archived notes are in Archive and at the end of a label.
  const onlyArchivedSelected = selectedTag === "archive" || (
    selectedTag !== "bin" && selectedNoteIds.size > 0 &&
    notes.every(n => !selectedNoteIds.has(n.id) || n.isArchived)
  );

  const handleBulkPin = async () => {
    // Logic: if any selected is unpinned, pin all. Else unpin all.
    const selectedNotes = notes.filter(n => selectedNoteIds.has(n.id));
    if (selectedNotes.length === 0) return;

    const anyUnpinned = selectedNotes.some(n => !n.isPinned);
    const newPinnedState = anyUnpinned;
    const now = Date.now();

    const updates: Note[] = [];

    const newNotes = notes.map(note => {
      if (selectedNoteIds.has(note.id)) {
        const updated = { ...note, isPinned: newPinnedState, updatedAt: now };
        updates.push(updated);
        return updated;
      }
      return note;
    });

    setNotes(newNotes);

    // Loop save. Parallel is fine.
    await Promise.all(updates.map(n => saveNote(n)));
  };

  const handleBulkArchive = async () => {
    // A label can have archived notes selected too: leave those alone, so Undo
    // doesn't take them out of the archive.
    const selectedNotes = notes.filter(n => selectedNoteIds.has(n.id) && !n.isArchived);
    if (selectedNotes.length === 0) return;

    const ids = selectedNotes.map(n => n.id);
    const archivedSnapshot = [...selectedNotes];
    setExitingNoteIds(prev => {
      const next = new Set(prev);
      ids.forEach(id => next.add(id));
      return next;
    });

    const now = Date.now();
    const updates: Note[] = [];

    const newNotes = notes.map(note => {
      if (selectedNoteIds.has(note.id) && !note.isArchived) {
        const updated = { ...note, isArchived: true, updatedAt: now };
        updates.push(updated);
        return updated;
      }
      return note;
    });

    handleClearSelection();
    void Promise.all(updates.map(n => saveNote(n)));

    setTimeout(() => {
      setNotes(newNotes);
      setExitingNoteIds(prev => {
        const next = new Set(prev);
        ids.forEach(id => next.delete(id));
        return next;
      });
      showSuccess(selectedNotes.length === 1 ? t("Note archived") : t("{{count}} notes archived", { count: selectedNotes.length }), {
        action: {
          label: t("Undo"),
          onClick: async () => {
            const undoTime = Date.now();
            const restoredNotes = archivedSnapshot.map(n => ({
              ...n,
              isArchived: false,
              updatedAt: undoTime
            }));
            const restoredMap = new Map(restoredNotes.map(n => [n.id, n]));
            setNotes((prevNotes) =>
              prevNotes.map((n) => restoredMap.get(n.id) || n)
            );
            await Promise.all(restoredNotes.map(n => saveNote(n)));
          }
        }
      });
    }, 320);
  };

  const handleBulkUnarchive = async () => {
    const selectedNotes = notes.filter(n => selectedNoteIds.has(n.id));
    if (selectedNotes.length === 0) return;

    const ids = Array.from(selectedNoteIds);
    const unarchivedSnapshot = [...selectedNotes];
    setExitingNoteIds(prev => {
      const next = new Set(prev);
      ids.forEach(id => next.add(id));
      return next;
    });

    const now = Date.now();
    const updates: Note[] = [];

    const newNotes = notes.map(note => {
      if (selectedNoteIds.has(note.id)) {
        const updated = { ...note, isArchived: false, updatedAt: now };
        updates.push(updated);
        return updated;
      }
      return note;
    });

    handleClearSelection();
    void Promise.all(updates.map(n => saveNote(n)));

    setTimeout(() => {
      setNotes(newNotes);
      setExitingNoteIds(prev => {
        const next = new Set(prev);
        ids.forEach(id => next.delete(id));
        return next;
      });
      showSuccess(selectedNotes.length === 1 ? t("Note unarchived") : t("{{count}} notes unarchived", { count: selectedNotes.length }), {
        action: {
          label: t("Undo"),
          onClick: async () => {
            const undoTime = Date.now();
            const restoredNotes = unarchivedSnapshot.map(n => ({
              ...n,
              isArchived: true,
              updatedAt: undoTime
            }));
            const restoredMap = new Map(restoredNotes.map(n => [n.id, n]));
            setNotes((prevNotes) =>
              prevNotes.map((n) => restoredMap.get(n.id) || n)
            );
            await Promise.all(restoredNotes.map(n => saveNote(n)));
          }
        }
      });
    }, 320);
  };

  const handleBulkDelete = async () => {
    const selectedNotes = notes.filter(n => selectedNoteIds.has(n.id));
    if (selectedNotes.length === 0) return;

    const isBinView = selectedTag === "bin";
    const now = Date.now();

    if (isBinView) {
      // Only hard-delete notes that have been in the Bin long enough for the
      // soft-delete to have synced everywhere; see BIN_RETENTION_MS.
      const eligibleNotes = selectedNotes.filter(n => !n.deletedAt || now - n.deletedAt >= BIN_RETENTION_MS);
      const blockedCount = selectedNotes.length - eligibleNotes.length;
      const eligibleIds = eligibleNotes.map(n => n.id);

      handleClearSelection();

      if (eligibleIds.length > 0) {
        setExitingNoteIds(prev => {
          const next = new Set(prev);
          eligibleIds.forEach(id => next.add(id));
          return next;
        });

        void Promise.all(eligibleNotes.map(async n => {
          if (n.images && n.images.length > 0) {
            await Promise.all(n.images.map(deleteImage));
          }
          await deleteNote(n);
        }));

        setTimeout(() => {
          setNotes((prevNotes) => prevNotes.filter(note => !eligibleIds.includes(note.id)));
          setExitingNoteIds(prev => {
            const next = new Set(prev);
            eligibleIds.forEach(id => next.delete(id));
            return next;
          });
          showSuccess(eligibleIds.length === 1 ? t("Note permanently deleted") : t("Notes permanently deleted"));
        }, 320);
      }

      if (blockedCount > 0) {
        showError(t("{{count}} notes can't be deleted yet — the Bin removes notes automatically after 30 days.", { count: blockedCount }));
      }
    } else {
      const ids = Array.from(selectedNoteIds);
      setExitingNoteIds(prev => {
        const next = new Set(prev);
        ids.forEach(id => next.add(id));
        return next;
      });

      const updates: Note[] = [];
      const deletedSnapshot = [...selectedNotes];
      const newNotes = notes.map(note => {
        if (selectedNoteIds.has(note.id)) {
          const updated = {
            ...note,
            isDeleted: true,
            deletedAt: Date.now(),
            isPinned: false,
            updatedAt: Math.max(Date.now(), note.updatedAt + 1)
          };
          updates.push(updated);
          return updated;
        }
        return note;
      });

      handleClearSelection();
      void Promise.all(updates.map(n => saveNote(n)));
      void Promise.all(updates.map(syncReminderWithBin));

      setTimeout(() => {
        setNotes(newNotes);
        setExitingNoteIds(prev => {
          const next = new Set(prev);
          ids.forEach(id => next.delete(id));
          return next;
        });
        showSuccess(selectedNotes.length === 1 ? t("Note moved to Bin") : t("{{count}} notes moved to Bin", { count: selectedNotes.length }), {
          action: {
            label: t("Undo"),
            onClick: async () => {
              const undoTime = Date.now();
              const restoredNotes = deletedSnapshot.map(n => ({
                ...n,
                isDeleted: false,
                deletedAt: undefined,
                updatedAt: undoTime
              }));
              const restoredMap = new Map(restoredNotes.map(n => [n.id, n]));
              setNotes((prevNotes) =>
                prevNotes.map((n) => restoredMap.get(n.id) || n)
              );
              await Promise.all(restoredNotes.map(n => saveNote(n)));
              await Promise.all(restoredNotes.map(syncReminderWithBin));
            }
          }
        });
      }, 320);
    }
  };

  /** Deletes every note in the Bin now, including any a search is hiding. */
  const handleEmptyBin = async () => {
    const binnedNotes = notes.filter(n => n.isDeleted);
    if (binnedNotes.length === 0) return;

    handleClearSelection();
    const ids = binnedNotes.map(n => n.id);
    setExitingNoteIds(prev => new Set([...prev, ...ids]));

    const exitAnimation = new Promise(resolve => setTimeout(resolve, 320));
    const results = await Promise.all(binnedNotes.map(async n => {
      const deleted = await deleteNote(n);
      if (deleted && n.images) await Promise.all(n.images.map(deleteImage));
      return deleted;
    }));
    await exitAnimation;

    const deletedIds = new Set(ids.filter((_, i) => results[i]));
    setNotes(prev => prev.filter(n => !deletedIds.has(n.id)));
    setExitingNoteIds(prev => {
      const next = new Set(prev);
      ids.forEach(id => next.delete(id));
      return next;
    });
    // A failed delete has shown its own message.
    if (deletedIds.size === ids.length) showSuccess(t("Bin emptied"));
  };

  const handleBulkRestore = async () => {
    const selectedNotes = notes.filter(n => selectedNoteIds.has(n.id));
    if (selectedNotes.length === 0) return;

    const ids = Array.from(selectedNoteIds);
    setExitingNoteIds(prev => {
      const next = new Set(prev);
      ids.forEach(id => next.add(id));
      return next;
    });

    const now = Date.now();
    const updates: Note[] = [];
    const newNotes = notes.map(note => {
      if (selectedNoteIds.has(note.id)) {
        const updated = {
          ...note,
          isDeleted: false,
          deletedAt: undefined,
          updatedAt: now
        };
        updates.push(updated);
        return updated;
      }
      return note;
    });

    handleClearSelection();
    void Promise.all(updates.map(n => saveNote(n)));
    void Promise.all(updates.map(syncReminderWithBin));

    setTimeout(() => {
      setNotes(newNotes);
      setExitingNoteIds(prev => {
        const next = new Set(prev);
        ids.forEach(id => next.delete(id));
        return next;
      });
      showSuccess(t("Notes restored"));
    }, 320);
  };

  const handleBulkExport = async () => {
    if (!await downloadNotesZip(notes.filter((n) => selectedNoteIds.has(n.id)))) return;
    handleClearSelection();
    showSuccess(t("Exported notes"));
  };

  // Handle Esc key to clear selection
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape" && isSelectionMode) {
        handleClearSelection();
      }
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [isSelectionMode]);

  // Click outside listener
  const handleBackgroundClick = (e: React.MouseEvent) => {
    // Only clear if clicking directly on the background container
    if (isSelectionMode && e.target === e.currentTarget) {
      handleClearSelection();
    }
  };

  // Tag management for selection
  const tagStates = useMemo(() => {
    const states: Record<string, boolean | 'indeterminate'> = {};
    const selectedNotes = notes.filter(n => selectedNoteIds.has(n.id));
    if (selectedNotes.length === 0) return states;

    uniqueTags.forEach(tag => {
      const hasTagCount = selectedNotes.filter(n => n.tags.includes(tag)).length;
      if (hasTagCount === selectedNotes.length) {
        states[tag] = true;
      } else if (hasTagCount > 0) {
        states[tag] = 'indeterminate';
      } else {
        states[tag] = false;
      }
    });
    return states;
  }, [selectedNoteIds, notes, uniqueTags]);

  const handleTagToggle = async (tag: string) => {
    // Calculate changes
    const selectedNotes = notes.filter(n => selectedNoteIds.has(n.id));
    if (selectedNotes.length === 0) return;

    const allHave = selectedNotes.every(n => n.tags.includes(tag));
    const shouldAdd = !allHave;
    const now = Date.now();
    const updates: Note[] = [];

    const newNotes = notes.map(note => {
      if (selectedNoteIds.has(note.id)) {
        let newTags = note.tags;
        if (shouldAdd) {
          if (!newTags.includes(tag)) newTags = [...newTags, tag];
        } else {
          newTags = newTags.filter(existing => existing !== tag);
        }
        const updated = { ...note, tags: newTags, updatedAt: now };
        updates.push(updated);
        return updated;
      }
      return note;
    });

    setNotes(newNotes);
    await Promise.all(updates.map(n => saveNote(n)));
  };

  const handleRenameTag = async (oldTag: string, newTag: string) => {
    if (oldTag === newTag) return;

    // A rename is a delete of the old name plus a create of the new one, so sync
    // doesn't bring the old name back from another device (C1-19).
    recordTagChange(oldTag, true);
    recordTagChange(newTag, false);

    // Update custom tags if necessary
    setCustomTags(prev => {
      const newTags = prev.map(existing => existing === oldTag ? newTag : existing);
      // Deduplicate
      return Array.from(new Set(newTags));
    });

    // Check if newTag already exists (merge case) or just rename.
    // If newTag exists, we merge oldTag into newTag.

    const now = Date.now();
    const updates: Note[] = [];

    const newNotes = notes.map(note => {
      if (note.tags.includes(oldTag)) {
        let newTags = note.tags.map(existing => existing === oldTag ? newTag : existing);
        // Deduplicate in case merge happen
        newTags = Array.from(new Set(newTags));

        const updated = { ...note, tags: newTags, updatedAt: now };
        updates.push(updated);
        return updated;
      }
      return note;
    });

    setNotes(newNotes);
    await Promise.all(updates.map(n => saveNote(n)));

    // NOTE: If we want to support updating the URL if the user is currently viewing the old tag:
    // But we don't have setSearchParams extracted here. 
    // Usually standard React Router pattern.
  };

  const handleDeleteTag = async (tagToDelete: string) => {
    // Remove from custom tags, and record it so sync doesn't bring it back (C1-19)
    recordTagChange(tagToDelete, true);
    setCustomTags(prev => prev.filter(existing => existing !== tagToDelete));

    const now = Date.now();
    const updates: Note[] = [];

    const newNotes = notes.map(note => {
      if (note.tags.includes(tagToDelete)) {
        const newTags = note.tags.filter(existing => existing !== tagToDelete);
        const updated = { ...note, tags: newTags, updatedAt: now };
        updates.push(updated);
        return updated;
      }
      return note;
    });

    setNotes(newNotes);
    await Promise.all(updates.map(n => saveNote(n)));
  };

  const handleCreateTag = (tag: string) => {
    if (!tag.trim()) return;

    // Check if it already exists
    if (uniqueTags.includes(tag)) {
      showSuccess(t("Label \"{{label}}\" already exists", { label: tag }));
      return;
    }

    // Recorded so re-creating a label deleted earlier (here or elsewhere) sticks (C1-19)
    recordTagChange(tag, false);
    setCustomTags(prev => [...prev, tag]);
    showSuccess(t("Label \"{{label}}\" created", { label: tag }));
  };

  // Quietly adds or removes one label from the list, recording it for sync like any
  // other label change. The MCP bridge's Undo uses it to reverse a rename or delete.
  const handleSetLabel = (tag: string, present: boolean) => {
    recordTagChange(tag, !present);
    setCustomTags(prev => present
      ? (prev.includes(tag) ? prev : [...prev, tag])
      : prev.filter(existing => existing !== tag));
  };

  // Open Keep MCP Bridge -- lets a paired AI tool read/search/create/edit
  // notes while this tab is open. Off by default; see the "Open Keep MCP
  // Bridge" PRD for the full design. Deliberately reuses handleSaveNote,
  // handleRenameTag and handleDeleteTag rather than talking to note storage
  // directly, so it can never do anything the app's own UI couldn't.
  const aiBridge = useMcpBridge({ notes, handleSaveNote, handleRenameTag, handleDeleteTag, handleSetLabel });

  const mainContent = (
    <div
      className="flex flex-col flex-1 h-full min-h-0 min-w-0"
      onTouchStart={handleTouchStart}
      onTouchMove={handleTouchMove}
      onTouchEnd={handleTouchEnd}
      style={{
        transform: `translateY(${pullChange > 0 ? pullChange : 0}px)`,
        transition: isRefreshing ? 'transform 200ms cubic-bezier(0.2, 0, 0, 1)' : pullChange === 0 ? 'transform 400ms var(--ease-spring)' : 'none',
        willChange: pullChange > 0 || isRefreshing ? 'transform' : 'auto',
      }}
    >
      {/* Pull to Refresh Indicator */}
      {(pullChange > 0 || isRefreshing) && (
        <div
          className="absolute top-[-50px] left-0 right-0 flex justify-center items-center h-[50px] transition-opacity duration-md3-medium2"
          style={{ opacity: Math.min(pullChange / 50, 1) }}
        >
          {isRefreshing ? (
            <Loader2 className="h-6 w-6 animate-spin text-primary" />
          ) : (
            <span className="text-sm text-muted-foreground font-medium">{t("Pull to sync")}</span>
          )}
        </div>
      )}

      <div
        ref={scrollContainerRef}
        className="flex-1 overflow-y-auto px-2 pt-4 sm:px-6 sm:pt-6 md:px-8 md:pt-8 pb-[calc(7rem+var(--safe-area-inset-bottom,env(safe-area-inset-bottom,0px)))]"
      >
        <LaunchCard />
        {dbUnavailable && isWebReadFailed() && (
          <div className="bg-destructive/15 border border-destructive/30 rounded-lg p-4 mb-4 text-sm text-destructive">
            <p className="font-semibold mb-1">{t("Local notes storage is unreadable")}</p>
            <p>{t("Your notes could not be loaded. A backup of the corrupt data has been quarantined.")}</p>
            <Button
              variant="outline"
              size="sm"
              className="mt-3 bg-background"
              onClick={() => {
                const data = localStorage.getItem("open-keep-notes-corrupt");
                if (data) {
                  const blob = new Blob([data], { type: "text/plain" });
                  const url = URL.createObjectURL(blob);
                  const a = document.createElement("a");
                  a.href = url;
                  a.download = "corrupt-notes-backup.txt";
                  a.click();
                  URL.revokeObjectURL(url);
                }
              }}
            >
              {t("Download backup copy")}
            </Button>
          </div>
        )}
        {dbUnavailable && !isWebReadFailed() && (
          <div className="bg-destructive/15 border border-destructive/30 rounded-lg p-4 mb-4 text-sm text-destructive">
            <p className="font-semibold mb-1">{t("Unable to read notes")}</p>
            <p>{t("Your notes have not been deleted. Cloud sync is paused. Please restart the app. Do not use \"Reset\" or \"Forgot PIN\".")}</p>
          </div>
        )}
        {selectedTag === "bin" && (
          <div className="flex flex-wrap items-center justify-center gap-x-4 gap-y-1 mb-4">
            <span className="text-center italic text-muted-foreground">
              {t("Notes in the bin will be deleted after 30 days.")}
            </span>
            {notes.some(n => n.isDeleted) && (
              <Button variant="text" size="sm" onClick={() => setIsEmptyBinOpen(true)}>
                {t("Empty bin")}
              </Button>
            )}
          </div>
        )}

        {(!isMobile || isInlineCreatorExpanded) && !isLoading && selectedTag !== "bin" && selectedTag !== "archive" && !searchTerm && (
          <Suspense fallback={null}>
            <InlineNoteCreator
              onSaveNote={handleSaveNote}
              availableTags={uniqueTags}
              defaultTag={selectedTag && selectedTag !== "bin" && selectedTag !== "archive" ? selectedTag : undefined}
              onCreateTag={handleCreateTag}
              onExpandedChange={setIsInlineCreatorExpanded}
            />
          </Suspense>
        )}

        {isLoading && (
          <div
            aria-hidden="true"
            className={cn(
              "pt-4 w-full",
              viewMode === "grid"
                ? "columns-2 sm:columns-2 md:columns-3 lg:columns-4 xl:columns-5"
                : "flex flex-col"
            )}
            style={viewMode === "grid" ? {
              columnGap: isMobile ? "0.5rem" : "1rem",
            } : undefined}
          >
            {[0, 1, 2, 3, 4, 5].map((i) => (
              <div
                key={i}
                className="mb-2 md:mb-4 break-inside-avoid rounded-lg border border-border bg-card p-4"
              >
                <Skeleton className="h-4 w-2/3 mb-3" />
                <Skeleton className="h-3 w-full mb-2" />
                <Skeleton className={cn("h-3 mb-2", i % 2 === 0 ? "w-5/6" : "w-3/5")} />
                {i % 3 === 0 && <Skeleton className="h-3 w-4/5" />}
              </div>
            ))}
          </div>
        )}
        {!isLoading && !dbUnavailable && filteredNotes.length === 0 && labelArchivedNotes.length === 0 && emptyView && <EmptyNotes view={emptyView} />}
        <DndContext {...reorder.contextProps}>
        {!isLoading && showPinnedSections ? (
          <div className="pt-4 space-y-6 w-full">
            {pinnedNotes.length > 0 && (
              <section aria-label={t("Pinned notes")}>
                <h2 className="text-label-sm uppercase text-muted-foreground px-2 mb-2 select-none">
                  {t("PINNED")}
                </h2>
                <div
                  ref={pinnedGridRef}
                  className={cn(
                    "w-full",
                    NOTE_GRID_OFFSET,
                    viewMode === "grid"
                      ? "columns-2 sm:columns-2 md:columns-3 lg:columns-4 xl:columns-5"
                      : "flex flex-col"
                  )}
                  style={viewMode === "grid" ? {
                    columnGap: isMobile ? "0.5rem" : "1rem",
                  } : undefined}
                >
                  <SortableContext items={pinnedOrdered.map((n) => n.id)} strategy={noSortingTransforms}>
                  {pinnedOrdered.map((note) => (
                    <SortableNoteCard
                      key={note.id}
                      listId="pinned"
                      disabled={!canReorder}
                      onLongPress={canReorder ? reorder.handleLongPress : undefined}
                      note={note}
                      onEdit={handleEditNote}
                      onPinToggle={handlePinToggle}
                      onArchiveToggle={handleArchiveToggle}
                      onDelete={handleDeleteNote}
                      onRestore={handleRestoreNote}
                      onToggleListItem={handleToggleListItem}
                      isSelected={selectedNoteIds.has(note.id)}
                      isSelectionMode={isSelectionMode}
                      onSelect={handleSelectNote}
                      isExiting={exitingNoteIds.has(note.id)}
                    />
                  ))}
                  </SortableContext>
                </div>
              </section>
            )}
            {otherNotes.length > 0 && (
              <section aria-label={t("Other notes")}>
                <h2 className="text-label-sm uppercase text-muted-foreground px-2 mb-2 select-none">
                  {t("OTHERS")}
                </h2>
                <div
                  ref={otherGridRef}
                  className={cn(
                    "w-full",
                    NOTE_GRID_OFFSET,
                    viewMode === "grid"
                      ? "columns-2 sm:columns-2 md:columns-3 lg:columns-4 xl:columns-5"
                      : "flex flex-col"
                  )}
                  style={viewMode === "grid" ? {
                    columnGap: isMobile ? "0.5rem" : "1rem",
                  } : undefined}
                >
                  <SortableContext items={otherOrdered.map((n) => n.id)} strategy={noSortingTransforms}>
                  {otherOrdered.map((note) => (
                    <SortableNoteCard
                      key={note.id}
                      listId="others"
                      disabled={!canReorder}
                      onLongPress={canReorder ? reorder.handleLongPress : undefined}
                      note={note}
                      onEdit={handleEditNote}
                      onPinToggle={handlePinToggle}
                      onArchiveToggle={handleArchiveToggle}
                      onDelete={handleDeleteNote}
                      onRestore={handleRestoreNote}
                      onToggleListItem={handleToggleListItem}
                      isSelected={selectedNoteIds.has(note.id)}
                      isSelectionMode={isSelectionMode}
                      onSelect={handleSelectNote}
                      isExiting={exitingNoteIds.has(note.id)}
                    />
                  ))}
                  </SortableContext>
                </div>
              </section>
            )}
          </div>
        ) : (
          <div
            ref={allGridRef}
            className={cn(
              "pt-4 w-full",
              NOTE_GRID_OFFSET,
              viewMode === "grid"
                ? "columns-2 sm:columns-2 md:columns-3 lg:columns-4 xl:columns-5"
                : "flex flex-col"
            )}
            style={viewMode === "grid" ? {
              columnGap: isMobile ? "0.5rem" : "1rem",
            } : undefined}
          >
            <SortableContext items={allOrdered.map((n) => n.id)} strategy={noSortingTransforms}>
            {!isLoading && allOrdered.map((note) => (
              <SortableNoteCard
                key={note.id}
                listId="all"
                disabled={!canReorder}
                onLongPress={canReorder ? reorder.handleLongPress : undefined}
                note={note}
                onEdit={handleEditNote}
                onPinToggle={handlePinToggle}
                onArchiveToggle={handleArchiveToggle}
                onDelete={handleDeleteNote}
                onRestore={handleRestoreNote}
                onToggleListItem={handleToggleListItem}
                isSelected={selectedNoteIds.has(note.id)}
                isSelectionMode={isSelectionMode}
                onSelect={handleSelectNote}
                isExiting={exitingNoteIds.has(note.id)}
              />
            ))}
            </SortableContext>
          </div>
        )}
        {!isLoading && labelArchivedNotes.length > 0 && (
          <section aria-label={t("Archived notes")} className="pt-6 w-full">
            <h2 className="text-label-sm uppercase text-muted-foreground px-2 mb-2 select-none">
              {t("ARCHIVED")}
            </h2>
            <div
              ref={archivedGridRef}
              className={cn(
                "w-full",
                NOTE_GRID_OFFSET,
                viewMode === "grid"
                  ? "columns-2 sm:columns-2 md:columns-3 lg:columns-4 xl:columns-5"
                  : "flex flex-col"
              )}
              style={viewMode === "grid" ? {
                columnGap: isMobile ? "0.5rem" : "1rem",
              } : undefined}
            >
              <SortableContext items={labelArchivedNotes.map((n) => n.id)} strategy={noSortingTransforms}>
              {labelArchivedNotes.map((note) => (
                <SortableNoteCard
                  key={note.id}
                  listId="archived"
                  disabled
                  note={note}
                  onEdit={handleEditNote}
                  onPinToggle={handlePinToggle}
                  onArchiveToggle={handleArchiveToggle}
                  onDelete={handleDeleteNote}
                  onRestore={handleRestoreNote}
                  onToggleListItem={handleToggleListItem}
                  isSelected={selectedNoteIds.has(note.id)}
                  isSelectionMode={isSelectionMode}
                  onSelect={handleSelectNote}
                  isExiting={exitingNoteIds.has(note.id)}
                />
              ))}
              </SortableContext>
            </div>
          </section>
        )}
        {/* The lifted copy that follows the pointer; the card's own slot stays in the grid.
            In a portal: the notes area is transformed (pull to refresh), which would
            make the overlay's position: fixed relative to it instead of the window. */}
        {createPortal(
        <DragOverlay>
          {draggedNote && (
            <NoteCard
              note={draggedNote}
              isOverlay
              onEdit={noop}
              onPinToggle={noop}
              onArchiveToggle={noop}
              onDelete={noop}
              onSelect={noop}
              isSelected={selectedNoteIds.has(draggedNote.id)}
              isSelectionMode={isSelectionMode}
            />
          )}
        </DragOverlay>,
        document.body
        )}
        </DndContext>
      </div>

      {/* Mounted once the notes are showing (or on demand), so the editor's and
          Settings' code doesn't compete with the first render of the list. */}
      {(!isLoading || isEditorOpen) && (
      <Suspense fallback={null}>
      <NoteEditor
        isOpen={isEditorOpen}
        morph={editorMorph}
        onClose={() => { void handleEditorClose(); }}
        onSave={handleSaveNote}
        onDelete={handleDeleteNote}
        initialNote={editingNote}
        reloadedNotes={reloadedNotes}
        availableTags={uniqueTags}
        autoFocus={shouldAutoFocus}
        focusTarget={(localStorage.getItem("default-typing-area") as "title" | "body") || "body"}
      />
      </Suspense>
      )}

      {(!isLoading || isSettingsOpen) && (
      <Suspense fallback={null}>
      <SettingsDialog
        isOpen={isSettingsOpen}
        onClose={() => setIsSettingsOpen(false)}
        notes={notes}
        aiBridge={aiBridge}
        syncService={activeService}
        onImportNotes={async (importedNotes) => {
          let anyTrimmed = false;
          setNotes((prev) => [...importedNotes, ...prev]);
          // Save incrementally to prevent overwhelming the Capacitor SQLite plugin bridge
          for (const note of importedNotes) {
            const wasTrimmed = await saveNote(note);
            if (wasTrimmed) anyTrimmed = true;
          }
          if (anyTrimmed) {
            showSuccess(t("Imported notes were trimmed to fit length limits."));
            // Reload notes to reflect trimmed state
            try {
              const truthNotes = await loadNotes();
              setNotes(truthNotes);
            } catch (error) {
              console.error("Failed to reload notes after import:", error);
            }
          }
        }}
      />
      </Suspense>
      )}

      <EditLabels
        isOpen={isEditLabelsOpen}
        onClose={() => setIsEditLabelsOpen(false)}
        tags={uniqueTags}
        onCreateTag={handleCreateTag}
        onRenameTag={handleRenameTag}
        onDeleteTag={handleDeleteTag}
      />

      <WelcomeMessage
        isOpen={showEarlyAccessDialog}
        onClose={() => {
          localStorage.setItem('has_seen_early_access_dialog_v1', 'true');
          setShowEarlyAccessDialog(false);
        }}
      />
    </div >
  );

  const topBarStartAdornment = (
    <div className="flex items-center min-w-0">
      {isMobile ? (
        <Sheet open={isSheetOpen} onOpenChange={setIsSheetOpen}>
          <SheetTrigger asChild>
            <Button variant="ghost" size="icon" aria-label={t("Navigation menu")}>
              <Menu className="text-muted-foreground" />
            </Button>
          </SheetTrigger>
          <SheetContent side={readsRightToLeft() ? "right" : "left"} className="w-64 p-0 bg-sidebar dark:bg-sidebar text-sidebar-foreground border-sidebar-border pt-[var(--safe-area-inset-top,env(safe-area-inset-top,0px))] flex flex-col" aria-describedby={undefined}>
            <SheetTitle className="sr-only">{t("Navigation menu")}</SheetTitle>
            <div className="p-4 text-2xl font-bold text-sidebar-primary flex items-center shrink-0">
              {!usesIosBranding() && <Lightbulb className="me-2 h-6 w-6 text-highlight" fill="currentColor" />}
              <span className="text-header-foreground">{usesIosBranding() ? "Open Keep" : "Keep"}</span>
            </div>
            <SidebarNav
              uniqueTags={uniqueTags}
              onClose={() => setIsSheetOpen(false)}
              onEditLabels={() => setIsEditLabelsOpen(true)}
            />
          </SheetContent>
        </Sheet>
      ) : (
        <Button variant="ghost" size="icon" className="me-2" onClick={() => setIsSidebarCollapsed(!isSidebarCollapsed)} aria-label={t("Navigation menu")}>
          <Menu className="text-muted-foreground" />
        </Button>
      )}
      <div className="text-lg sm:text-xl font-bold flex items-center min-w-0">
        {getHeaderContent()}
      </div>
    </div>
  );

  return (
    <div
      className="h-screen flex flex-col bg-background dark:bg-background text-text-primary overflow-hidden"
      onClick={handleBackgroundClick} // Handle click outside
    >
      <TopBar
        searchTerm={searchTerm}
        onSearchChange={setSearchTerm}
        onSettingsClick={() => setIsSettingsOpen(true)}
        sortMode={sortMode}
        onSortModeChange={setSortMode}
        viewMode={viewMode}
        onViewModeChange={setViewMode}
        startAdornment={topBarStartAdornment}
      />

      <div className="flex-1 flex overflow-hidden">
        <SelectionActionBar
          selectedCount={selectedNoteIds.size}
          onClearSelection={handleClearSelection}
          onPin={handleBulkPin}
          onArchive={handleBulkArchive}
          onDelete={handleBulkDelete}
          onRestore={handleBulkRestore}
          showRestore={selectedTag === "bin"}
          onUnarchive={handleBulkUnarchive}
          showUnarchive={onlyArchivedSelected}
          hideArchive={onlyArchivedSelected || selectedTag === "bin"}
          hidePin={onlyArchivedSelected || selectedTag === "bin"}
          onExport={handleBulkExport}
          onFileInfo={selectedNoteIds.size === 1 ? () => setIsFileInfoOpen(true) : undefined}
          availableTags={uniqueTags}
          tagStates={tagStates}
          onTagToggle={handleTagToggle}
        />

        <EmptyBinDialog
          isOpen={isEmptyBinOpen}
          onOpenChange={setIsEmptyBinOpen}
          onConfirm={() => void handleEmptyBin()}
        />

        {selectedNoteIds.size === 1 && (() => {
          const singleNote = notes.find(n => selectedNoteIds.has(n.id));
          return singleNote ? (
            <FileInfo
              isOpen={isFileInfoOpen}
              onClose={() => setIsFileInfoOpen(false)}
              note={singleNote}
            />
          ) : null;
        })()}

        <AddNoteOptions
          onNewTextNote={handleNewTextNote}
          onNewListNote={handleNewListNote}
        />

        {/* One tree for both layouts: if mainContent moved when the window crosses
            the mobile width, an open editor would remount with the text the note
            was opened with and then autosave it over newer edits. */}
        <div className={isMobile ? "contents" : "flex flex-1 min-w-0"}>
          {!isMobile && (
            <DesktopSidebar
              collapsed={isSidebarCollapsed}
              uniqueTags={uniqueTags}
              onEditLabels={() => setIsEditLabelsOpen(true)}
            />
          )}
          <div className={isMobile ? "contents" : "flex-1 min-w-0"}>
            {mainContent}
          </div>
        </div>
      </div>
    </div>
  );
};

export default Index;