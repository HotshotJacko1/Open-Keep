// Copyright (c) 2026. Licensed under AGPLv3.

/**
 * The one form of a cloud master key payload: base64 without whitespace, whether
 * it arrives plain, JSON-stringified or line-wrapped.
 *
 * Android's KeyManager wraps it (Base64.DEFAULT), with a line break inside and
 * one at the end. iOS can't decode base64 with line breaks, and the sync compares
 * the cloud's copy with stored ones, so every payload goes through here: when
 * it's exported, read from the cloud, or read back from this device.
 */
export const normalizeCloudMasterKeyPayload = (raw: string | null | undefined): string | null => {
    if (!raw) return null;

    let payload = raw.trim();
    if (!payload) return null;

    if (payload.startsWith('"') && payload.endsWith('"')) {
        try {
            const parsed = JSON.parse(payload);
            if (typeof parsed === "string") {
                payload = parsed;
            }
        } catch {
            // Keep original payload if it isn't valid JSON.
        }
    }

    return payload.replace(/\s+/g, "") || null;
};
