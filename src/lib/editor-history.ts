// Copyright (c) 2026. Licensed under AGPLv3.
import type { Editor } from "@tiptap/react";

/**
 * Forgets everything the editor could undo or redo.
 *
 * One TipTap editor is reused for every note, and setContent is itself an
 * undoable step. So this must run after every load: otherwise Undo in a
 * just-opened note swaps in the previous note's text, and autosave then stores
 * it over the open note.
 *
 * ProseMirror has no "clear history" call. Dropping every plugin and putting
 * them back re-creates their state, including the history plugin's.
 */
export const clearEditorHistory = (editor: Editor): void => {
  const { state } = editor;
  editor.view.updateState(
    state.reconfigure({ plugins: [] }).reconfigure({ plugins: state.plugins })
  );
  // updateState tells nobody. An empty transaction lets useEditorState
  // subscribers (the undo and redo buttons) see the new state.
  editor.view.dispatch(editor.state.tr.setMeta("addToHistory", false).setMeta("preventUpdate", true));
};

/** Puts a note's body into the editor: no update event, and nothing to undo. */
export const loadEditorContent = (editor: Editor, html: string): void => {
  editor.commands.setContent(html, { emitUpdate: false });
  clearEditorHistory(editor);
};
