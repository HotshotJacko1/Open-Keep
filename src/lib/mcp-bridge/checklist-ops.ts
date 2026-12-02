// Copyright (c) 2026. Licensed under AGPLv3.
//
// Checklist edits for the MCP bridge. Content goes in and comes out as stored
// checklist markdown, always through parseChecklist/serializeChecklist, so
// items an edit doesn't name (and stray non-item lines) are kept. Ticking,
// removing and nesting follow the rules the editor (ChecklistEditor.tsx) uses.
//
// Every function either returns the complete new content or throws a
// BridgeError having changed nothing.
import { Note } from "@/types/note";
import { LIST_ITEM_MAX, LIST_ITEMS_MAX } from "@/lib/note-limits";
import {
  CHECKBOX_REGEX,
  CHECKLIST_INDENT,
  ChecklistItem,
  groupEnd,
  isChecklist,
  isTopLevel,
  ParsedChecklist,
  parseChecklist,
  removeChecklistItems,
  serializeChecklist,
} from "@/utils/markdown";
import { BridgeError } from "./protocol";

export interface ChecklistEdit {
  content: string;
  /** How many items the edit changed, for the activity label. */
  count: number;
}

/**
 * The editor's own test for opening a note as a checklist. `type` alone isn't
 * enough: notes migrated from old versions hold checklist content as "text".
 */
export const isChecklistNote = (note: Pick<Note, "type" | "content">): boolean =>
  note.type === "list" || isChecklist(note.content);

const LINE_BREAK = /\r\n|\r|\n/;

// An item as an AI might write it: "milk", "- milk", "- [x] milk", "* [ ] milk".
const LOOSE_ITEM_REGEX = /^(\s*)(?:[-*+]\s+)?(?:\[([ xX])\](?:\s+|$))?(.*)$/;

const looseItem = (line: string): ChecklistItem => {
  const match = line.match(LOOSE_ITEM_REGEX);
  return {
    id: "",
    indentation: match?.[1] ? CHECKLIST_INDENT : "",
    checked: match?.[2]?.toLowerCase() === "x",
    content: (match?.[3] ?? line).trim(),
    trailing: [],
  };
};

/** Serialises an edit, refusing one that saveNote() would otherwise silently cut short. */
const finish = (items: ChecklistItem[], leading: string[], count: number): ChecklistEdit => {
  const content = serializeChecklist(items, leading);
  const lines = content.split("\n");
  if (lines.length > LIST_ITEMS_MAX) {
    throw new BridgeError("LIMIT_EXCEEDED", `A checklist can hold at most ${LIST_ITEMS_MAX} lines. Nothing was changed.`);
  }
  if (lines.some((line) => (line.match(CHECKBOX_REGEX)?.[3] ?? line).length > LIST_ITEM_MAX)) {
    throw new BridgeError("LIMIT_EXCEEDED", `A checklist item can hold at most ${LIST_ITEM_MAX} characters. Nothing was changed.`);
  }
  return { content, count };
};

/**
 * The index of the item whose text is `ref`, ignoring case only if nothing
 * matches exactly. Throws if there is none, or more than one.
 *
 * `wanted` settles a tie: of several items with the same text, it picks out
 * the one the edit would affect. -1 means none of them needs it.
 */
const findItem = (items: ChecklistItem[], ref: string, wanted?: (item: ChecklistItem) => boolean): number => {
  const text = ref.trim();
  if (!text) throw new BridgeError("INVALID_PARAMS", "An item's text can't be empty.");

  // The item's text, or a whole "- [ ] text" line copied from get_note.
  const candidates = [text, looseItem(text).content];
  const indexes = items.map((_, i) => i);
  let matches: number[] = [];
  for (const same of [
    (a: string, b: string) => a === b,
    (a: string, b: string) => a.toLowerCase() === b.toLowerCase(),
  ]) {
    for (const candidate of candidates) {
      if (matches.length === 0 && candidate) matches = indexes.filter((i) => same(items[i].content.trim(), candidate));
    }
  }

  if (matches.length === 0) {
    throw new BridgeError("NOT_FOUND", `No item "${text}" in this checklist. Nothing was changed; use get_note to see its items.`);
  }
  if (matches.length > 1 && wanted) {
    matches = matches.filter((i) => wanted(items[i]));
    if (matches.length === 0) return -1;
  }
  if (matches.length > 1) {
    throw new BridgeError(
      "INVALID_PARAMS",
      `${matches.length} items in this checklist match "${text}". Nothing was changed; use update_note with the whole list to change only one of them.`
    );
  }
  return matches[0];
};

