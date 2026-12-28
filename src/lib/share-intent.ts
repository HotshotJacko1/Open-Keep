// Copyright (c) 2026. Licensed under AGPLv3.
//
// Text shared to Open Keep from another app becomes a new note.
//
// - Android: the share sheet starts the app with ACTION_SEND, which
//   ShareIntentPlugin.kt keeps until takePending() collects it.
// - Installed web app: the manifest's share_target (vite.config.ts) opens
//   /share?title=&text=&url=, which startPwa() hands to captureWebShare(). The
//   service worker answers that page from its cache, so the text isn't sent to
//   the server.
// - iPhone and iPad: the share extension (ios/App/OpenKeepShare) can't open the
//   app, so it leaves each share in an encrypted file (ShareInbox.swift). They
//   are collected when the app starts or comes back to the front, and each file
//   is deleted only once its note is saved (finishSharedNote).
//
// On Android and the web the shared text is held in memory only (never localStorage, which isn't
// encrypted) until Index takes it once the notes are showing. So a share that
// arrives behind the lock screen becomes a note after unlocking.
import { Capacitor, registerPlugin, type PluginListenerHandle } from "@capacitor/core";
import { BODY_MAX, TITLE_MAX } from "./note-limits";

export interface SharePayload {
    title?: string | null;
    text?: string | null;
    url?: string | null;
}

export interface SharedNote {
    title: string;
    content: string;
    /** iOS: the waiting share this came from, which is also the new note's id. */
    id?: string;
    /** iOS: when it was shared, which can be long before the app is opened. */
    createdAt?: number;
}

/**
 * Turns what another app shared into a note's title and body. Apps fill these
 * in differently: Chrome sends the page title as the subject and the address as
 * the text, others put everything in the text. Returns null when nothing usable
 * was shared.
 */
export function buildSharedNote(payload: SharePayload): SharedNote | null {
    // A title is one line.
    let title = (payload.title ?? "").replace(/\s+/g, " ").trim();
    let content = (payload.text ?? "").replace(/\r\n?/g, "\n").trim();
    const url = (payload.url ?? "").trim();

    if (url && !content.includes(url)) {
        content = content ? `${content}\n${url}` : url;
    }
    // Some apps send the same words as subject and text.
    if (title && title === content.replace(/\s+/g, " ")) {
        title = "";
    }
    if (!title && !content) return null;

    return {
        title: title.slice(0, TITLE_MAX),
        content: content.slice(0, BODY_MAX),
    };
}

const pending: SharedNote[] = [];
const listeners = new Set<() => void>();

function offer(note: SharedNote | null) {
    if (!note) return;
    pending.push(note);
    listeners.forEach((listener) => listener());
}

/** Hands over the oldest waiting shared note, once. There can be several on iOS. */
export function takeSharedNote(): SharedNote | null {
    return pending.shift() ?? null;
}

/** Called when a shared note is waiting. Returns the unsubscribe function. */
export function subscribeSharedNote(listener: () => void): () => void {
    listeners.add(listener);
    return () => {
        listeners.delete(listener);
    };
}

/** The installed web app's share_target address (vite.config.ts). */
export const SHARE_PATH = "/share";

/**
 * Browser: if this page was opened by the share target, keep what was shared
 * and continue as the normal app page, so the router and a later reload see "/"
 * and the shared text doesn't stay in the address or the history.
 */
export function captureWebShare(): void {
    if (window.location.pathname.replace(/\/+$/, "") !== SHARE_PATH) return;
    const params = new URLSearchParams(window.location.search);
    window.history.replaceState(window.history.state, "", "/");
    offer(buildSharedNote({
        title: params.get("title"),
        text: params.get("text"),
        url: params.get("url"),
    }));
}

interface IosShare extends SharePayload {
    id: string;
    createdAt: number;
}

interface ShareIntentPlugin {
    /** Android. */
    takePending(): Promise<SharePayload>;
    /** iOS: everything waiting, oldest first. It stays there until finishShare. */
    listShares(): Promise<{ shares: IosShare[] }>;
    /** iOS: deletes one that is now a note. */
    finishShare(options: { id: string }): Promise<void>;
    addListener(eventName: "shareReceived", listener: () => void): Promise<PluginListenerHandle>;
}

const ShareIntent = registerPlugin<ShareIntentPlugin>("ShareIntent");
let nativeCaptureStarted = false;

async function takeNativeShare() {
    try {
        offer(buildSharedNote(await ShareIntent.takePending()));
    } catch (error) {
        console.warn("Could not read shared text:", error);
    }
}

/** iOS shares already offered, as listShares gives them again until they are finished. */
const offeredIds = new Set<string>();

async function collectIosShares() {
    try {
        const { shares } = await ShareIntent.listShares();
        for (const share of shares) {
            if (offeredIds.has(share.id)) continue;
            offeredIds.add(share.id);
            const note = buildSharedNote(share);
            if (note) offer({ ...note, id: share.id, createdAt: share.createdAt });
            else await ShareIntent.finishShare({ id: share.id });
        }
    } catch (error) {
        console.warn("Could not read shared text:", error);
    }
}

/**
 * Called once a shared note is saved, or couldn't be. On iOS a saved one is
 * deleted from the waiting shares, and one that wasn't is offered again the
 * next time the app comes to the front.
 */
export async function finishSharedNote(note: SharedNote, saved: boolean): Promise<void> {
    if (!note.id) return;
    if (!saved) {
        offeredIds.delete(note.id);
        return;
    }
    try {
        await ShareIntent.finishShare({ id: note.id });
    } catch (error) {
        // It has the note's id, so the next launch sees that the note exists.
        console.warn("Could not delete the saved share:", error);
    }
}

/** Phones: start collecting shares at startup, even while the lock screen is showing. */
export function ensureShareIntentCapture(): void {
    const platform = Capacitor.getPlatform();
    if (nativeCaptureStarted || (platform !== "android" && platform !== "ios")) return;
    nativeCaptureStarted = true;
    const collect = platform === "ios" ? collectIosShares : takeNativeShare;
    void ShareIntent.addListener("shareReceived", () => { void collect(); });
    void collect();
}
