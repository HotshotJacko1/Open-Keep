// Copyright (c) 2026. Licensed under AGPLv3.
import { registerPlugin } from "@capacitor/core";
import { Capacitor } from "@capacitor/core";
import { Note } from "@/types/note";
import {
  initializeDatabaseWeb,
  encryptDataWeb,
  decryptDataWeb,
  clearWebCryptoKeys,
  changeEncryptionKeyWeb,
  exportCloudMasterKeyWeb,
  importCloudMasterKeyWeb,
  verifyCloudMasterKeyMatchWeb,
  canDecryptCloudMasterKeyWeb,
  getMasterKeyForPinWeb,
  hasV2KeyWeb
} from "./web-crypto";
import { isEncryptionEnabled } from "./pin";
import { normalizeCloudMasterKeyPayload } from "./cloud-master-key";
import { BODY_MAX, LIST_ITEM_MAX, LIST_ITEMS_MAX, TITLE_MAX } from './note-limits';
import { CHECKBOX_REGEX } from '../utils/markdown';
import { normalizeNoteColor } from './note-colors';
import { clearTombstones } from './tombstones';
import { clearCompletedCollapsed, setCompletedCollapsed } from './collapsed-completed';
import { isValidPositionKey } from './note-order';
import { hasNativeStorage, isDesktopApp } from './platform';
import { desktopNoteStorage } from './desktop-note-storage';

/** A legacy list-note item, from before checklists moved into markdown content. */
interface LegacyListItem {
  content?: string;
  isCompleted?: boolean;
}

/**
 * A note record as persisted (localStorage JSON or a native plugin row).
 * Loosely typed because rows can come from older app versions or native
 * storage that stringifies fields; parseNote normalises it into a Note.
 */
export interface StoredNote {
  id: string;
  title?: string;
  content?: string;
  type?: string;
  tags?: string | string[];
  items?: string | LegacyListItem[];
  isPinned?: unknown;
  isArchived?: unknown;
  isDeleted?: unknown;
  deletedAt?: number | string;
  createdAt?: number | string;
  updatedAt?: number | string;
  images?: unknown;
  color?: unknown;
  reminder?: number | string;
  recurrence?: Note["recurrence"] | null;
  position?: unknown;
  positionAt?: number | null;
}

export interface WidgetOptions {
  theme: "system" | "light" | "dark";
  sort: "recent" | "alphabetical";
  /** The Language setting: "system" (the phone's language) or a language code. */
  language: string;
}

export interface NoteStoragePlugin {
  loadNotes(): Promise<{ notes: StoredNote[] }>;
  saveNote(options: { note: StoredNote }): Promise<void>;
  deleteNote(options: { id: string }): Promise<void>;
  migrateFromWeb(options: { notes: StoredNote[] }): Promise<void>;
  initialize(options: { key: string }): Promise<void>;
  checkStatus(): Promise<{ isConfigured: boolean; isLocked?: boolean }>;
  changeEncryptionKey(options: { oldPin: string; newPin: string }): Promise<void>;
  /**
   * The four cloud-key methods lock the cloud copy of the master key with the
   * old PIN-derived export key, or, when `kek` is given (base64, 32 bytes), with
   * that key instead: the encryption password's key for the v2 key file
   * (cloud-key-v2.ts). `pin` still unlocks this device's own copy.
   */
  exportMasterKey(options: { pin: string; kek?: string }): Promise<{ payload: string }>;
  importMasterKey(options: { payload: string; pin: string; kek?: string }): Promise<void>;
  verifyCloudMasterKeyMatch(options: { payload: string; pin: string; kek?: string }): Promise<{ isMatch: boolean }>;
  canDecryptCloudMasterKey(options: { payload: string; pin: string; kek?: string }): Promise<{ canDecrypt: boolean }>;
  wipeDatabaseButKeepKeys(): Promise<void>;
  encrypt(options: { data: string }): Promise<{ data: string }>;
  decrypt(options: { data: string }): Promise<{ data: string }>;
  lock(): Promise<void>;
  clearAllData(): Promise<void>;
  /** Android only (no iOS implementation). */
  setSecureWindow(options: { enabled: boolean }): Promise<void>;
  /** Android and iOS: what the home-screen widgets need to know (lib/widget-options.ts). */
  setWidgetOptions(options: WidgetOptions): Promise<void>;
}

// The desktop app implements the same plugin in Rust (src-tauri/src/storage).
const NoteStorage = isDesktopApp() ? desktopNoteStorage : registerPlugin<NoteStoragePlugin>("NoteStorage");