/** An item's index with, for a top-level item, its sub-items' indexes. */
const withSubItems = (items: ChecklistItem[], index: number): number[] => {
  const end = isTopLevel(items[index]) ? groupEnd(items, index) : index + 1;
  return Array.from({ length: end - index }, (_, i) => index + i);
};

/**
 * A new note's text as checklist content, or null if it isn't a checklist:
 * like the app (isChecklist), that goes by its first non-blank line.
 */
export const newChecklist = (text: string): string | null =>
  isChecklist(text) ? replaceChecklist("", text).content : null;

export const addChecklistItems = (
  content: string,
  texts: string[],
  { position = "end", parent }: { position?: "start" | "end"; parent?: string } = {}
): ChecklistEdit => {
  const { items, leading }: ParsedChecklist = parseChecklist(content);
  const added = texts
    .flatMap((text) => text.split(LINE_BREAK))
    .map(looseItem)
    .filter((item) => item.content !== "");
  if (added.length === 0) throw new BridgeError("INVALID_PARAMS", "Provide at least one item with some text.");

  if (parent !== undefined) {
    const parentIndex = findItem(items, parent);
    if (!isTopLevel(items[parentIndex])) {
      throw new BridgeError("INVALID_PARAMS", `"${items[parentIndex].content}" is itself a sub-item, so it can't have sub-items. Nothing was changed.`);
    }
    const at = position === "start" ? parentIndex + 1 : groupEnd(items, parentIndex);
    const nested = added.map((item) => ({ ...item, indentation: CHECKLIST_INDENT }));
    return finish([...items.slice(0, at), ...nested, ...items.slice(at)], leading, added.length);
  }

  if (position === "start" || items.length === 0) {
    // Nothing above it to be a sub-item of.
    added[0] = { ...added[0], indentation: "" };
    // Sub-items with no parent show as top-level; the new items mustn't adopt them.
    const firstTop = items.findIndex(isTopLevel);
    const orphans = firstTop === -1 ? items.length : firstTop;
    const rest = items.map((item, i) => (i < orphans ? { ...item, indentation: "" } : item));
    return finish([...added, ...rest], leading, added.length);
  }
  return finish([...items, ...added], leading, added.length);
};

export const setChecklistItemsChecked = (content: string, refs: string[], checked: boolean): ChecklistEdit => {
  const { items, leading } = parseChecklist(content);
  const targets = new Set(
    refs
      .map((ref) => findItem(items, ref, (item) => item.checked !== checked))
      .filter((index) => index !== -1)
      .flatMap((index) => withSubItems(items, index))
  );
  let count = 0;
  const updated = items.map((item, i) => {
    if (!targets.has(i) || item.checked === checked) return item;
    count++;
    return { ...item, checked, marker: undefined };
  });
  // Nothing to tick: leave the stored text exactly as it is.
  return count === 0 ? { content, count } : finish(updated, leading, count);
};

export const editChecklistItem = (content: string, ref: string, text: string): ChecklistEdit => {
  const { items, leading } = parseChecklist(content);
  const index = findItem(items, ref);
  const newText = looseItem(text.trim().split(LINE_BREAK).join(" ")).content;
  if (!newText) throw new BridgeError("INVALID_PARAMS", "text is required. Use remove_checklist_items to remove an item.");
  if (items[index].content === newText) return { content, count: 0 };
  return finish(items.map((item, i) => (i === index ? { ...item, content: newText } : item)), leading, 1);
};

export const removeChecklistItemsByText = (content: string, refs: string[]): ChecklistEdit => {
  const { items, leading } = parseChecklist(content);
  const targets = new Set(refs.flatMap((ref) => withSubItems(items, findItem(items, ref))));
  const removed = removeChecklistItems(items, leading, new Set([...targets].map((i) => items[i].id)));
  return finish(removed.items, removed.leading, targets.size);
};

/**
 * Replaces the whole checklist. Lines that aren't checkbox items become items,
 * unless the checklist already has that stray line: then it stays one.
 */
export const replaceChecklist = (content: string, newContent: string): ChecklistEdit => {
  const current = parseChecklist(content);
  const stray = new Set([...current.leading, ...current.items.flatMap((item) => item.trailing ?? [])].map((line) => line.trim()));
  const lines = newContent.split(LINE_BREAK).flatMap((line) => {
    if (CHECKBOX_REGEX.test(line) || stray.has(line.trim())) return [line];
    const item = looseItem(line);
    return item.content === "" ? [] : [serializeChecklist([item])];
  });
  const { items, leading } = parseChecklist(lines.join("\n"));
  return finish(items, leading, items.length);
};
