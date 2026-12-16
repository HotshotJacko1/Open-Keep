// Copyright (c) 2026. Licensed under AGPLv3.
import React, { useState, useEffect } from "react";
import { t } from "@/i18n";
import {
    Dialog,
    DialogContent,
    DialogHeader,
    DialogTitle,
    DialogDescription,
} from "@/components/ui/dialog";
import { Label } from "@/components/ui/label";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { showSuccess, showError } from "@/utils/toast";
import { ArrowLeft, Unlock } from "lucide-react";
import { requestCloudSync } from "@/lib/cloud-sync-state";
import { disableEncryption } from "@/lib/encryption-pin";
import { checkEncryptionPassword, isV2Migrated } from "@/lib/cloud-key-v2";
import { getSessionPin, isPinKeyEnabled } from "@/lib/pin";
import { getLockRemainingMs, recordFailedAttempt, clearFailedAttempts, lockoutMessage } from "@/lib/pin-attempts";
import { BIOMETRICS_ENABLED_KEY, isAppLockEnabled } from "@/lib/pin";
import { useBackToClose } from "@/hooks/use-back-to-close";
import { hasNativeStorage } from "@/lib/platform";

// On web, notes in this browser's storage were never encrypted (C1-21), so only
// images and the cloud copy change. Android, iOS and desktop keep notes in SQLCipher either way.
const isNative = hasNativeStorage();

interface DisableEncryptionDialogProps {
    isOpen: boolean;
    onClose: () => void;
    onSuccess: () => void;
}

const DisableEncryptionDialog: React.FC<DisableEncryptionDialogProps> = ({ isOpen, onClose, onSuccess }) => {
    const [currentPin, setCurrentPin] = useState("");
    const [isLoading, setIsLoading] = useState(false);

    useEffect(() => {
        if (isOpen) {
            // eslint-disable-next-line react-hooks/set-state-in-effect -- resets local form state each time the dialog opens (intentional)
            setCurrentPin("");
            setIsLoading(false);
        }
    }, [isOpen]);

    useBackToClose("disable-encryption", isOpen, onClose);

    const handleDisable = async () => {
        if (!currentPin) return;

        const lockRemaining = getLockRemainingMs();
        if (lockRemaining > 0) {
            showError(lockoutMessage(lockRemaining));
            return;
        }

        setIsLoading(true);
        try {
            // Verified by unwrapping a key file with it. With none to check against:
            // set up before the split and not synced since, the password is still this
            // device's PIN; otherwise a password changed elsewhere, which this device
            // can't check (turning encryption off needs no secret anyway).
            const known = await checkEncryptionPassword(currentPin);
            const sessionPin = isPinKeyEnabled() ? getSessionPin() : null;
            if (!(known ?? (sessionPin && !isV2Migrated() ? currentPin.trim() === sessionPin : true))) {
                const state = recordFailedAttempt();
                showError(
                    state.locked
                        ? lockoutMessage(state.remainingMs)
                        : t("Current encryption password is incorrect")
                );
                return;
            }
            clearFailedAttempts();

            // The cloud copy is uploaded unencrypted from the next sync. App Lock and its PIN stay as they are.
            await disableEncryption();
            // Other devices learn of it from the cloud copy, so send that now.
            requestCloudSync();

            showSuccess(t("Encryption disabled successfully"));
            onSuccess();
            onClose();
        } catch (error) {
            console.error(error);
            showError(t("Failed to disable encryption. Please try again."));
        } finally {
            setIsLoading(false);
        }
    };

    return (
        <Dialog open={isOpen} onOpenChange={onClose}>
            <DialogContent
                aria-describedby={undefined}
                className="w-[calc(100%-2rem)] sm:max-w-[425px] rounded-dialog text-text-primary"
            >
                <DialogHeader className="flex flex-row items-center gap-2 space-y-0 text-start">
                    <Button variant="ghost" size="icon" onClick={onClose} className="touch-target shrink-0 mt-0 h-8 w-8">
                        <ArrowLeft className="h-5 w-5 text-secondary rtl:-scale-x-100" />
                        <span className="sr-only">{t("Back")}</span>
                    </Button>
                    <DialogTitle>{t("Disable Encryption")}</DialogTitle>
                </DialogHeader>
                <div className="grid gap-4 py-4">
                    <div className="flex flex-col items-center justify-center text-center space-y-2 mb-2">
                        <div className="w-12 h-12 bg-destructive/10 rounded-full flex items-center justify-center mb-2">
                            <Unlock className="w-6 h-6 text-destructive" />
                        </div>
                        <DialogDescription className="text-sm">
                            {isNative
                                ? t("Anything you sync to the cloud will be uploaded unencrypted, and images on this device will no longer be encrypted.")
                                : t("Images stored in this browser will no longer be encrypted, and anything you sync to the cloud will be uploaded unencrypted.")}
                            {isAppLockEnabled() && (
                                <>
                                    <br />
                                    <br />
                                    {localStorage.getItem(BIOMETRICS_ENABLED_KEY) === "true"
                                        ? t("App Lock and biometric unlock stay on, using your current PIN.")
                                        : t("App Lock stays on, using your current PIN.")}
                                </>
                            )}
                        </DialogDescription>
                    </div>

                    <div className="flex flex-col gap-2">
                        <Label htmlFor="current-pin">{t("Current encryption password")}</Label>
                        <Input
                            id="current-pin"
                            type="password"
                            autoComplete="current-password"
                            value={currentPin}
                            onChange={(e) => setCurrentPin(e.target.value)}
                            onKeyDown={(e) => {
                                if (e.key === "Enter" && !isLoading && currentPin) {
                                    handleDisable();
                                }
                            }}
                            disabled={isLoading}
                        />
                    </div>
                </div>
                <div className="flex flex-col items-center mt-2">
                    <Button variant="destructive" onClick={handleDisable} disabled={isLoading || !currentPin} className="w-full">
                        {isLoading ? t("Disabling...") : t("Disable Encryption")}
                    </Button>
                </div>
            </DialogContent>
        </Dialog>
    );
};

export default DisableEncryptionDialog;