// "Native" here means the SQLCipher database: Android, iOS and the desktop app.
const isNative = hasNativeStorage();

// ── Web (localStorage) storage helpers ──────────────────────────────
const WEB_NOTES_KEY = "open-keep-notes";
const CORRUPT_KEY = `${WEB_NOTES_KEY}-corrupt`;
let webReadFailed = false;   // module-level; blocks writes until reload
export const isWebReadFailed = () => webReadFailed;

/** Preserve the raw blob once. Returns false if it could not be preserved. */
const preserveCorrupt = (key: string, raw: string): boolean => {
  try {
    const existing = localStorage.getItem(key);
    if (existing === raw) return true;
    if (existing !== null) return false;      // already hold a different snapshot; don't clobber it
    localStorage.setItem(key, raw);
    return localStorage.getItem(key) === raw; // verify the write landed
  } catch (e) {
    console.error("Could not preserve corrupt notes blob", e);
    return false;                              // never let this mask the original fault
  }
};

const webLoadNotes = (): StoredNote[] => {
  const json = localStorage.getItem(WEB_NOTES_KEY);
  if (json === null || json === "") return [];        // genuinely absent
  let parsed: unknown;
  try { parsed = JSON.parse(json); }
  catch { parsed = undefined; }
  if (!Array.isArray(parsed)) {                        // covers "null", "{}", '"x"', truncated
    preserveCorrupt(CORRUPT_KEY, json);
    webReadFailed = true;
    throw new Error("Local notes storage is unreadable");
  }
  return parsed;
};

const webSaveAllNotes = (notes: StoredNote[]): void => {
  if (webReadFailed) throw new Error("Refusing to overwrite unreadable notes storage");
  try {
    localStorage.setItem(WEB_NOTES_KEY, JSON.stringify(notes));
  } catch (e) {                                        // G12, folded in — quota / private mode / blocked
    console.error("Failed to persist web notes", e);
    // English on purpose: Index.tsx matches it and shows its own translated toast.
    throw new Error("Browser storage is full or unavailable; notes were not saved", { cause: e });
  }
};

// Helper to parse tags safely
const parseNote = (n: StoredNote): Note => {
  let parsedTags: string[] = [];
  try {
    if (typeof n.tags === 'string') {
      // If it looks like a JSON array, parse it
      if (n.tags.startsWith('[')) {
        parsedTags = JSON.parse(n.tags);
      } else {
        // If comma separated?
        parsedTags = n.tags.split(',').filter(Boolean);
      }
    } else if (Array.isArray(n.tags)) {
      parsedTags = n.tags;
    }
  } catch (e) {
    console.warn("Failed to parse tags for note", n.id, e);
    parsedTags = [];
  }

  // MIGRATION LOGIC:
  // If it was a list note, convert items to markdown checklist
  let content = n.content || "";
  // Check for legacy "list" type OR if items array exists
  if (n.type === "list" || (n.items && Array.isArray(n.items))) {
    try {
      let items = n.items;
      if (typeof items === 'string') {
        if (items.trim().startsWith('[')) {
          items = JSON.parse(items);
        }
      }

      if (Array.isArray(items)) {
        // Convert legacy items to checklist markdown
        content = items.map((item: LegacyListItem) => {
          const isChecked = item.isCompleted || false;
          const text = item.content || "";
          return `- [${isChecked ? 'x' : ' '}] ${text}`;
        }).join('\n');
      }
    } catch (e) {
      console.warn("Failed to parse legacy items for list note", n.id, e);
    }
  }

  return {
    id: n.id,
    title: n.title || "",
    content: content,
    type: n.type === "list" ? "list" : "text",
    tags: parsedTags,
    // Ensure booleans are booleans
    isPinned: !!n.isPinned,
    isArchived: !!n.isArchived,
    isDeleted: !!n.isDeleted,
    deletedAt: n.deletedAt ? Number(n.deletedAt) : undefined,
    // Ensure numbers are numbers
    createdAt: Number(n.createdAt) || Date.now(),
    updatedAt: Number(n.updatedAt) || Date.now(),
    images: Array.isArray(n.images) ? n.images : [],
    // normalizeNoteColor drops unrecognised ids so a retired swatch or a
    // corrupt row falls back to the default instead of an untinted-but-set note.
    color: normalizeNoteColor(typeof n.color === 'string' ? n.color : undefined),
    reminder: n.reminder ? Number(n.reminder) : undefined,
    recurrence: n.recurrence ?? undefined,
    // Malformed keys (a corrupt row) count as never placed.
    ...(isValidPositionKey(n.position) && { position: n.position }),
    ...(typeof n.positionAt === 'number' && Number.isFinite(n.positionAt) && { positionAt: n.positionAt }),
  };
};

