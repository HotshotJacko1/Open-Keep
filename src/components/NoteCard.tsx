// Copyright (c) 2026. Licensed under AGPLv3.
import React from "react";
import { t } from "@/i18n";
import { Note } from "@/types/note";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Pin, Archive, Trash2, Square, Check, RotateCcw, Bell, ChevronDown, ChevronRight } from "lucide-react";
import { formatReminderLabel } from "@/utils/reminder";
import { useFlipNextChange } from "@/hooks/use-flip-layout";
import { cn } from "@/lib/utils";
import { isChecklist, parseChecklist, groupChecklistForDisplay, ChecklistDisplayRow } from "@/utils/markdown";
import { getNoteTintVars, isNoteTinted } from "@/lib/note-colors";
import { getTextDirection } from "@/utils/text-direction";

import useLongPress from "@/hooks/use-long-press";
import { useSkipOffscreen } from "@/hooks/use-skip-offscreen";
import { isSameNote } from "@/lib/note-equality";
import type { DraggableAttributes, DraggableSyntheticListeners } from "@dnd-kit/core";
import { useState, useEffect, useRef } from "react";
import { isCompletedCollapsed, setCompletedCollapsed } from "@/lib/collapsed-completed";
import { getImageSrc } from "@/lib/image-storage";
import { sanitizeNoteHtml } from "@/lib/note-html-sanitizer";
import { htmlToPlainText } from "@/utils/note-markdown-format";

export interface NoteCardProps {
  note: Note;
  onEdit: (note: Note) => void;
  onPinToggle: (id: string) => void;
  onArchiveToggle: (id: string) => void;
  onDelete: (id: string) => void;
  onToggleListItem?: (noteId: string, itemId: string) => void; // Remapped to index-based toggle in parent
  onRestore?: (id: string) => void;
  isSelected?: boolean;
  isSelectionMode?: boolean;
  onSelect: (id: string, selected: boolean) => void;
  isExiting?: boolean;
  /** Long-press handler; defaults to toggling selection. Index uses it to undo the selection if the press turns into a drag. */
  onLongPress?: (id: string) => void;
  /** Set when the card can be dragged into a custom order (docs/plans/custom-note-order.md). */
  sortable?: {
    setNodeRef: (element: HTMLElement | null) => void;
    attributes: DraggableAttributes;
    listeners: DraggableSyntheticListeners;
    /** This card is being dragged: show an empty slot where it will land. */
    isPlaceholder: boolean;
  };
  /** The lifted copy that follows the pointer while dragging. */
  isOverlay?: boolean;
}

type Handler = (event: never) => void;

/** Calls both handlers for every event name either one has, a's first. */
const composeHandlers = (
  a: Record<string, Handler | undefined>,
  b: Record<string, Handler | undefined> | undefined
): Record<string, Handler> => {
  const result: Record<string, Handler> = {};
  for (const key of new Set([...Object.keys(a), ...Object.keys(b ?? {})])) {
    const first = a[key];
    const second = b?.[key];
    result[key] = ((event: never) => {
      first?.(event);
      second?.(event);
    }) as Handler;
  }
  return result;
};

