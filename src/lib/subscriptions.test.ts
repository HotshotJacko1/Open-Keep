// Copyright (c) 2026. Licensed under AGPLv3.
import { describe, it, expect } from "vitest";
import type { BillingOffer, BillingProduct, BillingPurchase } from "@/lib/play-billing";
import {
    NO_ENTITLEMENTS,
    activePurchaseFor,
    entitlementsFromPurchases,
    hasPendingPurchase,
    isoPeriodDays,
    planOptions,
    priceTiers,
    readCachedEntitlements,
    rememberBasePlan,
    rememberedBasePlan,
    replacementModeFor,
    writeCachedEntitlements,
} from "@/lib/subscriptions";

const phase = (formattedPrice: string, micros: number, billingPeriod: string, cycles = 0) => ({
    formattedPrice,
    priceAmountMicros: micros,
    currencyCode: "GBP",
    billingPeriod,
    billingCycleCount: cycles,
    recurrenceMode: cycles ? 2 : 1,
});

const basePlan = (id: string, price: string, micros: number, period: string): BillingOffer => ({
    basePlanId: id,
    offerToken: `token-${id}`,
    offerTags: [],
    phases: [phase(price, micros, period)],
});

const trial = (id: string, price: string, micros: number, period: string, trialPeriod = "P7D"): BillingOffer => ({
    basePlanId: id,
    offerId: "free-trial-7d",
    offerToken: `token-${id}-trial`,
    offerTags: [],
    phases: [phase("Free", 0, trialPeriod, 1), phase(price, micros, period)],
});

const supporter = (offers: BillingOffer[]): BillingProduct => ({ productId: "supporter", name: "Open Keep Supporter", offers });

const purchase = (productId: string, overrides: Partial<BillingPurchase> = {}): BillingPurchase => ({
    productIds: [productId],
    purchaseToken: `pt-${productId}`,
    purchaseTime: 1_800_000_000_000,
    state: "purchased",
    acknowledged: true,
    autoRenewing: true,
    suspended: false,
    ...overrides,
});

const memoryStorage = () => {
    const data = new Map<string, string>();
    return {
        getItem: (k: string) => data.get(k) ?? null,
        setItem: (k: string, v: string) => void data.set(k, v),
    };
};

describe("Play subscription plans", () => {
    it("lists one option per base plan, monthly first, cheapest first", () => {
        const plans = planOptions(
            supporter([
                basePlan("yearly-499", "£4.99", 4_990_000, "P1Y"),
                basePlan("monthly-299", "£2.99", 2_990_000, "P1M"),
                basePlan("yearly-099", "£0.99", 990_000, "P1Y"),
                basePlan("monthly-099", "£0.99", 990_000, "P1M"),
            ]),
        );
        expect(plans.map((p) => p.basePlanId)).toEqual(["monthly-099", "monthly-299", "yearly-099", "yearly-499"]);
        expect(plans[2]).toMatchObject({ period: "year", price: "£0.99", trialDays: null, offerToken: "token-yearly-099" });
    });

    it("buys through the free trial offer when Play lists one for this account", () => {
        const [plan] = planOptions(
            supporter([basePlan("yearly-299", "£2.99", 2_990_000, "P1Y"), trial("yearly-299", "£2.99", 2_990_000, "P1Y")]),
        );
        expect(plan).toMatchObject({ trialDays: 7, offerToken: "token-yearly-299-trial", price: "£2.99" });
    });

    it("doesn't call an offer with a paid first phase a free trial", () => {
        const discounted: BillingOffer = {
            ...trial("monthly-299", "£2.99", 2_990_000, "P1M"),
            phases: [phase("£0.99", 990_000, "P1M", 1), phase("£2.99", 2_990_000, "P1M")],
        };
        const [plan] = planOptions(supporter([basePlan("monthly-299", "£2.99", 2_990_000, "P1M"), discounted]));
        expect(plan).toMatchObject({ trialDays: null, offerToken: "token-monthly-299" });
    });

    it("ignores an offer whose base plan Play didn't return, and odd billing periods", () => {
        const plans = planOptions(
            supporter([trial("yearly-999", "£9.99", 9_990_000, "P1Y"), basePlan("weekly", "£0.49", 490_000, "P1W")]),
        );
        expect(plans).toEqual([]);
    });

    it("pairs each yearly amount with the monthly plan at the same amount", () => {
        const tiers = priceTiers(
            planOptions(
                supporter([
                    basePlan("yearly-999", "£9.99", 9_990_000, "P1Y"),
                    basePlan("monthly-299", "£2.99", 2_990_000, "P1M"),
                    basePlan("yearly-099", "£0.99", 990_000, "P1Y"),
                    basePlan("monthly-099", "£0.99", 990_000, "P1M"),
                    basePlan("yearly-299", "£2.99", 2_990_000, "P1Y"),
                    basePlan("monthly-499", "£4.99", 4_990_000, "P1M"),
                ]),
            ),
        );
        expect(tiers.map((t) => [t.yearly.basePlanId, t.monthly?.basePlanId])).toEqual([
            ["yearly-099", "monthly-099"],
            ["yearly-299", "monthly-299"],
            ["yearly-999", undefined],
        ]);
    });

    it("reads ISO 8601 trial lengths", () => {
        expect(isoPeriodDays("P7D")).toBe(7);
        expect(isoPeriodDays("P1W")).toBe(7);
        expect(isoPeriodDays("P2W")).toBe(14);
        expect(isoPeriodDays("P1M")).toBe(30);
        expect(isoPeriodDays("nonsense")).toBeNull();
    });
});

