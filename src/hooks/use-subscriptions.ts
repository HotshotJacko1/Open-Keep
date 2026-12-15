// Copyright (c) 2026. Licensed under AGPLv3.
import { useCallback, useEffect, useRef, useState } from "react";
import { t } from "@/i18n";
import { PlayBilling, isPlayBillingAvailable, type BillingPurchase } from "@/lib/play-billing";
import {
    activePurchaseFor,
    billingErrorCode,
    billingErrorMessage,
    hasPendingPurchase,
    ENTITLEMENTS_CHANGED_EVENT,
    planOptions,
    readCachedEntitlements,
    recordPurchases,
    refreshPurchases,
    rememberBasePlan,
    rememberedBasePlan,
    replacementModeFor,
    type Entitlements,
    type PlanOption,
} from "@/lib/subscriptions";

/** What this account has, as last checked with Play; updates when that changes. */
export const useEntitlements = (): Entitlements => {
    const [entitlements, setEntitlements] = useState<Entitlements>(() => readCachedEntitlements());
    useEffect(() => {
        const changed = () => setEntitlements(readCachedEntitlements());
        window.addEventListener(ENTITLEMENTS_CHANGED_EVENT, changed);
        return () => window.removeEventListener(ENTITLEMENTS_CHANGED_EVENT, changed);
    }, []);
    return entitlements;
};

export type SubscriptionStatus = "unavailable" | "loading" | "ready" | "error";

export type SubscribeOutcome = "purchased" | "pending" | "cancelled" | "failed";

export interface SubscriptionState {
    status: SubscriptionStatus;
    plans: PlanOption[];
    /** The active purchase of this product, when there is one. */
    active: BillingPurchase | undefined;
    /** The active purchase's plan, when this device bought it (Play doesn't say). */
    currentPlan: PlanOption | undefined;
    pending: boolean;
    error: string | null;
    /** Play's purchase screen is open. */
    busy: boolean;
    subscribe: (plan: PlanOption) => Promise<SubscribeOutcome>;
    manage: () => void;
    reload: () => void;
    clearError: () => void;
}

interface Loaded {
    plans: PlanOption[];
    purchases: BillingPurchase[] | null;
    error: string | null;
}

/** The product's plans for this account and what it owns; never throws. */
const loadSubscription = async (productId: string): Promise<Loaded> => {
    try {
        const [{ products }, purchases] = await Promise.all([
            PlayBilling.getProducts({ productIds: [productId] }),
            refreshPurchases(),
        ]);
        const product = products.find((p) => p.productId === productId);
        const plans = product ? planOptions(product) : [];
        return { plans, purchases, error: plans.length ? null : billingErrorMessage("item_unavailable") };
    } catch (err) {
        return { plans: [], purchases: null, error: billingErrorMessage(billingErrorCode(err)) };
    }
};

/**
 * One Play subscription product while a screen that sells it is open: its
 * plans priced for this account, whether the account has it, and the purchase
 * flow. Buying while subscribed switches plan (PlayBillingPlugin.purchase).
 */
export const useSubscription = (productId: string, enabled = true): SubscriptionState => {
    const available = isPlayBillingAvailable();
    const [status, setStatus] = useState<SubscriptionStatus>(available ? "loading" : "unavailable");
    const [plans, setPlans] = useState<PlanOption[]>([]);
    const [purchases, setPurchases] = useState<BillingPurchase[]>([]);
    const [error, setError] = useState<string | null>(null);
    const [busy, setBusy] = useState(false);
    const mounted = useRef(true);

    const apply = useCallback((loaded: Loaded) => {
        if (!mounted.current) return;
        setPlans(loaded.plans);
        if (loaded.purchases) setPurchases(loaded.purchases);
        setError(loaded.error);
        setStatus(loaded.error ? "error" : "ready");
    }, []);

    const load = useCallback(() => {
        if (available) void loadSubscription(productId).then(apply);
    }, [available, productId, apply]);

    useEffect(() => {
        mounted.current = true;
        if (enabled) load();
        return () => {
            mounted.current = false;
        };
    }, [enabled, load]);

    useEffect(() => {
        if (!available || !enabled) return;
        const handle = PlayBilling.addListener("purchasesUpdated", ({ purchases: updated }) => {
            recordPurchases(updated);
            // The update lists only what changed; ask for the whole picture.
            void refreshPurchases().then((all) => {
                if (all && mounted.current) setPurchases(all);
            });
        });
        return () => {
            void handle.then((h) => h.remove());
        };
    }, [available, enabled]);

    const active = activePurchaseFor(purchases, productId);
    const currentBasePlan = rememberedBasePlan(productId, active?.purchaseToken);
    const currentPlan = currentBasePlan ? plans.find((p) => p.basePlanId === currentBasePlan) : undefined;

    const subscribe = useCallback(
        async (plan: PlanOption): Promise<SubscribeOutcome> => {
            if (!available || busy || plan.basePlanId === currentPlan?.basePlanId) return "failed";
            setBusy(true);
            setError(null);
            try {
                const result = await PlayBilling.purchase({
                    productId: plan.productId,
                    offerToken: plan.offerToken,
                    oldPurchaseToken: active?.purchaseToken,
                    replacementMode: active ? replacementModeFor(currentPlan, plan) : undefined,
                });
                const all = await refreshPurchases();
                const now = all ?? result.purchases;
                if (result.outcome === "purchased") {
                    const bought = activePurchaseFor(result.purchases, productId) ?? activePurchaseFor(now, productId);
                    if (bought) rememberBasePlan(productId, bought.purchaseToken, plan.basePlanId);
                }
                if (mounted.current) setPurchases(now);
                return result.outcome;
            } catch (err) {
                const code = billingErrorCode(err);
                if (code === "already_owned") {
                    const all = await refreshPurchases();
                    if (mounted.current && all) setPurchases(all);
                }
                if (mounted.current) {
                    // A switch Play refuses is most likely to the plan already held,
                    // when this device doesn't know which that is.
                    setError(active && code === "developer_error"
                        ? t("Google Play couldn't change your plan. If you chose the amount you already have, there's nothing to change.")
                        : billingErrorMessage(code));
                }
                return "failed";
            } finally {
                if (mounted.current) setBusy(false);
            }
        },
        [available, busy, active, currentPlan, productId],
    );

    const manage = useCallback(() => {
        if (!available) return;
        PlayBilling.manageSubscriptions({ productId }).catch(() => {
            setError(billingErrorMessage("billing_unavailable"));
        });
    }, [available, productId]);

    return {
        status,
        plans,
        active,
        currentPlan,
        pending: hasPendingPurchase(purchases, productId),
        error,
        busy,
        subscribe,
        manage,
        reload: () => {
            setStatus("loading");
            setError(null);
            load();
        },
        clearError: () => setError(null),
    };
};
