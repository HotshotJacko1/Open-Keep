// Copyright (c) 2026. Licensed under AGPLv3.
import React from "react";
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

interface FileInfoProps {
    isOpen: boolean;
    onClose: () => void;
    note: Note;
}

function formatDateTime(timestamp: number): string {
    return new Intl.DateTimeFormat(undefined, {
        year: "numeric",
        month: "long",
        day: "numeric",
        hour: "2-digit",
        minute: "2-digit",
        second: "2-digit",
        hour12: true,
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

const FileInfo: React.FC<FileInfoProps> = ({ isOpen, onClose, note }) => {
    const wordCount = getWordCount(note.content);
    const charCount = getCharCount(note.content);
    const noteType = note.type === "list" ? "Checklist" : "Text";
    const imageCount = note.images?.length ?? 0;
    const tagList = note.tags.length > 0 ? note.tags.join(", ") : "None";
    // getNoteColor falls back to the default swatch, so an id retired in a
    // later release reads as "Default" rather than showing a raw string.
    const colorLabel = isNoteTinted(note.color) ? getNoteColor(note.color).label : "Default";

    return (
        <Dialog open={isOpen} onOpenChange={(open) => !open && onClose()}>
            <DialogContent className="w-[calc(100%-2rem)] sm:max-w-sm rounded-dialog">
                <DialogHeader className="flex flex-row items-center gap-2 space-y-0 text-left">
                    <Button variant="ghost" size="icon" onClick={onClose} className="touch-target shrink-0 mt-0 h-8 w-8">
                        <ArrowLeft className="h-5 w-5 text-secondary" />
                        <span className="sr-only">Back</span>
                    </Button>
                    <DialogTitle className="text-text-primary dark:text-text-primary">Note Information</DialogTitle>
                </DialogHeader>

                <div className="mt-2">
                    <InfoRow
                        icon={<Calendar className="h-4 w-4" />}
                        label="Created"
                        value={formatDateTime(note.createdAt)}
                    />
                    <InfoRow
                        icon={<Clock className="h-4 w-4" />}
                        label="Last Modified"
                        value={formatDateTime(note.updatedAt)}
                    />
                    <InfoRow
                        icon={<Type className="h-4 w-4" />}
                        label="Type"
                        value={noteType}
                    />
                    <InfoRow
                        icon={<Tag className="h-4 w-4" />}
                        label="Labels"
                        value={tagList}
                    />
                    <InfoRow
                        icon={<Palette className="h-4 w-4" />}
                        label="Colour"
                        value={colorLabel}
                    />
                    <InfoRow
                        icon={<Hash className="h-4 w-4" />}
                        label="Words / Characters"
                        value={`${wordCount} words · ${charCount} characters`}
                    />
                    {imageCount > 0 && (
                        <InfoRow
                            icon={<Image className="h-4 w-4" />}
                            label="Images"
                            value={imageCount}
                        />
                    )}
                    <InfoRow
                        icon={<Fingerprint className="h-4 w-4" />}
                        label="Note ID"
                        value={note.id}
                    />
                </div>
            </DialogContent>
        </Dialog>
    );
};

export default FileInfo;
