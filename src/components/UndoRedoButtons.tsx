// Copyright (c) 2026. Licensed under AGPLv3.
import React from "react";
import { Redo2, Undo2 } from "lucide-react";
import { useEditorState, type Editor } from "@tiptap/react";
import { t } from "@/i18n";
import { Button } from "@/components/ui/button";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";

interface UndoRedoButtonsProps {
  /** The note's text editor, used unless a list is showing. */
  editor: Editor | null;
  isListMode: boolean;
  /** From useChecklistHistory. */
  list: { canUndo: boolean; canRedo: boolean; undo: () => void; redo: () => void };
}

/** Undo and redo for the body of a note, whether it's text or a list. */
const UndoRedoButtons: React.FC<UndoRedoButtonsProps> = ({ editor, isListMode, list }) => {
  const text = useEditorState({
    editor,
    selector: ({ editor }) => ({
      canUndo: !!editor && !editor.isDestroyed && editor.can().undo(),
      canRedo: !!editor && !editor.isDestroyed && editor.can().redo(),
    }),
  });
  const available = isListMode ? list : text;

  const run = (action: "undo" | "redo") => {
    if (isListMode) list[action]();
    else if (editor && !editor.isDestroyed) editor.commands[action]();
  };

  const button = (action: "undo" | "redo", label: string, icon: React.ReactNode, enabled: boolean) => (
    <Tooltip>
      <TooltipTrigger asChild>
        <Button
          type="button"
          variant="ghost"
          size="icon"
          className="text-secondary"
          disabled={!enabled}
          // Keep the focus where it is, so a phone's keyboard doesn't close.
          onMouseDown={(e) => e.preventDefault()}
          onClick={() => run(action)}
        >
          {icon}
          <span className="sr-only">{label}</span>
        </Button>
      </TooltipTrigger>
      <TooltipContent><p>{label}</p></TooltipContent>
    </Tooltip>
  );

  return (
    <>
      {/* The arrows point along the line, so they turn round in right-to-left. */}
      {button("undo", t("Undo"), <Undo2 className="h-5 w-5 rtl:-scale-x-100" />, !!available?.canUndo)}
      {button("redo", t("Redo"), <Redo2 className="h-5 w-5 rtl:-scale-x-100" />, !!available?.canRedo)}
    </>
  );
};

export default UndoRedoButtons;
