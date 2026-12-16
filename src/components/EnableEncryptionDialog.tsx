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
import { ArrowLeft, Lock } from "lucide-react";
import { enableEncryption, verifyEncryptionPin } from "@/lib/encryption-pin";
import { getSessionPin, isPinKeyEnabled, setSessionPin } from "@/lib/pin";
import { validateNewPassword } from "@/lib/cloud-key-v2";
import { useBackToClose } from "@/hooks/use-back-to-close";
import { hasNativeStorage } from "@/lib/platform";

// On web, notes in this browser's storage are not encrypted at rest (C1-21):
// encryption covers cloud copies and images only. Android, iOS and desktop store notes in SQLCipher.
const isNative = hasNativeStorage();

interface EnableEncryptionDialogProps {
    isOpen: boolean;
    onClose: () => void;
}

const EnableEncryptionDialog: React.FC<EnableEncryptionDialogProps> = ({ isOpen, onClose }) => {
    // Asked for only when this device's key is locked with a PIN that hasn't been typed this session.
    const [pin, setPin] = useState("");
    const [needsPin, setNeedsPin] = useState(false);
    const [password, setPassword] = useState("");
    const [confirmPassword, setConfirmPassword] = useState("");
    const [isLoading, setIsLoading] = useState(false);
    const [isSuccessView, setIsSuccessView] = useState(false);

    useEffect(() => {
        if (isOpen) {
            // eslint-disable-next-line react-hooks/set-state-in-effect -- resets local form state each time the dialog opens (intentional)
            setPin("");
            setNeedsPin(isPinKeyEnabled() && !getSessionPin());
            setPassword("");
            setConfirmPassword("");
            setIsLoading(false);
            setIsSuccessView(false);
        }
    }, [isOpen]);

    useBackToClose("enable-encryption", isOpen, onClose);

    const handleEnable = async () => {
        const validationError = validateNewPassword(password, confirmPassword);
        if (validationError) {
            showError(validationError);
            return;
        }

        setIsLoading(true);
        try {
            // The key files are made from this device's key, which its PIN may lock.
            let devicePin = isPinKeyEnabled() ? getSessionPin() : "";
            if (devicePin === null) {
                if (!(await verifyEncryptionPin(pin))) {
                    showError(t("Incorrect PIN"));
                    return;
                }
                devicePin = pin;
                setSessionPin(pin);
            }
            await enableEncryption(devicePin, password);
            showSuccess(t("Encryption enabled successfully"));
            setIsSuccessView(true);
        } catch (error) {
            console.error(error);
            showError(t("Failed to enable encryption. Please try again."));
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
                    {!isSuccessView && (
                        <Button variant="ghost" size="icon" onClick={onClose} className="touch-target shrink-0 mt-0 h-8 w-8">
                            <ArrowLeft className="h-5 w-5 text-secondary rtl:-scale-x-100" />
                            <span className="sr-only">{t("Back")}</span>
                        </Button>
                    )}
                    <DialogTitle>{isSuccessView ? t("Encryption Enabled") : t("Enable Encryption")}</DialogTitle>
                </DialogHeader>

                {isSuccessView ? (
                    <div className="grid gap-4 py-4 text-center">
                        <div className="w-12 h-12 bg-success/10 rounded-full flex items-center justify-center mx-auto mb-2">
                            <Lock className="w-6 h-6 text-success" />
                        </div>
                        <p className="text-sm">
                            {isNative
                                ? t("Your images are now encrypted, and your cloud copy is as soon as the next sync finishes.")
                                : t("Your images are now encrypted, and your cloud copy is as soon as the next sync finishes. Notes stored in this browser are not encrypted.")}
                        </p>
                        <p className="text-sm font-medium text-destructive">
                            {t("Keep your encryption password somewhere safe. You need it to set up sync on another device or after a reset, and it can't be recovered.")}
                        </p>
                        <Button onClick={onClose} className="w-full mt-2">
                            {t("I have saved my password")}
                        </Button>
                    </div>
                ) : (
                    <>
                        <div className="grid gap-4 py-4">
                            <div className="flex flex-col items-center justify-center text-center space-y-2 mb-2">
                                <div className="w-12 h-12 bg-primary/10 rounded-full flex items-center justify-center mb-2">
                                    <Lock className="w-6 h-6 text-primary" />
                                </div>
                                <DialogDescription className="text-sm">
                                    {isNative
                                        ? t("Choose an encryption password. It protects your notes in the cloud, and you need it to sync another device.")
                                        : t("Choose an encryption password. It protects your cloud notes and images, and you need it to sync another device. Notes stored in this browser stay unencrypted.")}
                                    <br />
                                    <span className="text-destructive font-medium">{t("Warning: If you lose the encryption password, your cloud notes cannot be recovered.")}</span>
                                </DialogDescription>
                            </div>

                            {needsPin && (
                                <div className="flex flex-col gap-2">
                                    <Label htmlFor="device-pin">{t("Your PIN")}</Label>
                                    <Input
                                        id="device-pin"
                                        dir="ltr"
                                        className="rtl:text-right"
                                        type="password"
                                        inputMode="numeric"
                                        pattern="[0-9]*"
                                        value={pin}
                                        onChange={(e) => setPin(e.target.value)}
                                        placeholder={t("Enter current PIN to confirm")}
                                        disabled={isLoading}
                                        maxLength={6}
                                    />
                                </div>
                            )}

                            <div className="flex flex-col gap-2">
                                <Label htmlFor="encryption-password">{t("Encryption password")}</Label>
                                <Input
                                    id="encryption-password"
                                    type="password"
                                    autoComplete="new-password"
                                    value={password}
                                    onChange={(e) => setPassword(e.target.value)}
                                    placeholder={t("At least 8 characters")}
                                    disabled={isLoading}
                                />
                            </div>

                            <div className="flex flex-col gap-2">
                                <Label htmlFor="confirm-encryption-password">{t("Confirm encryption password")}</Label>
                                <Input
                                    id="confirm-encryption-password"
                                    type="password"
                                    autoComplete="new-password"
                                    value={confirmPassword}
                                    onChange={(e) => setConfirmPassword(e.target.value)}
                                    onKeyDown={(e) => {
                                        if (e.key === "Enter" && !isLoading && (pin || !needsPin) && password && confirmPassword) {
                                            handleEnable();
                                        }
                                    }}
                                    placeholder={t("Retype password")}
                                    disabled={isLoading}
                                />
                            </div>
                        </div>
                        <div className="flex flex-col items-center mt-2">
                            <Button onClick={handleEnable} disabled={isLoading || (needsPin && !pin) || !password || !confirmPassword} className="w-full">
                                {isLoading ? t("Enabling...") : t("Enable Encryption")}
                            </Button>
                        </div>
                    </>
                )}
            </DialogContent>
        </Dialog>
    );
};

export default EnableEncryptionDialog;
