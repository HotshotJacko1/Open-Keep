// Copyright (c) 2026. Licensed under AGPLv3.
import type { Note } from "@/types/note";

/**
 * Custom note order: drag and drop (docs/plans/custom-note-order.md).
 *
 * Each note can carry a `position`, a string key that sorts with plain string
 * comparison, and `positionAt`, when it was last moved. Moving a note gives it
 * a key between its new neighbours' keys, so a drop rewrites one note, and
 * never touches `updatedAt`.
 *
 * Keys are base-62 "fractional indexing" keys (the scheme Figma and Rocicorp
 * use): a variable-length integer part, whose first character says how long it
 * is, then a fraction with no trailing zero. The integer part keeps keys short
 * when notes are added at either end again and again; the fraction means there
 * is always room between two keys.
 */

export type SortMode = "recent" | "alphabetical" | "custom";

export const isSortMode = (value: unknown): value is SortMode =>
    value === "recent" || value === "alphabetical" || value === "custom";

const DIGITS = "0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz";
const BASE = DIGITS.length;
const ZERO_KEY = "a0";
const SMALLEST_INTEGER = "A" + "0".repeat(26);
// A sanity cap for keys read from storage or the cloud. Real keys stay far shorter.
const MAX_KEY_LENGTH = 1000;
const KEY_CHARS = /^[0-9A-Za-z]+$/;

const digit = (c: string): number => DIGITS.indexOf(c);

/** Length of the integer part, from its first character: a-z positive, A-Z negative. */
const integerLength = (head: string): number | null => {
    if (head >= "a" && head <= "z") return head.charCodeAt(0) - 97 + 2;
    if (head >= "A" && head <= "Z") return 90 - head.charCodeAt(0) + 2;
    return null;
};

const splitKey = (key: string): [string, string] => {
    const length = integerLength(key[0])!;
    return [key.slice(0, length), key.slice(length)];
};

/** Whether `key` is a well-formed position key. Anything else counts as no position. */
export const isValidPositionKey = (key: unknown): key is string => {
    if (typeof key !== "string" || key.length === 0 || key.length > MAX_KEY_LENGTH) return false;
    if (!KEY_CHARS.test(key)) return false;
    const length = integerLength(key[0]);
    if (length === null || key.length < length) return false;
    if (key === SMALLEST_INTEGER) return false;
    return !key.slice(length).endsWith("0");
};

/** A fraction strictly between fractions `a` and `b` (b null = 1). Neither ends in "0". */
const midpoint = (a: string, b: string | null): string => {
    if (b !== null) {
        let n = 0;
        while ((a[n] ?? "0") === b[n]) n++;
        if (n > 0) return b.slice(0, n) + midpoint(a.slice(n), b.slice(n));
    }
    const da = a ? digit(a[0]) : 0;
    const db = b !== null ? digit(b[0]) : BASE;
    if (db - da > 1) return DIGITS[Math.round((da + db) / 2)];
    if (b !== null && b.length > 1) return b.slice(0, 1);
    return DIGITS[da] + midpoint(a.slice(1), null);
};

const incrementInteger = (x: string): string | null => {
    const head = x[0];
    const digits = x.slice(1).split("");
    let carry = true;
    for (let i = digits.length - 1; carry && i >= 0; i--) {
        const d = digit(digits[i]) + 1;
        if (d === BASE) {
            digits[i] = "0";
        } else {
            digits[i] = DIGITS[d];
            carry = false;
        }
    }
    if (!carry) return head + digits.join("");
    if (head === "Z") return "a0";
    if (head === "z") return null;
    const next = String.fromCharCode(head.charCodeAt(0) + 1);
    if (next > "a") digits.push("0");
    else digits.pop();
    return next + digits.join("");
};

const decrementInteger = (x: string): string | null => {
    const head = x[0];
    const digits = x.slice(1).split("");
    let borrow = true;
    for (let i = digits.length - 1; borrow && i >= 0; i--) {
        const d = digit(digits[i]) - 1;
        if (d === -1) {
            digits[i] = DIGITS[BASE - 1];
        } else {
            digits[i] = DIGITS[d];
            borrow = false;
        }
    }
    if (!borrow) return head + digits.join("");
    if (head === "a") return "Z" + DIGITS[BASE - 1];
    if (head === "A") return null;
    const prev = String.fromCharCode(head.charCodeAt(0) - 1);
    if (prev < "Z") digits.push(DIGITS[BASE - 1]);
    else digits.pop();
    return prev + digits.join("");
};

/**
 * A key strictly between `a` and `b`. Null means "no limit" on that side, so
 * keyBetween(null, first) goes before everything and keyBetween(last, null)
 * after. Throws if a key is malformed or a >= b.
 */
