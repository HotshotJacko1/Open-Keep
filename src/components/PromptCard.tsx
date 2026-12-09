// Copyright (c) 2026. Licensed under AGPLv3.
import React, { useEffect, useId, useState } from "react";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";

interface PromptCardProps {
  title: string;
  children: React.ReactNode;
  secondaryLabel: string;
  onSecondary: () => void;
  primaryLabel: string;
  onPrimary: () => void;
  /** Dismissed: play the exit, then call `onLeft` to unmount. */
  leaving?: boolean;
  onLeft?: () => void;
}

// Material's exit for a dismissed card: it fades and shrinks a little,
// accelerating away (emphasized accelerate, md3-short4), then the space it held
// closes and the notes below glide up (standard easing, md3-medium2) instead of
// jumping. Skipped when the system asks for reduced motion.
const FADE_MS = 200;
const COLLAPSE_MS = 300;
const prefersReducedMotion = () =>
  window.matchMedia?.("(prefers-reduced-motion: reduce)").matches === true;

/** Rounded card with a text and a tonal button, shown at the top of the notes list. */
const PromptCard: React.FC<PromptCardProps> = ({
  title,
  children,
  secondaryLabel,
  onSecondary,
  primaryLabel,
  onPrimary,
  leaving = false,
  onLeft,
}) => {
  const titleId = useId();
  // Fades as soon as `leaving` is set, then collapses once the fade is done.
  const [collapsed, setCollapsed] = useState(false);
  const gone = leaving;

  useEffect(() => {
    if (!leaving) return;
    if (prefersReducedMotion()) {
      onLeft?.();
      return;
    }
    const collapse = window.setTimeout(() => setCollapsed(true), FADE_MS);
    const done = window.setTimeout(() => onLeft?.(), FADE_MS + COLLAPSE_MS);
    return () => {
      window.clearTimeout(collapse);
      window.clearTimeout(done);
    };
  }, [leaving, onLeft]);

  return (
    // A grid row going from 1fr to 0fr animates the card's height away; the
    // card's bottom margin (its gap to the next item) closes with it.
    <div
      className={cn(
        "grid transition-[grid-template-rows,margin-bottom] duration-md3-medium2 ease-md3-standard",
        collapsed ? "grid-rows-[0fr] mb-0" : "grid-rows-[1fr] mb-4",
      )}
      aria-hidden={gone || undefined}
      // React 18 has no `inert` prop: an empty string writes the bare attribute.
      {...(gone ? { inert: "" } : {})}
    >
      <div className="min-h-0">
        <section
          aria-labelledby={titleId}
          className={cn(
            "bg-surface-container-high text-text-primary rounded-dialog p-6 sm:max-w-[560px] sm:mx-auto",
            "transition-[opacity,transform] duration-md3-short4 ease-md3-accelerate",
            gone && "opacity-0 scale-[0.96]",
          )}
          onClick={(e) => e.stopPropagation()}
        >
          <h2 id={titleId} className="text-2xl font-normal mb-3">
            {title}
          </h2>
          <p className="text-sm text-muted-foreground leading-relaxed">{children}</p>
          <div className="flex justify-end items-center gap-2 mt-5">
            <Button variant="text" className="rounded-full" onClick={onSecondary}>
              {secondaryLabel}
            </Button>
            <Button
              className="rounded-full bg-brand-container text-brand-container-foreground hover:bg-brand-container/90"
              onClick={onPrimary}
            >
              {primaryLabel}
            </Button>
          </div>
        </section>
      </div>
    </div>
  );
};

export default PromptCard;
