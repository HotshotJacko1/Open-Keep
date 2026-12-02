// Copyright (c) 2026. Licensed under AGPLv3.
import { describe, it, expect } from "vitest";
import { LIST_ITEM_MAX, LIST_ITEMS_MAX } from "@/lib/note-limits";
import {
  addChecklistItems,
  editChecklistItem,
  isChecklistNote,
  newChecklist,
  removeChecklistItemsByText,
  replaceChecklist,
  setChecklistItemsChecked,
} from "./checklist-ops";

const list = (...lines: string[]) => lines.join("\n");
const GROCERIES = list("- [ ] Milk", "- [X] Bread", "- [ ] Fruit", "    - [ ] Apples", "    - [x] Pears", "- [ ] Eggs");

const code = (fn: () => unknown): string | undefined => {
  try {
    fn();
  } catch (err) {
    return (err as { code?: string }).code;
  }
  return undefined;
};

describe("isChecklistNote", () => {
  it("goes by type, and by content for notes stored as text", () => {
    expect(isChecklistNote({ type: "list", content: "" })).toBe(true);
    expect(isChecklistNote({ type: "text", content: "- [ ] a" })).toBe(true);
    expect(isChecklistNote({ type: "text", content: "<p>- [ ] a</p>" })).toBe(false);
  });
});

describe("newChecklist", () => {
  it("makes a checklist of text that starts with a checkbox item", () => {
    expect(newChecklist("\n- [ ] Milk\r\n\r\n- [x] Bread\n    - [ ] Rolls\n- Eggs\n")).toBe(
      list("- [ ] Milk", "- [x] Bread", "    - [ ] Rolls", "- [ ] Eggs"),
    );
  });

  it("leaves other notes as text", () => {
    for (const text of ["", "Milk", "- Milk\n- Bread", "Buy:\n- [ ] Milk", "<p>- [ ] Milk</p>"]) {
      expect(newChecklist(text)).toBeNull();
    }
  });

  it("refuses rather than cutting anything short", () => {
    expect(code(() => newChecklist(`- [ ] ${"a".repeat(LIST_ITEM_MAX + 1)}`))).toBe("LIMIT_EXCEEDED");
  });
});

describe("addChecklistItems", () => {
  it("adds to the end or the start, leaving every other line as it was", () => {
    expect(addChecklistItems(GROCERIES, ["Tea", "Jam"]).content).toBe(list(GROCERIES, "- [ ] Tea", "- [ ] Jam"));
    expect(addChecklistItems(GROCERIES, ["Tea"], { position: "start" }).content).toBe(list("- [ ] Tea", GROCERIES));
  });

  it("reads items however they are written, and one per line", () => {
    expect(addChecklistItems("", ["- [x] a\n* b\n\n[ ] c", "d"]).content).toBe(list("- [x] a", "- [ ] b", "- [ ] c", "- [ ] d"));
    expect(addChecklistItems("", ["-5 degrees", "[x](https://example.com)"]).content).toBe(
      list("- [ ] -5 degrees", "- [ ] [x](https://example.com)"),
    );
  });

  it("keeps indented lines as sub-items, but never starts a list with one", () => {
    expect(addChecklistItems("- [ ] A", ["B\n  - b1"]).content).toBe(list("- [ ] A", "- [ ] B", "    - [ ] b1"));
    expect(addChecklistItems("", ["  - a"]).content).toBe("- [ ] a");
  });

  it("adds sub-items to a parent", () => {
    expect(addChecklistItems(GROCERIES, ["Plums"], { parent: "fruit" }).content).toBe(
      GROCERIES.replace("    - [x] Pears", "    - [x] Pears\n    - [ ] Plums"),
    );
    expect(addChecklistItems(GROCERIES, ["Plums"], { parent: "Fruit", position: "start" }).content).toBe(
      GROCERIES.replace("- [ ] Fruit", "- [ ] Fruit\n    - [ ] Plums"),
    );
    expect(code(() => addChecklistItems(GROCERIES, ["x"], { parent: "Apples" }))).toBe("INVALID_PARAMS");
    expect(code(() => addChecklistItems(GROCERIES, ["x"], { parent: "Nope" }))).toBe("NOT_FOUND");
  });

  it("doesn't adopt sub-items that have no parent", () => {
    expect(addChecklistItems(list("    - [ ] x", "- [ ] A"), ["New"], { position: "start" }).content).toBe(
      list("- [ ] New", "- [ ] x", "- [ ] A"),
    );
  });

  it("refuses rather than cutting anything short", () => {
    expect(code(() => addChecklistItems(GROCERIES, [" ", ""]))).toBe("INVALID_PARAMS");
    expect(code(() => addChecklistItems(GROCERIES, ["a".repeat(LIST_ITEM_MAX + 1)]))).toBe("LIMIT_EXCEEDED");
    const full = Array.from({ length: LIST_ITEMS_MAX }, (_, i) => `- [ ] ${i}`).join("\n");
    expect(code(() => addChecklistItems(full, ["one more"]))).toBe("LIMIT_EXCEEDED");
    expect(addChecklistItems("", ["a".repeat(LIST_ITEM_MAX)]).count).toBe(1);
  });
});