/**
 * Desktop builds from before the SQLCipher database kept notes in localStorage,
 * unencrypted, as the web app does. Move them into the database once. Notes the
 * database already has win, and the plain copy is only removed after every
 * note reads back from the database; if anything goes wrong it stays put and
 * the move is tried again next launch.
 */
const moveDesktopLocalStorageNotes = async (): Promise<void> => {
  if (localStorage.getItem(WEB_NOTES_KEY) === null) return;
  let notes: StoredNote[];
  try {
    notes = webLoadNotes();
  } catch (error) {
    // Unreadable: webLoadNotes kept a copy under the -corrupt key. Leave both alone.
    console.error("Old desktop notes are unreadable; not moving them", error);
    return;
  }
  try {
    if (notes.length > 0) {
      await NoteStorage.migrateFromWeb({ notes });
      const { notes: stored } = await NoteStorage.loadNotes();
      const storedIds = new Set(stored.map((n) => n.id));
      if (!notes.every((n) => storedIds.has(n.id))) {
        console.error("Some notes didn't reach the encrypted database; keeping the old copy");
        return;
      }
    }
    localStorage.removeItem(WEB_NOTES_KEY);
  } catch (error) {
    console.error("Moving notes into the encrypted database failed; keeping the old copy", error);
  }
};

export const loadNotes = async (): Promise<Note[]> => {
  if (!isNative) {
    return webLoadNotes().map(parseNote);
  }
  if (isDesktopApp()) {
    await moveDesktopLocalStorageNotes();
  }
  // Let native errors propagate — callers must handle them.
  // Swallowing here made DB corruption indistinguishable from empty DB.
  const { notes } = await NoteStorage.loadNotes();
  return notes.map(parseNote);
};

function truncateHTML(html: string, maxTextLength: number): { trimmedHtml: string, wasTrimmed: boolean } {
  if (html.length <= maxTextLength) {
    return { trimmedHtml: html, wasTrimmed: false };
  }

  if (typeof DOMParser === 'undefined') {
    // No DOM to parse with (should not happen in a WebView or browser). There is
    // no safe way to cut HTML without one, so leave the note untouched rather
    // than risk corrupting it -- the editor already caps input at this size.
    return { trimmedHtml: html, wasTrimmed: false };
  }

  const parser = new DOMParser();
  const doc = parser.parseFromString(html, 'text/html');
  let currentLength = 0;
  let wasTrimmed = false;

  function traverseAndTruncate(node: Node) {
    if (wasTrimmed) {
      node.parentNode?.removeChild(node);
      return;
    }

    if (node.nodeType === Node.TEXT_NODE) {
      const text = node.textContent || '';
      if (currentLength + text.length > maxTextLength) {
        const allowed = maxTextLength - currentLength;
        node.textContent = text.substring(0, allowed);
        currentLength += allowed;
        wasTrimmed = true;
      } else {
        currentLength += text.length;
      }
    } else if (node.nodeType === Node.ELEMENT_NODE) {
      const children = Array.from(node.childNodes);
      for (const child of children) {
        traverseAndTruncate(child);
      }
    }
  }

  Array.from(doc.body.childNodes).forEach(traverseAndTruncate);
  
  return { 
    trimmedHtml: doc.body.innerHTML, 
    wasTrimmed 
  };
}

