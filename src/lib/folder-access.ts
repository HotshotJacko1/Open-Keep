// Copyright (c) 2026. Licensed under AGPLv3.
//
// Reads and writes the few sync files in one folder the user picked, for folder
// sync (folder-sync.ts, docs/plans/folder-sync.md). One interface, implemented by
// FolderSyncPlugin.kt on Android, FolderSyncPlugin.swift on iOS,
// src-tauri/src/folder_sync.rs on the desktop, and the browser's File System
// Access API on the web (Chrome and Edge).
//
// The platform keeps the folder itself (a permission, a bookmark, a path or a
// handle): this code never passes a path, and only the names isFolderFileName()
// knows can be read or written. Every implementation checks that for itself.

import { Capacitor, registerPlugin } from "@capacitor/core";
import { t } from "@/i18n";
import { isDesktopApp } from "@/lib/platform";

export interface FolderFile {
    name: string;
    size: number;
    /** Last change, ms since epoch. */
    modified: number;
}

export interface FolderAccess {
    /** Lets the user choose a folder and remembers it. Its name, or null if they cancelled. */
    pick: () => Promise<string | null>;
    /** The sync files in the folder. Throws when the folder can't be opened, never returns empty for that. */
    list: () => Promise<FolderFile[]>;
    /** A file's text, or null when the folder opens but the file isn't there. */
    read: (name: string) => Promise<string | null>;
    /** Replaces a file without a moment where the only copy is half written. */
    write: (name: string, text: string) => Promise<void>;
    /** Deletes a file. One that is already gone is fine. */
    remove: (name: string) => Promise<void>;
    /** Forgets the folder. Leaves its files alone. */
    forget: () => Promise<void>;
    /** Web only: asks again for a permission the browser dropped. Call it from a click. */
    requestAccess?: () => Promise<boolean>;
}

/** The folder can't be opened: moved, deleted, on a drive that isn't connected, or access was taken away. */
export class FolderUnavailableError extends Error {
    constructor(options?: ErrorOptions) {
        super("The sync folder can't be opened", options);
        this.name = "FolderUnavailableError";
    }
}

/** The browser needs a click before it lets the app back into the folder. */
export class FolderPermissionError extends Error {
    constructor() {
        super("The browser needs permission for the sync folder again");
        this.name = "FolderPermissionError";
    }
}

/** Something the user can act on, already worded and translated. */
export class FolderUserError extends Error {
    constructor(message: string, options?: ErrorOptions) {
        super(message, options);
        this.name = "FolderUserError";
    }
}

/**
 * The files folder sync uses, and Syncthing's conflict copies of them
 * ("notes.sync-conflict-20261221-164300-ABCDEFG.json"). The same pattern is in
 * FolderSyncPlugin.kt, FolderSyncPlugin.swift and folder_sync.rs.
 */
export const FOLDER_FILE_RE =
    /^(notes|encrypted_master_key|encrypted_master_key_v2)(\.sync-conflict-[0-9]{8}-[0-9]{6}(-[A-Za-z0-9]{1,20})?)?\.json$/;
export const isFolderFileName = (name: string): boolean => FOLDER_FILE_RE.test(name);

const assertFileName = (name: string): void => {
    if (!isFolderFileName(name)) throw new Error("Not a sync file name");
};

// --- Android, iOS and desktop -------------------------------------------------

export interface FolderSyncPlugin {
    pick(): Promise<{ name?: string | null }>;
    list(): Promise<{ files: FolderFile[] }>;
    read(options: { name: string }): Promise<{ data?: string | null }>;
    write(options: { name: string; data: string }): Promise<void>;
    remove(options: { name: string }): Promise<void>;
    forget(): Promise<void>;
}

/** The codes the native side rejects with. On desktop the error is a string that starts with one. */
const toFolderError = (error: unknown): Error => {
    const message = error instanceof Error ? error.message : String(error);
    const code = (error as { code?: string } | null)?.code ?? /^([A-Z_]+):/.exec(message)?.[1];
    if (code === "FOLDER_UNAVAILABLE") return new FolderUnavailableError({ cause: error });
    if (code === "FOLDER_NOT_LOCAL") {
        return new FolderUserError(
            t("Choose a folder on this device's own storage. For a cloud service, use its own sync option."),
            { cause: error }
        );
    }
    if (code === "FOLDER_READ_ONLY") {
        return new FolderUserError(t("Open Keep can't save in that folder. Choose another one."), { cause: error });
    }
    return error instanceof Error ? error : new Error(message);
};

const throughPlugin = (plugin: FolderSyncPlugin): FolderAccess => {
    const call = async <T>(run: () => Promise<T>): Promise<T> => {
        try {
            return await run();
        } catch (error) {
            throw toFolderError(error);
        }
    };
    return {
        pick: () => call(async () => (await plugin.pick()).name ?? null),
        list: () => call(async () => (await plugin.list()).files.filter((f) => isFolderFileName(f.name))),
        read: (name) => call(async () => {
            assertFileName(name);
            return (await plugin.read({ name })).data ?? null;
        }),
        write: (name, data) => call(async () => {
            assertFileName(name);
            await plugin.write({ name, data });
        }),
        remove: (name) => call(async () => {
            assertFileName(name);
            await plugin.remove({ name });
        }),
        forget: () => call(() => plugin.forget()),
    };
};

const desktopPlugin = (): FolderSyncPlugin => {
    const invoke = async <T>(command: string, args?: Record<string, unknown>): Promise<T> =>
        (await import("@tauri-apps/api/core")).invoke<T>(command, args);
    return {
        pick: () => invoke("folder_pick"),
        list: () => invoke("folder_list"),
        read: ({ name }) => invoke("folder_read", { name }),
        write: ({ name, data }) => invoke("folder_write", { name, data }),
        remove: ({ name }) => invoke("folder_remove", { name }),
        forget: () => invoke("folder_forget"),
    };
};

