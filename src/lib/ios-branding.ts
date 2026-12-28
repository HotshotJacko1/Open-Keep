// Copyright (c) 2026. Licensed under AGPLv3.
import { Capacitor } from "@capacitor/core";

/**
 * Whether to use the App Store version's own look: no light bulb, no logos of
 * other companies and no mention of Google Keep. App Review asked for these to
 * go (guideline 4.1, December 2026). Every place that differs is listed in
 * docs/ios-differences.md; keep that file up to date when adding one.
 */
export const usesIosBranding = (): boolean => Capacitor.getPlatform() === "ios";
