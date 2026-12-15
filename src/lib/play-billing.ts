// Copyright (c) 2026. Licensed under AGPLv3.
import { Capacitor, registerPlugin, type PluginListenerHandle } from "@capacitor/core";
import { APP_FLAVOR } from "@/lib/build-flavor";

/**
 * Google Play Billing, through PlayBillingPlugin.kt (Android, Play flavor only).
 * src/lib/subscriptions.ts turns these raw shapes into plans and entitlements;
 * UI code should go through that module and src/hooks/use-subscriptions.ts.
 */

export interface BillingPricingPhase {
    formattedPrice: string;
    priceAmountMicros: number;
    currencyCode: string;
    /** ISO 8601 duration: P7D, P1W, P1M, P1Y. */
    billingPeriod: string;
    /** 0 for a phase that repeats until cancelled. */
    billingCycleCount: number;
    /** 1 infinite, 2 finite, 3 non-recurring (Play's RecurrenceMode). */
    recurrenceMode: number;
}

/** A base plan (no offerId) or one of its offers that this Google account can use. */
export interface BillingOffer {
    basePlanId: string;
    offerId?: string;
    offerToken: string;
    offerTags: string[];
    phases: BillingPricingPhase[];
}

export interface BillingProduct {
    productId: string;
    name: string;
    offers: BillingOffer[];
}

export interface BillingPurchase {
    productIds: string[];
    purchaseToken: string;
    orderId?: string;
    purchaseTime: number;
    state: "purchased" | "pending" | "unspecified";
    acknowledged: boolean;
    autoRenewing: boolean;
    suspended: boolean;
}

export interface PurchaseResult {
    outcome: "purchased" | "pending" | "cancelled";
    purchases: BillingPurchase[];
}

/** The `code` a rejected call carries (PlayBillingPlugin.codeName). */
export type BillingErrorCode =
    | "already_owned"
    | "item_unavailable"
    | "billing_unavailable"
    | "network"
    | "developer_error"
    | "product_not_loaded"
    | "busy"
    | "unavailable"
    | "invalid_argument"
    | "error";

/**
 * How a switch between base plans of one subscription is charged; the only two
 * Play accepts there. Left out, Play uses the base plan's Play Console default.
 * - charge_full_price: switches now and charges the new price now.
 * - without_proration: switches now; the new price starts at the next renewal.
 */
export type ReplacementMode = "charge_full_price" | "without_proration";

interface PlayBillingPlugin {
    getProducts(options: { productIds: string[] }): Promise<{ products: BillingProduct[]; unfetched: string[] }>;
    purchase(options: {
        productId: string;
        offerToken: string;
        oldPurchaseToken?: string;
        replacementMode?: ReplacementMode;
    }): Promise<PurchaseResult>;
    getPurchases(): Promise<{ purchases: BillingPurchase[] }>;
    manageSubscriptions(options: { productId?: string }): Promise<void>;
    addListener(
        event: "purchasesUpdated",
        listener: (data: { purchases: BillingPurchase[] }) => void,
    ): Promise<PluginListenerHandle>;
}

export const PlayBilling = registerPlugin<PlayBillingPlugin>("PlayBilling");

/**
 * Only the Play build on Android has the plugin: not F-Droid (no billing
 * library), not iOS, the web app, the desktop app or self-hosting.
 */
export const isPlayBillingAvailable = (): boolean =>
    APP_FLAVOR === "play" &&
    Capacitor.getPlatform() === "android" &&
    Capacitor.isPluginAvailable("PlayBilling");

export const billingErrorCode = (err: unknown): BillingErrorCode => {
    const code = (err as { code?: unknown } | null)?.code;
    return typeof code === "string" ? (code as BillingErrorCode) : "error";
};
