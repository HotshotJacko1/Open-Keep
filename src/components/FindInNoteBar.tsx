// Copyright (c) 2026. Licensed under AGPLv3.
import React, { useEffect, useRef, useState } from "react";
import { ChevronDown, ChevronUp, Search, X } from "lucide-react";
import { formatNumber, t } from "@/i18n";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { findInNote, heightBehindKeyboard, highlightMatches, scrollToMatch } from "@/lib/find-in-note";

interface FindInNoteBarProps {
    /** The scrolling part of the editor, which holds the title and the body. */
    bodyRef: React.RefObject<HTMLElement | null>;
    onClose: () => void;
}

/** The find bar in the note editor: marks every match and steps through them. */
const FindInNoteBar: React.FC<FindInNoteBarProps> = ({ bodyRef, onClose }) => {
    const [query, setQuery] = useState("");
    const [position, setPosition] = useState({ current: 0, total: 0 });
    // The same, for the page observer below, which outlives a render.
    const latest = useRef({ query: "", current: 0, matches: [] as Range[] });

    const show = (matches: Range[], current: number, scroll: boolean) => {
        latest.current.matches = matches;
        latest.current.current = current;
        highlightMatches(matches, current);
        setPosition({ current, total: matches.length });
        if (scroll && matches.length > 0 && bodyRef.current) scrollToMatch(bodyRef.current, matches[current]);
    };

    const handleQueryChange = (next: string) => {
        setQuery(next);
        latest.current.query = next;
        show(bodyRef.current ? findInNote(bodyRef.current, next) : [], 0, true);
    };

    const step = (by: 1 | -1) => {
        const { matches, current } = latest.current;
        if (matches.length === 0) return;
        show(matches, (current + by + matches.length) % matches.length, true);
    };

    // Search again when the note changes: typing in it, ticking an item, undo,
    // or the later rows of a long list being drawn. Marking matches doesn't
    // change the page's elements, so this can't set itself off.
    useEffect(() => {
        const body = bodyRef.current;
        if (!body) return;
        let frame = 0;
        const searchAgain = () => {
            frame = 0;
            const { query, current } = latest.current;
            if (!query.trim()) return;
            const matches = findInNote(body, query);
            show(matches, Math.min(current, Math.max(0, matches.length - 1)), false);
        };
        const observer = new MutationObserver(() => {
            if (!frame) frame = requestAnimationFrame(searchAgain);
        });
        observer.observe(body, { childList: true, characterData: true, subtree: true });
        return () => {
            observer.disconnect();
            cancelAnimationFrame(frame);
            highlightMatches([], 0);
        };
        // eslint-disable-next-line react-hooks/exhaustive-deps -- show() only uses refs and a state setter
    }, [bodyRef]);

    // Where the keyboard covers the page, the end of the note needs room to
    // scroll out from behind it.
    useEffect(() => {
        const body = bodyRef.current;
        const view = window.visualViewport;
        if (!body || !view) return;
        const update = () => {
            const hidden = heightBehindKeyboard(body);
            body.style.paddingBottom = hidden > 0 ? `${hidden + 16}px` : "";
        };
        view.addEventListener("resize", update);
        return () => {
            view.removeEventListener("resize", update);
            body.style.paddingBottom = "";
        };
    }, [bodyRef]);

    // Keeps the focus in the box, so a phone's keyboard doesn't close.
    const keepFocus = (e: React.MouseEvent) => e.preventDefault();
    const { current, total } = position;

    return (
        <div role="search" className="flex items-center gap-1 p-2 border-b border-border shrink-0">
            <div className="relative flex-1 min-w-0">
                <Search className="absolute start-3 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground pointer-events-none" />
                <Input
                    autoFocus
                    dir="auto"
                    value={query}
                    onChange={(e) => handleQueryChange(e.target.value)}
                    onKeyDown={(e) => {
                        if (e.key !== "Enter" || e.nativeEvent.isComposing) return;
                        e.preventDefault();
                        step(e.shiftKey ? -1 : 1);
                    }}
                    enterKeyHint="search"
                    autoComplete="off"
                    autoCapitalize="none"
                    spellCheck={false}
                    placeholder={t("Find in note")}
                    aria-label={t("Find in note")}
                    className="own-words rounded-full bg-transparent ps-9 pe-16 focus-visible:ring-2 focus-visible:ring-offset-0"
                />
                <span
                    role="status"
                    dir="ltr"
                    className="absolute end-4 top-1/2 -translate-y-1/2 text-sm text-muted-foreground tabular-nums pointer-events-none"
                >
                    {query.trim() && `${formatNumber(total === 0 ? 0 : current + 1)}/${formatNumber(total)}`}
                </span>
            </div>
            <Button variant="ghost" size="icon" className="text-secondary" disabled={total === 0} onMouseDown={keepFocus} onClick={() => step(-1)}>
                <ChevronUp className="h-5 w-5" />
                <span className="sr-only">{t("Previous match")}</span>
            </Button>
            <Button variant="ghost" size="icon" className="text-secondary" disabled={total === 0} onMouseDown={keepFocus} onClick={() => step(1)}>
                <ChevronDown className="h-5 w-5" />
                <span className="sr-only">{t("Next match")}</span>
            </Button>
            <Button variant="ghost" size="icon" className="text-secondary" onClick={onClose}>
                <X className="h-5 w-5" />
                <span className="sr-only">{t("Close search")}</span>
            </Button>
        </div>
    );
};

export default FindInNoteBar;
