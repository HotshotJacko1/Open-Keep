// Copyright (c) 2026. Licensed under AGPLv3.
//
// React side of the Open Keep MCP bridge (see the "Open Keep MCP Bridge"
// PRD). Owns the pairing token / read+write consent switches, the
// WebSocket connection to the local MCP server, and the translation from
// each of the 19 bridge ops into calls against the app's *existing* note
// functions -- this file intentionally holds no storage logic of its own.
//
// Safety design this implements (see the PRD's "Safety design for write &
// delete" section):
//  - every mutating op enforces note-limits.ts via the normal saveNote()
//    path (no skipLimits) and reports back if content was trimmed
//  - delete_note only ever soft-deletes (isDeleted/deletedAt), the exact
//    path a manual delete takes -- it never calls the storage layer's
//    permanent deleteNote()
//  - every mutating op snapshots the note(s) it's about to change and adds
//    a one-click Undo to both a toast and the in-session "AI Activity" log
//  - agent-created/edited notes are tagged ai-created / ai-edited
//  - checklist notes hold markdown-shaped list syntax, not HTML, so every edit
//    to one goes through checklist-ops.ts, which parses it and keeps whatever
//    the edit doesn't name
import { Capacitor } from "@capacitor/core";
import { sanitizeNoteHtml } from "@/lib/note-html-sanitizer";
import { useCallback, useEffect, useRef, useState } from "react";
import { Note } from "@/types/note";
import { looksLikeHtml, plainTextToHtml } from "@/utils/note-markdown-format";
import { showSuccess } from "@/utils/toast";
import { t } from "@/i18n";
import { safeRandomUUID } from "@/lib/utils";
import { readCustomTags } from "@/lib/custom-tags";
import { syncReminderWithBin } from "@/utils/reminder";
import { McpBridgeClient, ConnectionState, RejectReason } from "@/lib/mcp-bridge/bridge-client";
import { isDesktopApp } from "@/lib/platform";
import { shareTokenWithRelay } from "@/lib/mcp-desktop";
import {
  addChecklistItems, ChecklistEdit, editChecklistItem, isChecklistNote, newChecklist, removeChecklistItemsByText, replaceChecklist, setChecklistItemsChecked,
} from "@/lib/mcp-bridge/checklist-ops";
import { BridgeErrorCode, BridgeOp, BridgeRequest, BridgeResponse, NoteFull, NoteSummary, TagInfo } from "@/lib/mcp-bridge/protocol";

// Base of the port range. Each MCP client runs its own copy of the server
// and takes the first free port from here, so the app connects across the
// range rather than to one fixed port.
const BASE_PORT = 8420;
const MAX_ACTIVITY = 25;
const AI_CREATED_TAG = "ai-created";
const AI_EDITED_TAG = "ai-edited";

const READ_OPS = new Set<BridgeOp>([
  "list_all_notes", "search_notes", "get_note", "list_tags", "get_notes_by_tag", "get_tag_by_id",
]);

/**
 * The browser owns the pairing token, not the server. That's what makes a
 * one-click .mcpb install possible: the user can read a token here without
 * having run anything locally first, then paste it into Claude Desktop's
 * install prompt. Format matches the server's randomBytes(24).toString("base64url").
 */
