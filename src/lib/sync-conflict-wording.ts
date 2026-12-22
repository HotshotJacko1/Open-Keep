// Copyright (c) 2026. Licensed under AGPLv3.
import { t } from "@/i18n";

/** A provider's name in a sentence. Folder sync has no name of its own. */
export const providerInText = (name: string): string => (name === "Folder" ? t("your sync folder") : name);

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
        ? t("Your PIN locks the key to your notes on this device. Enter it to start syncing with {{provider}}.", { provider })
        : t("Your PIN locks the key to your notes on this device. Enter it to keep syncing with {{provider}}.", { provider });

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
            explanation: t("This device encrypts your cloud notes with your encryption password, but the copy in {{provider}} isn't encrypted. Encryption applies to all your synced devices together, so choose one setting for all of them:", { provider }),
            turnOffHere: t("<b>Turn off here too:</b> this device stops encrypting your cloud notes, like the cloud copy. Your PIN and App Lock stay as they are."),
            turnOnForAll: t("<b>Turn on for all devices:</b> the cloud copy is protected with your encryption password. Any other devices using it will ask for it on their next sync."),
            turnOnForAllButton: t("Turn On Encryption for All Devices"),
        }
        : {
            title: t("Encryption was turned off on another device"),
            explanation: t("The copy in {{provider}} is no longer protected by your encryption password. Encryption applies to all your synced devices together, so choose one setting for all of them:", { provider }),
            turnOffHere: t("<b>Turn off here too:</b> this device stops encrypting your cloud notes, like the other one. Your PIN and App Lock stay as they are."),
            turnOnForAll: t("<b>Turn back on for all devices:</b> the cloud copy is protected with your encryption password again. Your other devices will ask for it on their next sync."),
            turnOnForAllButton: t("Turn Encryption Back On for All Devices"),
        };
