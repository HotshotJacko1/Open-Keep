// Copyright (c) 2026. Licensed under AGPLv3.
import {
    PlayBilling,
    billingErrorCode,
    isPlayBillingAvailable,
    type BillingErrorCode,
    type BillingOffer,
    type BillingProduct,
    type BillingPurchase,
} from "@/lib/play-billing";

/**
 * The Play subscriptions (set up in Play Console; product and base plan ids
 * can never change there):
 *
 * - `supporter`: pays for nothing. Every feature stays free; it is a way to
 *   fund the project from inside the Play build, where Play's payments policy
 *   rules out the Ko-fi link. Base plans monthly-099, monthly-299, yearly-099,
 *   yearly-299, yearly-499, yearly-999.
 * - `cloud`: Open Keep Cloud sync, base plans `monthly` and `yearly`. Not on
 *   sale in the app until that service exists (CLOUD_ON_SALE). When it does,
 *   the server must check the purchase token with the Play Developer API: the
 *   entitlement this module reads is the device's say-so.
 *
 * Every base plan has a `free-trial-7d` offer for people who never had that
 * subscription; Play only lists it to accounts that qualify.
 */
export const SUPPORTER_PRODUCT_ID = "supporter";
export const CLOUD_PRODUCT_ID = "cloud";
export const SUBSCRIPTION_PRODUCT_IDS = [SUPPORTER_PRODUCT_ID, CLOUD_PRODUCT_ID];

/** Flip once Open Keep Cloud sync exists. */
export const CLOUD_ON_SALE = false;

export type BillingPeriod = "month" | "year";

/** One base plan as the subscribe screen shows it. */
export interface PlanOption {
    productId: string;
    basePlanId: string;
    period: BillingPeriod;
    /** The recurring price, formatted by Play in the account's currency. */
    price: string;
    priceMicros: number;
    /** Free trial length, when this account qualifies for one. */
    trialDays: number | null;
    /** The trial offer's token when there is one, otherwise the base plan's. */
    offerToken: string;
}

const periodOf = (isoPeriod: string): BillingPeriod | null => {
    if (/^P1Y$/.test(isoPeriod) || /^P12M$/.test(isoPeriod)) return "year";
    if (/^P1M$/.test(isoPeriod)) return "month";
    return null;
};

/** P7D, P1W, P2W, P1M (taken as 30) in days; null when it isn't a period. */
export const isoPeriodDays = (isoPeriod: string): number | null => {
    const m = /^P(\d+)([DWMY])$/.exec(isoPeriod);
    if (!m) return null;
    const n = Number(m[1]);
    return { D: n, W: n * 7, M: n * 30, Y: n * 365 }[m[2] as "D" | "W" | "M" | "Y"];
};

const recurringPhase = (offer: BillingOffer) => offer.phases[offer.phases.length - 1];

const freeTrialDays = (offer: BillingOffer): number | null => {
    const first = offer.phases[0];
    if (!first || offer.phases.length < 2 || first.priceAmountMicros !== 0) return null;
    return isoPeriodDays(first.billingPeriod);
};

/**
 * One option per base plan, cheapest first within each period. A base plan
 * Play didn't return, or whose period isn't monthly or yearly, is left out.
 */
export const planOptions = (product: BillingProduct): PlanOption[] => {
    const byPlan = new Map<string, PlanOption>();
    for (const offer of product.offers) {
        if (offer.offerId) continue;
        const phase = recurringPhase(offer);
        const period = phase && periodOf(phase.billingPeriod);
        if (!phase || !period) continue;
        byPlan.set(offer.basePlanId, {
            productId: product.productId,
            basePlanId: offer.basePlanId,
            period,
            price: phase.formattedPrice,
            priceMicros: phase.priceAmountMicros,
            trialDays: null,
            offerToken: offer.offerToken,
        });
    }
    for (const offer of product.offers) {
        const plan = offer.offerId ? byPlan.get(offer.basePlanId) : undefined;
        const days = plan ? freeTrialDays(offer) : null;
        if (plan && days && (plan.trialDays === null || days > plan.trialDays)) {
            plan.trialDays = days;
            plan.offerToken = offer.offerToken;
        }
    }
    return [...byPlan.values()].sort(
        (a, b) => (a.period === b.period ? a.priceMicros - b.priceMicros : a.period === "month" ? -1 : 1),
    );
};

/**
 * One Supporter amount: its yearly plan, and the monthly plan at the same
 * amount when there is one (monthly-099 goes with yearly-099). Cheapest first.
 * A monthly plan with no yearly partner isn't offered.
 */
export interface PriceTier {
    yearly: PlanOption;
    monthly?: PlanOption;
}

