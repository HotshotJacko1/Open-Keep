// Copyright (c) 2026. Licensed under AGPLv3.
import { Capacitor } from "@capacitor/core";
import { InAppReview } from "@capacitor-community/in-app-review";
import { isStoreReviewAvailable } from "@/lib/build-flavor";

/**
 * Asks the store to show its own rating card (Google Play In-App Review on
 * Android, StoreKit on iOS); does nothing on web, desktop and the F-Droid
 * build, which doesn't have the native plugin. The stores limit how often the
 * card shows and don't say whether it did or whether the person rated, so
 * never put this behind a "Rate us" button. Never throws.
 */
export const requestAppReview = async (): Promise<void> => {
    if (!isStoreReviewAvailable || !Capacitor.isNativePlatform()) return;
    try {
        await InAppReview.requestReview();
    } catch (err) {
        // E.g. an Android device without the Play Store. Nothing to tell the person.
        console.warn("Couldn't request a store review:", err);
    }
};