describe("setChecklistItemsChecked", () => {
  it("ticks in place, and takes a parent's sub-items with it", () => {
    expect(setChecklistItemsChecked(GROCERIES, ["Milk"], true).content).toBe(GROCERIES.replace("[ ] Milk", "[x] Milk"));
    const { content, count } = setChecklistItemsChecked(GROCERIES, ["Fruit"], true);
    expect(content).toBe(GROCERIES.replace("[ ] Fruit", "[x] Fruit").replace("[ ] Apples", "[x] Apples"));
    expect(count).toBe(2);
  });

  it("ticks a sub-item alone", () => {
    expect(setChecklistItemsChecked(GROCERIES, ["Apples"], true).content).toBe(GROCERIES.replace("[ ] Apples", "[x] Apples"));
  });

  it("unticks, and accepts a whole line copied from the note", () => {
    expect(setChecklistItemsChecked(GROCERIES, ["- [X] Bread"], false).content).toBe(GROCERIES.replace("[X] Bread", "[ ] Bread"));
  });

  it("leaves the stored text alone when there is nothing to do", () => {
    expect(setChecklistItemsChecked("- [x] a\r\n- [ ]", ["a"], true)).toEqual({ content: "- [x] a\r\n- [ ]", count: 0 });
  });

  it("picks the one of several identical items it would change, else refuses", () => {
    expect(setChecklistItemsChecked(list("- [x] Milk", "- [ ] Milk"), ["milk"], true).content).toBe(list("- [x] Milk", "- [x] Milk"));
    expect(setChecklistItemsChecked(list("- [x] Milk", "- [x] Milk"), ["Milk"], true).count).toBe(0);
    expect(code(() => setChecklistItemsChecked(list("- [ ] Milk", "- [ ] Milk"), ["Milk"], true))).toBe("INVALID_PARAMS");
  });

  it("prefers an exact match to one that differs in case", () => {
    expect(setChecklistItemsChecked(list("- [ ] milk", "- [ ] Milk"), ["Milk"], true).content).toBe(list("- [ ] milk", "- [x] Milk"));
  });

  it("changes nothing if any item isn't there", () => {
    expect(code(() => setChecklistItemsChecked(GROCERIES, ["Milk", "Nope"], true))).toBe("NOT_FOUND");
  });
});

describe("editChecklistItem", () => {
  it("changes the text only, keeping tick, nesting and lines below it", () => {
    const content = list("- [ ] A", "    - [X] b", "note under b", "- [ ] C");
    expect(editChecklistItem(content, "b", "- [ ] bee\nbuzz").content).toBe(content.replace("[X] b", "[X] bee buzz"));
  });

  it("refuses empty text and ambiguous items", () => {
    expect(code(() => editChecklistItem(GROCERIES, "Milk", "  "))).toBe("INVALID_PARAMS");
    expect(code(() => editChecklistItem(list("- [ ] a", "- [x] a"), "a", "b"))).toBe("INVALID_PARAMS");
  });
});

describe("removeChecklistItemsByText", () => {
  it("removes a parent with its sub-items", () => {
    const { content, count } = removeChecklistItemsByText(GROCERIES, ["Fruit", "Milk"]);
    expect(content).toBe(list("- [X] Bread", "- [ ] Eggs"));
    expect(count).toBe(4);
  });

  it("keeps stray lines", () => {
    expect(removeChecklistItemsByText(list("intro", "- [ ] a", "under a", "- [ ] b"), ["a"]).content).toBe(
      list("intro", "under a", "- [ ] b"),
    );
  });

  it("can empty the list", () => {
    expect(removeChecklistItemsByText("- [ ] a", ["a"]).content).toBe("");
  });
});

describe("replaceChecklist", () => {
  it("stores the same checklist back exactly", () => {
    const content = list("intro", "- [ ] a", "", "under a", "    - [X] b");
    expect(replaceChecklist(content, content).content).toBe(content);
  });

  it("turns other lines into items", () => {
    expect(replaceChecklist("- [ ] old", "Milk\n\n- Bread\n  - [x] Rolls\n").content).toBe(
      list("- [ ] Milk", "- [ ] Bread", "  - [x] Rolls"),
    );
  });

  it("can empty the list", () => {
    expect(replaceChecklist(GROCERIES, "").content).toBe("");
  });

  it("refuses rather than cutting anything short", () => {
    const tooMany = Array.from({ length: LIST_ITEMS_MAX + 1 }, (_, i) => `- [ ] ${i}`).join("\n");
    expect(code(() => replaceChecklist(GROCERIES, tooMany))).toBe("LIMIT_EXCEEDED");
  });
});