const NoteCard: React.FC<NoteCardProps> = ({
  note,
  onEdit,
  onPinToggle,
  onArchiveToggle,
  onDelete,
  onRestore,
  onToggleListItem,
  isSelected,
  isSelectionMode,
  onSelect,
  isExiting,
  onLongPress,
  sortable,
  isOverlay,
}) => {
  const handleCardClick = () => {
    if (isSelectionMode) {
      onSelect(note.id, !isSelected);
    } else {
      onEdit(note);
    }
  };

  const handleLongPress = () => {
    if (onLongPress) {
      onLongPress(note.id);
      return;
    }
    // Allow selection even if the note is deleted
    onSelect(note.id, !isSelected);
  };

  const longPressProps = useLongPress(handleLongPress, handleCardClick, {
    shouldPreventDefault: true,
    delay: 500,
  });

  const handleSelectionClick = (e: React.MouseEvent) => {
    e.stopPropagation();
    onSelect(note.id, !isSelected);
  };

  // Determine view mode based on content
  const isList = isChecklist(note.content);
  // Parse and split content for display
  const parsedItems = isList ? parseChecklist(note.content).items : null;
  // Same grouping as the editor: ticked items at the bottom in stored order,
  // with a greyed parent above sub-items whose parent is in the other section.
  const display: ReturnType<typeof groupChecklistForDisplay> = parsedItems
    ? groupChecklistForDisplay(parsedItems)
    : { unchecked: [], checked: [] };
  const checkedItemCount = display.checked.filter(row => row.kind === 'item').length;

  // Limit total visible items to 8
  const maxItems = 8;
  const visibleUnchecked = display.unchecked.slice(0, maxItems);
  const remainingSlots = Math.max(0, maxItems - visibleUnchecked.length);
  const visibleChecked = display.checked.slice(0, remainingSlots);

  const [showCompleted, setShowCompleted] = useState(() => !isCompletedCollapsed(note.id));

  const [bannerSrc, setBannerSrc] = useState<string | null>(null);

  useEffect(() => {
    if (note.images && note.images.length > 0) {
      getImageSrc(note.images[0]).then(setBannerSrc).catch(() => setBannerSrc(null));
    } else {
      // eslint-disable-next-line react-hooks/set-state-in-effect -- clears the banner when the note has no images; the other branch sets it async
      setBannerSrc(null);
    }
  }, [note.images]);

  // The header and content only, not the whole card: skipping clips to its
  // box, and the selection tick sits across the card's corner.
  const bodyRef = useRef<HTMLDivElement>(null);

  // A ticked item glides to its new place, as in the editor.
  const checklistRef = useRef<HTMLDivElement>(null);
  const captureChecklist = useFlipNextChange(checklistRef);
  useSkipOffscreen(bodyRef, !isOverlay, [note, showCompleted, bannerSrc]);

  // The card is a button (open, or move with the keyboard); name it by its
  // title, or the start of its text when it has none.
  const accessibleName = note.title.trim()
    ? note.title
    : ((parsedItems ? parsedItems.map((item) => item.content).join(", ") : htmlToPlainText(note.content))
        .replace(/\s+/g, " ").trim().slice(0, 80) || t("Empty note"));

  // A note without a title starts at the top of its card, as in Google Keep.
  // Only the pin (wide screens) needs the title's row: a pinned note keeps it,
  // otherwise the pin lies over the corner while the mouse is on the card.
  const hasTitle = note.title.trim() !== "";
  const isPinRowShown = !hasTitle && !note.isDeleted && note.isPinned;
  const isPinOverlaid = !hasTitle && !note.isDeleted && !note.isPinned;
  const pinButton = !note.isDeleted && (
    <div className={cn(
      "hidden md:flex flex-shrink-0 transition-opacity duration-md3-short4",
      note.isPinned ? "opacity-100" : "opacity-0 group-hover:opacity-100",
      // Not on touch screens: see-through but tappable, it would catch taps on the text.
      isPinOverlaid && "absolute top-2 end-2 z-10 rounded-full [@media(hover:none)]:hidden",
      isPinOverlaid && (isNoteTinted(note.color) ? "note-swatch" : "bg-card"),
      isSelectionMode && "opacity-0 pointer-events-none"
    )}>
      <Button
        variant="ghost"
        size="icon"
        onClick={(e) => {
          e.stopPropagation();
          onPinToggle(note.id);
        }}
        className={cn(note.isPinned ? "text-highlight" : "text-muted-foreground")}
        title={note.isPinned ? t("Unpin") : t("Pin")}
      >
        <Pin className={cn(note.isPinned && "fill-highlight")} />
      </Button>
    </div>
  );

  // Mouse and touch go to both the long-press (select) and dnd-kit (drag);
  // Index decides which one the gesture was. Enter opens the note; Space is
  // dnd-kit's key to pick it up.
  const interactionProps = isOverlay
    ? {}
    : composeHandlers(
        {
          ...longPressProps,
          onKeyDown: (e: React.KeyboardEvent) => {
            if (e.key === "Enter" && e.target === e.currentTarget && !e.defaultPrevented) {
              e.preventDefault();
              handleCardClick();
            }
          },
        } as Record<string, Handler>,
        sortable?.listeners as Record<string, Handler> | undefined
      );

  return (
    <Card
      ref={sortable?.setNodeRef}
      // The overlay is a copy: it mustn't be found as the note's card by the
      // layout animation or the editor's open/close transform.
      data-flip-id={isOverlay ? undefined : note.id}
      data-note-id={isOverlay ? undefined : note.id}
      style={getNoteTintVars(note.color) as React.CSSProperties | undefined}
      className={cn(
        isNoteTinted(note.color) && "note-tinted",
        "note-card press-feedback rounded-card group block w-full max-w-full relative hover:shadow-elevation-1 transition-shadow duration-md3-short4 bg-card dark:bg-card text-secondary-foreground cursor-pointer border border-outline-variant shadow-none select-none",
        "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
        isSelected && "border-secondary-foreground ring-1 ring-secondary-foreground shadow-elevation-1 bg-card",
        note.isDeleted && "opacity-75",
        isExiting && "animate-note-exit",
        // The slot the dragged note will land in: its outline, nothing inside.
        sortable?.isPlaceholder && "border-dashed border-outline bg-transparent dark:bg-transparent ring-0 shadow-none [&>*]:invisible",
        isOverlay && "shadow-elevation-3 cursor-grabbing"
      )}
      aria-label={isOverlay ? undefined : accessibleName}
      {...(isOverlay
        ? { "aria-hidden": true }
        : sortable
          ? sortable.attributes
          : { role: "button", tabIndex: 0 })}
      {...interactionProps}
    >
      {/* Selection Checkbox. display: none until it's needed, not just see-through:
          laying out a hidden one per card was half the cost of opening a note. Don't
          use content-visibility for it: inside the columns that locks Chrome up.
          Only on hover where there's a pointer: if hovering reveals something, iPhones
          spend the first tap on the hover, and opening a note took two. */}
      <div
        className={cn(
          "absolute top-0 start-0 z-20 hidden [@media(hover:hover)]:group-hover:block animate-in fade-in duration-md3-short4",
          (isSelected || isSelectionMode) && "block"
        )}
        onClick={handleSelectionClick}
        onMouseDown={(e) => e.stopPropagation()}
        onMouseUp={(e) => e.stopPropagation()}
        onTouchStart={(e) => e.stopPropagation()}
        onTouchEnd={(e) => e.stopPropagation()}
      >
        <div className={cn(
          "w-6 h-6 rounded-full border-2 border-secondary dark:border-secondary bg-transparent flex items-center justify-center hover:bg-secondary-foreground -translate-x-1/4 rtl:translate-x-1/4 -translate-y-1/4",
          isSelected && "bg-secondary-foreground dark:bg-secondary-foreground border-secondary dark:border-secondary text-secondary-foreground"
        )}>
          {isSelected && <Check className="h-4 w-4 text-secondary dark:text-secondary" />}
          {!isSelected && <Check className="h-4 w-4 text-transparent hover:text-secondary" />}
        </div>
      </div>

      <div ref={bodyRef}>
      {isPinOverlaid && pinButton}
      {(hasTitle || bannerSrc || isPinRowShown) && (
      <CardHeader className={cn(
        "pb-2 flex flex-row items-start justify-between p-4 gap-2 min-w-0 w-full max-w-full",
        !hasTitle && !bannerSrc && "hidden md:flex"
      )}>
        <div className="flex flex-col w-full gap-2 min-w-0">
          {bannerSrc && (
            <div className="w-full h-40 overflow-hidden rounded-lg mb-2">
              <img
                src={bannerSrc}
                alt=""
                className="w-full h-full object-cover"
                draggable={false}
              />
            </div>
          )}
          {(hasTitle || isPinRowShown) && (
          <div className={cn("flex flex-row items-start justify-between gap-2 min-w-0 w-full max-w-full", !hasTitle && "hidden md:flex")}>
            <CardTitle className="auto-dir text-base sm:text-lg font-semibold break-words flex-1 leading-snug min-w-0 max-w-full overflow-hidden [overflow-wrap:anywhere]">{note.title}</CardTitle>
            {!isPinOverlaid && pinButton}
          </div>
          )}
        </div>
      </CardHeader>
      )}
      <CardContent className={cn("px-4 pb-4 pt-0", !hasTitle && !bannerSrc && (isPinRowShown ? "pt-4 md:pt-0" : "pt-4"))}>
        {isList && parsedItems ? (() => {
          const renderItem = (row: ChecklistDisplayRow) => {
            const item = row.item;
            if (row.kind === 'parent') {
              return (
                <li key={`parent-${item.id}`} data-flip-id={`parent-${item.id}`} dir={getTextDirection(item.content)} className="flex items-start touch:min-h-8 gap-2 text-sm text-foreground w-full overflow-hidden opacity-50" aria-hidden="true">
                  <div className="h-6 w-6 shrink-0" />
                  <span className={cn(item.checked && "line-through", "flex-1 min-w-0 break-words overflow-hidden [overflow-wrap:anywhere] leading-tight mt-0.5 touch:mt-[7px]")}>
                    {item.content}
                  </span>
                </li>
              );
            }
            const indentLevel = row.indented ? Math.max(1, Math.floor((item.indentation?.length ?? 0) / 2)) : 0;
            // A right-to-left item is mirrored: checkbox on the right, indented from the right.
            return (
              <li key={item.id} data-flip-id={item.id} dir={getTextDirection(item.content)} className="flex min-h-6 touch:min-h-8 items-start gap-2 text-sm text-foreground w-full overflow-hidden" style={{ paddingInlineStart: `${indentLevel * 1}rem` }}>
                <Button
                  variant="ghost"
                  size="icon"
                  // Visually the same 24px box, but the tap area stretches over the
                  // full row height, so neighbouring rows' tap areas meet exactly
                  // without overlapping: 32x24 with a mouse, 36x32 on touch
                  // screens (where the row is 32px tall). Not the usual 48px: that
                  // took up the card's whole edge, so tapping there to open the
                  // note ticked an item. The negative side margins keep the text
                  // where it was.
                  // before:hidden drops the icon button's generic 48px halo,
                  // which would spill onto neighbouring rows.
                  className="-ms-1 -me-1 h-auto w-8 self-stretch shrink-0 items-start rounded-md p-0 hover:bg-transparent before:hidden touch:-mx-1.5 touch:w-9 [&_svg]:size-4"
                  onClick={(e) => {
                    e.stopPropagation();
                    captureChecklist();
                    onToggleListItem?.(note.id, item.id);
                  }}
                  disabled={isSelectionMode}
                >
                  {/* One line of the item's text high (the zero-width space gives it that
                      line, at any font size), so the box lines up with the first line. */}
                  <span className="mt-0.5 flex items-center text-sm leading-tight before:content-['\200b'] touch:mt-[7px]">
                    {item.checked ? (
                      <Check className="h-4 w-4 text-success" />
                    ) : (
                      <Square className="h-4 w-4 text-muted-foreground" />
                    )}
                  </span>
                </Button>
                <span className={cn(item.checked && "line-through opacity-70", "flex-1 min-w-0 break-words overflow-hidden [overflow-wrap:anywhere] leading-tight mt-0.5 touch:mt-[7px]")}>
                  {item.content}
                </span>
              </li>
            );
          };

          return (
            <div ref={checklistRef} className="w-full overflow-hidden">
              {/* The lists themselves must not clip: a ticked item travels from one to the other. */}
              {visibleUnchecked.length > 0 && (
                <ul className="flex w-full flex-col">
                  {visibleUnchecked.map(renderItem)}
                </ul>
              )}

              {/* Completed items divider & section */}
              {checkedItemCount > 0 && (
                <>
                  <button
                    data-flip-id="completed-header"
                    className="press-feedback flex items-center gap-2 w-full py-1.5 mt-1 text-xs text-muted-foreground hover:text-secondary-foreground transition-colors duration-md3-short3"
                    onClick={(e) => {
                      e.stopPropagation();
                      setShowCompleted(!showCompleted);
                      setCompletedCollapsed(note.id, showCompleted);
                    }}
                  >
                    {showCompleted ? (
                      <ChevronDown className="h-3.5 w-3.5 shrink-0" />
                    ) : (
                      <ChevronRight className="h-3.5 w-3.5 shrink-0 rtl:-scale-x-100" />
                    )}
                    <span>{t("{{count}} completed items", { count: checkedItemCount })}</span>
                  </button>
                  {showCompleted && (
                    <ul className="flex w-full flex-col">
                      {visibleChecked.map(renderItem)}
                    </ul>
                  )}
                </>
              )}
            </div>
          );
        })() : (
          <div
            className="auto-dir keep-blank-lines text-sm text-secondary-foreground max-h-[300px] overflow-hidden text-ellipsis prose prose-sm max-w-none min-w-0 w-full dark:prose-invert prose-p:my-0 prose-headings:my-1 [overflow-wrap:anywhere] [word-break:break-word] [&_*]:[overflow-wrap:anywhere] [&_*]:[word-break:break-word] pointer-events-none [&_a]:no-underline [&_a]:text-inherit [&_a]:cursor-default"
            dangerouslySetInnerHTML={{ __html: sanitizeNoteHtml(note.content) }}
          />
        )}
        {note.tags.length > 0 && (
          <div className="mt-2 flex flex-wrap gap-1 w-full max-w-full overflow-hidden">
            {note.tags.map((tag) => (
              <span
                key={tag}
                dir="auto"
                className="px-2 py-1 text-xs rounded-full bg-background text-secondary-foreground border border-foreground/10 max-w-full whitespace-normal break-words [overflow-wrap:anywhere]"
              >
                {tag}
              </span>
            ))}
          </div>
        )}
        {note.reminder && (
          <div className={cn(
            "mt-2 inline-flex items-center gap-1 text-xs rounded-full px-2 py-0.5",
            // eslint-disable-next-line react-hooks/purity -- overdue styling is evaluated at render time by design
            note.reminder > Date.now()
              ? "bg-warning-container text-warning-container-foreground"
              : "bg-muted text-muted-foreground line-through"
          )}>
            <Bell className="h-3 w-3" />
            {formatReminderLabel(note.reminder)}
          </div>
        )}

        {/* Action buttons row — visible on hover (desktop only) */}
        <div className={cn(
          "hidden md:flex items-center justify-end gap-1 mt-2 -mb-1 opacity-0 group-hover:opacity-100 transition-opacity duration-md3-short4",
          isSelectionMode && "opacity-0 pointer-events-none"
        )}>
          {note.isDeleted ? (
            <>
              <Button
                variant="ghost"
                size="icon"
                onClick={(e) => {
                  e.stopPropagation();
                  onRestore?.(note.id);
                }}
                title={t("Restore")}
              >
                <RotateCcw className="h-4 w-4 text-muted-foreground" />
              </Button>
              <Button
                variant="ghost"
                size="icon"
                onClick={(e) => {
                  e.stopPropagation();
                  onDelete(note.id);
                }}
                title={t("Delete Forever")}
              >
                <Trash2 className="h-4 w-4 text-destructive" />
              </Button>
            </>
          ) : (
            <>
              <Button
                variant="ghost"
                size="icon"
                onClick={(e) => {
                  e.stopPropagation();
                  onArchiveToggle(note.id);
                }}
                title={note.isArchived ? t("Unarchive") : t("Archive")}
              >
                <Archive className="h-4 w-4 text-muted-foreground" />
              </Button>
              <Button
                variant="ghost"
                size="icon"
                onClick={(e) => {
                  e.stopPropagation();
                  onDelete(note.id);
                }}
                title={t("Delete")}
              >
                <Trash2 className="h-4 w-4 text-destructive" />
              </Button>
            </>
          )}
        </div>
      </CardContent>
      </div>
    </Card>
  );
};

/**
 * Index re-renders every card whenever anything changes, and drawing one means
 * parsing and sanitising its note. With hundreds of notes that froze phones for
 * seconds on every save, so a card whose props are the same isn't drawn again.
 */
const sameProps = (prev: NoteCardProps, next: NoteCardProps): boolean => {
  // A reminder's label ("Today", overdue) also depends on the time.
  if (next.note.reminder) return false;
  const keys = new Set([...Object.keys(prev), ...Object.keys(next)]) as Set<keyof NoteCardProps>;
  for (const key of keys) {
    if (key === "note" ? !isSameNote(prev.note, next.note) : !Object.is(prev[key], next[key])) return false;
  }
  return true;
};

export default React.memo(NoteCard, sameProps);
