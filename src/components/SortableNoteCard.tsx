// Copyright (c) 2026. Licensed under AGPLv3.
import React from "react";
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
 */
const SortableNoteCard: React.FC<SortableNoteCardProps> = ({ listId, disabled, ...props }) => {
  const { setNodeRef, attributes, listeners, isDragging } = useSortable({
    id: props.note.id,
    data: { listId },
    disabled,
  });
  return (
    <NoteCard
      {...props}
      sortable={disabled ? undefined : { setNodeRef, attributes, listeners, isPlaceholder: isDragging }}
    />
  );
};

export default SortableNoteCard;
