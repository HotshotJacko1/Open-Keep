// Copyright (c) 2026. Licensed under AGPLv3.
import React, { useMemo, useState } from "react";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { ArrowLeft, Check, Heart, Loader2, Quote } from "lucide-react";
import { useBackToClose } from "@/hooks/use-back-to-close";
import { useSubscription, type SubscriptionState } from "@/hooks/use-subscriptions";
import { SUPPORTER_PRODUCT_ID, priceTiers, type PlanOption, type PriceTier } from "@/lib/subscriptions";
import { cn } from "@/lib/utils";
import { showSuccess } from "@/utils/toast";

interface SupportDialogProps {
  /** Controlled open state; omit to let the built-in Settings button drive it. */
  open?: boolean;
  onOpenChange?: (open: boolean) => void;
  showTrigger?: boolean;
}

const perPeriod = (plan: PlanOption) => `${plan.price}/${plan.period === "year" ? "year" : "month"}`;

/** The chips: every amount but the cheapest, which Custom's slider starts at. */
const chipTiers = (tiers: PriceTier[]) => (tiers.length > 1 ? tiers.slice(1) : tiers);

/** The middle chip reads as the suggestion. */
const defaultChip = (tiers: PriceTier[]) => {
  const chips = chipTiers(tiers);
  return tiers.indexOf(chips[Math.floor((chips.length - 1) / 2)]);
};

const PlanButton: React.FC<{
  plan: PlanOption;
  label: string;
  sub: SubscriptionState;
  onPick: (plan: PlanOption) => void;
}> = ({ plan, label, sub, onPick }) => (
  <Button onClick={() => onPick(plan)} disabled={sub.busy} className="flex-1 h-11 rounded-full bg-brand text-brand-foreground hover:bg-brand/90">
    {sub.busy && <Loader2 className="h-4 w-4 animate-spin mr-2" />}
    {label}
  </Button>
);

/**
 * The Open Keep Supporter card: amount chips (yearly), or Custom with a
 * slider over every amount. The two lowest amounts also come monthly, so at
 * those the slider offers both.
 */
const SupporterCard: React.FC<{ sub: SubscriptionState; onPick: (plan: PlanOption) => void }> = ({ sub, onPick }) => {
  const tiers = useMemo(() => priceTiers(sub.plans), [sub.plans]);
  const [chip, setChip] = useState<number | null>(null);
  const [custom, setCustom] = useState(false);
  const [step, setStep] = useState(0);

  if (tiers.length === 0) return null;
  const chosen = custom ? tiers[Math.min(step, tiers.length - 1)] : tiers[chip ?? defaultChip(tiers)];
  const trialDays = Math.max(0, ...sub.plans.map((p) => p.trialDays ?? 0));
  const switching = Boolean(sub.active);

  return (
    <section className="flex flex-col gap-4 rounded-2xl border border-outline-variant bg-muted/40 p-5">
      <div className="flex flex-col items-center gap-1 text-center">
        <h3 className="text-xl font-medium">Open Keep Supporter</h3>
        <p className="text-3xl font-bold">
          {custom ? chosen.yearly.price : `From ${tiers[0].yearly.price}`}
          <span className="text-base font-normal text-text-secondary"> /year</span>
        </p>
        <p className="text-sm text-text-secondary">Choose your own subscription price.</p>
      </div>

      <ul className="flex flex-col divide-y divide-outline-variant text-sm">
        {[
          "Support independent, open source software",
          "Every feature stays free for everyone",
          ...(trialDays && !switching ? [`${trialDays}-day free trial for new subscribers`] : []),
        ].map((item) => (
          <li key={item} className="flex items-start gap-3 py-2">
            <Check className="h-4 w-4 mt-0.5 shrink-0 text-brand" /> {item}
          </li>
        ))}
      </ul>

      {!custom && (
        <div role="radiogroup" aria-label="Amount" className="flex flex-wrap justify-center gap-2">
          {chipTiers(tiers).map((tier) => {
            const index = tiers.indexOf(tier);
            const selected = index === (chip ?? defaultChip(tiers));
            return (
              <button
                key={tier.yearly.basePlanId}
                type="button"
                role="radio"
                aria-checked={selected}
                onClick={() => setChip(index)}
                className={cn(
                  "min-w-[4.5rem] rounded-lg border px-3 py-1.5 text-sm transition-colors",
                  selected
                    ? "border-transparent bg-brand-container text-brand-container-foreground"
                    : "border-outline-variant hover:bg-muted",
                )}
              >
                {tier.yearly.price}
              </button>
            );
          })}
          {tiers.length > 1 && (
            <button
              type="button"
              onClick={() => {
                setStep(0);
                setCustom(true);
              }}
              className="min-w-[4.5rem] rounded-lg border border-outline-variant px-3 py-1.5 text-sm hover:bg-muted"
            >
              Custom
            </button>
          )}
        </div>
      )}

      {custom && (
        <input
          type="range"
          min={0}
          max={tiers.length - 1}
          step={1}
          value={Math.min(step, tiers.length - 1)}
          onChange={(e) => setStep(Number(e.target.value))}
          aria-label="Amount"
          aria-valuetext={`${chosen.yearly.price} a year`}
          className="w-full accent-[hsl(var(--brand))] h-8"
        />
      )}

      {sub.error && <p className="text-sm text-destructive text-center">{sub.error}</p>}

      <div className="flex gap-2">
        {custom && chosen.monthly ? (
          <>
            <PlanButton plan={chosen.yearly} label={perPeriod(chosen.yearly)} sub={sub} onPick={onPick} />
            <PlanButton plan={chosen.monthly} label={perPeriod(chosen.monthly)} sub={sub} onPick={onPick} />
          </>
        ) : (
          <PlanButton
            plan={chosen.yearly}
            label={`${switching ? "Switch to" : "Subscribe for"} ${perPeriod(chosen.yearly)}`}
            sub={sub}
            onPick={onPick}
          />
        )}
      </div>

      <p className="text-xs text-text-secondary text-center">
        {trialDays && !switching
          ? `New subscribers get ${trialDays} days free, then pay the price they chose. `
          : ""}
        Renews automatically until you cancel in Google Play.
      </p>
    </section>
  );
};

