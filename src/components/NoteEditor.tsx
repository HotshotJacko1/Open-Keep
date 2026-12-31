// Copyright (c) 2026. Licensed under AGPLv3.
import React, { useState, useEffect, useRef } from "react";
import { createPortal } from "react-dom";
import { t } from "@/i18n";
import { cn, safeRandomUUID } from "@/lib/utils";
import { Note } from "@/types/note";
import { toast } from "sonner";
import { showSuccess } from "@/utils/toast";
import {
    Dialog,
    DialogContent,
    DialogFooter,
    DialogTitle,
    DialogDescription,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Button } from "@/components/ui/button";
import {
    Tooltip,
    TooltipContent,
    TooltipTrigger,
} from "@/components/ui/tooltip";
import { X, ArrowLeft, Pin, Archive, Type, Tag, Trash2, FileDown, ListChecks, Bold, Italic, Underline, Upload, Bell, Info, Palette, Copy, Share2, Search } from "lucide-react";
import {
    DropdownMenu,
    DropdownMenuContent,
    DropdownMenuItem,
    DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import NoteLabels from "@/components/NoteLabels";
import ReminderSheet from "@/components/ReminderSheet";
import FileInfo from "@/components/FileInfo";
import FindInNoteBar from "@/components/FindInNoteBar";
import NoteColorPicker from "@/components/NoteColorPicker";
import {
    Popover,
    PopoverContent,
    PopoverTrigger,
} from "@/components/ui/popover";
import { DEFAULT_NOTE_COLOR, getNoteTintVars, isNoteTinted, normalizeNoteColor } from "@/lib/note-colors";
import { scheduleReminderNotification, cancelReminderNotification, formatReminderLabel } from "@/utils/reminder";
import {
    isChecklist,
    parseChecklist,
    serializeChecklist,
    removeChecklistItems,
    convertTextToList,
    convertListToText,
    ChecklistItem,
} from "@/utils/markdown";
import { ChecklistEditor } from "@/components/ChecklistEditor";
import UndoRedoButtons from "@/components/UndoRedoButtons";
import { useChecklistHistory } from "@/hooks/use-checklist-history";
import { Capacitor } from "@capacitor/core";
import { isDesktopApp } from "@/lib/platform";
import { App as CapacitorApp } from "@capacitor/app";

import { Filesystem, Directory, Encoding } from "@capacitor/filesystem";
import { clearExportCache, exportCachePath } from "@/lib/export-cache";
import { Share } from "@capacitor/share";
import { useIsMobile } from "@/hooks/use-mobile";

import { saveImage, getImageSrc, deleteImage } from "@/lib/image-storage";
import { expectExternalActivity } from "@/lib/app-relock";
import { ImageIcon } from "lucide-react";

import { useEditor, EditorContent, type Editor } from '@tiptap/react'
import StarterKit from '@tiptap/starter-kit'
import Placeholder from '@tiptap/extension-placeholder'
import CharacterCount from '@tiptap/extension-character-count'
import { CustomLink, handleInvalidLinkClick, HardBreakOnEnter, LINK_OPTIONS } from "@/lib/editor-extensions"
import { clearEditorHistory, loadEditorContent } from "@/lib/editor-history"
import { LinkHighlightedTextarea } from "@/components/LinkHighlightedTextarea"
import { TITLE_MAX, BODY_MAX, IMAGES_PER_NOTE_MAX } from "../lib/note-limits"
import { handleImagePaste, PASTE_DENIED_MESSAGE, type PastedImages } from "@/lib/clipboard-images"
import { plainTextToHtml, htmlToPlainText, serializeNoteToMarkdown } from "@/utils/note-markdown-format";
import { copyWithTextarea, noteToPlainText } from "@/utils/note-plain-text";
import { useBackToClose } from "@/hooks/use-back-to-close";

interface NoteEditorProps {
    isOpen: boolean;
    onClose: () => void;
    onSave: (note: Note) => void;
    onDelete: (id: string) => void;
    initialNote?: Note;
    /** The notes as last re-read from the database after something outside the app may have changed them. */
    reloadedNotes?: Note[];
    availableTags: string[];
    autoFocus?: boolean;
    focusTarget?: "title" | "body";
    /**
     * The note was opened from its card and a container transform is playing
     * (lib/container-transform.ts): swap the dialog's zoom for fades timed to
     * the morph -- stay invisible until the ghost has grown and fades away; on
     * close, stay until the ghost has faded in over it.
     */
    morph?: boolean;
}

// The fields that count as "the user changed this note". Used for the baseline
// taken on open/save and for the live comparison, so both are built the same way.
const makeNoteSnapshot = (n: Pick<Note, 'title' | 'content' | 'tags' | 'isPinned' | 'isArchived' | 'images' | 'color' | 'reminder' | 'recurrence'> & { type?: string }) =>
    JSON.stringify({
        title: n.title,
        content: n.content,
        type: n.type === 'list' ? 'list' : 'text',
        tags: n.tags || [],
        isPinned: !!n.isPinned,
        isArchived: !!n.isArchived,
        images: n.images || [],
        color: normalizeNoteColor(n.color || DEFAULT_NOTE_COLOR),
        reminder: n.reminder,
        recurrence: n.recurrence,
    });




const NoteEditor: React.FC<NoteEditorProps> = ({
    isOpen,
    onClose,
    onSave,
    onDelete,
    initialNote,
    reloadedNotes,
    availableTags = [],
    autoFocus = true,
    focusTarget = "body",
    morph = false,
}) => {
    const isMobile = useIsMobile();
    const isDeleted = initialNote?.isDeleted === true;
    const [title, setTitle] = useState("");
    const [content, setContent] = useState("");
    const [tags, setTags] = useState("");
    const [isPinned, setIsPinned] = useState(false);
    const [isArchived, setIsArchived] = useState(false);
    const [isLabelsOpen, setIsLabelsOpen] = useState(false);
    const [showFormatting, setShowFormatting] = useState(false);
    const [images, setImages] = useState<string[]>([]);
    // Display src per stored path: null if it couldn't be read, absent while loading.
    // Keyed by path, not index, so a slow or failed load can't shift which file an
    // X button deletes (C2-26). `images` stays the source of truth for what's shown.
    const [imageSrcs, setImageSrcs] = useState<Record<string, string | null>>({});
    const [fullscreenImageSrc, setFullscreenImageSrc] = useState<string | null>(null);
    const fileInputRef = useRef<HTMLInputElement>(null);

    // Checklist Mode State
    const [isChecklistMode, setIsChecklistMode] = useState(false);
    const [checklistItems, setChecklistItems] = useState<ChecklistItem[]>([]);
    // Non-item lines stored before the first item (see parseChecklist). Lines
    // after an item travel on the item itself (`trailing`).
    const leadingLinesRef = useRef<string[]>([]);
    // Set once the user changes an item. Until then the checklist -> content
    // effect doesn't write: opening a note must never change it.
    const itemsEditedRef = useRef(false);
    const updateItems = (next: ChecklistItem[] | ((prev: ChecklistItem[]) => ChecklistItem[])) => {
        itemsEditedRef.current = true;
        setChecklistItems(next);
    };
    const checklistHistory = useChecklistHistory(checklistItems, leadingLinesRef, updateItems);
    // Items loaded rather than edited: nothing to undo back to.
    const loadItems = (items: ChecklistItem[], leading: string[]) => {
        leadingLinesRef.current = leading;
        setChecklistItems(items);
        checklistHistory.history.reset({ items, leading });
    };
    // The tag text as loaded, so an untouched tag list is compared and saved
    // exactly as stored (a tag containing a comma would otherwise be split).
    const initialTagsTextRef = useRef("");
    const initialTagsRef = useRef<string[]>([]);
    const [showCheckedItems, setShowCheckedItems] = useState(true);
    const [reminder, setReminder] = useState<number | undefined>(undefined);
    const [recurrence, setRecurrence] = useState<Note['recurrence'] | undefined>(undefined);
    const [isReminderSheetOpen, setIsReminderSheetOpen] = useState(false);
    const [isFileInfoOpen, setIsFileInfoOpen] = useState(false);
    const [color, setColor] = useState<string>(DEFAULT_NOTE_COLOR);
    // The effect below loads the note only after the first render, and until then
    // `color` is the previous note's. The opening animation takes its colour from
    // that render, so the editor is drawn in the new note's from the start.
    const openNoteKey = isOpen ? initialNote?.id ?? "new" : null;
    const [colorNoteKey, setColorNoteKey] = useState<string | null>(null);
    const [openingColor, setOpeningColor] = useState<string | null>(null);
    if (openNoteKey !== colorNoteKey) {
        setColorNoteKey(openNoteKey);
        setOpeningColor(openNoteKey === null ? null : initialNote?.color || DEFAULT_NOTE_COLOR);
    }
    const drawnColor = openingColor ?? color;
    const [isColorPickerOpen, setIsColorPickerOpen] = useState(false);
    const [isFindOpen, setIsFindOpen] = useState(false);
    // Every note opens without the find bar. Reset here rather than in an effect,
    // so the last note's bar can't appear for a moment and open the keyboard.
    const [wasOpen, setWasOpen] = useState(isOpen);
    if (isOpen !== wasOpen) {
        setWasOpen(isOpen);
        if (isOpen) setIsFindOpen(false);
    }
    const bodyRef = useRef<HTMLDivElement>(null);

    const noteIdRef = useRef<string>(initialNote?.id || safeRandomUUID());
    const titleTextareaRef = useRef<HTMLTextAreaElement>(null);
    const saveTimeoutRef = useRef<NodeJS.Timeout | null>(null);
    const prevIsOpen = useRef(isOpen);
    const handleCloseEditorRef = useRef<() => void>(() => { });
    // Locked to true between handleCloseEditor() and the dialog finishing its close animation.
    // Prevents any effect from resetting isChecklistMode while the dialog is still visible.
    const isClosingRef = useRef(false);
    // Snapshot of the note state at the time it was opened. Used to determine whether the note
    // has actually been edited, so opening and closing a note without modifications does not
    // bump its updatedAt timestamp.
    const baselineNoteSnapshotRef = useRef<string | null>(null);
    // updatedAt of the version this editor last wrote (or opened). After each
    // save the baseline moves to the saved state, so "dirty" means "changed
    // since the last save" — otherwise ticking then unticking an item left the
    // ticked version stored, because the final state matched the opening one.
    const lastSavedUpdatedAtRef = useRef<number | undefined>(undefined);

    const openFind = () => {
        // Matches in the ticked items need to be on screen to be found.
        setShowCheckedItems(true);
        setIsFindOpen(true);
    };

    const adjustTitleHeight = () => {
        const textarea = titleTextareaRef.current;
        if (textarea) {
            textarea.style.height = 'auto';
            textarea.style.height = `${textarea.scrollHeight}px`;
        }
    };

    const isLabelsOpenRef = useRef(isLabelsOpen);
    const isReminderSheetOpenRef = useRef(isReminderSheetOpen);
    const fullscreenImageSrcRef = useRef(fullscreenImageSrc);
    const isFindOpenRef = useRef(isFindOpen);
    const fullscreenOverlayRef = useRef<HTMLDivElement>(null);

    useEffect(() => {
        isLabelsOpenRef.current = isLabelsOpen;
    }, [isLabelsOpen]);

    useEffect(() => {
        isReminderSheetOpenRef.current = isReminderSheetOpen;
    }, [isReminderSheetOpen]);

    useEffect(() => {
        fullscreenImageSrcRef.current = fullscreenImageSrc;
    }, [fullscreenImageSrc]);

    useEffect(() => {
        isFindOpenRef.current = isFindOpen;
    }, [isFindOpen]);

    // Ctrl+F (Cmd+F). On the document, as a note just opened doesn't have the focus
    // yet. With the find bar already open, the browser's own find still works.
    const canOpenFind = isOpen && !isFindOpen && !isLabelsOpen && !isReminderSheetOpen && !isFileInfoOpen;
    useEffect(() => {
        if (!canOpenFind) return;
        const handleKeyDown = (e: KeyboardEvent) => {
            if (!(e.ctrlKey || e.metaKey) || e.shiftKey || e.altKey || e.key.toLowerCase() !== "f") return;
            e.preventDefault();
            openFind();
        };
        document.addEventListener("keydown", handleKeyDown);
        return () => document.removeEventListener("keydown", handleKeyDown);
    }, [canOpenFind]);

    // Mobile back button: close the innermost open panel first, then the editor.
    useBackToClose("note-editor", isMobile && isOpen, () => handleCloseEditorRef.current(), () => {
        if (fullscreenImageSrcRef.current) {
            setFullscreenImageSrc(null);
        } else if (isLabelsOpenRef.current) {
            setIsLabelsOpen(false);
        } else if (isReminderSheetOpenRef.current) {
            setIsReminderSheetOpen(false);
        } else if (isFindOpenRef.current) {
            setIsFindOpen(false);
        } else {
            return false;
        }
        return true;
    });

    // The editor instance the open note was loaded into, and the body it was
    // last given. On slow phones useEditor's first instance can be destroyed
    // before React commits (its 1 ms destroy timer fires while a concurrent
    // render yields), so the open-note effect may receive a dead editor, with a
    // replacement arriving a render later. Calling commands on the dead one
    // threw (Sentry OPENKEEP-N); skipping it alone would leave the
    // replacement blank.
    const loadedEditorRef = useRef<Editor | null>(null);
    const editorContentRef = useRef("");

    const pastedImagesRef = useRef<(pasted: PastedImages) => void>(() => {});

    const editor = useEditor({
        extensions: [
            // link: false — StarterKit bundles @tiptap/extension-link, and
            // registering our own configured Link below made it a duplicate.
            // That produced "[tiptap warn]: Duplicate extension names found:
            // ['link']" everywhere, and threw RangeError (autolink plugin key
            // collision) under StrictMode's double-render in dev. See Sentry
            // OPENKEEP-H.
            StarterKit.configure({ link: false }),
            Placeholder.configure({
                // A function, so it is asked each time it's drawn: the
                // editor outlives a change of language.
                placeholder: () => t("Take a note..."),
            }),
            CustomLink.configure(LINK_OPTIONS),
            CharacterCount.configure({ limit: BODY_MAX }),
            HardBreakOnEnter,
        ],
        content: content,
        editable: !isDeleted,
        editorProps: {
            attributes: {
                // Body text stays 16px on mobile so text notes match list notes
                // (which inherit 16px) and Google Keep's 16sp. No xl step — it
                // pushed body text above the 20px title on wide screens.
                // prose-p:my-0: imported and pasted lines are a <p> each, while
                // Enter adds a <br>; without it they look double spaced (#13).
                class: 'auto-dir prose lg:prose-lg dark:prose-invert prose-p:my-0 max-w-none focus:outline-none min-h-[40px] text-foreground',
            },
            // A pasted image becomes an attachment (see clipboard-images.ts).
            handlePaste: (_view, event) => handleImagePaste(event, (pasted) => pastedImagesRef.current(pasted)),
            handleClick: handleInvalidLinkClick,
        },
        onUpdate: ({ editor }) => {
            const html = editor.getHTML();
            editorContentRef.current = html;
            setContent(html);
        },
    });

    const prevInitialNoteIdRef = useRef<string | undefined>(undefined);

    // Fills the editor from a stored note.
    const loadNote = (note: Note) => {
        noteIdRef.current = note.id;
        setTitle(note.title);
        setContent(note.content);
        setTags(note.tags.join(", "));
        initialTagsTextRef.current = note.tags.join(", ");
        initialTagsRef.current = note.tags;
        itemsEditedRef.current = false;
        setIsPinned(note.isPinned);
        setIsArchived(note.isArchived);
        setReminder(note.reminder);
        setRecurrence(note.recurrence);

        const noteImages = note.images || [];
        setImages(noteImages);
        setImageSrcs({});
        Promise.allSettled(noteImages.map(getImageSrc)).then((results) => {
            // Another note may have opened while these were decrypting.
            if (noteIdRef.current !== note.id) return;
            setImageSrcs((prev) => {
                const next = { ...prev };
                results.forEach((result, i) => {
                    next[noteImages[i]] = result.status === "fulfilled" ? result.value : null;
                });
                return next;
            });
        });

        // Update Editor Content
        // emitUpdate: false — TipTap 3 emits an update by default, which ran
        // onUpdate and replaced `content` with the editor's re-serialised
        // HTML the moment a note opened (for list notes too, since the
        // hidden editor is loaded as well). Opening must not change a note.
        editorContentRef.current = note.content;
        if (editor && !editor.isDestroyed) {
            loadEditorContent(editor, note.content);
            loadedEditorRef.current = editor;
        }

        // Detect mode: prefer explicit 'type' field so empty-body list notes
        // are not misclassified as text notes on reopen.
        setColor(note.color || DEFAULT_NOTE_COLOR);

        const isList = note.type === 'list' || isChecklist(note.content);
        setIsChecklistMode(isList);
        if (isList) {
            const { items, leading } = parseChecklist(note.content);
            loadItems(items.map(i => ({ ...i, id: safeRandomUUID() })), leading);
        } else {
            leadingLinesRef.current = [];
        }

        baselineNoteSnapshotRef.current = makeNoteSnapshot({
            ...note,
            type: isList ? 'list' : 'text',
            images: noteImages,
        });
        lastSavedUpdatedAtRef.current = note.updatedAt;
    };

    // Initialize form
    useEffect(() => {
        const becameOpen = isOpen && !prevIsOpen.current;
        const noteIdChanged = isOpen && initialNote?.id !== prevInitialNoteIdRef.current;

        if (becameOpen || noteIdChanged) {
            isClosingRef.current = false; // Reset close lock when (re-)opening
            setOpeningColor(null);
            if (initialNote) {
                // eslint-disable-next-line react-hooks/set-state-in-effect -- loads the note into editor state when the editor opens (intentional)
                loadNote(initialNote);
            } else {
                // Fresh note
                noteIdRef.current = safeRandomUUID();
                baselineNoteSnapshotRef.current = null;
                lastSavedUpdatedAtRef.current = undefined;
                setTitle("");
                setContent("");
                setTags("");
                setIsPinned(false);
                setIsArchived(false);
                setIsChecklistMode(false);
                loadItems([], []);
                itemsEditedRef.current = false;
                initialTagsTextRef.current = "";
                setShowCheckedItems(true);
                setImages([]);
                setImageSrcs({});
                setReminder(undefined);
                setRecurrence(undefined);
                setColor(DEFAULT_NOTE_COLOR);

                editorContentRef.current = "";
                if (editor && !editor.isDestroyed) {
                    loadEditorContent(editor, '');
                    loadedEditorRef.current = editor;
                }
            }

            // Focus logic
            // We use setTimeout to ensure the Dialog animation/mounting is complete enough for focus to take
            setTimeout(() => {
                adjustTitleHeight();
                if (!autoFocus) return;

                // If the user prefers to start in the title field, focus that.
                if (focusTarget === "title") {
                    if (titleTextareaRef.current) {
                        titleTextareaRef.current.focus();
                        titleTextareaRef.current.setSelectionRange(
                            titleTextareaRef.current.value.length,
                            titleTextareaRef.current.value.length
                        );
                    }
                    return;
                }

                // Focus on content as requested. Uses the editor that holds the
                // note now: the one this effect saw may have been replaced.
                const bodyEditor = loadedEditorRef.current;
                if (bodyEditor && !isChecklist(initialNote?.content || "")) {
                    if (!bodyEditor.isDestroyed) bodyEditor.commands.focus();
                } else {
                    // Checklist rows focus themselves after edits (ChecklistEditor); on open we find the first one here.
                    const content = initialNote?.content || "";
                    if (isChecklist(content)) {
                        const { items } = parseChecklist(content);
                        if (items.length > 0) {
                            // Look for the first textarea in the dialog.
                            // We use a slightly more specific selector if possible, or just the first one.
                            const firstTextarea = document.querySelector('div[role="dialog"] textarea') as HTMLTextAreaElement;
                            if (firstTextarea) {
                                firstTextarea.focus();
                                // Ensure cursor is at end
                                firstTextarea.setSelectionRange(firstTextarea.value.length, firstTextarea.value.length);
                            }
                        }
                    }
                }
            }, 100);
        }

        prevIsOpen.current = isOpen;
        prevInitialNoteIdRef.current = initialNote?.id;
    }, [initialNote, isOpen, editor]);

    // Load the open note into a replacement editor (see loadedEditorRef).
    useEffect(() => {
        if (!isOpen || !editor || editor.isDestroyed || loadedEditorRef.current === editor) return;
        loadEditorContent(editor, editorContentRef.current);
        loadedEditorRef.current = editor;
    }, [editor, isOpen]);

    // Sync Checklist Items -> Content string (Only when in checklist mode)
    // This now writes internal content state.
    //
    // Only after the user has changed an item: filling checklistItems when a note
    // opens must not rewrite its content (that used to drop every line that
    // wasn't an item, and made untouched notes look edited).
    useEffect(() => {
        if (!isChecklistMode || !isOpen || isClosingRef.current) return;
        if (!itemsEditedRef.current) return;
        const newContent = serializeChecklist(checklistItems, leadingLinesRef.current);
        if (newContent !== content) {
            setContent(newContent);
        }
    }, [checklistItems, isChecklistMode, isOpen]);

    // Update editor when switching TO text mode
    useEffect(() => {
        if (!isChecklistMode && editor && content) {
            // Only update if editor is desynced? 
            // editor.getHTML() might differ largely from 'content' if we just switched from list.
            // But we don't want to overwrite typing loop.
            // This is tricky. simpler: only set content on mode switch.
            // Handled in handleToggleMode below? No, that handles state.
            // Let's leave this manual sync for handleToggleMode.
        }
    }, [isChecklistMode, editor]);


    // Stray (non-item) text in a list note counts as content.
    const hasStrayText = (items: ChecklistItem[], leading: string[]) =>
        leading.some(line => line.trim() !== "") ||
        items.some(item => (item.trailing ?? []).some(line => line.trim() !== ""));

    const tagsFromText = (text: string) => text.split(",").map((tag) => tag.trim()).filter(Boolean);
    const currentTags = (): string[] =>
        initialNote && tags === initialTagsTextRef.current ? initialTagsRef.current : tagsFromText(tags);

    // Helper: is the note empty?
    const isNoteEmpty = () => {
        if (title.trim() !== "") return false;
        if (images.length > 0) return false;
        if (isChecklistMode) {
            // Empty list = no items, or every item has blank content
            return checklistItems.every(item => item.content.trim() === "") &&
                !hasStrayText(checklistItems, leadingLinesRef.current);
        }
        const plainText = content.replace(/<[^>]+>/g, '').trim();
        return plainText === "";
    };

    /**
     * Checks whether the current editor state has actually diverged from the snapshot
     * taken when the note was opened. If false, no user edit has occurred.
     *
     * Accepts the same field overrides buildNoteFromState does (e.g. a just-toggled
     * isArchived/isPinned) so a caller that flips a value and immediately builds/saves
     * a note in the same tick isn't compared against its own stale closure state --
     * setIsArchived(!isArchived) hasn't re-rendered yet when this runs.
     */
    const isNoteDirty = (overrides?: Partial<Note>): boolean => {
        if (!initialNote || baselineNoteSnapshotRef.current === null) {
            // New note has no baseline
            return true;
        }

        const currentSnapshot = makeNoteSnapshot({
            title: overrides?.title !== undefined ? overrides.title : title,
            content: overrides?.content !== undefined ? overrides.content : content,
            type: isChecklistMode ? 'list' : 'text',
            tags: overrides?.tags !== undefined ? overrides.tags : currentTags(),
            isPinned: overrides?.isPinned !== undefined ? overrides.isPinned : isPinned,
            isArchived: overrides?.isArchived !== undefined ? overrides.isArchived : isArchived,
            images: overrides?.images !== undefined ? overrides.images : images,
            color: overrides?.color !== undefined ? overrides.color : color,
            reminder: overrides?.reminder !== undefined ? overrides.reminder : reminder,
            recurrence: overrides?.recurrence !== undefined ? overrides.recurrence : recurrence,
        });

        return currentSnapshot !== baselineNoteSnapshotRef.current;
    };

    /**
     * Single source of truth for turning editor state into a Note.
     *
     * This was previously four hand-written object literals, which is how
     * `type` came to be dropped on the archive path -- invisible in the UI
     * because NoteCard sniffs the content for checkboxes, but real for a list
     * note whose items have all been emptied, where `type` is the only thing
     * carrying its list-ness. Every save path goes through here now, so a new
     * Note field cannot be half-added.
     *
     * Colour is deliberately NOT part of isNoteEmpty(): a note that has only a
     * colour set and no title or body is still discarded on close.
     */
    const buildNoteFromState = (overrides?: Partial<Note>): Note => {
        const dirty = isNoteDirty(overrides);
        const effectiveUpdatedAt = dirty
            ? Date.now()
            : (lastSavedUpdatedAtRef.current || initialNote?.updatedAt || Date.now());

        return {
            id: noteIdRef.current,
            title,
            content,
            type: isChecklistMode ? 'list' : 'text',
            tags: currentTags(),
            isPinned,
            isArchived,
            createdAt: initialNote?.createdAt || Date.now(),
            updatedAt: effectiveUpdatedAt,
            images,
            color: normalizeNoteColor(color),
            reminder,
            recurrence,
            ...overrides,
        };
    };

    // Saves from the editor's own autosave/close paths, then moves the baseline
    // to what was saved (see lastSavedUpdatedAtRef).
    const saveFromEditor = (note: Note) => {
        // The editor is view-only for a note in the Bin. buildNoteFromState doesn't
        // carry isDeleted/deletedAt, so any save from here would silently restore it
        // and sync that restore everywhere (C2-25).
        if (isDeleted) return;
        onSave(note);
        baselineNoteSnapshotRef.current = makeNoteSnapshot(note);
        lastSavedUpdatedAtRef.current = note.updatedAt;
    };

    // The open note was changed outside the app, e.g. ticked in a home-screen widget:
    // show that version, or the next edit here would write the old one back over it.
    // Unsaved edits win, as nothing has been lost yet from either side.
    useEffect(() => {
        if (!isOpen || isClosingRef.current || !initialNote) return;
        const stored = reloadedNotes?.find((n) => n.id === noteIdRef.current);
        if (!stored || stored.isDeleted) return;
        if (stored.updatedAt <= (lastSavedUpdatedAtRef.current ?? 0) || isNoteDirty()) return;
        loadNote(stored);
        // Only a fresh read of the database counts, not every change of the editor's state.
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [reloadedNotes]);

    // Auto-save logic
    useEffect(() => {
        if (!isOpen) {
            if (saveTimeoutRef.current) clearTimeout(saveTimeoutRef.current);
            return;
        }
        if (saveTimeoutRef.current) clearTimeout(saveTimeoutRef.current);
        saveTimeoutRef.current = null;

        // Don't save if completely empty
        const plainText = content.replace(/<[^>]+>/g, '').trim();
        const checklistEmpty = isChecklistMode &&
            checklistItems.every(item => item.content.trim() === "") &&
            !hasStrayText(checklistItems, leadingLinesRef.current);
        if (title.trim() === "" && plainText === "" && images.length === 0) {
            return;
        }
        if (isChecklistMode && checklistEmpty && title.trim() === "") {
            return;
        }

        // Don't auto-save if an existing note hasn't actually been modified
        if (!isNoteDirty()) {
            return;
        }

        saveTimeoutRef.current = setTimeout(() => {
            saveTimeoutRef.current = null;
            saveFromEditor(buildNoteFromState());
        }, 500);

        return () => {
            if (saveTimeoutRef.current) clearTimeout(saveTimeoutRef.current);
        };
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [title, content, tags, isPinned, isArchived, images, color, reminder, recurrence]);

    // Runs a pending autosave now instead of in up to 500ms. Called as the app goes
    // to the background: Android may kill it there, and App Lock unmounts the editor
    // on the way back (C3-27). Either would drop the last edit.
    const flushPendingSaveRef = useRef<() => void>(() => { });
    // eslint-disable-next-line react-hooks/refs -- latest-value ref: the listener below must save the current state
    flushPendingSaveRef.current = () => {
        if (!isOpen || saveTimeoutRef.current === null) return;
        clearTimeout(saveTimeoutRef.current);
        saveTimeoutRef.current = null;
        saveFromEditor(buildNoteFromState());
    };

    useEffect(() => {
        if (!Capacitor.isNativePlatform()) return;
        const listenerPromise = CapacitorApp.addListener('appStateChange', ({ isActive }) => {
            if (!isActive) flushPendingSaveRef.current();
        });
        return () => {
            listenerPromise.then((listener) => listener.remove());
        };
    }, []);

    // Toggle Mode Logic
    const handleToggleMode = () => {
        if (isChecklistMode) {
            // List -> Text
            // Convert list to text, then wrap lines in <p> for Tiptap to respect newlines.
            // Item text is plain, so it's escaped: "Buy <milk>" must not be read as a tag (C2-30).
            const plainText = convertListToText(content);
            const htmlContent = plainTextToHtml(plainText);

            setContent(htmlContent);
            setIsChecklistMode(false);
            // Editor needs update
            if (editor && !editor.isDestroyed) {
                editor.commands.setContent(htmlContent);
                // Undo works within the mode you're in; it must not bring the
                // list's raw markdown back as text.
                clearEditorHistory(editor);
                editor.commands.focus('end');
            }
        } else {
            // Text -> List
            // HTML back to lines, so each paragraph becomes an item.
            const newContent = convertTextToList(htmlToPlainText(content));
            setContent(newContent);
            setIsChecklistMode(true);
            setShowFormatting(false);

            // Hydrate checklist items for UI
            const { items, leading } = parseChecklist(newContent);
            itemsEditedRef.current = true;
            loadItems(items.map(i => ({ ...i, id: safeRandomUUID() })), leading);
        }
    };


    const handleCloseEditor = () => {
        // Lock effects so nothing resets isChecklistMode during the close animation
        isClosingRef.current = true;

        // Clear any pending auto-save to prevent race conditions
        if (saveTimeoutRef.current) {
            clearTimeout(saveTimeoutRef.current);
        }

        let currentChecklistItems = checklistItems;
        let currentContent = content;

        let currentLeading = leadingLinesRef.current;

        if (isChecklistMode) {
            const untickedItems = currentChecklistItems.filter(i => !i.checked);
            if (untickedItems.length > 0) {
                const lastUnticked = untickedItems[untickedItems.length - 1];
                // Tidy away a trailing empty item only when the note is being
                // saved anyway — closing an untouched note must not change it.
                if (lastUnticked.content.trim() === "" && (!initialNote || isNoteDirty())) {
                    const removed = removeChecklistItems(currentChecklistItems, currentLeading, new Set([lastUnticked.id]));
                    currentChecklistItems = removed.items;
                    currentLeading = removed.leading;
                    // Don't call setChecklistItems here — we're closing the dialog and only need
                    // the local variable for the save/delete decision. A state update here would
                    // trigger a re-render before onClose(), causing the checklist sync effect to
                    // run and potentially flick the UI to text mode during the close animation.
                    currentContent = serializeChecklist(currentChecklistItems, currentLeading);
                }
            }
        }

        const plainText = currentContent.replace(/<[^>]+>/g, '').trim();
        const checklistIsEmpty = isChecklistMode &&
            currentChecklistItems.every(item => item.content.trim() === "") &&
            !hasStrayText(currentChecklistItems, currentLeading);

        // Cleanup empty note if needed (but save if it has images)
        if (title.trim() === "" && images.length === 0 && (plainText === "" || checklistIsEmpty)) {
            onDelete(noteIdRef.current);
        } else if (!initialNote || isNoteDirty({ content: currentContent })) {
            // Save if it's a new note or if actual changes were made
            saveFromEditor(buildNoteFromState({ content: currentContent }));
        }
        onClose();
    };
    // eslint-disable-next-line react-hooks/refs -- latest-value ref: keeps stable callbacks pointed at the current close handler
    handleCloseEditorRef.current = handleCloseEditor;

    // Loaded (or failed) images only; ones still decrypting appear when ready.
    const shownImages = images.filter((path) => imageSrcs[path] !== undefined);

    // Shared by the image picker and pasting an image into the body.
    const addImageFiles = async (files: File[]) => {
        const room = IMAGES_PER_NOTE_MAX - images.length;
        if (files.length > room) toast.error(t("Maximum {{count}} images per note", { count: IMAGES_PER_NOTE_MAX }));
        for (const file of files.slice(0, Math.max(room, 0))) {
            try {
                const path = await saveImage(file);
                const src = await getImageSrc(path);
                setImages(prev => [...prev, path]);
                setImageSrcs(prev => ({ ...prev, [path]: src }));
            } catch {
                toast.error(t("Failed to add image"));
            }
        }
    };

    const handlePastedImages = ({ files, denied }: PastedImages) => {
        if (files.length > 0) void addImageFiles(files);
        else if (denied) toast.error(t(PASTE_DENIED_MESSAGE));
    };
    // eslint-disable-next-line react-hooks/refs -- latest-value ref: the editor's paste handler is created once
    pastedImagesRef.current = handlePastedImages;

    const removeImage = async (path: string) => {
        await deleteImage(path);
        setImages(prev => prev.filter(p => p !== path));
        setImageSrcs(prev => {
            const next = { ...prev };
            delete next[path];
            return next;
        });
    };

    const handleDelete = () => {
        onDelete(noteIdRef.current);
        onClose();
    };

    const handleTagToggle = (tagToAddOrRemove: string) => {
        const currentTags = tags.split(",").map((tag) => tag.trim()).filter(Boolean);
        let newTags: string[];

        if (currentTags.includes(tagToAddOrRemove)) {
            newTags = currentTags.filter(tag => tag !== tagToAddOrRemove);
        } else {
            newTags = [...currentTags, tagToAddOrRemove];
        }
        setTags(newTags.join(", "));
    };

    // Calculate tag states for NoteLabels
    const currentTagList = tags.split(",").map((tag) => tag.trim()).filter(Boolean);
    const tagStates: Record<string, boolean> = {};
    availableTags.forEach(tag => {
        tagStates[tag] = currentTagList.includes(tag);
    });
    // Also include any new tags not in available list but present in note?
    currentTagList.forEach(tag => {
        if (!tagStates[tag]) tagStates[tag] = true;
    });
    // Merge unique tags for display
    const distplayTags = Array.from(new Set([...availableTags, ...currentTagList])).sort();

    const handleExport = async () => {
        // English on purpose: the file name is part of the export, not the UI.
        const filename = (title.trim() || "Untitled").replace(/[<>:"/\\|?*]/g, '_') + ".md";

        // Export the same self-describing format the bulk exports use, so a
        // re-import restores tags, pin/archive state and timestamps.
        let exportData: string;
        try {
            exportData = await serializeNoteToMarkdown(buildNoteFromState());
        } catch (error) {
            console.error("Error exporting note:", error);
            toast.error(t("Failed to export note"));
            return;
        }

        if (Capacitor.isNativePlatform()) {
            try {
                await clearExportCache();
                const result = await Filesystem.writeFile({
                    path: exportCachePath(filename),
                    data: exportData,
                    directory: Directory.Cache,
                    encoding: Encoding.UTF8,
                    recursive: true,
                });

                await Share.share({
                    title: t("Export Note"),
                    text: t("Exporting note"),
                    url: result.uri,
                    dialogTitle: t("Export Note")
                });

                toast.success(t("Note exported"));

            } catch (error) {
                console.error("Error exporting note:", error);
                toast.error(t("Failed to export note"));
            }
        } else {
            // Web: a download. Desktop: a Save As dialog.
            try {
                const { saveFile } = await import("@/lib/save-file");
                const blob = new Blob([exportData], { type: "text/markdown" });
                if (await saveFile(blob, filename, [{ name: "Markdown", extensions: ["md"] }]) && isDesktopApp()) {
                    toast.success(t("Note exported"));
                }
            } catch (error) {
                console.error("Error exporting note:", error);
                toast.error(t("Failed to export note"));
            }
        }
    };

    // Phones (and some phone browsers) can hand the text to another app.
    const canShareText = Capacitor.isNativePlatform()
        || (!isDesktopApp() && typeof navigator !== "undefined" && typeof navigator.share === "function");

    const handleCopyText = async () => {
        const text = noteToPlainText(buildNoteFromState());
        if (!text) {
            toast.error(t("Nothing to copy"));
            return;
        }
        try {
            await navigator.clipboard.writeText(text);
            toast.success(t("Copied to clipboard"));
            return;
        } catch (error) {
            console.warn("Clipboard API refused, trying the older copy:", error);
        }
        if (copyWithTextarea(text)) {
            toast.success(t("Copied to clipboard"));
        } else {
            toast.error(t("Couldn't copy the note"));
        }
    };

    const handleShareText = async () => {
        const text = noteToPlainText(buildNoteFromState());
        if (!text) {
            toast.error(t("Nothing to share"));
            return;
        }
        const shareTitle = title.trim() || undefined;
        try {
            if (Capacitor.isNativePlatform()) {
                expectExternalActivity();
                await Share.share({ title: shareTitle, text, dialogTitle: t("Share note") });
            } else {
                await navigator.share({ title: shareTitle, text });
            }
        } catch (error) {
            // Closing the share sheet without picking an app rejects too.
            const message = error instanceof Error ? error.message : String(error);
            if (/cancel|abort/i.test(message) || (error instanceof DOMException && error.name === "AbortError")) return;
            console.error("Error sharing note:", error);
            toast.error(t("Couldn't share the note"));
        }
    };

    const handleArchiveToggle = () => {
        const newState = !isArchived;
        setIsArchived(newState);

        if (saveTimeoutRef.current) {
            clearTimeout(saveTimeoutRef.current);
        }

        // isNoteEmpty counts images and checklist items, so a photo-only note is
        // archived rather than binned (C2-29).
        if (isNoteEmpty()) {
            onDelete(noteIdRef.current);
        } else {
            const savedNote = buildNoteFromState({ isArchived: newState });
            saveFromEditor(savedNote);
            if (newState) {
                showSuccess(t("Note archived"), {
                    action: {
                        label: t("Undo"),
                        onClick: async () => {
                            const unarchivedNote = {
                                ...savedNote,
                                isArchived: false,
                                updatedAt: Date.now()
                            };
                            await onSave(unarchivedNote);
                        }
                    }
                });
            } else {
                showSuccess(t("Note unarchived"), {
                    action: {
                        label: t("Undo"),
                        onClick: async () => {
                            const rearchivedNote = {
                                ...savedNote,
                                isArchived: true,
                                updatedAt: Date.now()
                            };
                            await onSave(rearchivedNote);
                        }
                    }
                });
            }
        }
        onClose();
    };

    // Formatting sub-buttons (B/I/U). Rendered inline next to T on desktop,
    // and in a dedicated row above the footer on mobile (narrow screens
    // can't fit nine icon buttons in one row).
    const canFormat = showFormatting && !!editor && !isChecklistMode;
    const formattingButtons = editor ? (
        <>
            <Tooltip>
                <TooltipTrigger asChild>
                    <Button
                        variant="ghost"
                        size="icon"
                        className={`text-secondary ${editor.isActive('bold') ? 'bg-brand-container text-brand-container-foreground' : ''}`}
                        onClick={() => editor.chain().focus().toggleBold().run()}
                    >
                        <Bold className="h-4 w-4" />
                        <span className="sr-only">{t("Bold")}</span>
                    </Button>
                </TooltipTrigger>
                <TooltipContent><p>{t("Bold")}</p></TooltipContent>
            </Tooltip>

            <Tooltip>
                <TooltipTrigger asChild>
                    <Button
                        variant="ghost"
                        size="icon"
                        className={`text-secondary ${editor.isActive('italic') ? 'bg-brand-container text-brand-container-foreground' : ''}`}
                        onClick={() => editor.chain().focus().toggleItalic().run()}
                    >
                        <Italic className="h-4 w-4" />
                        <span className="sr-only">{t("Italic")}</span>
                    </Button>
                </TooltipTrigger>
                <TooltipContent><p>{t("Italic")}</p></TooltipContent>
            </Tooltip>

            <Tooltip>
                <TooltipTrigger asChild>
                    <Button
                        variant="ghost"
                        size="icon"
                        className={`text-secondary ${editor.isActive('underline') ? 'bg-brand-container text-brand-container-foreground' : ''}`}
                        onClick={() => editor.chain().focus().toggleUnderline().run()}
                    >
                        <Underline className="h-4 w-4" />
                        <span className="sr-only">{t("Underline")}</span>
                    </Button>
                </TooltipTrigger>
                <TooltipContent><p>{t("Underline")}</p></TooltipContent>
            </Tooltip>
        </>
    ) : null;

    return (
        <>
            {fullscreenImageSrc && createPortal(
                <div
                    ref={fullscreenOverlayRef}
                    className="fixed inset-0 z-[100] bg-scrim/90 flex items-center justify-center cursor-zoom-out p-4 pointer-events-auto"
                    onPointerDown={(e) => e.stopPropagation()}
                    onClick={(e) => {
                        // Stop the native event before it reaches document, so the
                        // Radix dialog underneath doesn't treat this as an outside
                        // press and close the whole editor (same as the X button).
                        e.stopPropagation();
                        setFullscreenImageSrc(null);
                    }}
                >
                    <button
                        className="absolute top-4 end-4 bg-scrim/50 hover:bg-scrim/70 rounded-full p-2 text-on-scrim transition-colors z-10"
                        onClick={(e) => {
                            e.stopPropagation();
                            setFullscreenImageSrc(null);
                        }}
                    >
                        <X className="h-6 w-6" />
                        <span className="sr-only">{t("Close")}</span>
                    </button>
                    <img src={fullscreenImageSrc} alt="" className="max-w-full max-h-full object-contain" />
                </div>,
                document.body
            )}

            <Dialog open={isOpen} onOpenChange={(open) => !open && handleCloseEditor()}>
                <DialogContent
                    className={cn("note-editor-dialog", isNoteTinted(drawnColor) && "note-tinted", "fixed inset-0 translate-x-0 translate-y-0 left-0 top-0 w-full h-full max-w-none rounded-none sm:left-[50%] sm:top-[50%] sm:bottom-auto sm:translate-x-[-50%] sm:translate-y-[-50%] sm:w-full sm:max-w-[425px] sm:h-auto sm:max-h-[90vh] md:max-w-[600px] lg:max-w-[800px] sm:rounded-dialog flex flex-col p-0 gap-0 bg-note-editor-background dark:bg-note-editor-background text-foreground pt-[var(--safe-area-inset-top,env(safe-area-inset-top,0px))] sm:pt-0 pb-[var(--safe-area-inset-bottom,env(safe-area-inset-bottom,0px))] sm:pb-0 outline-none focus:outline-none focus-visible:ring-0 focus-visible:outline-none border-0 data-[state=open]:animate-in data-[state=closed]:animate-out data-[state=closed]:fade-out-0 data-[state=open]:fade-in-0 origin-center data-[state=open]:zoom-in-95 data-[state=closed]:zoom-out-95 data-[state=open]:duration-spring data-[state=closed]:duration-md3-short4 data-[state=open]:ease-spring data-[state=closed]:ease-md3-accelerate transition-[background-color]",
                        // 300ms delay = REVEAL_MS in lib/container-transform.ts. Shown and hidden
                        // whole, behind the ghost, which does the fading: if both faded, the
                        // notes behind would show through halfway.
                        morph && "data-[state=open]:[animation:morph-reveal_1ms_linear_300ms_backwards] data-[state=closed]:[animation:md3-fade-out_100ms_step-end_forwards]")}
                    style={{
                        ...(isMobile ? {
                            '--tw-enter-translate-x': '0',
                            '--tw-enter-translate-y': '0',
                            '--tw-exit-translate-x': '0',
                            '--tw-exit-translate-y': '0'
                        } : {}),
                        ...getNoteTintVars(drawnColor),
                    } as React.CSSProperties}
                    onOpenAutoFocus={(e) => e.preventDefault()}
                    onEscapeKeyDown={(e) => {
                        if (!isFindOpen) return;
                        e.preventDefault();
                        setIsFindOpen(false);
                    }}
                >
                    <DialogTitle className="sr-only">{t("Edit Note")}</DialogTitle>
                    <DialogDescription className="sr-only">{t("Note editor modal")}</DialogDescription>

                    {/* Header */}
                    <div className="flex justify-between items-center p-2 border-b border-border shrink-0">
                        {/* ... existing header ... */}
                        <Tooltip>
                            <TooltipTrigger asChild>
                                <Button variant="ghost" size="icon" onClick={handleCloseEditor}>
                                    <ArrowLeft className="h-5 w-5 text-secondary rtl:-scale-x-100" />
                                    <span className="sr-only">{t("Back")}</span>
                                </Button>
                            </TooltipTrigger>
                            <TooltipContent><p>{t("Back")}</p></TooltipContent>
                        </Tooltip>

                        <div className="flex gap-1 sm:gap-2">
                            {!isDeleted && (
                                <UndoRedoButtons editor={editor} isListMode={isChecklistMode} list={checklistHistory} />
                            )}

                            <Tooltip>
                                <TooltipTrigger asChild>
                                    <Button
                                        variant="ghost"
                                        size="icon"
                                        aria-expanded={isFindOpen}
                                        onClick={() => (isFindOpen ? setIsFindOpen(false) : openFind())}
                                        className={isFindOpen ? "bg-brand-container text-brand-container-foreground" : "text-secondary"}
                                    >
                                        <Search className="h-5 w-5" />
                                        <span className="sr-only">{t("Find in note")}</span>
                                    </Button>
                                </TooltipTrigger>
                                <TooltipContent><p>{t("Find in note")}</p></TooltipContent>
                            </Tooltip>

                            <Tooltip>
                                <TooltipTrigger asChild>
                                    <Button
                                        variant="ghost"
                                        size="icon"
                                        disabled={isDeleted}
                                        onClick={() => setIsPinned(!isPinned)}
                                        className={isPinned ? "text-highlight" : "text-secondary"}
                                    >
                                        <Pin className={`h-5 w-5 ${isPinned ? "fill-highlight" : ""}`} />
                                        <span className="sr-only">{isPinned ? t("Unpin") : t("Pin")}</span>
                                    </Button>
                                </TooltipTrigger>
                                <TooltipContent><p>{isPinned ? t("Unpin") : t("Pin")}</p></TooltipContent>
                            </Tooltip>

                            <Tooltip>
                                <TooltipTrigger asChild>
                                    <Button
                                        id="reminder-bell-button"
                                        variant="ghost"
                                        size="icon"
                                        disabled={isDeleted}
                                        onClick={() => setIsReminderSheetOpen(true)}
                                        className={reminder ? "text-highlight" : "text-secondary"}
                                    >
                                        <Bell className={`h-5 w-5 ${reminder ? "fill-highlight" : ""}`} />
                                        <span className="sr-only">{reminder ? t("Edit reminder") : t("Set reminder")}</span>
                                    </Button>
                                </TooltipTrigger>
                                <TooltipContent><p>{reminder ? t("Edit reminder") : t("Set reminder")}</p></TooltipContent>
                            </Tooltip>

                            <Tooltip>
                                <TooltipTrigger asChild>
                                    <Button
                                        variant="ghost"
                                        size="icon"
                                        disabled={isDeleted}
                                        onClick={handleArchiveToggle}
                                        className={isArchived ? "text-highlight" : "text-secondary"}
                                    >
                                        <Archive className="h-5 w-5" />
                                        <span className="sr-only">{isArchived ? t("Unarchive") : t("Archive")}</span>
                                    </Button>
                                </TooltipTrigger>
                                <TooltipContent><p>{isArchived ? t("Unarchive") : t("Archive")}</p></TooltipContent>
                            </Tooltip>
                        </div>
                    </div>

                    {/* At the top, not above the footer: some phone keyboards cover the bottom of the page. */}
                    {isFindOpen && <FindInNoteBar bodyRef={bodyRef} onClose={() => setIsFindOpen(false)} />}

                    {/* Scrollable Body */}
                    <div
                        ref={bodyRef}
                        className="flex-auto overflow-y-auto min-h-0 p-4 cursor-text"
                        onClick={(e) => {
                            if (e.target === e.currentTarget && !isChecklistMode && editor) {
                                editor.chain().focus('end').run();
                            }
                        }}
                    >
                        {/* Hidden file input */}
                        <input
                            ref={fileInputRef}
                            type="file"
                            accept="image/*"
                            className="hidden"
                            onChange={async (e) => {
                                const file = e.target.files?.[0];
                                if (!file) return;
                                await addImageFiles([file]);
                                e.target.value = '';
                            }}
                        />

                        {/* Image strip */}
                        {shownImages.length === 1 && shownImages.map((path) => (
                            <div key={path} className="relative w-full mb-4 rounded-lg overflow-hidden border border-border max-h-64 sm:max-h-96 cursor-zoom-in" onClick={() => imageSrcs[path] && setFullscreenImageSrc(imageSrcs[path])}>
                                {imageSrcs[path] ? (
                                    <img src={imageSrcs[path]} alt="" className="w-full h-full object-contain bg-note-editor-background dark:bg-note-editor-background" />
                                ) : (
                                    // Unreadable (missing or undecryptable). Still shown, so it can be removed.
                                    <div className="w-full h-32 flex items-center justify-center bg-muted text-muted-foreground" role="img" aria-label={t("Image unavailable")}>
                                        <ImageIcon className="h-8 w-8" />
                                    </div>
                                )}
                                {!isDeleted && (
                                    <button
                                        onClick={async (e) => {
                                            e.stopPropagation();
                                            await removeImage(path);
                                        }}
                                        aria-label={t("Remove image")}
                                        className="group/remove absolute top-0 end-0 h-12 w-12 flex items-start justify-end p-2"
                                    >
                                        <span className="bg-scrim/50 group-hover/remove:bg-scrim/70 rounded-full p-1.5 text-on-scrim transition-colors">
                                            <X className="h-5 w-5" />
                                        </span>
                                    </button>
                                )}
                            </div>
                        ))}

                        {shownImages.length > 1 && (
                            <div className="flex gap-2 overflow-x-auto mb-4 -mx-4 px-4 pb-2">
                                {shownImages.map((path) => (
                                    <div key={path} className="relative flex-shrink-0 w-40 h-32 rounded-lg overflow-hidden border border-border cursor-zoom-in" onClick={() => imageSrcs[path] && setFullscreenImageSrc(imageSrcs[path])}>
                                        {imageSrcs[path] ? (
                                            <img src={imageSrcs[path]} alt="" className="w-full h-full object-cover" />
                                        ) : (
                                            <div className="w-full h-full flex items-center justify-center bg-muted text-muted-foreground" role="img" aria-label={t("Image unavailable")}>
                                                <ImageIcon className="h-6 w-6" />
                                            </div>
                                        )}
                                        {!isDeleted && (
                                            <button
                                                onClick={async (e) => {
                                                    e.stopPropagation();
                                                    await removeImage(path);
                                                }}
                                                aria-label={t("Remove image")}
                                                className="group/remove absolute top-0 end-0 h-12 w-12 flex items-start justify-end p-1"
                                            >
                                                <span className="bg-scrim/50 group-hover/remove:bg-scrim/70 rounded-full p-1 text-on-scrim transition-colors">
                                                    <X className="h-4 w-4" />
                                                </span>
                                            </button>
                                        )}
                                    </div>
                                ))}
                            </div>
                        )}

                        {/* Title */}
                        <LinkHighlightedTextarea
                            id="title"
                            ref={titleTextareaRef}
                            value={title}
                            maxLength={TITLE_MAX}
                            onChange={(e) => {
                                setTitle(e.target.value);
                                adjustTitleHeight();
                            }}
                            onKeyDown={(e) => {
                                if (e.key === "Enter") {
                                    e.preventDefault();
                                    if (isChecklistMode) {
                                        const bodyTextareas = document.querySelectorAll<HTMLTextAreaElement>('div[role="dialog"] textarea:not(#title)');
                                        if (bodyTextareas.length > 0) {
                                            const target = bodyTextareas[0];
                                            target.focus();
                                            target.setSelectionRange(target.value.length, target.value.length);
                                        }
                                    } else if (editor && !editor.isDestroyed) {
                                        editor.commands.focus();
                                    }
                                }
                            }}
                            rows={1}
                            readOnly={isDeleted}
                            className="w-full bg-transparent text-foreground border-0 focus:outline-none text-xl font-semibold px-0 mb-2 placeholder:text-muted-foreground resize-none overflow-hidden h-auto"
                            placeholder={t("Title")}
                        />

                        {/* Reminder chip */}
                        {reminder && (
                            <button
                                id="reminder-chip"
                                className="press-feedback inline-flex items-center gap-1.5 mb-3 text-xs font-medium px-2.5 py-1 rounded-full bg-warning-container text-warning-container-foreground hover:bg-warning-container/80 transition-colors"
                                onClick={() => setIsReminderSheetOpen(true)}
                                disabled={isDeleted}
                            >
                                <Bell className="h-3 w-3" />
                                {formatReminderLabel(reminder)}
                            </button>
                        )}

                        {/* Editor Content */}
                        {isChecklistMode ? (
                            <ChecklistEditor
                                // -mx-4 cancels the body's side padding so each row's
                                // 48px grip and remove buttons sit at the edges; their
                                // icons then line up with the title. The add row, checked
                                // header and tag chips add it back so they stay put.
                                className="-mx-4"
                                items={checklistItems}
                                onItemsChange={updateItems}
                                onUndo={checklistHistory.undo}
                                onRedo={checklistHistory.redo}
                                leadingLinesRef={leadingLinesRef}
                                showChecked={showCheckedItems}
                                onShowCheckedChange={setShowCheckedItems}
                                disabled={isDeleted}
                            >
                                {/* Tag chips — below checklist content */}
                                {(() => {
                                    const tagList = tags.split(",").map((tag) => tag.trim()).filter(Boolean);
                                    return tagList.length > 0 ? (
                                        <div className="mt-3 mx-4 flex flex-wrap gap-1.5" onClick={(e) => e.stopPropagation()}>
                                            {tagList.map((tag) => (
                                                <span
                                                    key={tag}
                                                    dir="auto"
                                                    className="px-2.5 py-1 text-xs rounded-full bg-background text-secondary-foreground border border-foreground/10"
                                                >
                                                    {tag}
                                                </span>
                                            ))}
                                        </div>
                                    ) : null;
                                })()}
                            </ChecklistEditor>
                        ) : (
                            <div onClick={() => editor?.chain().focus().run()} className="w-full cursor-text">
                                <EditorContent editor={editor} className="outline-none" />
                                {/* Tag chips — below text content */}
                                {(() => {
                                    const tagList = tags.split(",").map((tag) => tag.trim()).filter(Boolean);
                                    return tagList.length > 0 ? (
                                        <div className="mt-3 flex flex-wrap gap-1.5" onClick={(e) => e.stopPropagation()}>
                                            {tagList.map((tag) => (
                                                <span
                                                    key={tag}
                                                    dir="auto"
                                                    className="px-2.5 py-1 text-xs rounded-full bg-background text-secondary-foreground border border-foreground/10"
                                                >
                                                    {tag}
                                                </span>
                                            ))}
                                        </div>
                                    ) : null;
                                })()}
                            </div>
                        )}
                    </div>

                    {/* Mobile formatting bar — sits above the footer so the icon row can't overflow */}
                    {isMobile && canFormat && (
                        <div className="flex items-center gap-2 px-2 py-1 border-t border-border shrink-0">
                            {formattingButtons}
                        </div>
                    )}

                    {/* Footer */}
                    <DialogFooter className="flex flex-row items-center justify-between sm:justify-between p-2 border-t border-border shrink-0">
                        <div className="flex gap-1 sm:gap-2">
                            <Tooltip>
                                <TooltipTrigger asChild>
                                    <Button variant="ghost" size="icon" disabled={isDeleted} onClick={() => { expectExternalActivity(); fileInputRef.current?.click(); }} className="text-secondary">
                                        <ImageIcon className="h-5 w-5" />
                                        <span className="sr-only">{t("Add Photo")}</span>
                                    </Button>
                                </TooltipTrigger>
                                <TooltipContent><p>{t("Add Photo")}</p></TooltipContent>
                            </Tooltip>

                            <Popover open={isColorPickerOpen} onOpenChange={setIsColorPickerOpen}>
                                <Tooltip>
                                    <TooltipTrigger asChild>
                                        <PopoverTrigger asChild>
                                            <Button variant="ghost" size="icon" disabled={isDeleted} className="text-secondary">
                                                <Palette className="h-5 w-5" />
                                                <span className="sr-only">{t("Colour")}</span>
                                            </Button>
                                        </PopoverTrigger>
                                    </TooltipTrigger>
                                    <TooltipContent><p>{t("Colour")}</p></TooltipContent>
                                </Tooltip>
                                <PopoverContent side="top" align="start" className="w-auto max-w-[min(20rem,calc(100vw-2rem))] p-2">
                                    <NoteColorPicker
                                        value={color}
                                        disabled={isDeleted}
                                        onChange={(next) => {
                                            setColor(next);
                                            setIsColorPickerOpen(false);
                                        }}
                                    />
                                </PopoverContent>
                            </Popover>

                            <Tooltip>
                                <TooltipTrigger asChild>
                                    <Button variant="ghost" size="icon" disabled={isDeleted} onClick={handleToggleMode} className="text-secondary">
                                        <ListChecks className="h-5 w-5" />
                                        <span className="sr-only">{isChecklistMode ? t("Hide Checkboxes") : t("Show Checkboxes")}</span>
                                    </Button>
                                </TooltipTrigger>
                                <TooltipContent><p>{isChecklistMode ? t("Hide Checkboxes") : t("Show Checkboxes")}</p></TooltipContent>
                            </Tooltip>

                            <Tooltip>
                                <TooltipTrigger asChild>
                                    <Button
                                        variant="ghost"
                                        size="icon"
                                        disabled={isDeleted}
                                        className="text-secondary"
                                        onClick={() => setIsLabelsOpen(true)}
                                    >
                                        <Tag className="h-5 w-5" />
                                        <span className="sr-only">{t("Labels")}</span>
                                    </Button>
                                </TooltipTrigger>
                                <TooltipContent><p>{t("Labels")}</p></TooltipContent>
                            </Tooltip>

                            {/* Rich text formatting is text-notes only — checklist items are plain text,
                                so the whole T group is hidden rather than shown as a dead toggle. */}
                            {!isChecklistMode && (
                                <div className={`flex items-center gap-2 rounded-lg transition-colors ${!isMobile && canFormat ? "bg-muted px-1" : ""}`}>
                                    <Tooltip>
                                        <TooltipTrigger asChild>
                                            <Button
                                                variant="ghost"
                                                size="icon"
                                                disabled={isDeleted}
                                                className={`text-secondary ${showFormatting ? "bg-brand-container text-brand-container-foreground" : ""}`}
                                                onClick={() => setShowFormatting(!showFormatting)}
                                            >
                                                <Type className="h-5 w-5" />
                                                <span className="sr-only">{t("Formatting")}</span>
                                            </Button>
                                        </TooltipTrigger>
                                        <TooltipContent><p>{t("Formatting")}</p></TooltipContent>
                                    </Tooltip>

                                    {!isMobile && canFormat && formattingButtons}
                                </div>
                            )}

                            <Tooltip>
                                <TooltipTrigger asChild>
                                    <Button
                                        variant="ghost"
                                        size="icon"
                                        className="text-secondary"
                                        onClick={() => setIsFileInfoOpen(true)}
                                    >
                                        <Info className="h-5 w-5" />
                                        <span className="sr-only">{t("Note Info")}</span>
                                    </Button>
                                </TooltipTrigger>
                                <TooltipContent><p>{t("Note Info")}</p></TooltipContent>
                            </Tooltip>

                        </div>

                        <div className="flex gap-1 sm:gap-2">
                            {/* One button for copy, share and save: the phone footer has no room for three. */}
                            <DropdownMenu>
                                <Tooltip>
                                    <TooltipTrigger asChild>
                                        <DropdownMenuTrigger asChild>
                                            <Button variant="ghost" size="icon" disabled={isDeleted} className="text-secondary">
                                                <Upload className="h-5 w-5" />
                                                <span className="sr-only">{t("Copy, share or save")}</span>
                                            </Button>
                                        </DropdownMenuTrigger>
                                    </TooltipTrigger>
                                    <TooltipContent><p>{t("Copy, share or save")}</p></TooltipContent>
                                </Tooltip>
                                <DropdownMenuContent side="top" align="end" className="w-48">
                                    <DropdownMenuItem onSelect={() => { void handleCopyText(); }} className="gap-2">
                                        <Copy className="h-4 w-4" />
                                        <span>{t("Copy as text")}</span>
                                    </DropdownMenuItem>
                                    {canShareText && (
                                        <DropdownMenuItem onSelect={() => { void handleShareText(); }} className="gap-2">
                                            <Share2 className="h-4 w-4" />
                                            <span>{t("Share as text")}</span>
                                        </DropdownMenuItem>
                                    )}
                                    <DropdownMenuItem onSelect={() => { void handleExport(); }} className="gap-2">
                                        <FileDown className="h-4 w-4" />
                                        <span>{t("Save to device")}</span>
                                    </DropdownMenuItem>
                                </DropdownMenuContent>
                            </DropdownMenu>

                            <Tooltip>
                                <TooltipTrigger asChild>
                                    <Button variant="ghost" size="icon" onClick={handleDelete} className="text-secondary hover:text-destructive">
                                        <Trash2 className="h-5 w-5" />
                                        <span className="sr-only">{t("Delete")}</span>
                                    </Button>
                                </TooltipTrigger>
                                <TooltipContent><p>{t("Delete")}</p></TooltipContent>
                            </Tooltip>
                        </div>
                    </DialogFooter>

                    <NoteLabels
                        isOpen={isLabelsOpen}
                        onClose={() => setIsLabelsOpen(false)}
                        availableTags={distplayTags}
                        selectedTags={tagStates}
                        onTagToggle={handleTagToggle}
                    />

                    <ReminderSheet
                        isOpen={isReminderSheetOpen}
                        onClose={() => setIsReminderSheetOpen(false)}
                        currentReminder={reminder}
                        currentRecurrence={recurrence}
                        onSetReminder={async (ts, rec) => {
                            // Schedule notification first — if permission is denied, don't save the reminder
                            const noteForNotif = buildNoteFromState({ reminder: ts, recurrence: rec });
                            const result = await scheduleReminderNotification(noteForNotif);
                            if (result === true) {
                                setReminder(ts);
                                setRecurrence(rec);
                            } else if (result === 'denied') {
                                // Permission permanently denied — OS won't show a dialog, must go to Settings
                                toast.error(t("Notifications are blocked. Go to Settings → Apps → Open Keep → Notifications to enable reminders."), {
                                    duration: 6000,
                                });
                            } else {
                                // User declined the permission dialog
                                toast.error(t("Reminder not set — notification permission is required."), {
                                    duration: 4000,
                                });
                            }
                        }}
                        onRemoveReminder={async () => {
                            setReminder(undefined);
                            setRecurrence(undefined);
                            await cancelReminderNotification(noteIdRef.current);
                        }}
                    />
                </DialogContent>
            </Dialog>

            {initialNote && (
                <FileInfo
                    isOpen={isFileInfoOpen}
                    onClose={() => setIsFileInfoOpen(false)}
                    note={{
                        ...initialNote,
                        title,
                        content,
                        tags: tags.split(",").map((tag) => tag.trim()).filter(Boolean),
                        isPinned,
                        isArchived,
                        updatedAt: initialNote.updatedAt,
                        createdAt: initialNote.createdAt,
                    }}
                />
            )}
        </>
    );
};

export default NoteEditor;
