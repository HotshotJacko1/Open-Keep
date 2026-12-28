// Copyright (c) 2026. Licensed under AGPLv3.

/**
 * Checklist notes whose completed items are hidden on the card in the notes
 * list. Kept per device, not in the note: hiding them changes how this screen
 * looks, not the note, so it doesn't sync or bump `updatedAt`. Holds note ids
 * only, never content.
 */
const STORAGE_KEY = "open-keep-collapsed-completed";

const readIds = (): string[] => {
    try {
        const value: unknown = JSON.parse(localStorage.getItem(STORAGE_KEY) ?? "[]");
        return Array.isArray(value) ? value.filter((id): id is string => typeof id === "string") : [];
    } catch {
        return [];
    }
};

export const isCompletedCollapsed = (noteId: string): boolean => readIds().includes(noteId);

export const setCompletedCollapsed = (noteId: string, collapsed: boolean): void => {
    const ids = readIds();
    if (ids.includes(noteId) === collapsed) return;
    const next = collapsed ? [...ids, noteId] : ids.filter((id) => id !== noteId);
    try {
        if (next.length > 0) localStorage.setItem(STORAGE_KEY, JSON.stringify(next));
        else localStorage.removeItem(STORAGE_KEY);
    } catch (error) {
        console.error("Failed to save hidden completed items:", error);
    }
};

export const clearCompletedCollapsed = (): void => {
    localStorage.removeItem(STORAGE_KEY);
};