function generateToken(): string {
  const bytes = new Uint8Array(24);
  crypto.getRandomValues(bytes);
  let binary = "";
  for (const b of bytes) binary += String.fromCharCode(b);
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

const STORAGE_KEYS = {
  token: "ai-bridge-token",
  readEnabled: "ai-bridge-read-enabled",
  writeEnabled: "ai-bridge-write-enabled",
};

export interface AiActivityEntry {
  id: string;
  timestamp: number;
  label: string;
  undo: () => Promise<void>;
}

export interface McpBridgeHandlers {
  notes: Note[];
  /** Must return whether note-limits.ts trimmed the content (see Index.tsx's handleSaveNote). */
  handleSaveNote: (note: Note) => Promise<boolean>;
  handleRenameTag: (oldTag: string, newTag: string) => Promise<void>;
  handleDeleteTag: (tag: string) => Promise<void>;
  /** Adds or removes a label from the label list, recording the change for sync. Used by Undo. */
  handleSetLabel: (tag: string, present: boolean) => void;
}

export interface McpBridgeState {
  connectionState: ConnectionState;
  /** Why the bridge gave up, while connectionState is "rejected". */
  rejectReason: RejectReason | null;
  /**
   * Re-dials every port, including ones that failed the handshake, and takes
   * over from another Open Keep window if this one is standing by.
   */
  retryConnection: () => void;
  /** How many MCP server instances are currently paired. */
  connectedCount: number;
  readEnabled: boolean;
  writeEnabled: boolean;
  setReadEnabled: (enabled: boolean) => void;
  setWriteEnabled: (enabled: boolean) => void;
  token: string;
  regenerateToken: () => void;
  activity: AiActivityEntry[];
  undoActivity: (id: string) => Promise<void>;
  disconnectAccess: () => void;
}

function toSummary(note: Note): NoteSummary {
  return {
    id: note.id,
    title: note.title,
    tags: note.tags,
    isPinned: note.isPinned,
    isArchived: note.isArchived,
    createdAt: note.createdAt,
    updatedAt: note.updatedAt,
  };
}

function toFull(note: Note): NoteFull {
  return { ...toSummary(note), content: note.content, type: isChecklistNote(note) ? "list" : "text" };
}

function stripHtml(html: string): string {
  if (typeof DOMParser === "undefined") return html;
  return new DOMParser().parseFromString(html, "text/html").body.textContent || "";
}

function toHtmlIfPlain(text: string): string {
  // Agent-supplied HTML is sanitised before it is stored, not only when
  // NoteCard renders it: a stored payload would otherwise survive export and
  // reach any other app that renders the exported note.
  return looksLikeHtml(text) ? sanitizeNoteHtml(text) : plainTextToHtml(text);
}

function withTag(tags: string[], tag: string): string[] {
  return tags.includes(tag) ? tags : [...tags, tag];
}

function stringArray(value: unknown): string[] {
  return Array.isArray(value) ? (value as unknown[]).filter((v): v is string => typeof v === "string") : [];
}

export function useMcpBridge({ notes, handleSaveNote, handleRenameTag, handleDeleteTag, handleSetLabel }: McpBridgeHandlers): McpBridgeState {
  const [connectionState, setConnectionState] = useState<ConnectionState>("disconnected");
  const [connectedCount, setConnectedCount] = useState(0);
  const [rejectReason, setRejectReason] = useState<RejectReason | null>(null);
  // Bumped by retryConnection() so the connect effect re-runs with the same token.
  const [retryNonce, setRetryNonce] = useState(0);
  const [readEnabled, setReadEnabledState] = useState(() => localStorage.getItem(STORAGE_KEYS.readEnabled) === "true");
  const [writeEnabled, setWriteEnabledState] = useState(() => localStorage.getItem(STORAGE_KEYS.writeEnabled) === "true");
  const [token, setTokenState] = useState(() => localStorage.getItem(STORAGE_KEYS.token) || "");
  const [activity, setActivity] = useState<AiActivityEntry[]>([]);

  // Mint a token on first use so the Settings dialog always has one to show,
  // even before anything has been installed locally. Kept out of the useState
  // initialiser so the initialiser stays pure under StrictMode's double-invoke.
  useEffect(() => {
    if (token) return;
    const fresh = generateToken();
    localStorage.setItem(STORAGE_KEYS.token, fresh);
    // eslint-disable-next-line react-hooks/set-state-in-effect -- one-time token mint, see comment above
    setTokenState(fresh);
  }, [token]);

  // Desktop: AI tools set up from Settings start this app as their MCP server
  // (`Open Keep.exe --mcp`), and those copies read the token from Credential
  // Manager, so they follow a new token without being set up again. An empty
  // token is never shared: a fresh one is minted straight after.
  useEffect(() => {
    if (!isDesktopApp() || !token) return;
    shareTokenWithRelay(token).catch((err) => console.warn("Could not share the AI pairing token:", err));
  }, [token]);

  const notesRef = useRef(notes);
  // Counts commits of `notes`, so the op queue below can wait for a write to
  // reach notesRef (and Index's handlers) before the next op reads it (C3-34).
  const notesCommitRef = useRef(0);
  const notesCommitWaitersRef = useRef<(() => void)[]>([]);
  useEffect(() => {
    notesRef.current = notes;
    notesCommitRef.current += 1;
    const waiters = notesCommitWaitersRef.current;
    notesCommitWaitersRef.current = [];
    waiters.forEach((resolve) => resolve());
  }, [notes]);

  const handleSaveNoteRef = useRef(handleSaveNote);
  const handleRenameTagRef = useRef(handleRenameTag);
  const handleDeleteTagRef = useRef(handleDeleteTag);
  const handleSetLabelRef = useRef(handleSetLabel);
  useEffect(() => {
    handleSaveNoteRef.current = handleSaveNote;
    handleRenameTagRef.current = handleRenameTag;
    handleDeleteTagRef.current = handleDeleteTag;
    handleSetLabelRef.current = handleSetLabel;
  }, [handleSaveNote, handleRenameTag, handleDeleteTag, handleSetLabel]);

  // The bridge client hands over messages as they arrive, and MCP clients
  // send tool calls in parallel. Each op reads notesRef once, which only
  // catches up after React re-renders, so two parallel writes to one note
  // both used to report success while the second overwrote the first (C3-34).
  // Every op and every Undo therefore runs one at a time, and an op that
  // wrote waits for that write to be committed before the next one starts.
  const opQueueRef = useRef<Promise<unknown>>(Promise.resolve());
  // notesCommitRef's value at the latest write, or null if nothing was written.
  const lastWriteRef = useRef<number | null>(null);
  const markWrite = useCallback(() => { lastWriteRef.current = notesCommitRef.current; }, []);

  const waitForNotesCommit = useCallback((after: number) => new Promise<void>((resolve) => {
    if (notesCommitRef.current > after) return resolve();
    // A fallback, so a write that never re-renders can't stall the queue.
    const timer = setTimeout(resolve, 1000);
    notesCommitWaitersRef.current.push(() => { clearTimeout(timer); resolve(); });
  }), []);

  const enqueue = useCallback(<T,>(task: () => Promise<T>): Promise<T> => {
    const run = opQueueRef.current.then(async () => {
      lastWriteRef.current = null;
      try {
        return await task();
      } finally {
        if (lastWriteRef.current !== null) await waitForNotesCommit(lastWriteRef.current);
      }
    });
    opQueueRef.current = run.catch(() => undefined);
    return run;
  }, [waitForNotesCommit]);

  const recordActivity = useCallback((label: string, rawUndo: () => Promise<void>) => {
    const undo = () => enqueue(rawUndo);
    const entry: AiActivityEntry = { id: safeRandomUUID(), timestamp: Date.now(), label, undo };
    setActivity((prev) => [entry, ...prev].slice(0, MAX_ACTIVITY));

    showSuccess(label, {
      action: {
        label: t("Undo"),
        onClick: async () => {
          await undo();
          setActivity((prev) => prev.filter((e) => e.id !== entry.id));
          showSuccess(t("Undone"));
        },
      },
      duration: 10000,
    });
  }, [enqueue]);

  const undoActivity = useCallback(async (id: string) => {
    const entry = activity.find((e) => e.id === id);
    if (!entry) return;
    await entry.undo();
    setActivity((prev) => prev.filter((e) => e.id !== id));
    showSuccess(t("Undone"));
  }, [activity]);

  // --- The 19 ops -------------------------------------------------------
  const runOp = useCallback(async (op: BridgeOp, params: Record<string, unknown>): Promise<unknown> => {
    const currentNotes = notesRef.current;
    const saveNote = (note: Note) => {
      markWrite();
      return handleSaveNoteRef.current(note);
    };

    const findNote = (id: unknown): Note | undefined => {
      if (typeof id !== "string") return undefined;
      return currentNotes.find((n) => n.id === id);
    };

    const requireNote = (id: unknown): Note => {
      const note = findNote(id);
      if (!note || note.isDeleted) throw { code: "NOT_FOUND", message: "No note with that id." };
      return note;
    };

    const requireChecklist = (id: unknown): Note => {
      const note = requireNote(id);
      if (!isChecklistNote(note)) {
        throw { code: "INVALID_PARAMS", message: "This note isn't a checklist. Use update_note, append_to_note or prepend_to_note instead." };
      }
      return note;
    };

    // An updatedAt newer than the note's current one. Every Undo saves with it:
    // restoring a snapshot with its old updatedAt loses to the AI's version on the
    // next sync (higher updatedAt wins), which silently undoes the Undo (C3-28).
    const undoUpdatedAt = (id: string): number =>
      Math.max(Date.now(), (notesRef.current.find((n) => n.id === id)?.updatedAt ?? 0) + 1);

    // Undo for the bulk label ops: puts back each note's tags only, on its copy at
    // the time of the Undo, so edits made to those notes since are kept.
    const restoreTags = (snapshots: Note[]) =>
      Promise.all(snapshots.map((snapshot) => {
        const current = notesRef.current.find((n) => n.id === snapshot.id) ?? snapshot;
        return saveNote({ ...current, tags: snapshot.tags, updatedAt: undoUpdatedAt(snapshot.id) });
      }));

    const saveChecklistEdit = async (note: Note, edit: ChecklistEdit, label: string) => {
      // Already as asked (e.g. ticked before): nothing to save, tag or undo.
      if (edit.content === note.content) return { note: toFull(note), trimmed: false, changedItems: 0 };
      const before = { ...note };
      const updated: Note = { ...note, content: edit.content, type: "list", tags: withTag(note.tags, AI_EDITED_TAG), updatedAt: Date.now() };
      const trimmed = await saveNote(updated);
      recordActivity(label, async () => { await saveNote({ ...before, updatedAt: undoUpdatedAt(before.id) }); });
      return { note: toFull(updated), trimmed, changedItems: edit.count };
    };

    switch (op) {
      case "list_all_notes":
        return currentNotes.filter((n) => !n.isDeleted).map(toSummary);

      case "search_notes": {
        const query = String(params.query ?? "").toLowerCase();
        if (!query) throw { code: "INVALID_PARAMS", message: "query is required." };
        return currentNotes
          .filter((n) => !n.isDeleted)
          .filter((n) => n.title.toLowerCase().includes(query) || stripHtml(n.content).toLowerCase().includes(query))
          .map(toSummary);
      }

      case "get_note": {
        const note = findNote(params.id);
        if (!note || note.isDeleted) throw { code: "NOT_FOUND", message: "No note with that id." };
        return toFull(note);
      }

      case "list_tags": {
        const counts = new Map<string, number>();
        for (const n of currentNotes) {
          if (n.isDeleted) continue;
          for (const tag of n.tags) counts.set(tag, (counts.get(tag) || 0) + 1);
        }
        const tags: TagInfo[] = Array.from(counts, ([name, noteCount]) => ({ name, noteCount }));
        return tags;
      }

      case "get_notes_by_tag": {
        const tag = String(params.tag ?? "");
        if (!tag) throw { code: "INVALID_PARAMS", message: "tag is required." };
        return currentNotes.filter((n) => !n.isDeleted && n.tags.includes(tag)).map(toSummary);
      }

      case "get_tag_by_id": {
        // Open Keep tags are plain strings, not entities with their own ids
        // -- the tag name doubles as its id here.
        const id = String(params.id ?? "");
        if (!id) throw { code: "INVALID_PARAMS", message: "id is required." };
        const noteCount = currentNotes.filter((n) => !n.isDeleted && n.tags.includes(id)).length;
        const tagInfo: TagInfo = { name: id, noteCount };
        return tagInfo;
      }

      case "create_note": {
        const title = String(params.title ?? "").trim();
        if (!title) throw { code: "INVALID_PARAMS", message: "title is required." };
        const extraTags = Array.isArray(params.tags) ? (params.tags as unknown[]).filter((v): v is string => typeof v === "string") : [];
        const text = params.content ? String(params.content) : "";
        const checklist = newChecklist(text);
        const now = Date.now();
        const newNote: Note = {
          id: safeRandomUUID(),
          title,
          content: checklist ?? (text ? toHtmlIfPlain(text) : ""),
          type: checklist !== null ? "list" : "text",
          tags: Array.from(new Set([AI_CREATED_TAG, ...extraTags])),
          isPinned: false,
          isArchived: false,
          createdAt: now,
          updatedAt: now,
        };
        const trimmed = await saveNote(newNote);
        recordActivity(t("Claude created \"{{title}}\"", { title }), async () => {
          // Undoing a create moves it to the bin, same as any other
          // delete -- recoverable, never a silent hard-remove. It bins the
          // note as it is now, so edits the user made since go with it to
          // the bin rather than being lost (C3-35).
          const current = notesRef.current.find((n) => n.id === newNote.id) ?? newNote;
          await saveNote({ ...current, isDeleted: true, deletedAt: Date.now(), isPinned: false, updatedAt: undoUpdatedAt(newNote.id) });
          await syncReminderWithBin({ ...current, isDeleted: true });
        });
        return { note: toFull(newNote), trimmed };
      }

      case "update_note": {
        const note = requireNote(params.id);
        if (params.title === undefined && params.content === undefined) {
          throw { code: "INVALID_PARAMS", message: "Provide a title and/or content to update." };
        }
        const before = { ...note };
        const isList = isChecklistNote(note);
        let content = note.content;
        if (params.content !== undefined) {
          const text = String(params.content);
          content = isList ? replaceChecklist(note.content, text).content : toHtmlIfPlain(text);
        }
        const updated: Note = {
          ...note,
          title: params.title !== undefined ? String(params.title) : note.title,
          content,
          type: isList ? "list" : note.type,
          tags: withTag(note.tags, AI_EDITED_TAG),
          updatedAt: Date.now(),
        };
        const trimmed = await saveNote(updated);
        recordActivity(t("Claude edited \"{{title}}\"", { title: updated.title }), async () => { await saveNote({ ...before, updatedAt: undoUpdatedAt(before.id) }); });
        return { note: toFull(updated), trimmed };
      }

      case "append_to_note":
      case "prepend_to_note": {
        const note = requireNote(params.id);
        const text = String(params.text ?? "");
        if (!text) throw { code: "INVALID_PARAMS", message: "text is required." };
        if (isChecklistNote(note)) {
          const edit = addChecklistItems(note.content, [text], { position: op === "append_to_note" ? "end" : "start" });
          return saveChecklistEdit(
            note,
            edit,
            op === "append_to_note"
              ? t("Claude added to \"{{title}}\"", { title: note.title })
              : t("Claude added to the start of \"{{title}}\"", { title: note.title }),
          );
        }
        const fragment = toHtmlIfPlain(text);
        const before = { ...note };
        const newContent = op === "append_to_note" ? note.content + fragment : fragment + note.content;
        const updated: Note = { ...note, content: newContent, tags: withTag(note.tags, AI_EDITED_TAG), updatedAt: Date.now() };
        const trimmed = await saveNote(updated);
        const label = op === "append_to_note"
          ? t("Claude added to \"{{title}}\"", { title: updated.title })
          : t("Claude added to the start of \"{{title}}\"", { title: updated.title });
        recordActivity(label, async () => { await saveNote({ ...before, updatedAt: undoUpdatedAt(before.id) }); });
        return { note: toFull(updated), trimmed };
      }

      case "add_checklist_items": {
        const note = requireChecklist(params.id);
        const edit = addChecklistItems(note.content, stringArray(params.items), {
          position: params.position === "start" ? "start" : "end",
          parent: typeof params.parent === "string" ? params.parent : undefined,
        });
        return saveChecklistEdit(note, edit, t("Claude added {{count}} items to \"{{title}}\"", { count: edit.count, title: note.title }));
      }

      case "check_checklist_items": {
        const note = requireChecklist(params.id);
        const items = stringArray(params.items);
        if (items.length === 0) throw { code: "INVALID_PARAMS", message: "items must be a non-empty array." };
        const checked = params.checked !== false;
        const edit = setChecklistItemsChecked(note.content, items, checked);
        return saveChecklistEdit(note, edit, checked
          ? t("Claude ticked {{count}} items in \"{{title}}\"", { count: edit.count, title: note.title })
          : t("Claude unticked {{count}} items in \"{{title}}\"", { count: edit.count, title: note.title }));
      }

      case "edit_checklist_item": {
        const note = requireChecklist(params.id);
        const edit = editChecklistItem(note.content, String(params.item ?? ""), String(params.text ?? ""));
        return saveChecklistEdit(note, edit, t("Claude edited an item in \"{{title}}\"", { title: note.title }));
      }

      case "remove_checklist_items": {
        const note = requireChecklist(params.id);
        const items = stringArray(params.items);
        if (items.length === 0) throw { code: "INVALID_PARAMS", message: "items must be a non-empty array." };
        const edit = removeChecklistItemsByText(note.content, items);
        return saveChecklistEdit(note, edit, t("Claude removed {{count}} items from \"{{title}}\"", { count: edit.count, title: note.title }));
      }

      case "delete_note": {
        const note = findNote(params.id);
        if (!note || note.isDeleted) throw { code: "NOT_FOUND", message: "No note with that id." };
        const before = { ...note };
        // Soft delete only -- the same isDeleted/deletedAt path the app's
        // own delete button takes. This never calls the storage layer's
        // permanent deleteNote(); it's recoverable from the bin for 30
        // days regardless of whether Undo below gets used.
        const updated: Note = {
          ...note,
          isDeleted: true,
          deletedAt: Date.now(),
          isPinned: false,
          updatedAt: Math.max(Date.now(), note.updatedAt + 1),
        };
        await saveNote(updated);
        await syncReminderWithBin(updated);
        recordActivity(t("Claude deleted \"{{title}}\"", { title: note.title }), async () => {
          const restored = { ...before, updatedAt: undoUpdatedAt(before.id) };
          await saveNote(restored);
          await syncReminderWithBin(restored);
        });
        return { id: note.id, deleted: true };
      }

      case "add_tags_to_note":
      case "remove_tags_from_note": {
        const note = findNote(params.id);
        if (!note || note.isDeleted) throw { code: "NOT_FOUND", message: "No note with that id." };
        const tagsParam = Array.isArray(params.tags) ? (params.tags as unknown[]).filter((v): v is string => typeof v === "string") : [];
        if (tagsParam.length === 0) throw { code: "INVALID_PARAMS", message: "tags must be a non-empty array." };
        const before = { ...note };
        const newTags = op === "add_tags_to_note"
          ? Array.from(new Set([...note.tags, ...tagsParam]))
          : note.tags.filter((tag) => !tagsParam.includes(tag));
        const updated: Note = { ...note, tags: newTags, updatedAt: Date.now() };
        await saveNote(updated);
        // Undo puts back the tags only, as the bulk label ops do, so an edit
        // the user made to the note since is kept (C3-35).
        const label = op === "add_tags_to_note"
          ? t("Claude tagged \"{{title}}\"", { title: updated.title })
          : t("Claude untagged \"{{title}}\"", { title: updated.title });
        recordActivity(label, async () => { await restoreTags([before]); });
        return toFull(updated);
      }

      case "rename_tag": {
        const from = String(params.from ?? "");
        const to = String(params.to ?? "");
        if (!from || !to) throw { code: "INVALID_PARAMS", message: "from and to are required." };
        const affected = currentNotes.filter((n) => n.tags.includes(from)).map((n) => ({ ...n }));
        // Whether `to` was already a label, i.e. this rename merged into it.
        const toExisted = readCustomTags().includes(to) || currentNotes.some((n) => n.tags.includes(to));
        markWrite();
        await handleRenameTagRef.current(from, to);
        recordActivity(t("Claude renamed tag \"{{from}}\" to \"{{to}}\" on {{count}} notes", { from, to, count: affected.length }), async () => {
          await restoreTags(affected);
          // The rename recorded `from` as deleted and `to` as created; reverse both,
          // or sync keeps the rename on every other device.
          handleSetLabelRef.current(from, true);
          if (!toExisted) handleSetLabelRef.current(to, false);
        });
        return { from, to, affectedCount: affected.length };
      }

      case "delete_tag": {
        const tag = String(params.tag ?? "");
        if (!tag) throw { code: "INVALID_PARAMS", message: "tag is required." };
        const affected = currentNotes.filter((n) => n.tags.includes(tag)).map((n) => ({ ...n }));
        markWrite();
        await handleDeleteTagRef.current(tag);
        recordActivity(t("Claude removed tag \"{{tag}}\" from {{count}} notes", { tag, count: affected.length }), async () => {
          await restoreTags(affected);
          handleSetLabelRef.current(tag, true);
        });
        return { tag, affectedCount: affected.length };
      }

      default:
        throw { code: "INVALID_PARAMS", message: `Unknown operation: ${op}` };
    }
  }, [recordActivity, markWrite]);

  // --- Wiring the client --------------------------------------------------
  const clientRef = useRef<McpBridgeClient | null>(null);
  // eslint-disable-next-line react-hooks/refs -- lazy one-time construction; the client is never replaced
  if (!clientRef.current) {
    clientRef.current = new McpBridgeClient((state, count, reason) => {
      setConnectionState(state);
      setConnectedCount(count);
      setRejectReason(reason);
    });
  }

  const readEnabledRef = useRef(readEnabled);
  const writeEnabledRef = useRef(writeEnabled);
  useEffect(() => { readEnabledRef.current = readEnabled; }, [readEnabled]);
  useEffect(() => { writeEnabledRef.current = writeEnabled; }, [writeEnabled]);

  const handleRequest = useCallback(async (request: BridgeRequest): Promise<BridgeResponse> => {
    const gate = READ_OPS.has(request.op) ? readEnabledRef.current : writeEnabledRef.current;
    if (!gate) {
      return {
        type: "response",
        id: request.id,
        ok: false,
        error: {
          code: "INVALID_PARAMS",
          message: READ_OPS.has(request.op)
            ? "Reading notes is turned off in Open Keep > Settings > AI Assistant Access."
            : "Creating/editing/deleting notes is turned off in Open Keep > Settings > AI Assistant Access.",
        },
      };
    }
    try {
      const data = await enqueue(() => runOp(request.op, request.params));
      return { type: "response", id: request.id, ok: true, data };
    } catch (err: unknown) {
      const e = err as { code?: BridgeErrorCode; message?: string } | null;
      return {
        type: "response",
        id: request.id,
        ok: false,
        error: { code: e?.code || "INTERNAL", message: e?.message || "Something went wrong." },
      };
    }
  }, [runOp, enqueue]);

  useEffect(() => {
    // Native builds have no local MCP server to reach, so don't sit there
    // retrying five ports forever if a stale flag is set.
    const shouldConnect =
      (readEnabled || writeEnabled) && token.length > 0 && !Capacitor.isNativePlatform();
    if (shouldConnect) {
      clientRef.current!.connect(token, BASE_PORT, handleRequest);
    } else {
      clientRef.current!.disconnect();
    }
    // Reconnect whenever the token changes too, so pasting a new one takes
    // effect immediately. A port that failed the handshake is never redialled
    // on its own (see McpBridgeClient.refused), so retryNonce is the user's
    // way to try again after re-pairing their AI tool.
  }, [readEnabled, writeEnabled, token, handleRequest, retryNonce]);

  const retryConnection = useCallback(() => setRetryNonce((n) => n + 1), []);

  const setReadEnabled = useCallback((enabled: boolean) => {
    localStorage.setItem(STORAGE_KEYS.readEnabled, String(enabled));
    setReadEnabledState(enabled);
  }, []);

  const setWriteEnabled = useCallback((enabled: boolean) => {
    localStorage.setItem(STORAGE_KEYS.writeEnabled, String(enabled));
    setWriteEnabledState(enabled);
  }, []);

  const regenerateToken = useCallback(() => {
    const fresh = generateToken();
    localStorage.setItem(STORAGE_KEYS.token, fresh);
    setTokenState(fresh);
    showSuccess(t("New pairing token generated - update it in your AI tool"));
  }, []);

  const disconnectAccess = useCallback(() => {
    localStorage.removeItem(STORAGE_KEYS.token);
    localStorage.setItem(STORAGE_KEYS.readEnabled, "false");
    localStorage.setItem(STORAGE_KEYS.writeEnabled, "false");
    setTokenState("");
    setReadEnabledState(false);
    setWriteEnabledState(false);
    setActivity([]);
    clientRef.current?.disconnect();
    showSuccess(t("AI access disconnected"));
  }, []);

  return { connectionState, rejectReason, retryConnection, connectedCount, readEnabled, writeEnabled, setReadEnabled, setWriteEnabled, token, regenerateToken, activity, undoActivity, disconnectAccess };
}
