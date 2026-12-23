// Copyright (c) 2026. Licensed under AGPLv3.
import React from "react";
import { currentLanguage, dateLocale, formatNumber, listOf, t } from "@/i18n";
import { Note } from "@/types/note";
import {
    Dialog,
    DialogContent,
    DialogHeader,
    DialogTitle,
} from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { ArrowLeft, Calendar, Clock, Tag, Type, Image, Hash, Fingerprint, Palette } from "lucide-react";
import { getNoteColor, isNoteTinted } from "@/lib/note-colors";
import { useBackToClose } from "@/hooks/use-back-to-close";

interface FileInfoProps {
    isOpen: boolean;
    onClose: () => void;
    note: Note;
}

function formatDateTime(timestamp: number): string {
    // English keeps the form it always had (the browser's own locale, 12-hour
    // clock); the other languages use their own.
    const english = currentLanguage() === "en";
    return new Intl.DateTimeFormat(english ? undefined : dateLocale(), {
        year: "numeric",
        month: "long",
        day: "numeric",
        hour: "2-digit",
        minute: "2-digit",
        second: "2-digit",
        ...(english ? { hour12: true } : {}),
    }).format(new Date(timestamp));
}

function getWordCount(content: string): number {
    // Strip HTML tags and count words
    const text = content.replace(/<[^>]+>/g, " ").trim();
    if (!text) return 0;
    return text.split(/\s+/).filter(Boolean).length;
}

function getCharCount(content: string): number {
    return content.replace(/<[^>]+>/g, "").length;
}

const InfoRow: React.FC<{
    icon: React.ReactNode;
    label: string;
    value: string | number;
}> = ({ icon, label, value }) => (
    <div className="flex items-start gap-3 py-3 border-b border-border last:border-0">
        <div className="text-text-primary dark:text-text-primary mt-0.5 shrink-0">{icon}</div>
        <div className="flex-1 min-w-0">
            <p className="text-xs font-medium text-text-primary dark:text-text-primary uppercase tracking-wide mb-0.5">
                {label}
            </p>
            <p className="text-sm text-text-primary dark:text-text-primary break-words">{value}</p>
        </div>
    </div>
);

const NoteDetails: React.FC<{ note: Note }> = ({ note }) => {
    const wordCount = getWordCount(note.content);
    const charCount = getCharCount(note.content);
    const noteType = note.type === "list" ? t("Checklist") : t("Text");
    const imageCount = note.images?.length ?? 0;
    const tagList = note.tags.length > 0 ? listOf(note.tags) : t("None");
    // getNoteColor falls back to the default swatch, so an id retired in a
    // later release reads as "Default" rather than showing a raw string.
    const colorLabel = isNoteTinted(note.color) ? t(getNoteColor(note.color).label) : t("Default");

    return (
        <div className="mt-2">
            <InfoRow
                icon={<Calendar className="h-4 w-4" />}
                label={t("Created")}
                value={formatDateTime(note.createdAt)}
            />
            <InfoRow
                icon={<Clock className="h-4 w-4" />}
                label={t("Last Modified")}
                value={formatDateTime(note.updatedAt)}
            />
            <InfoRow
                icon={<Type className="h-4 w-4" />}
                label={t("Type")}
                value={noteType}
            />
            <InfoRow
                icon={<Tag className="h-4 w-4" />}
                label={t("Labels")}
                value={tagList}
            />
            <InfoRow
                icon={<Palette className="h-4 w-4" />}
                label={t("Colour")}
                value={colorLabel}
            />
            <InfoRow
                icon={<Hash className="h-4 w-4" />}
                label={t("Words / Characters")}
                value={`${t("{{count}} words", { count: wordCount })} · ${t("{{count}} characters", { count: charCount })}`}
            />
            {imageCount > 0 && (
                <InfoRow
                    icon={<Image className="h-4 w-4" />}
                    label={t("Images")}
                    value={formatNumber(imageCount)}
                />
            )}
            <InfoRow
                icon={<Fingerprint className="h-4 w-4" />}
                label={t("Note ID")}
                value={note.id}
            />
        </div>
    );
};

/**
 * Keep this rendered while closed: taking it off the page with `isOpen` would
 * skip its closing animation. The details are only worked out while it's shown.
 */
const FileInfo: React.FC<FileInfoProps> = ({ isOpen, onClose, note }) => {
    useBackToClose("file-info", isOpen, onClose);

    return (
        <Dialog open={isOpen} onOpenChange={(open) => !open && onClose()}>
            <DialogContent className="w-[calc(100%-2rem)] sm:max-w-sm rounded-dialog">
                <DialogHeader className="flex flex-row items-center gap-2 space-y-0 text-start">
                    <Button variant="ghost" size="icon" onClick={onClose} className="-ms-2 shrink-0">
                        <ArrowLeft className="h-5 w-5 text-secondary rtl:-scale-x-100" />
                        <span className="sr-only">{t("Back")}</span>
                    </Button>
                    <DialogTitle className="text-text-primary dark:text-text-primary">{t("Note Information")}</DialogTitle>
                </DialogHeader>

                <NoteDetails note={note} />
            </DialogContent>
        </Dialog>
    );
};

export default FileInfo;