describe("Play subscription entitlements", () => {
    it("counts only purchased, unsuspended subscriptions", () => {
        expect(entitlementsFromPurchases([purchase("supporter")])).toEqual({ supporter: true, cloud: false });
        expect(entitlementsFromPurchases([purchase("cloud")])).toEqual({ supporter: false, cloud: true });
        expect(entitlementsFromPurchases([purchase("supporter", { state: "pending" })])).toEqual(NO_ENTITLEMENTS);
        expect(entitlementsFromPurchases([purchase("supporter", { suspended: true })])).toEqual(NO_ENTITLEMENTS);
        expect(entitlementsFromPurchases([])).toEqual(NO_ENTITLEMENTS);
    });

    it("keeps a cancelled subscription until Play drops it at the end of the paid period", () => {
        expect(entitlementsFromPurchases([purchase("supporter", { autoRenewing: false })]).supporter).toBe(true);
    });

    it("finds the active and pending purchases for a product", () => {
        const purchases = [purchase("supporter", { state: "pending", purchaseToken: "p1" }), purchase("cloud")];
        expect(activePurchaseFor(purchases, "supporter")).toBeUndefined();
        expect(hasPendingPurchase(purchases, "supporter")).toBe(true);
        expect(activePurchaseFor(purchases, "cloud")?.purchaseToken).toBe("pt-cloud");
    });

    it("remembers entitlements between launches, and treats bad data as none", () => {
        const storage = memoryStorage();
        expect(readCachedEntitlements(storage)).toEqual(NO_ENTITLEMENTS);
        writeCachedEntitlements({ supporter: true, cloud: false }, storage);
        expect(readCachedEntitlements(storage)).toEqual({ supporter: true, cloud: false });
        storage.setItem("open-keep-entitlements", "{not json");
        expect(readCachedEntitlements(storage)).toEqual(NO_ENTITLEMENTS);
        storage.setItem("open-keep-entitlements", JSON.stringify({ supporter: "yes" }));
        expect(readCachedEntitlements(storage)).toEqual(NO_ENTITLEMENTS);
    });
});

describe("Changing Supporter amount", () => {
    const plans = planOptions(
        supporter([
            basePlan("monthly-099", "£0.99", 990_000, "P1M"),
            basePlan("yearly-299", "£2.99", 2_990_000, "P1Y"),
            basePlan("yearly-499", "£4.99", 4_990_000, "P1Y"),
            basePlan("yearly-999", "£9.99", 9_990_000, "P1Y"),
        ]),
    );
    const plan = (id: string) => plans.find((p) => p.basePlanId === id)!;

    // Play refuses WITH_TIME_PRORATION (the old mode) between base plans of one
    // subscription; these are the only two it accepts there.
    it("charges now for more, and starts a lower amount at the next renewal", () => {
        expect(replacementModeFor(plan("yearly-499"), plan("yearly-999"))).toBe("charge_full_price");
        expect(replacementModeFor(plan("yearly-499"), plan("yearly-299"))).toBe("without_proration");
    });

    it("compares monthly and yearly plans by what they cost over a year", () => {
        // £0.99 a month is £11.88 a year: more than £9.99 a year.
        expect(replacementModeFor(plan("yearly-999"), plan("monthly-099"))).toBe("charge_full_price");
        expect(replacementModeFor(plan("monthly-099"), plan("yearly-999"))).toBe("without_proration");
    });

    it("leaves the mode to Play when the current plan is unknown", () => {
        expect(replacementModeFor(undefined, plan("yearly-999"))).toBeUndefined();
    });

    it("remembers the plan bought on this device, only for that purchase", () => {
        const storage = memoryStorage();
        expect(rememberedBasePlan("supporter", "pt-1", storage)).toBeUndefined();
        rememberBasePlan("supporter", "pt-1", "yearly-499", storage);
        expect(rememberedBasePlan("supporter", "pt-1", storage)).toBe("yearly-499");
        // A switch gets a new purchase token; the old answer no longer applies.
        expect(rememberedBasePlan("supporter", "pt-2", storage)).toBeUndefined();
        expect(rememberedBasePlan("supporter", undefined, storage)).toBeUndefined();
        expect(rememberedBasePlan("cloud", "pt-1", storage)).toBeUndefined();
        storage.setItem("open-keep-subscription-plans", "{not json");
        expect(rememberedBasePlan("supporter", "pt-1", storage)).toBeUndefined();
    });
});