export const saveNote = async (note: Note, options?: { skipLimits?: boolean }): Promise<boolean> => {
  let wasTrimmed = false;
  let finalNote = note;

  if (!options?.skipLimits) {
    let newTitle = note.title;
    if (newTitle && newTitle.length > TITLE_MAX) {
      newTitle = newTitle.substring(0, TITLE_MAX);
      wasTrimmed = true;
    }

    let newContent = note.content || "";
    if (finalNote.type === 'list') {
      const lines = finalNote.content.split('\n');
      const trimmedLines = [];
      for (const line of lines) {
        if (trimmedLines.length >= LIST_ITEMS_MAX) {
          wasTrimmed = true;
          break;
        }
        const match = line.match(CHECKBOX_REGEX);
        if (match) {
          const prefix = match[1] + '- [' + match[2] + '] ';
          let text = match[3];
          if (text.length > LIST_ITEM_MAX) {
            text = text.substring(0, LIST_ITEM_MAX);
            wasTrimmed = true;
          }
          trimmedLines.push(prefix + text);
        } else {
          if (line.length > LIST_ITEM_MAX) {
             trimmedLines.push(line.substring(0, LIST_ITEM_MAX));
             wasTrimmed = true;
          } else {
             trimmedLines.push(line);
          }
        }
      }
      newContent = trimmedLines.join('\n');
    } else {
      const { trimmedHtml, wasTrimmed: trimmed } = truncateHTML(newContent, BODY_MAX);
      if (trimmed) {
        newContent = trimmedHtml;
        wasTrimmed = true;
      }
    }

    if (wasTrimmed) {
      finalNote = { ...note, title: newTitle, content: newContent };
    }
  }

  if (!isNative) {
    const all = webLoadNotes();
    const idx = all.findIndex((n) => n.id === finalNote.id);
    if (idx > -1) {
      all[idx] = finalNote;
    } else {
      all.push(finalNote);
    }
    webSaveAllNotes(all);
    return wasTrimmed;
  }
  // Let native errors propagate to caller for proper error handling.
  const noteToSave = {
    ...finalNote,
    type: finalNote.type || 'text' // Implicitly set type for compatibility
  };
  await NoteStorage.saveNote({ note: noteToSave });
  return wasTrimmed;
};

/** Permanently removes the note on every platform. Moving to the Bin is a saveNote with isDeleted. */
export const deleteNote = async (id: string): Promise<void> => {
  setCompletedCollapsed(id, false);
  if (!isNative) {
    const all = webLoadNotes().filter((n) => n.id !== id);
    webSaveAllNotes(all);
    return;
  }
  // Let native errors propagate to caller for proper error handling.
  await NoteStorage.deleteNote({ id });
};

export const migrateWebNotes = async (notes: StoredNote[]): Promise<void> => {
  // Pre-convert legacy web notes to the new format before sending migration
  const migratedNotes = notes.map(n => {
    let content = n.content || "";
    if (n.type === "list" || (n.items && Array.isArray(n.items))) {
      const items = n.items;
      if (Array.isArray(items)) {
        content = items.map((item: LegacyListItem) => `- [${item.isCompleted ? 'x' : ' '}] ${item.content}`).join('\n');
      }
    }

    return {
      ...n,
      content,
      type: 'text', // Normalize to text type for native DB
      items: undefined // Remove legacy items
    };
  });

  if (!isNative) {
    // On web, merge migrated notes into the web storage
    const existing = webLoadNotes();
    const existingIds = new Set(existing.map((n) => n.id));
    for (const note of migratedNotes) {
      if (!existingIds.has(note.id)) {
        existing.push(note);
      }
    }
    webSaveAllNotes(existing);
    return;
  }

  try {
    await NoteStorage.migrateFromWeb({ notes: migratedNotes });
  } catch (error) {
    console.error("Error migrating web notes:", error);
  }
};

const getEffectivePin = (pin: string) => pin === "" ? "OPENKEEP_DEFAULT_UNENCRYPTED_PIN" : pin;

export const initializeDatabase = async (key: string): Promise<void> => {
  const effectiveKey = getEffectivePin(key);
  if (!isNative) {
    try {
      await initializeDatabaseWeb(effectiveKey);
      return;
    } catch (error) {
      console.error("Error initializing web database:", error);
      throw error;
    }
  }
  try {
    await NoteStorage.initialize({ key: effectiveKey });
  } catch (error) {
    console.error("Error initializing database:", error);
    throw error;
  }
};

export const checkDatabaseStatus = async (): Promise<{ isConfigured: boolean; isLocked?: boolean }> => {
  if (!isNative) return { isConfigured: true }; // Web is always "configured"
  try {
    const status = await NoteStorage.checkStatus();
    return status;
  } catch (error) {
    console.error("Error checking database status:", error);
    return { isConfigured: false };
  }
};

export const encryptData = async (data: string): Promise<string> => {
  if (!isEncryptionEnabled()) {
    return data;
  }

  if (!isNative) {
    try {
      return await encryptDataWeb(data);
    } catch (e) {
      // Encryption is on, so handing the input back would let a caller write it out
      // unencrypted (every cloud uploader would have uploaded it as-is). Fail instead.
      if ((e as Error).message === "No master key available") {
        throw new Error("Encryption is on but the vault is locked; refusing to write unencrypted data", { cause: e });
      }
      throw e;
    }
  }
  try {
    const result = await NoteStorage.encrypt({ data });
    return result.data;
  } catch (error) {
    console.error("Error encrypting data:", error);
    throw error;
  }
};

