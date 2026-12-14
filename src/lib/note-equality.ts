// Copyright (c) 2026. Licensed under AGPLv3.
import type { Note } from "@/types/note";

const sameValue = (a: unknown, b: unknown): boolean => {
  if (Object.is(a, b)) return true;
  // tags, images and recurrence: small arrays and plain objects.
  if (typeof a !== "object" || typeof b !== "object" || !a || !b) return false;
  return JSON.stringify(a) === JSON.stringify(b);
};

/**
 * Whether two copies of a note hold the same data. Every sync reloads all the
 * notes as new objects; this is how a card tells that its own didn't change.
 */
export const isSameNote = (a: Note, b: Note): boolean => {
  if (a === b) return true;
  const keys = new Set([...Object.keys(a), ...Object.keys(b)]) as Set<keyof Note>;
  for (const key of keys) {
    if (!sameValue(a[key], b[key])) return false;
  }
  return true;
};
