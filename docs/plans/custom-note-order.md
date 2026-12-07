# Drag notes into your own order (custom note order)

**Status:** Implemented 2026-12-07 on branch `claude/drag-reorder-notes-1aa1da`, not yet released; awaiting a two-device sync test (§8) and Android/iOS builds · **Written:** 2026-12-07

## 1. The request in one paragraph

A user who came from Google Keep asked to drag notes to rearrange them. Today the grid can only be sorted by **Recent** (`updatedAt`) or **Alphabetical** (`sortMode` in `Index.tsx`), and a `Note` has no order field. Keep has no sort modes at all: the order is whatever you dragged, and new notes go on top.

## 2. The design in one paragraph

Each note gets an optional **position**: a short string key that sorts with plain string comparison ("fractional indexing"). Dropping a note between two others gives it a key between theirs, so a drag rewrites **only the moved note**. The position has its own timestamp, **`positionAt`**, and never touches `updatedAt`, so a move doesn't count as an edit. Both fields sync inside the existing cloud file, and the merge takes the newer position per note, separately from the rest of the note. A third sort mode, **Custom**, shows notes by position; the first drag switches to it, as in Keep.

## 3. What I found in the code

| Fact | Where | Consequence |
|---|---|---|
| `@dnd-kit/core`, `/sortable` and `/utilities` are already dependencies | `ChecklistEditor.tsx` | Use them. No new dependency. dnd-kit has keyboard dragging and screen-reader announcements built in. |
| The grid is CSS `columns` (masonry), animated by `useFlipLayout` | `Index.tsx`, `use-flip-layout.ts` | dnd-kit's usual "shift the neighbours with transforms" assumes equal-sized cells and overlaps in masonry. Instead the list is **really reordered** while dragging, and `useFlipLayout` animates the cards to their new places (§5.2). |
| Native storage keeps every note field in its **own column**, not as JSON | `NoteEntity.kt` (Room, v4), `NoteDatabase.swift`, `src-tauri/src/storage/db.rs` | New columns everywhere: Room migration 4→5, `ensureColumnExists` on iOS, schema version 2 on desktop. |
| `parseNote` copies known fields one by one | `note-storage.ts` | Older app versions drop `position` when they load a note (§4.3). |
| The merge picks a whole note by `updatedAt` | `sync-merge.ts` rule 1 | A move must merge on its own timestamp, or the newer edit would silently undo it (§4.2). |
| Write-back skips a note if the local copy has a newer `updatedAt`, else overwrites | `cloud-sync-runner.ts` | It must also keep a local move made while the sync ran (§4.2). |
| Widgets get the sort from `syncWidgetOptions`, which maps anything but `alphabetical` to `recent` | `widget-options.ts` | Custom shows as Recent in widgets with no change (§6). |
| Long-press on a card selects it | `NoteCard.tsx`, `use-long-press.ts` | Touch dragging must share the long-press (§5.3). |

## 4. Data and sync

### 4.1 Fields

```ts
// src/types/note.ts
position?: string;   // fractional-index key; absent = never placed
positionAt?: number; // ms since epoch of the last move; never bumps updatedAt
```

**Keys** ([src/lib/note-order.ts](../../src/lib/note-order.ts)) are base-62 strings in the scheme Figma and Rocicorp use: a variable-length integer part (so adding at the top or bottom over and over keeps keys short, growing by a character every few thousand inserts) and a fraction (so there is always room between two keys). `keyBetween(a, b)` returns a key strictly between them. A malformed key from anywhere (a corrupt row, the cloud file) is treated as no key.

**Order in Custom mode:** notes without a position first, newest edit first, then notes by position, ties broken by id. "No position" sorts first because the only notes without one are notes made before the feature, by an older app version, by an import, or by an AI tool, and those are new to this order, like a new note in Keep.

