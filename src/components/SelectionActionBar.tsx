// Copyright (c) 2026. Licensed under AGPLv3.
import React from "react";
import { X, Pin, Archive, Trash2, Upload, Tag, RotateCcw, MoreVertical, Info } from "lucide-react";
import { t } from "@/i18n";
import { Button } from "@/components/ui/button";
import NoteLabels from "@/components/NoteLabels";
import { useBackToClose } from "@/hooks/use-back-to-close";
import { cn } from "@/lib/utils";

interface SelectionActionBarProps {
    selectedCount: number;
    onClearSelection: () => void;
    onPin: () => void;
    onArchive: () => void;
    onDelete: () => void;
    onRestore?: () => void;
    showRestore?: boolean;
    onUnarchive?: () => void;
    showUnarchive?: boolean;
    hideArchive?: boolean;
    hidePin?: boolean;
    onExport: () => void;
    onFileInfo?: () => void;
    availableTags: string[];
    tagStates: Record<string, boolean | "indeterminate">;
    onTagToggle: (tag: string) => void;
}

export const SelectionActionBar: React.FC<SelectionActionBarProps> = ({
    selectedCount,
    onClearSelection,
    onPin,
    onArchive,
    onDelete,
    onRestore,
    showRestore,
    onUnarchive,
    showUnarchive,
    hideArchive,
    hidePin,
    onExport,
    onFileInfo,
    availableTags,
    tagStates,
    onTagToggle,
}) => {
    const [isLabelsOpen, setIsLabelsOpen] = React.useState(false);
    const [isOverflowOpen, setIsOverflowOpen] = React.useState(false);
    const overflowRef = React.useRef<HTMLDivElement>(null);

    React.useEffect(() => {
        if (!isOverflowOpen) return;
        const handleClickOutside = (e: MouseEvent) => {
            if (overflowRef.current && !overflowRef.current.contains(e.target as Node)) {
                setIsOverflowOpen(false);
            }
        };
        document.addEventListener("mousedown", handleClickOutside);
        return () => document.removeEventListener("mousedown", handleClickOutside);
    }, [isOverflowOpen]);

    const isActive = selectedCount > 0;
    useBackToClose("selection-more", isActive && isOverflowOpen, () => setIsOverflowOpen(false), undefined, true);
    useBackToClose("selection-labels", isActive && isLabelsOpen, () => setIsLabelsOpen(false));

    // Stays drawn, with its last count, while it slides away.
    const [shownCount, setShownCount] = React.useState(0);
    if (isActive && shownCount !== selectedCount) setShownCount(selectedCount);
    if (!isActive && (isOverflowOpen || isLabelsOpen)) {
        setIsOverflowOpen(false);
        setIsLabelsOpen(false);
    }
    if (!isActive && shownCount === 0) return null;

    return (
        <div
            data-state={isActive ? "open" : "closed"}
            aria-hidden={!isActive || undefined}
            onAnimationEnd={(e) => {
                if (!isActive && e.target === e.currentTarget) setShownCount(0);
            }}
            className={cn(
                "overshoot-top fixed top-0 left-0 right-0 z-50 bg-background px-2 pb-2 pt-[calc(0.5rem+var(--safe-area-inset-top,env(safe-area-inset-top,0px)))] flex items-center justify-between transition-none",
                isActive
                    ? "animate-in slide-in-from-top duration-spring ease-spring"
                    : "pointer-events-none animate-out slide-out-to-top fill-mode-forwards duration-md3-short4 ease-md3-accelerate"
            )}
        >
            {/* h-14: as tall as the search bar it covers */}
            <div className="flex h-14 items-center gap-4">
                <Button variant="ghost" size="icon" onClick={onClearSelection} aria-label={t("Clear selection")}>
                    <X className="h-5 w-5 text-primary-foreground" />
                </Button>
                <span className="text-lg font-medium text-primary-foreground">
                    {t("{{count}} selected", { count: shownCount })}
                </span>
            </div>

            <div className="flex items-center gap-2">
                {showRestore && (
                    <Button
                        variant="ghost"
                        size="icon"
                        onClick={onRestore}
                        title={t("Restore")}
                        className="text-foreground hover:text-primary-foreground"
                    >
                        <RotateCcw className="h-5 w-5" />
                    </Button>
                )}
                {!hidePin && (
                    <Button
                        variant="ghost"
                        size="icon"
                        onClick={onPin}
                        title={t("Pin")}
                        className="text-foreground hover:text-primary-foreground"
                    >
                        <Pin className="h-5 w-5" />
                    </Button>
                )}
                {!hideArchive && (
                    <Button
                        variant="ghost"
                        size="icon"
                        onClick={onArchive}
                        title={t("Archive")}
                        className="hidden sm:inline-flex text-foreground hover:text-primary-foreground"
                    >
                        <Archive className="h-5 w-5" />
                    </Button>
                )}
                {showUnarchive && (
                    <Button
                        variant="ghost"
                        size="icon"
                        onClick={onUnarchive}
                        title={t("Unarchive")}
                        className="hidden sm:inline-flex text-foreground hover:text-primary-foreground"
                    >
                        <Archive className="h-5 w-5" />
                    </Button>
                )}
                <Button
                    variant="ghost"
                    size="icon"
                    onClick={onDelete}
                    title={t("Delete")}
                    className="text-foreground hover:text-primary-foreground"
                >
                    <Trash2 className="h-5 w-5" />
                </Button>

                <Button
                    variant="ghost"
                    size="icon"
                    title={t("Change labels")}
                    className="text-foreground hover:text-primary-foreground"
                    onClick={() => setIsLabelsOpen(true)}
                >
                    <Tag className="h-5 w-5" />
                </Button>

                <NoteLabels
                    isOpen={isLabelsOpen}
                    onClose={() => setIsLabelsOpen(false)}
                    availableTags={availableTags}
                    selectedTags={tagStates}
                    onTagToggle={onTagToggle}
                />

                <Button
                    variant="ghost"
                    size="icon"
                    onClick={onExport}
                    title={t("Export")}
                    className="hidden sm:inline-flex text-foreground hover:text-primary-foreground"
                >
                    <Upload className="h-5 w-5" />
                </Button>

                {onFileInfo && selectedCount === 1 && (
                    <Button
                        variant="ghost"
                        size="icon"
                        onClick={onFileInfo}
                        title={t("Note Info")}
                        className="hidden sm:inline-flex text-foreground hover:text-primary-foreground"
                    >
                        <Info className="h-5 w-5" />
                    </Button>
                )}

                {/* 3-dot overflow — mobile only */}
                <div className="relative sm:hidden" ref={overflowRef}>
                    <Button
                        variant="ghost"
                        size="icon"
                        onClick={() => setIsOverflowOpen((o) => !o)}
                        title={t("More options")}
                        className="text-foreground hover:text-primary-foreground"
                    >
                        <MoreVertical className="h-5 w-5" />
                    </Button>

                    {isOverflowOpen && (
                        <div className="absolute end-0 top-full mt-1 w-44 rounded-md border border-border bg-background shadow-elevation-2 z-50 py-1 animate-in fade-in zoom-in-95 slide-in-from-top-2 transition-none duration-spring-fast ease-spring-fast">
                            {!hideArchive && (
                                <button
                                    className="press-feedback flex w-full items-center gap-2 px-3 py-2 text-sm text-foreground hover:bg-muted"
                                    onClick={() => { onArchive(); setIsOverflowOpen(false); }}
                                >
                                    <Archive className="h-4 w-4" />{" "}{t("Archive")}
                                </button>
                            )}
                            {showUnarchive && (
                                <button
                                    className="press-feedback flex w-full items-center gap-2 px-3 py-2 text-sm text-foreground hover:bg-muted"
                                    onClick={() => { onUnarchive?.(); setIsOverflowOpen(false); }}
                                >
                                    <Archive className="h-4 w-4" />{" "}{t("Unarchive")}
                                </button>
                            )}
                            <button
                                className="press-feedback flex w-full items-center gap-2 px-3 py-2 text-sm text-foreground hover:bg-muted"
                                onClick={() => { onExport(); setIsOverflowOpen(false); }}
                            >
                                <Upload className="h-4 w-4" />{" "}{t("Export")}
                            </button>
                            {onFileInfo && selectedCount === 1 && (
                                <button
                                    className="press-feedback flex w-full items-center gap-2 px-3 py-2 text-sm text-foreground hover:bg-muted"
                                    onClick={() => { onFileInfo(); setIsOverflowOpen(false); }}
                                >
                                    <Info className="h-4 w-4" />{" "}{t("Note Info")}
                                </button>
                            )}
                        </div>
                    )}
                </div>
            </div>
        </div>
    );
};
