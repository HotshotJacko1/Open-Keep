// Copyright (c) 2026. Licensed under AGPLv3.
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
    KeyboardSensor,
    MeasuringStrategy,
    MouseSensor,
    TouchSensor,
    useSensor,
    useSensors,
    type Announcements,
    type DragEndEvent,
    type DragMoveEvent,
    type DragOverEvent,
    type DragStartEvent,
    type KeyboardSensorOptions,
    type ScreenReaderInstructions,
} from "@dnd-kit/core";
import { sortableKeyboardCoordinates } from "@dnd-kit/sortable";
import { t } from "@/i18n";
import type { Note } from "@/types/note";
import { noteCollision, placeNear, type DropSide } from "@/lib/note-drag";

/** Same as the card's long-press, so holding still selects and holding then moving drags. */
export const NOTE_LONG_PRESS_MS = 500;
// Past this, a press is a drag, not a long-press (use-long-press cancels at 10px).
const MOVE_TOLERANCE_PX = 8;

// Constants, not written inline in the hook: new options on every render give
// every card new drag listeners, and so redraw all of them (see NoteCard's memo).
const MOUSE_OPTIONS = { activationConstraint: { distance: 6 } };
const TOUCH_OPTIONS = { activationConstraint: { delay: NOTE_LONG_PRESS_MS, tolerance: MOVE_TOLERANCE_PX } };
const KEYBOARD_OPTIONS: KeyboardSensorOptions = {
    coordinateGetter: sortableKeyboardCoordinates,
    keyboardCodes: { start: ["Space"], cancel: ["Escape"], end: ["Space", "Enter"] },
};

interface DragState {
    activeId: string;
    listId: string;
    ids: string[];
    startIds: string[];
}

interface Options {
    getNote: (id: string) => Note | undefined;
    isSelected: (id: string) => boolean;
    onSelect: (id: string, selected: boolean) => void;
    /** A drop that changed the order: the list's new order and the note that moved. */
    onDrop: (visibleIds: string[], movedId: string) => void;
}

const sideOf = (event: DragMoveEvent | DragOverEvent): DropSide | undefined =>
    event.collisions?.[0]?.data?.side as DropSide | undefined;

const sameList = (event: DragMoveEvent | DragOverEvent): boolean =>
    !!event.over && event.over.id !== event.active.id &&
    event.over.data.current?.listId === event.active.data.current?.listId;

const sameOrder = (a: string[], b: string[]) => a.length === b.length && a.every((id, i) => id === b[i]);

/**
 * Dragging note cards into a custom order (docs/plans/custom-note-order.md §5).
 *
 * While a card is dragged, its list is really reordered (orderFor), so the
 * masonry columns reflow and useFlipLayout glides the other cards into place;
 * the card itself is drawn as a lifted copy in a DragOverlay. A drop hands the
 * new order to onDrop, which saves the positions.
 *
 * Touch: holding a card selects it (NoteCard's long-press) and also lifts it
 * (dnd-kit's TouchSensor, same delay). Lifting the finger without moving
 * leaves it selected; moving undoes that selection and drags.
 */
