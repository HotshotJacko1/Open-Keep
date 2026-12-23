// Copyright (c) 2026. Licensed under AGPLv3.
import React from "react";
import { t } from "@/i18n";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import {
    DropdownMenu,
    DropdownMenuTrigger,
    DropdownMenuContent,
    DropdownMenuItem,
} from "@/components/ui/dropdown-menu";
import { Settings, CloudSync, Loader2, ArrowUpDown, Check, LayoutGrid, List, Search } from "lucide-react";
import { cn } from "@/lib/utils";
import { Capacitor } from "@capacitor/core";
import { useGoogleDrive } from "@/hooks/use-google-drive";
import { useOneDrive } from "@/hooks/use-one-drive";
import { useWebDav } from "@/hooks/use-webdav";
import { useDropbox } from "@/hooks/use-dropbox";
import { useFolderSync } from "@/hooks/use-folder-sync";

import type { SortMode } from "@/lib/note-order";

interface TopBarProps {
    searchTerm: string;
    onSearchChange: (value: string) => void;
    onSettingsClick: () => void;
    sortMode?: SortMode;
    onSortModeChange?: (mode: SortMode) => void;
    viewMode: "grid" | "list";
    onViewModeChange: (mode: "grid" | "list") => void;
    startAdornment?: React.ReactNode; // For Menu Button + Logo/Header Content
    className?: string; // For additional styling
}