/**
 * Open Keep Supporter, the Play build's way to fund the project (Play's
 * payments policy rules out the Ko-fi link there). Only shown where Play
 * Billing is available (isPlayBillingAvailable).
 */
const SupportDialog: React.FC<SupportDialogProps> = ({ open, onOpenChange, showTrigger = true }) => {
  const [internalOpen, setInternalOpen] = useState(false);
  const [changing, setChanging] = useState(false);
  const isOpen = open ?? internalOpen;
  const setIsOpen = (next: boolean) => {
    if (open === undefined) setInternalOpen(next);
    if (!next) setChanging(false);
    onOpenChange?.(next);
  };
  useBackToClose(showTrigger ? "support" : "support-prompt", isOpen, () => setIsOpen(false));

  const sub = useSubscription(SUPPORTER_PRODUCT_ID, isOpen);

  const subscribe = async (plan: PlanOption) => {
    const wasActive = Boolean(sub.active);
    const outcome = await sub.subscribe(plan);
    if (outcome === "purchased") {
      setChanging(false);
      showSuccess(wasActive ? "Your Supporter plan has changed. Thank you!" : "Thank you for supporting Open Keep!");
    } else if (outcome === "pending") {
      showSuccess("Payment pending. Google Play will finish it once the payment goes through.");
    }
  };

  return (
    <Dialog open={isOpen} onOpenChange={setIsOpen}>
      {showTrigger && (
        <DialogTrigger asChild>
          <Button variant="outline" className="w-full justify-start">
            <Heart className="h-4 w-4 mr-2" /> Become a Supporter
          </Button>
        </DialogTrigger>
      )}
      <DialogContent
        aria-describedby={undefined}
        className="w-full h-full max-w-full sm:max-w-[480px] sm:h-auto sm:max-h-[85vh] !rounded-none sm:!rounded-dialog bg-background sm:bg-surface-container-high text-text-primary border-0 sm:border p-0 pb-[max(var(--safe-area-inset-bottom,env(safe-area-inset-bottom,0px)),1.5rem)] flex flex-col overflow-hidden"
      >
        <div className="flex flex-col h-full min-h-0">
          <DialogHeader className="flex flex-row items-center gap-2 space-y-0 text-left px-6 pt-[max(var(--safe-area-inset-top,env(safe-area-inset-top,0px)),1.5rem)] pb-4 border-b">
            <Button variant="ghost" size="icon" onClick={() => setIsOpen(false)} className="touch-target shrink-0 mt-0 h-8 w-8">
              <ArrowLeft className="h-5 w-5 text-secondary" />
              <span className="sr-only">Back</span>
            </Button>
            <DialogTitle>Support Open Keep</DialogTitle>
          </DialogHeader>

          <div className="flex-1 overflow-y-auto px-4 py-4 flex flex-col gap-4">
            <blockquote className="flex flex-col gap-2 rounded-r-xl border-l-4 border-brand bg-muted/40 px-4 py-3">
              <Quote className="h-4 w-4 text-brand" aria-hidden />
              <p className="font-semibold">Hi! My name is Jack. I am the independent developer behind Open Keep.</p>
              <p className="text-sm italic text-text-secondary">
                I spend hundreds of hours working on Open Keep, & I publish all of the code online for free. A
                Supporter subscription helps pay for its development, so that everything can stay free for everyone.
              </p>
            </blockquote>

            {sub.status === "loading" && (
              <div className="flex items-center justify-center py-8 text-text-secondary">
                <Loader2 className="h-5 w-5 animate-spin mr-2" /> Loading plans from Google Play…
              </div>
            )}

            {sub.status === "error" && (
              <div className="flex flex-col gap-3 rounded-2xl border border-outline-variant p-4">
                <p className="text-sm">{sub.error}</p>
                <Button variant="outline" onClick={sub.reload} className="self-start">
                  Try again
                </Button>
              </div>
            )}

            {sub.status === "ready" && sub.active && (
              <div className="flex flex-col gap-3 rounded-2xl border border-outline-variant p-4">
                <div className="flex items-center gap-2 font-medium">
                  <Heart className="h-4 w-4 fill-current text-red-500" /> You're a Supporter. Thank you!
                </div>
                {!sub.active.autoRenewing && (
                  <p className="text-sm text-text-secondary">
                    It's cancelled and ends at the end of the period you've paid for.
                  </p>
                )}
                <div className="flex flex-wrap gap-2">
                  <Button variant="outline" onClick={sub.manage}>
                    Manage in Google Play
                  </Button>
                  {!changing && (
                    <Button variant="ghost" onClick={() => setChanging(true)}>
                      Change amount
                    </Button>
                  )}
                </div>
              </div>
            )}

            {sub.status === "ready" && sub.pending && !sub.active && (
              <p className="text-sm rounded-2xl border border-outline-variant p-4">
                Your payment is pending. Google Play will finish the subscription once it goes through.
              </p>
            )}

            {sub.status === "ready" && (!sub.active || changing) && <SupporterCard sub={sub} onPick={subscribe} />}
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
};

export default SupportDialog;