export const keyBetween = (a: string | null, b: string | null): string => {
    if (a !== null && !isValidPositionKey(a)) throw new Error(`Invalid position key: ${a}`);
    if (b !== null && !isValidPositionKey(b)) throw new Error(`Invalid position key: ${b}`);
    if (a !== null && b !== null && a >= b) throw new Error(`Position keys out of order: ${a} >= ${b}`);

    if (a === null) {
        if (b === null) return ZERO_KEY;
        const [ib, fb] = splitKey(b);
        if (ib === SMALLEST_INTEGER) return ib + midpoint("", fb);
        if (ib < b) return ib; // b has a fraction, so its bare integer part sorts first
        const key = decrementInteger(ib);
        if (key === null) throw new Error("Cannot go before the smallest position key");
        return key;
    }

    if (b === null) {
        const [ia, fa] = splitKey(a);
        const key = incrementInteger(ia);
        return key === null ? ia + midpoint(fa, null) : key;
    }

    const [ia, fa] = splitKey(a);
    const [ib, fb] = splitKey(b);
    if (ia === ib) return ia + midpoint(fa, fb);
    const key = incrementInteger(ia);
    if (key === null) throw new Error("Cannot go past the largest position key");
    if (key < b) return key;
    return ia + midpoint(fa, null);
};

/** `n` keys in order, strictly between `a` and `b`, spread so none is needlessly long. */
export const keysBetween = (a: string | null, b: string | null, n: number): string[] => {
    if (n <= 0) return [];
    if (n === 1) return [keyBetween(a, b)];
    if (b === null) {
        const keys: string[] = [];
        let key = a;
        for (let i = 0; i < n; i++) keys.push((key = keyBetween(key, null)));
        return keys;
    }
    if (a === null) {
        const keys: string[] = [];
        let key: string | null = b;
        for (let i = 0; i < n; i++) keys.push((key = keyBetween(null, key)));
        return keys.reverse();
    }
    const mid = Math.floor(n / 2);
    const key = keyBetween(a, b);
    return [...keysBetween(a, key, mid), key, ...keysBetween(key, b, n - mid - 1)];
};

type Positioned = Pick<Note, "id" | "position">;

const positionOf = (note: Positioned): string | null =>
    isValidPositionKey(note.position) ? note.position : null;

/** Whether a note has a usable position. */
export const hasPosition = (note: Positioned): boolean => positionOf(note) !== null;

const compareIds = (a: Positioned, b: Positioned): number => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);

/**
 * The Custom sort. Notes without a position come first, newest edit first: they
 * are new to the order (made before this feature, by an older app version, an
 * import or an AI tool), like a new note in Keep. Then by position; equal keys
 * (two devices placing different notes in the same gap) fall back to the id,
 * so every device shows the same order.
 */
export const compareByPosition = (a: Note, b: Note): number => {
    const pa = positionOf(a);
    const pb = positionOf(b);
    if (pa === null && pb === null) return b.updatedAt - a.updatedAt || compareIds(a, b);
    if (pa === null) return -1;
    if (pb === null) return 1;
    if (pa !== pb) return pa < pb ? -1 : 1;
    return compareIds(a, b);
};

/** The comparator for a sort mode. Pinned-first is applied separately by the caller. */
export const compareNotes = (mode: SortMode): ((a: Note, b: Note) => number) => {
    if (mode === "alphabetical") return (a, b) => a.title.localeCompare(b.title);
    if (mode === "custom") return compareByPosition;
    return (a, b) => b.updatedAt - a.updatedAt;
};

/** Indices of the longest strictly increasing run of keys (nulls skipped). O(n log n). */
const longestIncreasing = (keys: (string | null)[]): Set<number> => {
    const tails: number[] = []; // tails[k]: index of the smallest last key of a run of length k+1
    const prev = new Array<number>(keys.length).fill(-1);
    keys.forEach((key, i) => {
        if (key === null) return;
        let lo = 0;
        let hi = tails.length;
        while (lo < hi) {
            const mid = (lo + hi) >> 1;
            if (keys[tails[mid]]! < key) lo = mid + 1;
            else hi = mid;
        }
        if (lo > 0) prev[i] = tails[lo - 1];
        tails[lo] = i;
    });
    const kept = new Set<number>();
    for (let i = tails.length > 0 ? tails[tails.length - 1] : -1; i !== -1; i = prev[i]) kept.add(i);
    return kept;
};

