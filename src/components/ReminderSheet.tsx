// Copyright (c) 2026. Licensed under AGPLv3.
import React, { useRef, useState, useEffect } from "react";
import { Bell, Clock, Calendar, X, RotateCcw } from "lucide-react";
import { t } from "@/i18n";
import { getReminderOptions, ReminderOption } from "@/utils/reminder";
import { Note } from "@/types/note";
import { cn } from "@/lib/utils";

interface ReminderSheetProps {
  isOpen: boolean;
  onClose: () => void;
  currentReminder?: number;
  currentRecurrence?: Note['recurrence'];
  onSetReminder: (ts: number, recurrence?: Note['recurrence']) => void;
  onRemoveReminder: () => void;
}

const ReminderSheet: React.FC<ReminderSheetProps> = ({
  isOpen,
  onClose,
  currentReminder,
  currentRecurrence,
  onSetReminder,
  onRemoveReminder,
}) => {
  const hiddenInputRef = useRef<HTMLInputElement>(null);
  const [repeatType, setRepeatType] = useState<Note['recurrence'] | undefined>(currentRecurrence);
  
  // Local state for custom recurrence
  const [customInterval, setCustomInterval] = useState(repeatType?.interval || 1);
  const [customUnit, setCustomUnit] = useState<NonNullable<Note['recurrence']>['unit']>(repeatType?.unit || 'day');

  useEffect(() => {
    if (isOpen) {
      // eslint-disable-next-line react-hooks/set-state-in-effect -- resets local form state each time the dialog opens (intentional)
      setRepeatType(currentRecurrence);
      if (currentRecurrence?.type === 'custom') {
        setCustomInterval(currentRecurrence.interval || 1);
        setCustomUnit(currentRecurrence.unit || 'day');
      }
    }
  }, [isOpen, currentRecurrence]);

  const options = getReminderOptions(new Date());

  const getActiveRecurrence = (): Note['recurrence'] | undefined => {
    if (!repeatType || repeatType.type === 'none') return undefined;
    if (repeatType.type === 'custom') {
      return { type: 'custom', interval: customInterval, unit: customUnit };
    }
    // Drop any stored anchorDay: the date being picked now is the new anchor.
    return { type: repeatType.type };
  };

  const handleOptionClick = (option: ReminderOption) => {
    if (option.ts === null) {
      if (hiddenInputRef.current) {
        if ('showPicker' in HTMLInputElement.prototype) {
          hiddenInputRef.current.showPicker();
        } else {
          hiddenInputRef.current.click();
        }
      }
      return;
    }
    onSetReminder(option.ts, getActiveRecurrence());
    onClose();
  };

  const handleCustomDateChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const val = e.target.value;
    if (!val) return;
    const ts = new Date(val).getTime();
    if (!isNaN(ts)) {
      onSetReminder(ts, getActiveRecurrence());
      onClose();
    }
    e.target.value = "";
  };

  const handleRemove = () => {
    onRemoveReminder();
    onClose();
  };

  return (
    <>
      {/* Backdrop */}
      <div
        className={cn(
          "fixed inset-0 z-[100] bg-scrim/[0.32] transition-opacity reminder-sheet-backdrop",
          isOpen
            ? "opacity-100 pointer-events-auto duration-md3-medium2 ease-md3-decelerate"
            : "opacity-0 pointer-events-none duration-md3-short4 ease-md3-accelerate"
        )}
        onClick={onClose}
        aria-hidden="true"
      />

      {/* Sheet */}
      <div
        role="dialog"
        aria-modal="true"
        aria-label={t("Set reminder")}
        className={cn(
          "overshoot-bottom fixed bottom-0 inset-x-0 z-[110] bg-popover text-popover-foreground rounded-t-sheet shadow-elevation-1",
          // Slides only (no fade), per M3 bottom sheets. Visibility is transitioned
          // too so the sheet flips hidden only after sliding out: that keeps its
          // shadow from peeking above the screen edge and its buttons out of the
          // tab order while closed.
          "transition-[transform,visibility]",
          "pb-[var(--safe-area-inset-bottom,env(safe-area-inset-bottom,0px))]",
          isOpen
            ? "visible translate-y-0 pointer-events-auto duration-spring ease-spring"
            : "invisible translate-y-full pointer-events-none duration-md3-short4 ease-md3-accelerate"
        )}
      >
        {/* Handle */}
        <div className="flex justify-center pt-3 pb-1">
          <div className="w-8 h-1 rounded-full bg-muted-foreground/30" />
        </div>

        <div className="px-4 pb-4">
          {/* Header */}
          <div className="flex items-center justify-between py-3 border-b border-border mb-1">
            <span className="text-text-primary font-semibold flex items-center gap-2">
              <Bell className="h-4 w-4" />
              {t("Remind me")}
            </span>
            <button
              onClick={onClose}
              aria-label={t("Close")}
              className="touch-target press-feedback h-8 w-8 flex items-center justify-center hover:bg-foreground/5 rounded-full transition-colors"
            >
              <X className="h-4 w-4 text-muted-foreground" />
            </button>
          </div>

          {/* Quick-pick options */}
          <ul className="divide-y divide-border">
            {options.map((option) => (
              <li key={option.id}>
                <button
                  id={`reminder-option-${option.id}`}
                  className="press-feedback w-full flex items-center gap-4 py-3.5 px-1 hover:bg-foreground/5 rounded-lg transition-colors text-start"
                  onClick={() => handleOptionClick(option)}
                >
                  {option.ts === null ? (
                    <Calendar className="h-5 w-5 text-muted-foreground shrink-0" />
                  ) : (
                    <Clock className="h-5 w-5 text-muted-foreground shrink-0" />
                  )}
                  <span className="flex-1 text-sm font-medium text-text-primary">
                    {option.label}
                  </span>
                  {option.time && (
                    <span className="text-sm text-muted-foreground tabular-nums">
                      {option.time}
                    </span>
                  )}
                </button>
              </li>
            ))}

            {/* Repeat Row */}
            <li className="py-2.5 px-1">
              <div className="flex flex-col gap-2">
                <div className="flex items-center gap-4">
                  <RotateCcw className="h-5 w-5 text-muted-foreground shrink-0" />
                  <div className="flex-1 flex items-center justify-between">
                    <span className="text-sm font-medium text-text-primary">{t("Repeat")}</span>
                    <select
                      value={repeatType?.type || 'none'}
                      onChange={(e) => {
                        const val = e.target.value as Note['recurrence']['type'];
                        if (val === 'none') setRepeatType(undefined);
                        else setRepeatType({ type: val });
                      }}
                      className="bg-transparent text-sm text-muted-foreground focus:outline-none cursor-pointer text-end"
                    >
                      <option value="none">{t("Does not repeat")}</option>
                      <option value="daily">{t("Daily")}</option>
                      <option value="weekly">{t("Weekly")}</option>
                      <option value="monthly">{t("Monthly")}</option>
                      <option value="yearly">{t("Yearly")}</option>
                      <option value="custom">{t("Custom...")}</option>
                    </select>
                  </div>
                </div>

                {/* Custom Repeat Fields */}
                {repeatType?.type === 'custom' && (
                  <div className="ms-9 flex items-center gap-2 py-2 animate-in fade-in slide-in-from-top-1 duration-md3-short4 ease-md3-standard-decelerate">
                    <span className="text-xs text-muted-foreground">{t("Repeat every")}</span>
                    <input
                      type="number"
                      min="1"
                      value={customInterval}
                      onChange={(e) => setCustomInterval(parseInt(e.target.value) || 1)}
                      className="w-12 bg-foreground/5 rounded px-2 py-1 text-xs text-text-primary focus:outline-none focus-visible:ring-[3px] focus-visible:ring-ring"
                    />
                    <select
                      value={customUnit}
                      onChange={(e) => setCustomUnit(e.target.value as NonNullable<Note['recurrence']>['unit'])}
                      className="bg-transparent text-xs text-muted-foreground focus:outline-none cursor-pointer"
                    >
                      {/* Only the unit: the number is the box before it. */}
                      <option value="day">{t("days", { count: customInterval })}</option>
                      <option value="week">{t("weeks", { count: customInterval })}</option>
                      <option value="month">{t("months", { count: customInterval })}</option>
                      <option value="year">{t("years", { count: customInterval })}</option>
                    </select>
                  </div>
                )}
              </div>
            </li>

            {/* Remove reminder row */}
            {currentReminder && (
              <li>
                <button
                  id="reminder-remove"
                  className="press-feedback w-full flex items-center gap-4 py-3.5 px-1 hover:bg-destructive/10 rounded-lg transition-colors text-start"
                  onClick={handleRemove}
                >
                  <X className="h-5 w-5 text-destructive shrink-0" />
                  <span className="flex-1 text-sm font-medium text-destructive">
                    {t("Remove reminder")}
                  </span>
                </button>
              </li>
            )}
          </ul>
        </div>

        {/* Hidden native picker input */}
        <input
          ref={hiddenInputRef}
          type="datetime-local"
          className="sr-only"
          onChange={handleCustomDateChange}
          min={new Date().toISOString().slice(0, 16)}
        />
      </div>
    </>
  );
};

export default ReminderSheet;
