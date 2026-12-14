// Copyright (c) 2026. Licensed under AGPLv3.
import React, { useMemo, useRef } from "react";
import { useSortable } from "@dnd-kit/sortable";
import NoteCard, { type NoteCardProps } from "@/components/NoteCard";

interface SortableNoteCardProps extends Omit<NoteCardProps, "sortable" | "isOverlay"> {
  /** Which list the card is in (Pinned, Others, the whole grid); drops stay within it. */
  listId: string;
  /** No dragging here (search results, Archive, Bin). */
  disabled: boolean;
}

/**
 * A note card that can be dragged into a custom order (docs/plans/custom-note-order.md).
 * Must be inside a SortableContext; see useNoteReorder for what dragging does.
 *
 * Index re-renders on every save, and its handlers are new functions each time
 * because they read the current notes. So NoteCard, which is memoised, gets
 * handlers that never change and call Index's latest ones.
 */
const SortableNoteCard: React.FC<SortableNoteCardProps> = ({ listId, disabled, ...props }) => {
  const { setNodeRef, attributes, listeners, isDragging } = useSortable({
    id: props.note.id,
    data: { listId },
    disabled,
  });

  const latest = useRef(props);
  // eslint-disable-next-line react-hooks/refs -- latest-value ref: the stable handlers below must reach the current ones
  latest.current = props;
  const handlers = useMemo(
    () => ({
      onEdit: () => latest.current.onEdit(latest.current.note),
      onPinToggle: (id: string) => latest.current.onPinToggle(id),
      onArchiveToggle: (id: string) => latest.current.onArchiveToggle(id),
      onDelete: (id: string) => latest.current.onDelete(id),
      onRestore: (id: string) => latest.current.onRestore?.(id),
      onToggleListItem: (noteId: string, itemId: string) => latest.current.onToggleListItem?.(noteId, itemId),
      onSelect: (id: string, selected: boolean) => latest.current.onSelect(id, selected),
      onLongPress: (id: string) => latest.current.onLongPress?.(id),
    }),
    []
  );
  const sortable = useMemo(
    () => (disabled ? undefined : { setNodeRef, attributes, listeners, isPlaceholder: isDragging }),
    [disabled, setNodeRef, attributes, listeners, isDragging]
  );

  return (
    <NoteCard
      {...props}
      {...handlers}
      onLongPress={props.onLongPress ? handlers.onLongPress : undefined}
      sortable={sortable}
    />
  );
};

export default SortableNoteCard;
