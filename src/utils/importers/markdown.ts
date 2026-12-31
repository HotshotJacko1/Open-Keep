// Copyright (c) 2026. Licensed under AGPLv3.
import { Importer, ImportInput, ImportInputFile, ImportNote } from "../../types/import";
import { isChecklist } from "../markdown";
import { parseNoteMarkdown } from "../note-markdown-format";
import { normalizeNoteColor } from "../../lib/note-colors";
import { sanitizeNoteHtml } from "../../lib/note-html-sanitizer";

export class MarkdownImporter implements Importer {
  name = "Markdown";

  detect(input: ImportInput): boolean {
    return input.files.some(f => this.handles(f));
  }

  handles(file: ImportInputFile): boolean {
    // "._note.md" is the AppleDouble metadata macOS adds to a zip it makes
    // (under __MACOSX/), not a note (C3-37).
    const name = file.name.split('/').pop() ?? file.name;
    return name.toLowerCase().endsWith(".md") && !name.startsWith("._");
  }

  async parse(input: ImportInput): Promise<ImportNote[]> {
    const notes: ImportNote[] = [];

    for (const file of input.files) {
      if (!this.handles(file)) continue;

      const fallbackTitle = file.name.replace(/\.md$/i, "");
      const parsed = parseNoteMarkdown(file.content, fallbackTitle);

      let content = parsed.content;

      // The rest of the app derives list-ness from the content itself
      // (NoteCard calls isChecklist), so content wins. Frontmatter type is
      // only consulted for an empty body, where an empty list note would
      // otherwise come back as a text note.
      const type = content.trim().length === 0
        ? (parsed.type ?? 'text')
        : (isChecklist(content) ? 'list' : 'text');

      // Text notes are stored as HTML, so Markdown is converted. A body that is
      // already HTML (text notes exported before 6.9.0) is kept. Both are
      // sanitised before they are stored, as the MCP bridge does: an imported
      // file is untrusted (C3-31).
      if (type === 'text' && content.trim().length > 0) {
        const { markdownToNoteHtml, startsWithHtmlBlock } = await import("../note-html-markdown");
        content = sanitizeNoteHtml(startsWithHtmlBlock(content) ? content : markdownToNoteHtml(content));
      }

      const now = Date.now();

      notes.push({
        title: parsed.title || "Untitled",
        content,
        type,
        tags: parsed.tags ?? [],
        isPinned: parsed.isPinned ?? false,
        isArchived: parsed.isArchived ?? false,
        createdAt: parsed.createdAt ?? now,
        updatedAt: parsed.updatedAt ?? now,
        color: normalizeNoteColor(parsed.color),
      });
    }

    return notes;
  }
}