export function useNoteReorder({ getNote, isSelected, onSelect, onDrop }: Options) {
    const [drag, setDrag] = useState<DragState | null>(null);
    // The same state, readable from event handlers without waiting for a render.
    const dragRef = useRef<DragState | null>(null);
    // The drag that just ended, for the screen-reader announcement of where it ended.
    const lastDrag = useRef<DragState | null>(null);
    const update = useCallback((next: DragState | null) => {
        if (dragRef.current) lastDrag.current = dragRef.current;
        dragRef.current = next;
        setDrag(next);
    }, []);
    // The selection the current press made by long-pressing, to undo if it becomes a drag.
    const pressSelection = useRef<{ id: string; wasSelected: boolean } | null>(null);

    // Every new press starts clean, so a long-press from an earlier gesture is never undone.
    useEffect(() => {
        const clear = () => { pressSelection.current = null; };
        window.addEventListener("pointerdown", clear, true);
        return () => window.removeEventListener("pointerdown", clear, true);
    }, []);

    const sensors = useSensors(
        useSensor(MouseSensor, MOUSE_OPTIONS),
        useSensor(TouchSensor, TOUCH_OPTIONS),
        useSensor(KeyboardSensor, KEYBOARD_OPTIONS)
    );

    const handleLongPress = useCallback((id: string) => {
        const wasSelected = isSelected(id);
        pressSelection.current = { id, wasSelected };
        onSelect(id, !wasSelected);
    }, [isSelected, onSelect]);

    const undoPressSelection = useCallback((id: string) => {
        const press = pressSelection.current;
        if (press?.id !== id) return;
        pressSelection.current = null;
        onSelect(id, press.wasSelected);
    }, [onSelect]);

    const onDragStart = useCallback((event: DragStartEvent) => {
        const data = event.active.data.current;
        const ids = (data?.sortable?.items ?? []).map(String);
        update({ activeId: String(event.active.id), listId: String(data?.listId), ids, startIds: ids });
    }, [update]);

    const reorder = useCallback((overId: string, side: DropSide | undefined) => {
        const prev = dragRef.current;
        if (!prev) return;
        const ids = placeNear(prev.ids, prev.activeId, overId, side);
        if (ids !== prev.ids) update({ ...prev, ids });
    }, [update]);

    const onDragMove = useCallback((event: DragMoveEvent) => {
        if (Math.hypot(event.delta.x, event.delta.y) > MOVE_TOLERANCE_PX) {
            undoPressSelection(String(event.active.id));
        }
        // Pointer: re-decide on every move, as the pointer can cross from one
        // half of a card to the other without leaving it.
        const side = sideOf(event);
        if (side && sameList(event)) reorder(String(event.over!.id), side);
    }, [reorder, undoPressSelection]);

    const onDragOver = useCallback((event: DragOverEvent) => {
        // Keyboard: one step per new card, into its place.
        if (!sideOf(event) && sameList(event)) reorder(String(event.over!.id), undefined);
    }, [reorder]);

    const onDragEnd = useCallback((_event: DragEndEvent) => {
        const state = dragRef.current;
        update(null);
        if (state && !sameOrder(state.ids, state.startIds)) onDrop(state.ids, state.activeId);
    }, [onDrop, update]);

    const onDragCancel = useCallback(() => update(null), [update]);

    /** `list` in the order it has mid-drag, if it's the list being dragged in. */
    const orderFor = useCallback((listId: string, list: Note[]): Note[] => {
        if (!drag || drag.listId !== listId) return list;
        const byId = new Map(list.map((n) => [n.id, n]));
        const ordered = drag.ids.flatMap((id) => byId.get(id) ?? []);
        // A note that appeared mid-drag (a sync) goes at the end until the drop.
        const placed = new Set(drag.ids);
        return [...ordered, ...list.filter((n) => !placed.has(n.id))];
    }, [drag]);

    const accessibility = useMemo(() => {
        const title = (id: string | number) => {
            const note = getNote(String(id));
            return note?.title ? t("“{{title}}”", { title: note.title }) : t("untitled note");
        };
        const where = (id: string | number) => {
            const ids = (dragRef.current ?? lastDrag.current)?.ids ?? [];
            return t("position {{position}} of {{count}}", { position: ids.indexOf(String(id)) + 1, count: ids.length });
        };
        const announcements: Announcements = {
            onDragStart: ({ active }) => t("Picked up {{note}}, {{position}}.", { note: title(active.id), position: where(active.id) }),
            onDragOver: ({ active }) => t("Moved {{note}} to {{position}}.", { note: title(active.id), position: where(active.id) }),
            onDragEnd: ({ active }) => t("Dropped {{note}} at {{position}}.", { note: title(active.id), position: where(active.id) }),
            onDragCancel: ({ active }) => t("Moving {{note}} cancelled. It is back where it was.", { note: title(active.id) }),
        };
        const screenReaderInstructions: ScreenReaderInstructions = {
            draggable: t(
                "Press Enter to open the note. To move it, press Space, use the arrow keys, then press Space to drop it or Escape to cancel."
            ),
        };
        return { announcements, screenReaderInstructions };
    }, [getNote]);

    return {
        /** Props for <DndContext>. */
        contextProps: {
            sensors,
            collisionDetection: noteCollision,
            // Cards move under the pointer mid-drag; keep their rects current.
            measuring: { droppable: { strategy: MeasuringStrategy.Always } },
            accessibility,
            onDragStart,
            onDragMove,
            onDragOver,
            onDragEnd,
            onDragCancel,
        },
        activeId: drag?.activeId ?? null,
        isDraggingRef: dragRef,
        orderFor,
        handleLongPress,
    };
}
