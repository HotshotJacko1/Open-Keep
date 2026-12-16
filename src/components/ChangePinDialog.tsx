// Copyright (c) 2026. Licensed under AGPLv3.
import React, { useState, useEffect } from "react";
import { t } from "@/i18n";
import { getLockRemainingMs, recordFailedAttempt, clearFailedAttempts, lockoutMessage } from "@/lib/pin-attempts";
import {
    Dialog,
    DialogContent,
    DialogHeader,
    DialogTitle,
} from "@/components/ui/dialog";
import { Label } from "@/components/ui/label";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { showSuccess, showError } from "@/utils/toast";
import { ArrowLeft } from "lucide-react";
import { changeDevicePin, verifyEncryptionPin } from "@/lib/encryption-pin";
import { isEncryptionEnabled } from "@/lib/pin";
import { validateNewPin } from "@/lib/pin";
import { resetAppState } from "@/lib/reset-app-state";
import ResetDialog from "./ResetDialog";
import { useBackToClose } from "@/hooks/use-back-to-close";

interface ChangePinDialogProps {
    isOpen: boolean;
    onClose: () => void;
}

const ChangePinDialog: React.FC<ChangePinDialogProps> = ({ isOpen, onClose }) => {
    const [currentPin, setCurrentPin] = useState("");
    const [newPin, setNewPin] = useState("");
    const [confirmPin, setConfirmPin] = useState("");
    const [isLoading, setIsLoading] = useState(false);
    const [isResetDialogOpen, setIsResetDialogOpen] = useState(false);
    const [isResetting, setIsResetting] = useState(false);

    useEffect(() => {
        if (isOpen) {
            // eslint-disable-next-line react-hooks/set-state-in-effect -- resets local form state each time the dialog opens (intentional)
            setCurrentPin("");
            setNewPin("");
            setConfirmPin("");
            setIsLoading(false);
        }
    }, [isOpen]);

    useBackToClose("change-pin", isOpen, onClose);

    const handleChangePin = async () => {
        if (!currentPin) {
            showError(t("Please enter your current PIN"));
            return;
        }

        const lockRemaining = getLockRemainingMs();
        if (lockRemaining > 0) {
            showError(lockoutMessage(lockRemaining));
            return;
        }

        const validationError = validateNewPin(newPin, confirmPin, { currentPin });
        if (validationError) {
            showError(validationError);
            return;
        }

        setIsLoading(true);
        try {
            // Verified by unwrapping the key with it, not by comparing to a stored copy.
            if (!(await verifyEncryptionPin(currentPin))) {
                const state = recordFailedAttempt();
                showError(
                    state.locked
                        ? lockoutMessage(state.remainingMs)
                        : t("Current PIN is incorrect")
                );
                return;
            }
            clearFailedAttempts();

            // One native re-key; there is no stored PIN left to update alongside it.
            await changeDevicePin(currentPin, newPin);

            showSuccess(t("PIN changed"));
            onClose();
        } catch (error) {
            console.error(error);
            showError(t("Failed to change PIN. Please try again."));
        } finally {
            setIsLoading(false);
        }
    };

    const handleForgotPin = async () => {
        setIsResetDialogOpen(true);
    };

    const confirmReset = async () => {
        setIsResetting(true);
        try {
            // This device's notes can't be opened without the PIN, so they go. The
            // cloud copy stays: it opens with the encryption password, not the PIN.
            await resetAppState({ deleteCloudData: false });

            showSuccess(t("App reset successfully"));
            
            // Bypass onClose() so window.history.back() isn't triggered from the cleanup
            // Use reload inside a timeout to prevent the current state from lingering in history 
            // and bypassing the back button lock
            setTimeout(() => {
                window.location.reload();
            }, 100);
        } catch (e) {
            console.error(e);
            showError(t("Failed to reset app"));
        } finally {
            setIsResetting(false);
            setIsResetDialogOpen(false);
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
                    <DialogTitle>{t("Change PIN")}</DialogTitle>
                </DialogHeader>
                <div className="grid gap-4 py-4">
                    {isEncryptionEnabled() && (
                        <p className="text-sm text-muted-foreground">
                            {t("This changes the PIN that opens Open Keep on this device. Your encryption password stays the same.")}
                        </p>
                    )}
                    <div className="flex flex-col gap-2">
                        <Label htmlFor="current-pin">{t("Current PIN")}</Label>
                        <Input
                            id="current-pin"
                            dir="ltr"
                            className="rtl:text-right"
                            type="password"
                            inputMode="numeric"
                            pattern="[0-9]*"
                            value={currentPin}
                            onChange={(e) => setCurrentPin(e.target.value)}
                            placeholder={t("Enter current PIN")}
                            disabled={isLoading}
                            maxLength={6}
                        />
                    </div>

                    <div className="flex flex-col gap-2">
                        <Label htmlFor="new-pin">{t("New PIN")}</Label>
                        <Input
                            id="new-pin"
                            dir="ltr"
                            className="rtl:text-right"
                            type="password"
                            inputMode="numeric"
                            pattern="[0-9]*"
                            value={newPin}
                            onChange={(e) => setNewPin(e.target.value)}
                            placeholder={t("4 digits")}
                            disabled={isLoading}
                            maxLength={4}
                        />
                    </div>

                    <div className="flex flex-col gap-2">
                        <Label htmlFor="confirm-pin">{t("Confirm New PIN")}</Label>
                        <Input
                            id="confirm-pin"
                            dir="ltr"
                            className="rtl:text-right"
                            type="password"
                            inputMode="numeric"
                            pattern="[0-9]*"
                            value={confirmPin}
                            onChange={(e) => setConfirmPin(e.target.value)}
                            onKeyDown={(e) => {
                                if (e.key === "Enter" && !isLoading && currentPin && newPin && confirmPin) {
                                    handleChangePin();
                                }
                            }}
                            placeholder={t("Retype new PIN")}
                            disabled={isLoading}
                            maxLength={4}
                        />
                    </div>
                </div>
                <div className="flex flex-col items-center mt-2">
                    <Button variant="link" className="text-muted-foreground text-sm mb-2" onClick={handleForgotPin}>
                        {t("Forgot PIN?")}
                    </Button>
                    <Button onClick={handleChangePin} disabled={isLoading || !currentPin || !newPin || !confirmPin} className="w-full">
                        {isLoading ? t("Changing...") : t("Change PIN")}
                    </Button>
                </div>
                <ResetDialog
                    isOpen={isResetDialogOpen}
                    onOpenChange={setIsResetDialogOpen}
                    onConfirm={confirmReset}
                    isResetting={isResetting}
                    isEncryptionEnabled
                />
            </DialogContent>
        </Dialog>
    );
};

export default ChangePinDialog;
