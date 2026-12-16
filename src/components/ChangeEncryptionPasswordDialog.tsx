// Copyright (c) 2026. Licensed under AGPLv3.
import React, { useState, useEffect } from "react";
import { t } from "@/i18n";
import { getLockRemainingMs, recordFailedAttempt, clearFailedAttempts, lockoutMessage } from "@/lib/pin-attempts";
import {
    Dialog,
    DialogContent,
    DialogDescription,
    DialogHeader,
    DialogTitle,
} from "@/components/ui/dialog";
import { Label } from "@/components/ui/label";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { showSuccess, showError } from "@/utils/toast";
import { ArrowLeft } from "lucide-react";
import { changeEncryptionPassword, verifyEncryptionPin } from "@/lib/encryption-pin";
import { getSessionPin, isPinKeyEnabled, setSessionPin } from "@/lib/pin";
import { checkEncryptionPassword, isV2Migrated, validateNewPassword } from "@/lib/cloud-key-v2";
import { useBackToClose } from "@/hooks/use-back-to-close";

interface ChangeEncryptionPasswordDialogProps {
    isOpen: boolean;
    onClose: () => void;
}

/**
 * A new encryption password (docs/plans/encryption-password.md). Asks for the
 * current one, and for this device's PIN when its key is locked with one that
 * hasn't been typed this session.
 */
const ChangeEncryptionPasswordDialog: React.FC<ChangeEncryptionPasswordDialogProps> = ({ isOpen, onClose }) => {
    const [current, setCurrent] = useState("");
    const [pin, setPin] = useState("");
    const [needsPin, setNeedsPin] = useState(false);
    const [password, setPassword] = useState("");
    const [confirmPassword, setConfirmPassword] = useState("");
    const [isLoading, setIsLoading] = useState(false);

    useEffect(() => {
        if (isOpen) {
            // eslint-disable-next-line react-hooks/set-state-in-effect -- resets local form state each time the dialog opens (intentional)
            setCurrent("");
            setPin("");
            setNeedsPin(isPinKeyEnabled() && !getSessionPin());
            setPassword("");
            setConfirmPassword("");
            setIsLoading(false);
        }
    }, [isOpen]);

    useBackToClose("change-encryption-password", isOpen, onClose);

    const handleChange = async () => {
        const lockRemaining = getLockRemainingMs();
        if (lockRemaining > 0) {
            showError(lockoutMessage(lockRemaining));
            return;
        }
        const validationError = validateNewPassword(password, confirmPassword);
        if (validationError) {
            showError(validationError);
            return;
        }

        setIsLoading(true);
        try {
            const fail = (message: string) => {
                const state = recordFailedAttempt();
                showError(state.locked ? lockoutMessage(state.remainingMs) : message);
            };
            let devicePin = isPinKeyEnabled() ? getSessionPin() : "";
            if (devicePin === null) {
                if (!(await verifyEncryptionPin(pin))) return fail(t("Incorrect PIN"));
                devicePin = pin;
            }
            // With no key file to check against: set up before the split and not
            // synced since, the password is still this device's PIN; otherwise it was
            // changed on another device, and this one can't check it.
            const known = await checkEncryptionPassword(current);
            const isCurrent = known ?? (devicePin !== "" && !isV2Migrated() ? current.trim() === devicePin : true);
            if (!isCurrent) return fail(t("Current encryption password is incorrect"));
            clearFailedAttempts();
            if (devicePin) setSessionPin(devicePin);
            await changeEncryptionPassword(devicePin, password);
            showSuccess(t("Encryption password changed. It's saved to the cloud on the next sync."));
            onClose();
        } catch (error) {
            console.error(error);
            showError(t("Failed to change the encryption password. Please try again."));
        } finally {
            setIsLoading(false);
        }
    };

    const ready = current && (pin || !needsPin) && password && confirmPassword;

    return (
        <Dialog open={isOpen} onOpenChange={onClose}>
            <DialogContent className="w-[calc(100%-2rem)] sm:max-w-[425px] rounded-dialog text-text-primary">
                <DialogHeader className="flex flex-row items-center gap-2 space-y-0 text-start">
                    <Button variant="ghost" size="icon" onClick={onClose} className="touch-target shrink-0 mt-0 h-8 w-8">
                        <ArrowLeft className="h-5 w-5 text-secondary rtl:-scale-x-100" />
                        <span className="sr-only">{t("Back")}</span>
                    </Button>
                    <DialogTitle>{t("Change encryption password")}</DialogTitle>
                </DialogHeader>
                <DialogDescription className="text-sm">
                    {t("The encryption password protects your notes in the cloud. You need it to set up sync on another device or after a reset. Your other devices keep syncing without it.")}
                </DialogDescription>
                <div className="grid gap-4 py-2">
                    <div className="flex flex-col gap-2">
                        <Label htmlFor="current-encryption-password">{t("Current encryption password")}</Label>
                        <Input
                            id="current-encryption-password"
                            type="password"
                            autoComplete="current-password"
                            value={current}
                            onChange={(e) => setCurrent(e.target.value)}
                            disabled={isLoading}
                        />
                    </div>
                    {needsPin && (
                        <div className="flex flex-col gap-2">
                            <Label htmlFor="password-change-pin">{t("Your PIN")}</Label>
                            <Input
                                id="password-change-pin"
                                dir="ltr"
                                className="rtl:text-right"
                                type="password"
                                inputMode="numeric"
                                pattern="[0-9]*"
                                value={pin}
                                onChange={(e) => setPin(e.target.value)}
                                placeholder={t("Enter current PIN")}
                                disabled={isLoading}
                                maxLength={6}
                            />
                        </div>
                    )}
                    <div className="flex flex-col gap-2">
                        <Label htmlFor="new-encryption-password">{t("New encryption password")}</Label>
                        <Input
                            id="new-encryption-password"
                            type="password"
                            autoComplete="new-password"
                            value={password}
                            onChange={(e) => setPassword(e.target.value)}
                            placeholder={t("At least 8 characters")}
                            disabled={isLoading}
                        />
                    </div>
                    <div className="flex flex-col gap-2">
                        <Label htmlFor="confirm-new-encryption-password">{t("Confirm encryption password")}</Label>
                        <Input
                            id="confirm-new-encryption-password"
                            type="password"
                            autoComplete="new-password"
                            value={confirmPassword}
                            onChange={(e) => setConfirmPassword(e.target.value)}
                            onKeyDown={(e) => {
                                if (e.key === "Enter" && !isLoading && ready) handleChange();
                            }}
                            placeholder={t("Retype password")}
                            disabled={isLoading}
                        />
                    </div>
                </div>
                <Button onClick={handleChange} disabled={isLoading || !ready} className="w-full">
                    {isLoading ? t("Changing...") : t("Change encryption password")}
                </Button>
            </DialogContent>
        </Dialog>
    );
};

export default ChangeEncryptionPasswordDialog;