/**
 * Desktop only: encrypts with this device's master key whether or not a PIN is
 * set (encryptData passes data through when encryption is off). The key is
 * always there on desktop, held by Credential Manager, so local files such as
 * images can always be encrypted at rest, as the notes database is.
 * decryptData reads the result.
 */
export const encryptWithDeviceKey = async (data: string): Promise<string> => {
  if (!isDesktopApp()) throw new Error("encryptWithDeviceKey is desktop only");
  const result = await NoteStorage.encrypt({ data });
  return result.data;
};

export const decryptData = async (data: string): Promise<string> => {
  if (!isNative) {
    try {
      return await decryptDataWeb(data);
    } catch (e) {
      // If we try to decrypt but it fails, it might be unencrypted plain JSON, or we lack the key
      if ((e as Error).message === "No master key available" || (e as Error).message === "Invalid encrypted data") {
        return data; // Return as-is
      }
      throw e;
    }
  }
  try {
    const result = await NoteStorage.decrypt({ data });
    return result.data;
  } catch (error) {
    console.error("Error decrypting data:", error);
    throw error;
  }
};

/**
 * Android only: FLAG_SECURE on the app's window while App Lock is on (C3-27), so
 * the recent-apps screen shows a blank card instead of the open notes. It also
 * blocks screenshots, which is why it follows the setting rather than being on
 * for everyone. iOS would need its own snapshot cover (not built yet).
 */
export const setSecureWindow = async (enabled: boolean): Promise<void> => {
  if (Capacitor.getPlatform() !== "android") return;
  try {
    await NoteStorage.setSecureWindow({ enabled });
  } catch (error) {
    console.warn("Could not update the secure window flag:", error);
  }
};

/** Phones only: see syncWidgetOptions in lib/widget-options.ts. */
export const setNativeWidgetOptions = async (options: WidgetOptions): Promise<void> => {
  if (!Capacitor.isNativePlatform()) return;
  try {
    await NoteStorage.setWidgetOptions(options);
  } catch (error) {
    console.warn("Could not update the widgets' options:", error);
  }
};

export const clearAllData = async (): Promise<void> => {
  // Tombstones name notes this device deleted; with the notes gone they're meaningless.
  clearTombstones();
  clearCompletedCollapsed();
  if (!isNative) {
    localStorage.removeItem(WEB_NOTES_KEY);
    clearWebCryptoKeys();
    return;
  }
  try {
    await NoteStorage.clearAllData();
  } catch (error) {
    console.error("Error clearing data:", error);
    throw error;
  }
};

export const changeEncryptionKey = async (oldPin: string, newPin: string): Promise<void> => {
  const effectiveOldPin = getEffectivePin(oldPin);
  const effectiveNewPin = getEffectivePin(newPin);
  if (!isNative) {
    await changeEncryptionKeyWeb(effectiveOldPin, effectiveNewPin);
    return;
  }
  try {
    await NoteStorage.changeEncryptionKey({ oldPin: effectiveOldPin, newPin: effectiveNewPin });
  } catch (error) {
    console.error("Error changing encryption key:", error);
    throw error;
  }
};

/**
 * True if `pin` unwraps this device's master key. This is the only PIN check:
 * nothing is compared against a stored PIN, because none is stored.
 *
 * ⚠️ A pre-V2 native install (no wrapped key yet; the PIN-derived key IS the DB
 * key) accepts any PIN here. migrateLegacyPins' native step upgrades those, and
 * every unlock through initialize() upgrades too.
 */
export const verifyEncryptionPin = async (pin: string): Promise<boolean> => {
  const effectivePin = getEffectivePin(pin);
  if (!isNative) {
    // Without a wrapped key the web fallback derives a key from any PIN; nothing
    // is encrypted in that state, so there is nothing a PIN could be "right" for.
    if (!hasV2KeyWeb()) return false;
    try {
      await getMasterKeyForPinWeb(effectivePin);
      return true;
    } catch {
      return false;
    }
  }
  try {
    await NoteStorage.exportMasterKey({ pin: effectivePin });
    return true;
  } catch {
    return false;
  }
};