// --- Web ----------------------------------------------------------------------

// Not in TypeScript's DOM library: only Chromium has them.
interface PermissionedHandle extends FileSystemDirectoryHandle {
    queryPermission(options: { mode: "readwrite" }): Promise<PermissionState>;
    requestPermission(options: { mode: "readwrite" }): Promise<PermissionState>;
}
type DirectoryPicker = (options: { id: string; mode: "readwrite" }) => Promise<PermissionedHandle>;

const directoryPicker = (): DirectoryPicker | null => {
    const picker = (window as unknown as { showDirectoryPicker?: DirectoryPicker }).showDirectoryPicker;
    return typeof picker === "function" ? picker.bind(window) : null;
};

const DB_NAME = "open-keep-folder-sync";
const STORE = "handles";
const HANDLE_KEY = "folder";

/** A folder handle can only be kept in IndexedDB: localStorage holds nothing but text. */
const withStore = async <T>(mode: IDBTransactionMode, run: (store: IDBObjectStore) => IDBRequest<T>): Promise<T> => {
    const db = await new Promise<IDBDatabase>((resolve, reject) => {
        const request = indexedDB.open(DB_NAME, 1);
        request.onupgradeneeded = () => request.result.createObjectStore(STORE);
        request.onsuccess = () => resolve(request.result);
        request.onerror = () => reject(request.error);
    });
    try {
        return await new Promise<T>((resolve, reject) => {
            const transaction = db.transaction(STORE, mode);
            const request = run(transaction.objectStore(STORE));
            transaction.oncomplete = () => resolve(request.result);
            transaction.onerror = () => reject(transaction.error);
            transaction.onabort = () => reject(transaction.error);
        });
    } finally {
        db.close();
    }
};

const isNotFound = (error: unknown): boolean => (error as DOMException | null)?.name === "NotFoundError";

const webAccess = (): FolderAccess => {
    const stored = async (): Promise<PermissionedHandle> => {
        const handle = await withStore<PermissionedHandle | undefined>("readonly", (store) => store.get(HANDLE_KEY));
        if (!handle) throw new FolderUnavailableError();
        return handle;
    };
    const open = async (): Promise<PermissionedHandle> => {
        const handle = await stored();
        if ((await handle.queryPermission({ mode: "readwrite" })) !== "granted") throw new FolderPermissionError();
        return handle;
    };
    const list = async (): Promise<FolderFile[]> => {
        const folder = await open();
        const files: FolderFile[] = [];
        try {
            const entries = (folder as unknown as { values(): AsyncIterable<FileSystemHandle> }).values();
            for await (const entry of entries) {
                if (entry.kind !== "file" || !isFolderFileName(entry.name)) continue;
                try {
                    const file = await (entry as FileSystemFileHandle).getFile();
                    files.push({ name: file.name, size: file.size, modified: file.lastModified });
                } catch (error) {
                    // Deleted or replaced between listing it and opening it.
                    if (!isNotFound(error)) throw error;
                }
            }
        } catch (error) {
            if (isNotFound(error)) throw new FolderUnavailableError({ cause: error });
            throw error;
        }
        return files;
    };
    return {
        list,
        pick: async () => {
            const picker = directoryPicker();
            if (!picker) throw new FolderUnavailableError();
            let handle: PermissionedHandle;
            try {
                handle = await picker({ id: "open-keep-sync", mode: "readwrite" });
            } catch (error) {
                if ((error as DOMException | null)?.name === "AbortError") return null;
                throw error;
            }
            if ((await handle.requestPermission({ mode: "readwrite" })) !== "granted") return null;
            await withStore("readwrite", (store) => store.put(handle, HANDLE_KEY));
            return handle.name;
        },
        read: async (name) => {
            assertFileName(name);
            const folder = await open();
            try {
                return await (await (await folder.getFileHandle(name)).getFile()).text();
            } catch (error) {
                if (!isNotFound(error)) throw error;
                // The browser reports a missing file and a missing folder alike: this throws for the folder.
                await list();
                return null;
            }
        },
        write: async (name, text) => {
            assertFileName(name);
            const folder = await open();
            try {
                // The browser writes to its own temporary file and swaps it in on close().
                const file = await folder.getFileHandle(name, { create: true });
                const writable = await file.createWritable();
                try {
                    await writable.write(text);
                } catch (error) {
                    await writable.abort().catch(() => {});
                    throw error;
                }
                await writable.close();
            } catch (error) {
                if (isNotFound(error)) throw new FolderUnavailableError({ cause: error });
                throw error;
            }
        },
        remove: async (name) => {
            assertFileName(name);
            const folder = await open();
            try {
                await folder.removeEntry(name);
            } catch (error) {
                if (!isNotFound(error)) throw error;
            }
        },
        forget: async () => {
            await withStore("readwrite", (store) => store.delete(HANDLE_KEY));
        },
        requestAccess: async () => (await (await stored()).requestPermission({ mode: "readwrite" })) === "granted",
    };
};

// ------------------------------------------------------------------------------

/** False in Firefox and Safari, which can't open a folder, and on a site without HTTPS. */
export const isFolderSyncAvailable = (): boolean =>
    Capacitor.isNativePlatform() || isDesktopApp() || directoryPicker() !== null;

let access: FolderAccess | null = null;
export const folderAccess = (): FolderAccess => {
    if (!access) {
        if (Capacitor.isNativePlatform()) access = throughPlugin(registerPlugin<FolderSyncPlugin>("FolderSync"));
        else if (isDesktopApp()) access = throughPlugin(desktopPlugin());
        else access = webAccess();
    }
    return access;
};
