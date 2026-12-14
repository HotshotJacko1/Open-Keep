// Copyright (c) 2026. Licensed under AGPLv3.
import { describe, expect, it } from "vitest";
import type { Note } from "@/types/note";
import { isSameNote } from "./note-equality";

const note: Note = {
  id: "a", title: "Title", content: "<p>Text</p>", type: "text", tags: ["x", "y"],
  isPinned: false, isArchived: false, createdAt: 1, updatedAt: 2, images: ["one.png"],
  recurrence: { type: "weekly", interval: 2 },
};

describe("isSameNote", () => {
  it("accepts a reloaded copy of the same note", () => {
    expect(isSameNote(note, structuredClone(note))).toBe(true);
  });

  it("treats a missing field and an undefined one as the same", () => {
    expect(isSameNote(note, { ...note, color: undefined })).toBe(true);
  });

  it.each<[string, Partial<Note>]>([
    ["title", { title: "Other" }],
    ["content", { content: "<p>Other</p>" }],
    ["tags", { tags: ["x"] }],
    ["images", { images: [] }],
    ["pin", { isPinned: true }],
    ["edit time", { updatedAt: 3 }],
    ["reminder", { reminder: 5 }],
    ["recurrence", { recurrence: { type: "weekly", interval: 3 } }],
    ["position", { position: "a0" }],
  ])("notices a changed %s", (_name, change) => {
    expect(isSameNote(note, { ...note, ...change })).toBe(false);
    expect(isSameNote({ ...note, ...change }, note)).toBe(false);
  });
});