const TopBar: React.FC<TopBarProps> = ({
    searchTerm,
    onSearchChange,
    onSettingsClick,
    sortMode = "recent",
    onSortModeChange,
    viewMode,
    onViewModeChange,
    startAdornment,
    className,
}) => {
    const googleDrive = useGoogleDrive();
    const oneDrive = useOneDrive();
    const dropbox = useDropbox();
    const webDav = useWebDav();
    const folderSync = useFolderSync();

    const activeService = React.useMemo(() => {
        if (googleDrive.isConnected) return { ...googleDrive, name: "Google Drive" };
        if (oneDrive.isConnected) return { ...oneDrive, name: "OneDrive" };
        if (dropbox.isConnected) return { ...dropbox, name: "Dropbox" };
        if (webDav.isConnected) return { ...webDav, name: "WebDAV" };
        if (folderSync.isConnected) return { ...folderSync, name: "Folder" };
        return null;
    }, [googleDrive.isConnected, oneDrive.isConnected, dropbox.isConnected, webDav.isConnected, folderSync.isConnected, googleDrive, oneDrive, dropbox, webDav, folderSync]);

    const [justSynced, setJustSynced] = React.useState(false);
    const justSyncedTimeoutRef = React.useRef<ReturnType<typeof setTimeout> | null>(null);

    React.useEffect(() => {
        return () => {
            if (justSyncedTimeoutRef.current) clearTimeout(justSyncedTimeoutRef.current);
        };
    }, []);

    // Only some sync services expose isTokenExpired.
    const isTokenExpired = (svc: object): boolean =>
        'isTokenExpired' in svc && !!svc.isTokenExpired;
    // The browser closed the sync folder (this button's click gets it back), or it can't be
    // opened (the click says what to do). Android takes access away for good when a folder is
    // moved or renamed, so without this, syncing would stop unnoticed.
    const isFolderClosed = folderSync.isConnected && (folderSync.status === "permission" || folderSync.status === "unavailable");
    const needsClick = !!activeService && (isTokenExpired(activeService) || isFolderClosed);

    const handleSync = async () => {
        if (!activeService) return;
        const result = await activeService.sync();
        if (result && result.status === "conflict" && 'cloudPayload' in result) {
            window.dispatchEvent(new CustomEvent('open-sync-conflict', {
                detail: {
                    service: activeService.name.toLowerCase().replace(' ', ''),
                    payload: result.cloudPayload,
                    reason: result.reason
                }
            }));
        } else if (result && result.status === "success") {
            if (justSyncedTimeoutRef.current) clearTimeout(justSyncedTimeoutRef.current);
            setJustSynced(true);
            justSyncedTimeoutRef.current = setTimeout(() => setJustSynced(false), 1200);
        }
    };

    const isWeb = Capacitor.getPlatform() === 'web';
    const showSyncButton = isWeb && activeService;

    return (
        <div className={cn("flex items-center gap-2 px-3 sm:px-4 py-2 pt-[calc(0.5rem+var(--safe-area-inset-top,env(safe-area-inset-top,0px)))] bg-background sticky top-0 z-50", className)}>
            <div className="flex items-center gap-2 min-w-0">
                {startAdornment}
            </div>

            <div className="relative flex-grow shrink-[100] min-w-[9rem] sm:min-w-[10rem] max-w-3xl mx-auto">
                <Search className="pointer-events-none absolute start-4 top-1/2 h-6 w-6 -translate-y-1/2 text-muted-foreground" aria-hidden="true" />
                <Input
                    type="text"
                    placeholder={t("Search")}
                    dir="auto"
                    className="w-full h-14 rounded-full border-0 bg-surface-container-high text-card-foreground shadow-elevation-0 own-words pl-12 pr-24 sm:pr-28 rtl:pl-24 sm:rtl:pl-28 rtl:pr-12 text-body-lg"
                    value={searchTerm}
                    onChange={(e) => onSearchChange(e.target.value)}
                />
                <div className="absolute end-1 top-1/2 -translate-y-1/2 flex items-center">
                    <DropdownMenu>
                        <DropdownMenuTrigger asChild>
                            <Button
                                variant="ghost"
                                size="icon"
                                className="h-11 w-11 sm:h-12 sm:w-12 text-muted-foreground hover:text-text-primary"
                                aria-label={t("Sort notes")}
                            >
                                <ArrowUpDown />
                            </Button>
                        </DropdownMenuTrigger>
                        <DropdownMenuContent align="end" className="w-40">
                            <DropdownMenuItem
                                onClick={() => onSortModeChange?.("recent")}
                                className="flex items-center justify-between"
                            >
                                <span>{t("Recent")}</span>
                                {sortMode === "recent" && <Check className="h-4 w-4" />}
                            </DropdownMenuItem>
                            <DropdownMenuItem
                                onClick={() => onSortModeChange?.("alphabetical")}
                                className="flex items-center justify-between"
                            >
                                <span>{t("Alphabetical")}</span>
                                {sortMode === "alphabetical" && <Check className="h-4 w-4" />}
                            </DropdownMenuItem>
                            <DropdownMenuItem
                                onClick={() => onSortModeChange?.("custom")}
                                className="flex items-center justify-between"
                            >
                                {/* The order you dragged notes into (docs/plans/custom-note-order.md). */}
                                <span>{t("Custom", { context: "order" })}</span>
                                {sortMode === "custom" && <Check className="h-4 w-4" />}
                            </DropdownMenuItem>
                        </DropdownMenuContent>
                    </DropdownMenu>
                    <Button
                        variant="ghost"
                        size="icon"
                        className="h-11 w-11 sm:h-12 sm:w-12 text-muted-foreground hover:text-text-primary"
                        aria-label={viewMode === "grid" ? t("List view") : t("Grid view")}
                        onClick={() => onViewModeChange(viewMode === "grid" ? "list" : "grid")}
                    >
                        {viewMode === "grid" ? <List /> : <LayoutGrid />}
                    </Button>
                </div>
            </div>

            {showSyncButton && (
                <Button
                    variant={needsClick ? "destructive" : "ghost"}
                    size="sm"
                    onClick={handleSync}
                    disabled={activeService.isSyncing}
                    className={cn(
                        "flex-shrink-0 justify-center text-muted-foreground min-w-[150px]",
                        needsClick && "bg-warning hover:bg-warning/90 text-warning-foreground",
                        justSynced && "bg-success hover:bg-success text-success-foreground"
                    )}
                >
                    {activeService.isSyncing ? (
                        <Loader2 className="me-2 h-4 w-4 animate-spin" />
                    ) : justSynced ? (
                        <Check className="me-2 h-4 w-4" />
                    ) : (
                        <CloudSync className="me-2 h-4 w-4" />
                    )}
                    {activeService.isSyncing
                        ? t("Syncing...")
                        : justSynced
                            ? t("Synced")
                            : isFolderClosed
                                ? t("Reconnect Folder")
                                : needsClick
                                    ? t("Session Expired")
                                    : t("Sync")}
                </Button>
            )}

            <Button variant="ghost" size="icon" onClick={onSettingsClick} className="flex-shrink-0" aria-label={t("Settings")}>
                <Settings className="text-muted-foreground" />
            </Button>
        </div>
    );
};

export default TopBar;
