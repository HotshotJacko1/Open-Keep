import React, { useRef, useLayoutEffect } from 'react';
import { queueAutosize } from '@/lib/autosize';
import { FINDABLE_TEXT } from '@/lib/find-in-note';

const urlRegex = /(https?:\/\/[^\s]+|www\.[^\s]+)/gi;
const trailingPunctuationRegex = /[.,;:!?)\]}'"]+$/;

function renderTextWithLinks(text: string) {
    if (!text) return null;
    const elements: React.ReactNode[] = [];
    let lastIndex = 0;
    let match: RegExpExecArray | null;

    urlRegex.lastIndex = 0;
    while ((match = urlRegex.exec(text)) !== null) {
        if (match.index > lastIndex) {
            elements.push(
                <span key={`text-${lastIndex}`}>{text.substring(lastIndex, match.index)}</span>
            );
        }

        let rawUrl = match[0];
        const punctMatch = rawUrl.match(trailingPunctuationRegex);
        let punctuation = "";
        if (punctMatch) {
            punctuation = punctMatch[0];
            rawUrl = rawUrl.slice(0, -punctuation.length);
        }

        const href = /^[a-zA-Z][a-zA-Z\d+.-]*:/.test(rawUrl)
            ? rawUrl
            : `https://${rawUrl}`;

        elements.push(
            <a
                key={`link-${match.index}`}
                href={href}
                target="_blank"
                rel="noopener noreferrer"
                className="underline pointer-events-auto cursor-pointer text-inherit"
            >
                {rawUrl}
            </a>
        );

        if (punctuation) {
            elements.push(
                <span key={`punct-${match.index + rawUrl.length}`}>{punctuation}</span>
            );
        }

        lastIndex = match.index + match[0].length;
    }

    if (lastIndex < text.length) {
        elements.push(
            <span key={`text-${lastIndex}`}>{text.substring(lastIndex)}</span>
        );
    }

    return elements;
}

interface LinkHighlightedTextareaProps extends React.TextareaHTMLAttributes<HTMLTextAreaElement> {
    value: string;
}

export const LinkHighlightedTextarea = React.forwardRef<HTMLTextAreaElement, LinkHighlightedTextareaProps>(
    ({ value, className, onChange, placeholder, ...props }, ref) => {
        const localRef = useRef<HTMLTextAreaElement>(null);
        const textareaRef = (ref as React.MutableRefObject<HTMLTextAreaElement>) || localRef;

        useLayoutEffect(() => {
            queueAutosize(textareaRef.current);
        }, [textareaRef, value]);

        // Both layers receive the full className so variant-prefixed utilities
        // (e.g. dark:text-white) stay intact. The real textarea's glyphs are made
        // transparent via inline style, which reliably beats any text-* utility
        // regardless of Tailwind's stylesheet ordering. The wrapper stays
        // auto-sized so it never stretches to fill definite-height ancestors.
        // Both layers also share auto-dir, so a right-to-left line is laid out
        // the same in each and the caret stays under the text it edits.
        return (
            <div className="relative w-full flex">
                <div
                    className={`${className ?? ''} auto-dir absolute inset-0 pointer-events-none whitespace-pre-wrap break-words z-20`}
                    aria-hidden="true"
                    // Not while it shows the placeholder, which isn't part of the note.
                    {...(value ? { [FINDABLE_TEXT]: '' } : {})}
                >
                    {!value && placeholder ? (
                        <span className="text-muted-foreground">{placeholder}</span>
                    ) : (
                        renderTextWithLinks(value)
                    )}
                    {/* Add a zero-width space at the end to ensure empty lines render properly */}
                    &#8203;
                </div>
                <textarea
                    ref={textareaRef}
                    value={value}
                    onChange={(e) => {
                        if (onChange) onChange(e);
                        queueAutosize(e.target);
                    }}
                    placeholder=""
                    className={`${className ?? ''} auto-dir caret-foreground relative z-10 w-full`}
                    {...props}
                    style={{
                        color: 'transparent',
                        WebkitTextFillColor: 'transparent',
                        ...props.style,
                    }}
                />
            </div>
        );
    }
);

LinkHighlightedTextarea.displayName = 'LinkHighlightedTextarea';