**The first drag places everything.** A drop computes the whole order the user now sees and rewrites only the notes that don't already fit it: it keeps the [longest run of notes whose keys are already in order](https://en.wikipedia.org/wiki/Longest_increasing_subsequence) and gives new keys to the rest (`planOrder`). So:

- In Custom mode, with every note placed, a drop writes **one note**.
- The first drag ever, or the first after notes arrive unplaced, also places the unplaced ones (one write each, once).
- A drag in Recent or Alphabetical mode turns that order, with the move applied, into the custom order, writing only the notes that are out of place, and switches to Custom. **What you see when you drop is what you keep.**

Archived notes are placed along with the rest (they sit in the same order, so unarchiving puts a note back where it was). Notes in the Bin aren't placed.

**New notes:** once any note has a position, a note created in the app gets a key before the first one, so it goes on top and stays there when edited, as in Keep. Notes created elsewhere (AI tools, imports, sync from an older version) arrive without one and show on top anyway.

### 4.2 Merge (`sync-merge.ts`)

New rule, applied after rule 1 picks the newer note:

> **1b. Position:** of the two copies, the position with the later `positionAt` wins, whichever copy won the rest of the note. A copy without a position never beats one with a position.

- A move on A and an edit on B of the same note both survive.
- Two moves of the same note: the later one wins.
- Moves on two devices that put different notes between the same neighbours can get the same key; ties sort by id, so every device shows the same order.

**Write-back** (`cloud-sync-runner.ts`) applies the same rule between the merged note and the local note as it is now, so a drag made while a sync runs isn't overwritten, and a move from the cloud isn't skipped just because the local copy has a newer edit.

**Cloud file:** no format change. `position`/`positionAt` are ordinary note fields. `parseSyncData` drops a `position` that isn't a valid key and a `positionAt` that isn't a number, like the C1-23 image-path check.

### 4.3 Older app versions

An older version keeps only the fields it knows (`parseNote` and the native columns), so it **drops the position** of any note it loads and uploads notes without it. That is safe, as with tombstones (C3-01 §3):

- A copy without a position never wins over one with a position (rule 1b), so every new-version device keeps its own position and puts it back in the cloud on its next sync.
- Edits made on the old device still merge normally; the position comes from the other copy.
- The old device itself just shows Recent or Alphabetical, as it does today.

Worst case: a note whose only positioned copy was on a device that was then reset shows at the top in Custom mode. Nothing is lost. While an old device keeps stripping positions, new devices re-upload the cloud file more often than they'd need to; this stops once it updates.

**Downgrades:** an older build can't open a Room v5 database (same as the v4 colour migration), and an older desktop build drops positions on save. Neither is a supported path.

### 4.4 Concurrent first drags

Two devices that had never placed notes, both offline, both dragging: each places every note, with its own `positionAt`. Per note the later placement wins, so the result can mix the two. Both placements start from the same order (Recent, which syncs) and use the same keys, so in practice they agree; when they don't, the result is still a valid order, and nothing is lost. I'm not adding machinery for this.

## 5. Interaction

### 5.1 Where you can drag

| View | Drag? |
|---|---|
| Notes, a label | Yes |
| Archive, Bin | No (order shown is the selected sort mode) |
| Search results | No |
| Pinned ↔ Others | Within a section only. Over the other section the card stays where it last was in its own, and dropping it there leaves it pinned or unpinned as it was; pin or unpin it as now. A note keeps its position when pinned or unpinned, so unpinning puts it back about where it was. |
| A label view | Yes. The note is placed between its neighbours in that view, which is also where it goes in the full list (notes without the label stay on one side or the other). |

### 5.2 Dragging in masonry

