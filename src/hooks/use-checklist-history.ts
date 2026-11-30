// Copyright (c) 2026. Licensed under AGPLv3.
import { useEffect, useState, useSyncExternalStore, type MutableRefObject } from "react";
import { ChecklistHistory } from "@/lib/checklist-history";
import type { ChecklistItem } from "@/utils/markdown";

/**
 * Undo and redo for the items given to a ChecklistEditor. Call `history.reset`
 * whenever different items are loaded (a note opens, text becomes a list).
 *
 * Recording happens after commit, from the items themselves, because
 * ChecklistEditor updates the leading lines either before or inside the same
 * state update.
 */
export const useChecklistHistory = (
  items: ChecklistItem[],
  leadingLinesRef: MutableRefObject<string[]>,
  onItemsChange: (next: ChecklistItem[]) => void
) => {
  const [history] = useState(() => {
    const created = new ChecklistHistory();
    created.reset({ items, leading: [] });
    return created;
  });
  const { canUndo, canRedo } = useSyncExternalStore(history.subscribe, history.getAvailability);

  useEffect(() => {
    history.record({ items, leading: leadingLinesRef.current });
  }, [history, items, leadingLinesRef]);

  const step = (direction: "undo" | "redo") => {
    const snapshot = history[direction]();
    if (!snapshot) return;
    leadingLinesRef.current = snapshot.leading;
    onItemsChange(snapshot.items);
  };

  return {
    history,
    canUndo,
    canRedo,
    undo: () => step("undo"),
    redo: () => step("redo"),
  };
};
