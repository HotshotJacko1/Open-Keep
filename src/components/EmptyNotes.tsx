// Copyright (c) 2026. Licensed under AGPLv3.
import { Archive, Lightbulb, Search, StickyNote, Tag } from "lucide-react";
import { t } from "@/i18n";
import { usesIosBranding } from "@/lib/ios-branding";

export type EmptyNotesView = "notes" | "archive" | "search" | "label";

/** Shown in place of the notes when a view has none. Only once they've loaded: a failed read is not an empty app. */
const EmptyNotes = ({ view }: { view: EmptyNotesView }) => {
  const [Icon, title, text] = {
    notes: [usesIosBranding() ? StickyNote : Lightbulb, t("No notes yet"), t("Tap + to write your first one.")] as const,
    archive: [Archive, t("Nothing archived"), t("Notes you archive are kept here.")] as const,
    search: [Search, t("No matching notes"), t("Try a different word.")] as const,
    label: [Tag, t("No notes with this label"), null] as const,
  }[view];

  return (
    <div role="status" className="flex flex-col items-center px-6 pt-[14vh] text-center">
      <span aria-hidden="true" className="mb-4 flex h-20 w-20 items-center justify-center rounded-dialog bg-brand-container text-brand-container-foreground">
        <Icon className="h-8 w-8" />
      </span>
      <p className="text-title-lg text-foreground">{title}</p>
      {text && <p className="mt-1 text-body-md text-muted-foreground">{text}</p>}
    </div>
  );
};

export default EmptyNotes;
