// Copyright (c) 2026. Licensed under AGPLv3.
import React, { useState, useEffect } from "react";
import { t } from "@/i18n";
import { getLockRemainingMs, recordFailedAttempt, clearFailedAttempts, lockoutMessage } from "@/lib/pin-attempts";
import { Biometrics } from "@/lib/biometrics";
import {
    Dialog,
    DialogContent,
    DialogHeader,
    DialogTitle,
} from "@/components/ui/dialog";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { Input } from "@/components/ui/input";
import { showSuccess, showError } from "@/utils/toast";
import { Fingerprint, ShieldCheck, ArrowLeft, Hash } from "lucide-react";
import { Button } from "@/components/ui/button";
import { useBackToClose } from "@/hooks/use-back-to-close";
import { Capacitor } from "@capacitor/core";
import { hasNativeStorage, isDesktopApp } from "@/lib/platform";
import { RELOCK_AFTER_MS } from "@/lib/app-relock";
import { removeDevicePin, setDevicePin, verifyEncryptionPin } from "@/lib/encryption-pin";
import {
    BIOMETRICS_ENABLED_KEY,
    disableBiometrics,
    getSessionPin,
    hasAppLockPin,
    isAppLockEnabled,
    isPinKeyEnabled,
    setAppLockEnabled,
    setAppLockPin,
    setSessionPin,
    validateNewPin,
    verifyAppLockPin,
} from "@/lib/pin";

interface AppLockDialogProps {
    isOpen: boolean;
    onClose: () => void;
}

