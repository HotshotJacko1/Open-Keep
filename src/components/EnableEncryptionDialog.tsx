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
import { enableEncryption } from "@/lib/encryption-pin";
import { validateNewPin } from "@/lib/pin";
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
    const [newPin, setNewPin] = useState("");
    const [confirmPin, setConfirmPin] = useState("");
    const [isLoading, setIsLoading] = useState(false);
    const [isSuccessView, setIsSuccessView] = useState(false);

    useEffect(() => {
        if (isOpen) {
            // eslint-disable-next-line react-hooks/set-state-in-effect -- resets local form state each time the dialog opens (intentional)
            setNewPin("");
            setConfirmPin("");
            setIsLoading(false);
            setIsSuccessView(false);
        }
    }, [isOpen]);

    useBackToClose("enable-encryption", isOpen, onClose);

    const handleEnable = async () => {
        const validationError = validateNewPin(newPin, confirmPin);
        if (validationError) {
            showError(validationError);
            return;
        }

        setIsLoading(true);
        try {
            // Re-key from the transparent empty PIN to the new PIN
            await enableEncryption(newPin);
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
                                ? t("Your notes on this device are now encrypted. If you sync, your cloud copy is encrypted as soon as the next sync finishes.")
                                : t("Your images are now encrypted, and your cloud copy is as soon as the next sync finishes. Notes stored in this browser are not encrypted.")}
                        </p>
                        <div className="bg-muted p-4 rounded-md">
                            <p dir="ltr" className="font-semibold text-lg tracking-widest">{newPin}</p>
                        </div>
                        <p className="text-sm font-medium text-destructive">
                            {t("Please write this PIN down and keep it safe. It is your only recovery key if you are logged out or reinstall the app.")}
                        </p>
                        <Button onClick={onClose} className="w-full mt-2">
                            {t("I have saved my PIN")}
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
                                        ? t("Choose a 4-6 digit PIN to encrypt your notes on this device and in the cloud.")
                                        : t("Choose a 4-6 digit PIN to encrypt your cloud notes and images. Notes stored in this browser stay unencrypted.")}
                                    <br />
                                    <span className="text-destructive font-medium">{t("Warning: If you lose this PIN, your cloud notes cannot be recovered.")}</span>
                                </DialogDescription>
                            </div>

                            <div className="flex flex-col gap-2">
                                <Label htmlFor="new-pin">{t("Enter PIN")}</Label>
                                <Input
                                    id="new-pin"
                                    dir="ltr"
                                    className="rtl:text-right"
                                    type="password"
                                    inputMode="numeric"
                                    pattern="[0-9]*"
                                    value={newPin}
                                    onChange={(e) => setNewPin(e.target.value)}
                                    placeholder={t("4-6 digits")}
                                    disabled={isLoading}
                                    maxLength={6}
                                />
                            </div>

                            <div className="flex flex-col gap-2">
                                <Label htmlFor="confirm-pin">{t("Confirm PIN")}</Label>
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
                                        if (e.key === "Enter" && !isLoading && newPin && confirmPin) {
                                            handleEnable();
                                        }
                                    }}
                                    placeholder={t("Retype PIN")}
                                    disabled={isLoading}
                                    maxLength={6}
                                />
                            </div>
                        </div>
                        <div className="flex flex-col items-center mt-2">
                            <Button onClick={handleEnable} disabled={isLoading || !newPin || !confirmPin} className="w-full">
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
