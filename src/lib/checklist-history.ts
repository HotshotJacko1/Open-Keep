// Copyright (c) 2026. Licensed under AGPLv3.
import type { ChecklistItem } from "@/utils/markdown";

/** One state of a checklist: its items, and the non-item lines before the first one. */
export interface ChecklistSnapshot {
  items: ChecklistItem[];
  leading: string[];
}

export interface HistoryAvailability {
  canUndo: boolean;
  canRedo: boolean;
}

// Typing in one item counts as a single step while the pauses stay shorter
// than this (ProseMirror's default, so lists and text notes feel the same).
const TYPING_GROUP_MS = 500;
const MAX_STEPS = 100;

const sameLines = (a: string[] = [], b: string[] = []) =>
  a.length === b.length && a.every((line, i) => line === b[i]);

const sameExceptContent = (a: ChecklistItem, b: ChecklistItem) =>
  a.id === b.id &&
  a.checked === b.checked &&
  a.indentation === b.indentation &&
  sameLines(a.trailing, b.trailing);

/**
 * What changed between two states: nothing, the text of a single item, or
 * anything else.
 */
const describeChange = (
  from: ChecklistSnapshot,
  to: ChecklistSnapshot
): { kind: "none" } | { kind: "text"; id: string } | { kind: "other" } => {
  if (from.items.length !== to.items.length || !sameLines(from.leading, to.leading)) return { kind: "other" };
  let textId: string | undefined;
  for (let i = 0; i < from.items.length; i++) {
    const before = from.items[i];
    const after = to.items[i];
    if (before === after) continue;
    if (!sameExceptContent(before, after)) return { kind: "other" };
    if (before.content === after.content) continue;
    if (textId !== undefined) return { kind: "other" };
    textId = after.id;
  }
  return textId === undefined ? { kind: "none" } : { kind: "text", id: textId };
};

/**
 * Undo and redo for a checklist. Checklist rows are separate textareas, so the
 * browser's own undo can't cover ticking, adding, removing, moving or indenting.
 *
 * reset() on load, record() after every committed state; undo() and redo()
 * return the state to show. Snapshots are never mutated.
 */
export class ChecklistHistory {
  private present: ChecklistSnapshot = { items: [], leading: [] };
  private past: ChecklistSnapshot[] = [];
  private future: ChecklistSnapshot[] = [];
  private typingId: string | undefined;
  private lastChangeAt = 0;
  private availability: HistoryAvailability = { canUndo: false, canRedo: false };
  private listeners = new Set<() => void>();

  reset(snapshot: ChecklistSnapshot): void {
    this.present = snapshot;
    this.past = [];
    this.future = [];
    this.typingId = undefined;
    this.notify();
  }

  record(snapshot: ChecklistSnapshot, now = Date.now()): void {
    // The state undo(), redo() or reset() just put there.
    if (snapshot.items === this.present.items) return;

    const change = describeChange(this.present, snapshot);
    if (change.kind === "none") {
      this.present = snapshot;
      return;
    }
    const continuesTyping =
      change.kind === "text" &&
      change.id === this.typingId &&
      now - this.lastChangeAt < TYPING_GROUP_MS;
    if (!continuesTyping) {
      this.past.push(this.present);
      if (this.past.length > MAX_STEPS) this.past.shift();
    }
    this.present = snapshot;
    this.future = [];
    this.typingId = change.kind === "text" ? change.id : undefined;
    this.lastChangeAt = now;
    this.notify();
  }

  undo(): ChecklistSnapshot | null {
    return this.step(this.past, this.future);
  }

  redo(): ChecklistSnapshot | null {
    return this.step(this.future, this.past);
  }

  // For useSyncExternalStore: stable identities, and a new object only on change.
  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  };
  getAvailability = (): HistoryAvailability => this.availability;

  private step(from: ChecklistSnapshot[], to: ChecklistSnapshot[]): ChecklistSnapshot | null {
    const target = from.pop();
    if (!target) return null;
    to.push(this.present);
    this.present = target;
    this.typingId = undefined;
    this.notify();
    return target;
  }

  private notify(): void {
    const canUndo = this.past.length > 0;
    const canRedo = this.future.length > 0;
    if (canUndo === this.availability.canUndo && canRedo === this.availability.canRedo) return;
    this.availability = { canUndo, canRedo };
    this.listeners.forEach((listener) => listener());
  }
}