const AppLockDialog: React.FC<AppLockDialogProps> = ({ isOpen, onClose }) => {
    const [isBiometricsAvailable, setIsBiometricsAvailable] = useState(false);
    const [isBiometricsEnabled, setIsBiometricsEnabled] = useState(false);
    const [isLaunchLockEnabled, setIsLaunchLockEnabled] = useState(false);

    // States for PIN management when encryption is disabled
    const [isSettingPin, setIsSettingPin] = useState(false);
    const [isChangingPin, setIsChangingPin] = useState(false);
    const [newPin, setNewPin] = useState("");
    const [confirmPin, setConfirmPin] = useState("");
    const [currentPin, setCurrentPin] = useState("");
    // Asking for the PIN this device's key is locked with, before biometric unlock goes on or App Lock goes off.
    const [confirmFor, setConfirmFor] = useState<"biometrics" | "turn-off" | null>(null);

    useEffect(() => {
        if (isOpen) {
            // Check biometrics availability
            Biometrics.isAvailable().then((result) => {
                setIsBiometricsAvailable(result.isAvailable);
            }).catch(() => setIsBiometricsAvailable(false));

            // Load statuses
            // eslint-disable-next-line react-hooks/set-state-in-effect -- resets local form state each time the dialog opens (intentional)
            setIsBiometricsEnabled(localStorage.getItem(BIOMETRICS_ENABLED_KEY) === "true");
            setIsLaunchLockEnabled(isAppLockEnabled());

            // Reset sub-states
            setIsSettingPin(false);
            setIsChangingPin(false);
            setConfirmFor(null);
            setNewPin("");
            setConfirmPin("");
            setCurrentPin("");
        }
    }, [isOpen]);

    useBackToClose("app-lock", isOpen, onClose);

    const handleSetPin = async () => {
        const validationError = validateNewPin(newPin, confirmPin);
        if (validationError) {
            showError(validationError);
            return;
        }

        try {
            // Phones and desktop: the PIN locks this device's key too. In the
            // browser, where notes aren't encrypted, it only guards the app.
            if (hasNativeStorage()) await setDevicePin(newPin);
            else await setAppLockPin(newPin);
        } catch (error) {
            console.error("Could not set the PIN", error);
            showError(t("Failed to set the PIN. Please try again."));
            return;
        }
        setAppLockEnabled(true);
        setIsLaunchLockEnabled(true);
        setIsSettingPin(false);
        setNewPin("");
        setConfirmPin("");
        showSuccess(t("App Lock PIN set successfully!"));
    };

    const handleChangePin = async () => {
        const lockRemaining = getLockRemainingMs();
        if (lockRemaining > 0) {
            showError(lockoutMessage(lockRemaining));
            return;
        }

        if (!(await verifyAppLockPin(currentPin))) {
            const state = recordFailedAttempt();
            showError(
                state.locked
                    ? lockoutMessage(state.remainingMs)
                    : t("Current PIN is incorrect")
            );
            return;
        }
        clearFailedAttempts();
        const validationError = validateNewPin(newPin, confirmPin, { currentPin });
        if (validationError) {
            showError(validationError);
            return;
        }

        try {
            // A PIN from before the split only guards the app; on phones and desktop
            // the new one locks this device's key too, as a newly set one does.
            if (hasNativeStorage()) await setDevicePin(newPin);
            else await setAppLockPin(newPin);
        } catch (error) {
            console.error("Could not change the PIN", error);
            showError(t("Failed to change the PIN. Please try again."));
            return;
        }

        setIsChangingPin(false);
        setCurrentPin("");
        setNewPin("");
        setConfirmPin("");
        showSuccess(t("App Lock PIN changed successfully!"));
    };

    const handleToggleBiometrics = async (checked: boolean) => {
        if (checked) {
            // With the PIN locking this device's key, biometric unlock hands it to
            // the unlock flow, so it has to be stored in the platform's secure store.
            // It is no longer kept anywhere else, so ask for it if it hasn't been
            // entered this session.
            let pinForCredentials: string | null = null;
            if (isPinKey) {
                pinForCredentials = getSessionPin();
                if (!pinForCredentials) {
                    setConfirmFor("biometrics");
                    return;
                }
            } else if (!hasAppLockPin()) {
                showError(t("Please set a PIN first"));
                setIsSettingPin(true);
                return;
            }

            try {
                await Biometrics.verifyIdentity({
                    reason: t("Enable biometric authentication"),
                    title: t("Confirm your identity"),
                    subtitle: "",
                    description: "",
                });
                localStorage.setItem(BIOMETRICS_ENABLED_KEY, "true");

                if (pinForCredentials) {
                    await Biometrics.setCredentials({
                        username: "app-pin",
                        password: pinForCredentials,
                        server: "open-keep"
                    });
                }

                setIsBiometricsEnabled(true);
                showSuccess(t("Biometrics enabled"));

                // Also enable launch lock if biometrics is enabled
                if (!isLaunchLockEnabled) {
                    setAppLockEnabled(true);
                    setIsLaunchLockEnabled(true);
                }
            } catch (error) {
                console.error("Biometric verification failed", error);
                showError(t("Failed to enable biometrics"));
                setIsBiometricsEnabled(false);
            }
        } else {
            await disableBiometrics();
            setIsBiometricsEnabled(false);
            showSuccess(t("Biometrics disabled"));
        }
    };

    const handleConfirmPin = async () => {
        const lockRemaining = getLockRemainingMs();
        if (lockRemaining > 0) {
            showError(lockoutMessage(lockRemaining));
            return;
        }
        if (!(await verifyEncryptionPin(currentPin))) {
            const state = recordFailedAttempt();
            showError(
                state.locked
                    ? lockoutMessage(state.remainingMs)
                    : t("Incorrect PIN")
            );
            return;
        }
        clearFailedAttempts();
        setSessionPin(currentPin);
        setCurrentPin("");
        const action = confirmFor;
        setConfirmFor(null);
        if (action === "turn-off") await handleToggleLaunchLock(false);
        else await handleToggleBiometrics(true);
    };

    const handleToggleLaunchLock = async (checked: boolean) => {
        if (checked) {
            if (!isPinKey && !hasAppLockPin()) {
                setIsSettingPin(true);
                return;
            }

            setAppLockEnabled(true);
            setIsLaunchLockEnabled(true);
            showSuccess(t("Launch lock enabled"));
        } else {
            // Phones and desktop: App Lock off takes the PIN off this device's key,
            // so there's no PIN left to forget.
            if (isPinKey && hasNativeStorage()) {
                const pin = getSessionPin();
                if (!pin) {
                    setConfirmFor("turn-off");
                    return;
                }
                try {
                    await removeDevicePin(pin);
                } catch (error) {
                    console.error("Could not take the PIN off the key", error);
                    showError(t("Failed to turn off App Lock. Please try again."));
                    return;
                }
            }
            setAppLockEnabled(false);
            showSuccess(t("Launch lock disabled"));

            // Also disable biometrics if launch lock is disabled
            if (isBiometricsEnabled) {
                void disableBiometrics();
                setIsBiometricsEnabled(false);
            }
            setIsLaunchLockEnabled(false);
        }
    };

    const isPinKey = isPinKeyEnabled();
    // In the browser there is nowhere safe to keep the key, so a vault locked with
    // a PIN (set up before the split) always asks for it at launch; the toggle
    // can't turn that off. Turning encryption off takes the PIN off the key.
    const isLaunchLockForced = isPinKey && !hasNativeStorage();

    const renderContent = () => {
        if (isSettingPin) {
            return (
                <>
                    <DialogHeader className="flex flex-row items-center gap-2 space-y-0 text-start">
                        <Button variant="ghost" size="icon" onClick={() => setIsSettingPin(false)} className="-ms-2 shrink-0">
                            <ArrowLeft className="h-5 w-5 text-secondary rtl:-scale-x-100" />
                            <span className="sr-only">{t("Back")}</span>
                        </Button>
                        <DialogTitle>{t("Set App Lock PIN")}</DialogTitle>
                    </DialogHeader>
                    <div className="grid gap-4 py-4">
                        <p className="text-sm text-muted-foreground">
                            {t("Choose a 4-digit PIN to lock the app on launch. It can't be recovered: if you forget it, resetting the app deletes the notes on this device.")}
                        </p>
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
                                placeholder={t("4 digits")}
                                maxLength={4}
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
                                    if (e.key === "Enter" && newPin && confirmPin) {
                                        handleSetPin();
                                    }
                                }}
                                placeholder={t("Retype PIN")}
                                maxLength={4}
                            />
                        </div>
                        <Button onClick={handleSetPin} disabled={!newPin || !confirmPin} className="w-full mt-2">
                            {t("Set PIN")}
                        </Button>
                    </div>
                </>
            );
        }

        if (confirmFor) {
            return (
                <>
                    <DialogHeader className="flex flex-row items-center gap-2 space-y-0 text-start">
                        <Button variant="ghost" size="icon" onClick={() => setConfirmFor(null)} className="-ms-2 shrink-0">
                            <ArrowLeft className="h-5 w-5 text-secondary rtl:-scale-x-100" />
                            <span className="sr-only">{t("Back")}</span>
                        </Button>
                        <DialogTitle>{t("Confirm Your PIN")}</DialogTitle>
                    </DialogHeader>
                    <div className="grid gap-4 py-4">
                        <p className="text-sm text-muted-foreground">
                            {confirmFor === "turn-off"
                                ? t("Enter your PIN to turn off App Lock.")
                                : t("Enter your PIN to turn on biometric unlock. It is kept in your device's secure storage so biometrics can unlock your notes.")}
                        </p>
                        <div className="flex flex-col gap-2">
                            <Label htmlFor="confirm-current-pin">{t("PIN")}</Label>
                            <Input
                                id="confirm-current-pin"
                                dir="ltr"
                                className="rtl:text-right"
                                type="password"
                                inputMode="numeric"
                                pattern="[0-9]*"
                                value={currentPin}
                                onChange={(e) => setCurrentPin(e.target.value)}
                                onKeyDown={(e) => {
                                    if (e.key === "Enter" && currentPin) {
                                        handleConfirmPin();
                                    }
                                }}
                                placeholder={t("Enter PIN")}
                                maxLength={6}
                            />
                        </div>
                        <Button onClick={handleConfirmPin} disabled={!currentPin} className="w-full mt-2">
                            {t("Continue")}
                        </Button>
                    </div>
                </>
            );
        }

        if (isChangingPin) {
            return (
                <>
                    <DialogHeader className="flex flex-row items-center gap-2 space-y-0 text-start">
                        <Button variant="ghost" size="icon" onClick={() => setIsChangingPin(false)} className="-ms-2 shrink-0">
                            <ArrowLeft className="h-5 w-5 text-secondary rtl:-scale-x-100" />
                            <span className="sr-only">{t("Back")}</span>
                        </Button>
                        <DialogTitle>{t("Change App Lock PIN")}</DialogTitle>
                    </DialogHeader>
                    <div className="grid gap-4 py-4">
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
                                    if (e.key === "Enter" && currentPin && newPin && confirmPin) {
                                        handleChangePin();
                                    }
                                }}
                                placeholder={t("Retype new PIN")}
                                maxLength={4}
                            />
                        </div>
                        <Button onClick={handleChangePin} disabled={!currentPin || !newPin || !confirmPin} className="w-full mt-2">
                            {t("Change PIN")}
                        </Button>
                    </div>
                </>
            );
        }

        return (
            <>
                <DialogHeader className="flex flex-row items-center gap-2 space-y-0 text-start">
                    <Button variant="ghost" size="icon" onClick={onClose} className="-ms-2 shrink-0">
                        <ArrowLeft className="h-5 w-5 text-secondary rtl:-scale-x-100" />
                        <span className="sr-only">{t("Back")}</span>
                    </Button>
                    <DialogTitle>{t("App Lock & Biometrics")}</DialogTitle>
                </DialogHeader>
                <div className="flex flex-col gap-6 py-4">
                    <div className="flex items-center justify-between border-b pb-4">
                        <div className="space-y-0.5">
                            <div className="flex items-center gap-2">
                                <ShieldCheck className="w-4 h-4 text-primary" />
                                <Label htmlFor="launch-lock">{t("Require PIN on Launch")}</Label>
                            </div>
                            <p className="text-xs text-muted-foreground">
                                {isLaunchLockForced
                                    ? t("Always on in the browser while encryption is enabled")
                                    : hasNativeStorage()
                                        ? Capacitor.getPlatform() === "android"
                                            ? t("Lock the app when it's opened, and when you come back after {{count}} seconds away. Also hides notes in recent apps and blocks screenshots.", { count: RELOCK_AFTER_MS / 1000 })
                                            : t("Lock the app when it's opened, and when you come back after {{count}} seconds away.", { count: RELOCK_AFTER_MS / 1000 })
                                        : t("Lock the app every time it is opened")}
                            </p>
                        </div>
                        <Switch
                            id="launch-lock"
                            checked={isLaunchLockEnabled || isLaunchLockForced}
                            disabled={isLaunchLockForced}
                            onCheckedChange={handleToggleLaunchLock}
                        />
                    </div>

                    {isBiometricsAvailable && (
                        <div className="flex items-center justify-between border-b pb-4">
                            <div className="space-y-0.5">
                                <div className="flex items-center gap-2">
                                    <Fingerprint className="w-4 h-4 text-primary" />
                                    <Label htmlFor="biometrics">{t("Biometric Unlock")}</Label>
                                </div>
                                <p className="text-xs text-muted-foreground">
                                    {isDesktopApp()
                                        ? t("Use Windows Hello to unlock")
                                        : Capacitor.getPlatform() === "android"
                                            ? t("Use your fingerprint or face to unlock")
                                            : t("Use FaceID or TouchID to unlock")}
                                </p>
                            </div>
                            <Switch
                                id="biometrics"
                                checked={isBiometricsEnabled}
                                onCheckedChange={handleToggleBiometrics}
                            />
                        </div>
                    )}

                    {isLaunchLockEnabled && !isPinKey && (
                        <Button
                            variant="outline"
                            onClick={() => setIsChangingPin(true)}
                            className="w-full justify-start mt-2"
                        >
                            <Hash className="h-4 w-4 me-2" />
                            {t("Change App Lock PIN")}
                        </Button>
                    )}
                </div>
            </>
        );
    };

    return (
        <Dialog open={isOpen} onOpenChange={onClose}>
            <DialogContent className="w-[calc(100%-2rem)] sm:max-w-[425px] rounded-dialog text-text-primary">
                {renderContent()}
            </DialogContent>
        </Dialog>
    );
};

export default AppLockDialog;
