// Copyright (c) 2026. Licensed under AGPLv3.
import { closestCenter, type CollisionDetection } from "@dnd-kit/core";
import { arrayMove } from "@dnd-kit/sortable";

/**
 * Where a dragged note card lands among the others (docs/plans/custom-note-order.md §5.2).
 * Pure, so it can be tested without a browser.
 */

export type DropSide = "before" | "after";

/**
 * Pointer: the card under the pointer, and whether the pointer is in its top
 * or bottom half. Keyboard (no pointer): the nearest card. Only cards in the
 * dragged card's own list (Pinned, Others, or the whole grid) count, so a note
 * can't be dropped into the other section.
 */
export const noteCollision: CollisionDetection = (args) => {
    const listId = args.active.data.current?.listId;
    const containers = args.droppableContainers.filter((c) => c.data.current?.listId === listId);
    const pointer = args.pointerCoordinates;
    if (!pointer) return closestCenter({ ...args, droppableContainers: containers });
    for (const container of containers) {
        const rect = args.droppableRects.get(container.id);
        if (!rect) continue;
        if (pointer.x >= rect.left && pointer.x <= rect.right && pointer.y >= rect.top && pointer.y <= rect.bottom) {
            const side: DropSide = pointer.y < rect.top + rect.height / 2 ? "before" : "after";
            return [{ id: container.id, data: { droppableContainer: container, value: 0, side } }];
        }
    }
    return [];
};

/**
 * The list with `activeId` moved next to `overId`: before it or after it
 * (pointer), or into its place (keyboard, `side` undefined). Deciding by halves
 * rather than taking the hovered card's index stops a short and a tall card
 * swapping back and forth under a pointer that isn't moving: once the dragged
 * card is after the tall one, the pointer is still in the tall card's bottom
 * half, which says "after" again. Returns `ids` itself when nothing moves.
 */
export const placeNear = (ids: string[], activeId: string, overId: string, side?: DropSide): string[] => {
    if (activeId === overId) return ids;
    const from = ids.indexOf(activeId);
    const to = ids.indexOf(overId);
    if (from === -1 || to === -1) return ids;
    if (side === undefined) return arrayMove(ids, from, to);
    const rest = ids.filter((id) => id !== activeId);
    rest.splice(rest.indexOf(overId) + (side === "after" ? 1 : 0), 0, activeId);
    return rest.every((id, i) => id === ids[i]) ? ids : rest;
};
