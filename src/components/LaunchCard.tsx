// Copyright (c) 2026. Licensed under AGPLv3.
import React, { useCallback, useEffect, useState } from "react";
import { t } from "@/i18n";
import ChangelogDialog from "./ChangelogDialog";
import FeedbackDialog from "./FeedbackDialog";
import PromptCard from "./PromptCard";
import SupportDialog from "./SupportDialog";
import { markUpdateNoticeSeen, shouldShowUpdateNotice } from "@/lib/update-notice";
import {
  AFTER_DONATE_DELAY_MS,
  FEEDBACK_PROMPT,
  KOFI_URL,
  SUPPORT_PROMPT,
  canLinkToKofi,
  recordLaunch,
  snoozeLaunchPrompt,
} from "@/lib/launch-prompts";
import { isUsageReportingEnabled } from "@/lib/build-flavor";
import { submitFeedback } from "@/lib/usage-reporting";
import { isPlayBillingAvailable } from "@/lib/play-billing";
import {
  ENTITLEMENTS_CHANGED_EVENT,
  readCachedEntitlements,
  refreshPurchases,
} from "@/lib/subscriptions";

type LaunchCardKind = "update" | "feedback" | "support" | null;

// Feedback skips the card and opens "Would you recommend Open Keep?" directly,
// once the notes list has had a moment to settle.
const FEEDBACK_DIALOG_DELAY_MS = 3000;

// Decided once per page load: the notes list remounts when the layout switches
// between mobile and desktop, and that mustn't count as another launch. Every
// prompt counts every launch, but at most one card shows, in this order.
let launchCard: LaunchCardKind | undefined;
let checkedPurchases = false;
const pickLaunchCard = (): LaunchCardKind => {
  if (launchCard === undefined) {
    const now = Date.now();
    let card: LaunchCardKind = shouldShowUpdateNotice(__APP_VERSION__) ? "update" : null;
    // Self-hosted builds have nowhere to send feedback.
    if (isUsageReportingEnabled && recordLaunch(FEEDBACK_PROMPT, now, card === null)) card = "feedback";
    // Supporters aren't asked; their launches still count, in case they stop.
    const canAskForSupport = card === null && canLinkToKofi() && !readCachedEntitlements().supporter;
    if (recordLaunch(SUPPORT_PROMPT, now, canAskForSupport)) card = "support";
    launchCard = card;
  }
  return launchCard;
};

/**
 * At most one launch prompt per launch: the "App updated" card at the top of
 * the notes list after an update, otherwise now and then the feedback dialog
 * ("Would you recommend Open Keep?") or the "Enjoying Open Keep?" card.
 */
const LaunchCard: React.FC = () => {
  const [card, setCard] = useState<LaunchCardKind>(pickLaunchCard);
  const [isChangelogOpen, setIsChangelogOpen] = useState(false);
  const [isFeedbackOpen, setIsFeedbackOpen] = useState(false);
  const [isSupportOpen, setIsSupportOpen] = useState(false);

  // Once per launch: remembers whether this account is a Supporter (for the
  // card above, next launch) and acknowledges any purchase still waiting for it.
  useEffect(() => {
    if (!checkedPurchases) {
      checkedPurchases = true;
      void refreshPurchases();
    }
  }, []);

  // Dismissing plays the card's exit (PromptCard) before it unmounts; it is
  // used up at once, so a remount mid-animation won't bring it back.
  const [leaving, setLeaving] = useState(false);
  const hide = () => {
    launchCard = null;
    setLeaving(true);
  };
  const left = useCallback(() => {
    setLeaving(false);
    setCard(null);
  }, []);

  // The card was picked from what this device last remembered, so a Supporter on
  // a new install (or after clearing data) isn't known until Play answers. Drop
  // the card as soon as it does.
  useEffect(() => {
    if (card !== "support") return;
    const dropIfSupporter = () => {
      if (!readCachedEntitlements().supporter) return;
      launchCard = null;
      setLeaving(true);
    };
    dropIfSupporter();
    window.addEventListener(ENTITLEMENTS_CHANGED_EVENT, dropIfSupporter);
    return () => window.removeEventListener(ENTITLEMENTS_CHANGED_EVENT, dropIfSupporter);
  }, [card]);

  // A remount within the delay (e.g. a layout switch) re-arms it; the launch is
  // only used up once the dialog actually opens.
  useEffect(() => {
    if (card !== "feedback") return;
    const timer = window.setTimeout(() => {
      launchCard = null;
      setCard(null);
      setIsFeedbackOpen(true);
    }, FEEDBACK_DIALOG_DELAY_MS);
    return () => window.clearTimeout(timer);
  }, [card]);

  const closeUpdate = () => {
    markUpdateNoticeSeen(__APP_VERSION__);
    hide();
  };

  return (
    <>
      {card === "update" && (
        <PromptCard
          title={t("App updated")}
          leaving={leaving}
          onLeft={left}
          secondaryLabel={t("Dismiss")}
          onSecondary={closeUpdate}
          primaryLabel={t("What's New")}
          onPrimary={() => {
            closeUpdate();
            setIsChangelogOpen(true);
          }}
        >
          {t("Open Keep was just updated to {{version}}. Would you like to see the release notes?", { version: __APP_VERSION__ })}
        </PromptCard>
      )}
      {card === "support" && (
        <PromptCard
          title={t("Enjoying Open Keep?")}
          leaving={leaving}
          onLeft={left}
          secondaryLabel={t("Maybe later")}
          onSecondary={hide}
          primaryLabel={isPlayBillingAvailable() ? t("Support") : t("Donate")}
          onPrimary={() => {
            snoozeLaunchPrompt(SUPPORT_PROMPT, AFTER_DONATE_DELAY_MS);
            hide();
            // Play's payments policy: no outside payment links in the Play build.
            if (isPlayBillingAvailable()) setIsSupportOpen(true);
            else window.open(KOFI_URL, "_blank");
          }}
        >
          {isPlayBillingAvailable()
            ? t("Open Keep is free and open source. Becoming a Supporter helps keep it that way.")
            : t("Open Keep is free and open source. A donation helps keep it that way.")}
        </PromptCard>
      )}
      <ChangelogDialog
        open={isChangelogOpen}
        onOpenChange={setIsChangelogOpen}
        showTrigger={false}
      />
      {isPlayBillingAvailable() && (
        <SupportDialog open={isSupportOpen} onOpenChange={setIsSupportOpen} showTrigger={false} />
      )}
      <FeedbackDialog
        isOpen={isFeedbackOpen}
        onClose={() => setIsFeedbackOpen(false)}
        onSubmit={submitFeedback}
      />
    </>
  );
};

export default LaunchCard;