The card under the pointer becomes an empty dashed slot and a lifted copy follows the pointer (dnd-kit `DragOverlay`, portalled to `<body>`: the notes area carries the pull-to-refresh transform, which would otherwise make the copy's `position: fixed` relative to it and draw it a sidebar's width away from the pointer). As the pointer passes over another card, the slot moves **before** that card if the pointer is in its top half and **after** it if in its bottom half. The list is really reordered, and `useFlipLayout` glides the other cards to their new places. Deciding by halves, rather than "take the hovered card's index", stops a short card and a tall card from swapping back and forth under a still pointer. On drop, the lifted copy settles into the slot and the position is saved.

### 5.3 Touch: long-press, then select or drag

As in Keep: hold a card for half a second. If you lift without moving, it's selected, as today. If you move, the card lifts and follows your finger, and the selection that press made is undone. Scrolling with a quick swipe is unchanged, since a drag only starts after the hold.

With a mouse, a drag starts after the pointer moves a few pixels, so a click still opens the note and a press-and-hold still selects it.

### 5.4 Keyboard and screen readers

Cards become focusable buttons, named by their title (or the start of their text). **Enter** opens the note. **Space** picks it up, the arrow keys move it, Space drops it, Escape cancels. dnd-kit announces each step with the note's title and position ("Moved "Shopping" to position 3 of 12").

### 5.5 Sort menu

Recent, Alphabetical, **Custom**. Choosing Recent or Alphabetical keeps the positions, so switching back to Custom restores your order.

## 6. Other platforms

- **Home-screen widgets:** show Recent order when the app is on Custom, for now. Honouring Custom means sorting by the new `position` column in `NoteCollectionWidget.kt` and the iOS widget, plus a third value in `WidgetOptions`. Small, but it needs device testing, so it's a follow-up.
- **MCP bridge:** unchanged. The AI tools don't expose order, and notes they create show on top. Positions aren't in `toFull`, so no protocol change in any of the three copies.
- **Import/export:** unchanged. Imported notes show on top; the Markdown export doesn't carry order.

## 7. Risks

| Risk | Mitigation |
|---|---|
| A first drag writes many notes (one native call each) | Only notes out of place; once per device at most; later drags write one |
| Old versions strip positions | §4.3: new devices restore them |
| Keys grow long | Integer-part keys grow logarithmically at the ends; repeated inserts at one spot add about a character per 6 moves there, and a later Recent/Alphabetical drag re-places everything with short keys |
| Live reorder flickers under the pointer | Before/after by halves (§5.2); checked in the browser on desktop and mobile widths |

## 8. Testing

**Automated** (`src/lib/note-order.test.ts`, `src/lib/sync-merge.test.ts`): key generation (between, before, after, many in a row, invalid input), `planOrder` (one write per drop, placing unplaced notes, converting a Recent order), the Custom comparator, and merge rule 1b (move vs edit, two moves, old-version copy without a position, malformed positions from the cloud).

**Manual, two devices:** drag on A, sync both, order matches; edit the moved note on B before syncing, both the edit and the move survive; sync with a 6.3.0 device in between, order survives on the new devices.

**Checked in the browser** (dev server, desktop and 375 px mobile widths): mouse drag in Recent mode places every note and switches to Custom, with `updatedAt` unchanged; a second drag writes one note; the order survives a reload; a short card hovering over a tall one stays put; Escape cancels; the Pinned section ignores drops; keyboard pick-up, arrow move and drop, with announcements; Enter opens; touch hold-and-lift selects, hold-and-move drags and leaves nothing selected; search results can't be dragged; a new note lands on top. **Not checked:** the Android, iOS and Windows builds (the column migrations are written but only the desktop one is tested, by `cargo test`), and two-device sync.

## 9. Decisions to confirm

1. **Custom as a third sort mode, selected by the first drag** (rather than always custom, like Keep). Keeps Recent and Alphabetical for people who use them.
2. **Notes without a position show first.** The alternative (last) hides new notes from AI tools and imports at the bottom.
3. **No dragging across Pinned/Others.** Keep doesn't either; pinning stays a deliberate action.
4. **Widgets follow later** (§6).
