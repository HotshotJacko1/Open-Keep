// Copyright (c) 2026. Licensed under AGPLv3.
import { t } from "@/i18n";

/**
 * The words on the sync conflict panels that depend on whether this device has
 * synced with the provider before. On a first connect nothing "changed" and no
 * other device "turned encryption off": the cloud copy was simply never in step
 * with this device (for example a key from the system keyring, so no PIN typed
 * yet, or an account only unencrypted devices used). The choices are the same
 * either way; only the explanation differs.
 *
 * `firstConnect` is true while the provider has no last-synced time on this device.
 */
export const pinRequiredText = (provider: string, firstConnect: boolean): string =>
    firstConnect
        ? t("Your notes are encrypted. Enter this device's encryption PIN to start syncing with {{provider}}.", { provider })
        : t("Your notes are encrypted, and the key stored in {{provider}} has changed since this device last checked it. Enter this device's encryption PIN to keep syncing.", { provider });

export interface EncryptionOffWording {
    title: string;
    explanation: string;
    /** Rich text: <b>…</b> marks the choice's name. */
    turnOffHere: string;
    /** Rich text: <b>…</b> marks the choice's name. */
    turnOnForAll: string;
    turnOnForAllButton: string;
}

export const encryptionOffWording = (provider: string, firstConnect: boolean): EncryptionOffWording =>
    firstConnect
        ? {
            title: t("The copy in {{provider}} isn't encrypted", { provider }),
            explanation: t("This device protects your notes with a PIN, but the copy in {{provider}} has no PIN. Encryption applies to all your synced devices together, so choose one setting for all of them:", { provider }),
            turnOffHere: t("<b>Turn off here too:</b> this device stops using a PIN, like the cloud copy."),
            turnOnForAll: t("<b>Turn on for all devices:</b> the cloud copy is protected with this device's PIN. Any other devices using it will ask for the PIN on their next sync."),
            turnOnForAllButton: t("Turn On Encryption for All Devices"),
        }
        : {
            title: t("Encryption was turned off on another device"),
            explanation: t("The copy in {{provider}} is no longer protected by a PIN. Encryption applies to all your synced devices together, so choose one setting for all of them:", { provider }),
            turnOffHere: t("<b>Turn off here too:</b> this device stops using a PIN, like the other one."),
            turnOnForAll: t("<b>Turn back on for all devices:</b> the cloud copy is protected with this device's PIN again. Your other devices will ask for it on their next sync."),
            turnOnForAllButton: t("Turn Encryption Back On for All Devices"),
        };