export const exportMasterKey = async (pin: string, kek?: string): Promise<string> => {
  const effectivePin = getEffectivePin(pin);
  if (!isNative) {
    return await exportCloudMasterKeyWeb(effectivePin, kek);
  }
  try {
    const result = await NoteStorage.exportMasterKey(kek ? { pin: effectivePin, kek } : { pin: effectivePin });
    const payload = normalizeCloudMasterKeyPayload(result.payload);
    if (!payload) throw new Error("The exported master key is empty");
    return payload;
  } catch (error) {
    console.error("Error exporting master key:", error);
    throw error;
  }
};

export const importMasterKey = async (payload: string, pin: string, kek?: string): Promise<void> => {
  const effectivePin = getEffectivePin(pin);
  const normalizedPayload = normalizeCloudMasterKeyPayload(payload);
  if (!normalizedPayload) {
    throw new Error("Invalid cloud master key payload");
  }

  if (!isNative) {
    await importCloudMasterKeyWeb(normalizedPayload, effectivePin, kek);
    return;
  }
  try {
    await NoteStorage.importMasterKey({ payload: normalizedPayload, pin: effectivePin, ...(kek ? { kek } : {}) });
  } catch (error) {
    console.error("Error importing master key:", error);
    throw error;
  }
};

export const verifyCloudMasterKeyMatch = async (payload: string, pin: string, kek?: string): Promise<boolean> => {
  const effectivePin = getEffectivePin(pin);
  const normalizedPayload = normalizeCloudMasterKeyPayload(payload);
  if (!normalizedPayload) return false;

  if (!isNative) {
    return await verifyCloudMasterKeyMatchWeb(normalizedPayload, effectivePin, kek);
  }
  try {
    const result = await NoteStorage.verifyCloudMasterKeyMatch({ payload: normalizedPayload, pin: effectivePin, ...(kek ? { kek } : {}) });
    return result.isMatch;
  } catch (error) {
    console.error("Error verifying master key match:", error);
    throw error;
  }
};

export const canDecryptCloudMasterKey = async (payload: string, pin: string, kek?: string): Promise<boolean> => {
  const effectivePin = getEffectivePin(pin);
  const normalizedPayload = normalizeCloudMasterKeyPayload(payload);
  if (!normalizedPayload) return false;

  if (!isNative) {
    return await canDecryptCloudMasterKeyWeb(normalizedPayload, effectivePin, kek);
  }
  try {
    const result = await NoteStorage.canDecryptCloudMasterKey({ payload: normalizedPayload, pin: effectivePin, ...(kek ? { kek } : {}) });
    return result.canDecrypt;
  } catch (error) {
    const err = error as { code?: string };
    // Native plugin not rebuilt yet — same crypto logic runs in JS via Web Crypto.
    if (err.code === "UNIMPLEMENTED") {
      return await canDecryptCloudMasterKeyWeb(normalizedPayload, effectivePin, kek);
    }
    console.error("Error checking cloud master key decryption:", error);
    return false;
  }
};

export const wipeDatabaseButKeepKeys = async (): Promise<void> => {
  if (!isNative) {
    localStorage.removeItem(WEB_NOTES_KEY);
    return;
  }
  try {
    await NoteStorage.wipeDatabaseButKeepKeys();
  } catch (error) {
    console.error("Error wiping database:", error);
    throw error;
  }
};

/**
 * - key_mismatch: the cloud key isn't unlocked by this device's PIN.
 * - first_connect: same key, but this device hasn't synced with this cloud before.
 * - pin_required: encryption is on, but the PIN hasn't been entered this session
 *   and the cloud key has changed since it was last verified.
 * - encryption_disabled_elsewhere: this device has a PIN, and the cloud key now
 *   opens with the empty PIN, i.e. another device turned encryption off.
 */
export type SyncConflictReason = "key_mismatch" | "first_connect" | "pin_required" | "encryption_disabled_elsewhere";

export type SyncResult = 
    | { status: "success" }
    | { status: "conflict", cloudPayload: string, reason?: SyncConflictReason }
    | { status: "error", message: string };

// Legacy LocalStorage helpers
const LOCAL_STORAGE_KEY = "markdown-notes-app";
export const getLegacyWebNotes = (): StoredNote[] => {
  const json = localStorage.getItem(LOCAL_STORAGE_KEY);
  if (json === null || json === "") return [];
  let parsed: unknown;
  try { parsed = JSON.parse(json); }
  catch { parsed = undefined; }
  if (!Array.isArray(parsed)) {
    preserveCorrupt(`${LOCAL_STORAGE_KEY}-corrupt`, json);
    return [];
  }
  return parsed;
};
