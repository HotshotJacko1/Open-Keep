// Copyright (c) 2026. Licensed under AGPLv3.
import * as React from "react";
import { cn } from "@/lib/utils";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";

/** A section's heading, for a group of rows or a row of connected buttons. */
export const SettingsLabel = ({ className, ...props }: React.ComponentPropsWithoutRef<"h3">) => (
  <h3 className={cn("px-1 text-label-lg text-brand-strong", className)} {...props} />
);

/**
 * A titled section of rows, drawn as one block (M3 grouped list): small gaps
 * between the rows, and only the block's own corners fully round.
 */
export const SettingsGroup = ({ label, children }: { label?: string; children: React.ReactNode }) => (
  <section className="flex flex-col gap-2" aria-label={label}>
    {label && <SettingsLabel>{label}</SettingsLabel>}
    <div className="flex flex-col gap-0.5">{children}</div>
  </section>
);

/** A row's own look, for rows that aren't a SettingsRow. */
export const settingsRowClass =
  "flex min-h-14 w-full items-center gap-4 rounded bg-surface-container-high px-4 py-2.5 text-start text-foreground first:rounded-t-[20px] last:rounded-b-[20px] sm:bg-background";

interface SettingsRowProps extends Omit<React.ComponentPropsWithoutRef<"button">, "title"> {
  icon?: React.ReactNode;
  title: React.ReactNode;
  /** The setting's current state, or a short explanation. */
  supporting?: React.ReactNode;
  /** A switch, value or button at the row's end. */
  trailing?: React.ReactNode;
  /** A button even without an onClick, for a menu's trigger. */
  interactive?: boolean;
}

/** One setting. A button when it has an onClick, otherwise plain. */
export const SettingsRow = React.forwardRef<HTMLButtonElement, SettingsRowProps>(
  ({ icon, title, supporting, trailing, interactive, className, onClick, disabled, ...props }, ref) => {
    const content = (
      <>
        {icon && (
          <span aria-hidden="true" className="shrink-0 text-muted-foreground [&_svg]:size-6">
            {icon}
          </span>
        )}
        <span className="min-w-0 flex-1">
          <span className="block text-body-lg tracking-normal">{title}</span>
          {supporting && <span className="block text-body-md text-muted-foreground [overflow-wrap:anywhere]">{supporting}</span>}
        </span>
        {trailing}
      </>
    );
    if (!onClick && !disabled && !interactive) return <div className={cn(settingsRowClass, className)}>{content}</div>;
    return (
      <button
        ref={ref}
        type="button"
        onClick={onClick}
        disabled={disabled}
        className={cn(
          settingsRowClass,
          "transition-colors hover:bg-brand-container/40 active:bg-brand-container/70 sm:hover:bg-brand-container/40 sm:active:bg-brand-container/70",
          "focus-visible:outline-none focus-visible:ring-[3px] focus-visible:ring-inset focus-visible:ring-ring",
          "disabled:pointer-events-none disabled:opacity-50",
          className,
        )}
        {...props}
      >
        {content}
      </button>
    );
  },
);
SettingsRow.displayName = "SettingsRow";

interface ConnectedButtonsProps<T extends string> {
  label: string;
  value: T;
  onChange: (value: T) => void;
  options: { value: T; label: string; ariaLabel?: string }[];
  /** Smaller, for the end of a row. */
  compact?: boolean;
}

/** Pick one of a few choices (M3 connected button group): the chosen one is filled and fully round. */
export function ConnectedButtons<T extends string>({ label, value, onChange, options, compact }: ConnectedButtonsProps<T>) {
  return (
    <ToggleGroup
      type="single"
      value={value}
      // Empty when the chosen one is pressed again: one is always chosen.
      onValueChange={(next) => { if (next) onChange(next as T); }}
      aria-label={label}
      className={cn("gap-0.5", !compact && "w-full")}
    >
      {options.map((option) => (
        <ToggleGroupItem
          key={option.value}
          value={option.value}
          aria-label={option.ariaLabel}
          className={cn(
            "rounded-lg bg-segment px-3 text-label-lg text-foreground spring-corners first:rounded-s-[20px] last:rounded-e-[20px]",
            "hover:bg-brand-container hover:text-brand-container-foreground",
            "data-[state=on]:rounded-[20px] data-[state=on]:bg-brand data-[state=on]:text-brand-foreground",
            compact ? "h-9" : "h-10 min-w-0 flex-1",
          )}
        >
          {option.label}
        </ToggleGroupItem>
      ))}
    </ToggleGroup>
  );
}