/**
 * New positions that make `order` the custom order, changing as few notes as
 * possible: the longest run of notes whose keys are already in order keeps its
 * keys, and every other note gets a key between its kept neighbours. Returns
 * only the notes that change.
 *
 * `movedId` is the note the user dragged. It is left out of the kept run (the
 * rest of the order is what the user didn't touch) unless its key already fits.
 */
export const planOrder = (order: Positioned[], movedId?: string): Map<string, string> => {
    const keys = order.map((note) => (note.id === movedId ? null : positionOf(note)));
    const kept = longestIncreasing(keys);

    const movedIndex = movedId === undefined ? -1 : order.findIndex((n) => n.id === movedId);
    const movedKey = movedIndex === -1 ? null : positionOf(order[movedIndex]);
    if (movedKey !== null) {
        let before: string | null = null;
        for (let i = movedIndex - 1; i >= 0 && before === null; i--) if (kept.has(i)) before = keys[i];
        let after: string | null = null;
        for (let i = movedIndex + 1; i < order.length && after === null; i++) if (kept.has(i)) after = keys[i];
        if ((before === null || before < movedKey) && (after === null || movedKey < after)) {
            kept.add(movedIndex);
            keys[movedIndex] = movedKey;
        }
    }

    const changes = new Map<string, string>();
    let runStart = 0;
    let left: string | null = null;
    for (let i = 0; i <= order.length; i++) {
        if (i < order.length && !kept.has(i)) continue;
        const right = i < order.length ? keys[i] : null;
        const run = order.slice(runStart, i);
        keysBetween(left, right, run.length).forEach((key, j) => changes.set(run[j].id, key));
        left = right;
        runStart = i + 1;
    }
    return changes;
};

/**
 * New positions for a drop. `visibleIds` is the list the user dropped in (one
 * section, maybe filtered by a label), in its new order. The note goes next to
 * its new neighbours in that list, within the order of all notes as the current
 * sort mode shows them, and that whole order becomes the custom order. In
 * Custom mode that changes only the moved note (plus any not yet placed).
 */
export const planMove = (
    notes: Note[],
    mode: SortMode,
    visibleIds: string[],
    movedId: string
): Map<string, string> => {
    const all = notes.filter((n) => !n.isDeleted).sort(compareNotes(mode));
    const moved = all.find((n) => n.id === movedId);
    const at = visibleIds.indexOf(movedId);
    if (!moved || at === -1) return new Map();

    const rest = all.filter((n) => n.id !== movedId);
    const prevId = visibleIds[at - 1];
    const nextId = visibleIds[at + 1];
    let insertAt = all.indexOf(moved);
    if (prevId !== undefined) {
        const i = rest.findIndex((n) => n.id === prevId);
        if (i !== -1) insertAt = i + 1;
    } else if (nextId !== undefined) {
        const i = rest.findIndex((n) => n.id === nextId);
        if (i !== -1) insertAt = i;
    }
    rest.splice(insertAt, 0, moved);
    return planOrder(rest, movedId);
};

/** A position for a note being created now: before every other note, so it shows on top. */
export const positionForNewNote = (notes: Positioned[]): string | undefined => {
    let first: string | null = null;
    for (const note of notes) {
        const key = positionOf(note);
        if (key !== null && (first === null || key < first)) first = key;
    }
    // Nobody has placed a note yet: leave it unplaced, which also shows on top.
    return first === null ? undefined : keyBetween(null, first);
};

const positionRank = (note: Pick<Note, "position" | "positionAt">): number => {
    if (!isValidPositionKey(note.position)) return -Infinity;
    return typeof note.positionAt === "number" && Number.isFinite(note.positionAt) ? note.positionAt : 0;
};

/**
 * `winner` with the later of the two copies' positions. The rest of a note
 * merges by updatedAt, but a move doesn't change updatedAt, so the position
 * merges on its own timestamp: a move on one device and an edit on another
 * both survive. A copy without a position (an older app version drops it)
 * never beats one with a position. Ties keep `winner`'s.
 */
export const withLatestPosition = (winner: Note, other: Note): Note => {
    if (positionRank(other) <= positionRank(winner)) return winner;
    const merged: Note = { ...winner, position: other.position };
    if (other.positionAt === undefined) delete merged.positionAt;
    else merged.positionAt = other.positionAt;
    return merged;
};

/** Drops a position or timestamp that isn't well formed (untrusted input: the cloud file, old rows). */
export const sanitizePosition = <T extends { position?: unknown; positionAt?: unknown }>(note: T): T => {
    if (note.position !== undefined && !isValidPositionKey(note.position)) delete note.position;
    if (note.positionAt !== undefined && !(typeof note.positionAt === "number" && Number.isFinite(note.positionAt))) {
        delete note.positionAt;
    }
    return note;
};