const amountKey = (basePlanId: string) => basePlanId.replace(/^(monthly|yearly)-?/, "");

export const priceTiers = (plans: PlanOption[]): PriceTier[] => {
    const monthly = new Map(plans.filter((p) => p.period === "month").map((p) => [amountKey(p.basePlanId), p]));
    return plans
        .filter((p) => p.period === "year")
        .sort((a, b) => a.priceMicros - b.priceMicros)
        .map((yearly) => ({ yearly, monthly: monthly.get(amountKey(yearly.basePlanId)) }));
};

export interface Entitlements {
    supporter: boolean;
    cloud: boolean;
}

export const NO_ENTITLEMENTS: Entitlements = { supporter: false, cloud: false };

const isActive = (p: BillingPurchase) => p.state === "purchased" && !p.suspended;

/** The subscription purchase that currently gives this product, if any. */
export const activePurchaseFor = (purchases: BillingPurchase[], productId: string): BillingPurchase | undefined =>
    purchases.find((p) => isActive(p) && p.productIds.includes(productId));

/** A pending payment (cash at a shop, say) for this product that hasn't gone through yet. */
export const hasPendingPurchase = (purchases: BillingPurchase[], productId: string): boolean =>
    purchases.some((p) => p.state === "pending" && p.productIds.includes(productId));

export const entitlementsFromPurchases = (purchases: BillingPurchase[]): Entitlements => ({
    supporter: Boolean(activePurchaseFor(purchases, SUPPORTER_PRODUCT_ID)),
    cloud: Boolean(activePurchaseFor(purchases, CLOUD_PRODUCT_ID)),
});

// --- Remembered entitlements -------------------------------------------------
// So the launch cards can tell a supporter apart before Play answers. Only the
// Play build writes them; elsewhere they read as no entitlements.

const ENTITLEMENTS_KEY = "open-keep-entitlements";
export const ENTITLEMENTS_CHANGED_EVENT = "open-keep-entitlements-changed";

type KeyValueStorage = Pick<Storage, "getItem" | "setItem">;

export const readCachedEntitlements = (storage: KeyValueStorage = localStorage): Entitlements => {
    try {
        const parsed = JSON.parse(storage.getItem(ENTITLEMENTS_KEY) ?? "null");
        if (parsed && typeof parsed === "object") {
            return { supporter: parsed.supporter === true, cloud: parsed.cloud === true };
        }
    } catch {
        // Missing or corrupt: nothing remembered.
    }
    return NO_ENTITLEMENTS;
};

export const writeCachedEntitlements = (
    entitlements: Entitlements,
    storage: KeyValueStorage = localStorage,
): void => {
    try {
        storage.setItem(ENTITLEMENTS_KEY, JSON.stringify({ ...entitlements, checkedAt: Date.now() }));
    } catch {
        // Storage unavailable: asked again next time.
    }
};

const publish = (purchases: BillingPurchase[]): Entitlements => {
    const entitlements = entitlementsFromPurchases(purchases);
    const before = readCachedEntitlements();
    writeCachedEntitlements(entitlements);
    if (before.supporter !== entitlements.supporter || before.cloud !== entitlements.cloud) {
        window.dispatchEvent(new CustomEvent(ENTITLEMENTS_CHANGED_EVENT, { detail: entitlements }));
    }
    return entitlements;
};

/**
 * Asks Play which subscriptions this account has, remembers the answer, and
 * acknowledges any purchase that still needs it (PlayBillingPlugin). Called
 * on every launch, so a purchase whose acknowledgement failed is retried well
 * inside Play's three days. Returns null where there is no Play Billing or
 * Play couldn't answer; the remembered entitlements stay as they were.
 */
export const refreshPurchases = async (): Promise<BillingPurchase[] | null> => {
    if (!isPlayBillingAvailable()) return null;
    try {
        const { purchases } = await PlayBilling.getPurchases();
        publish(purchases);
        return purchases;
    } catch (err) {
        console.warn("Couldn't read Google Play subscriptions:", err);
        return null;
    }
};

/** Takes purchases Play reported by itself (a pending payment that cleared). */
export const recordPurchases = (purchases: BillingPurchase[]): void => {
    publish(purchases);
};

export const billingErrorMessage = (code: BillingErrorCode): string => {
    switch (code) {
        case "billing_unavailable":
            return "Google Play billing isn't available on this device. Check you're signed in to the Play Store.";
        case "network":
            return "Couldn't reach Google Play. Check your connection and try again.";
        case "item_unavailable":
            return "This plan isn't available in your country.";
        case "already_owned":
            return "You already have this subscription.";
        case "busy":
            return "Google Play is still finishing the last purchase.";
        default:
            return "Something went wrong with Google Play. Please try again.";
    }
};

export { billingErrorCode };
