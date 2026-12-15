// Copyright (c) 2026. Licensed under AGPLv3.
import React, { useState, useEffect } from "react";
import { t } from "@/i18n";
import { Rich } from "@/i18n/react";
import {
    AlertDialog,
    AlertDialogAction,
    AlertDialogCancel,
    AlertDialogContent,
    AlertDialogDescription,
    AlertDialogFooter,
    AlertDialogHeader,
    AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Input } from "@/components/ui/input";

/** Typed to confirm. English in every language, like the app's other typed confirmations. */
const CONFIRM_WORD = "DELETE";

interface ResetDialogProps {
    isOpen: boolean;
    onOpenChange: (open: boolean) => void;
    onConfirm: () => void;
    isResetting: boolean;
    isEncryptionEnabled?: boolean;
}

const ResetDialog: React.FC<ResetDialogProps> = ({ isOpen, onOpenChange, onConfirm, isResetting, isEncryptionEnabled }) => {
    const [confirmText, setConfirmText] = useState("");

    useEffect(() => {
        if (!isOpen) {
            // eslint-disable-next-line react-hooks/set-state-in-effect -- clears the confirmation text when the dialog closes (intentional)
            setConfirmText("");
        }
    }, [isOpen]);

    // Both resets delete this device's notes (C2-32): without encryption,
    // a reset that kept them let anyone holding the device remove App Lock.
    const canConfirm = confirmText === CONFIRM_WORD;

    return (
        <AlertDialog open={isOpen} onOpenChange={onOpenChange}>
            <AlertDialogContent className="w-[calc(100%-2rem)] rounded-dialog">
                <AlertDialogHeader>
                    <AlertDialogTitle className="text-foreground">
                        {isEncryptionEnabled ? t("Reset App & Delete All Data?") : t("Reset App Lock & Delete Notes?")}
                    </AlertDialogTitle>
                    <AlertDialogDescription className="text-destructive">
                        {isEncryptionEnabled
                            ? t("Your encryption PIN cannot be recovered. If you reset it, all encrypted notes will be permanently deleted from this device (and supported cloud providers).")
                            : t("Your App Lock PIN cannot be recovered. Resetting it permanently deletes the notes on this device and signs you out of cloud sync. Notes already in the cloud are kept: sign in again to get them back.")
                        }
                    </AlertDialogDescription>
                </AlertDialogHeader>
                <div className="py-4">
                    <p className="text-sm text-muted-foreground mb-2">
                        <Rich
                            text={t("Please type <b>{{word}}</b> to confirm this action.", { word: CONFIRM_WORD })}
                            tags={{ b: (word) => <strong dir="ltr">{word}</strong> }}
                        />
                    </p>
                    <Input
                        value={confirmText}
                        onChange={(e) => setConfirmText(e.target.value)}
                        dir="ltr"
                        className="rtl:text-right"
                        placeholder={CONFIRM_WORD}
                        disabled={isResetting}
                    />
                </div>
                <AlertDialogFooter>
                    <AlertDialogCancel disabled={isResetting}>{t("Cancel")}</AlertDialogCancel>
                    <AlertDialogAction
                        className="text-destructive hover:bg-destructive/10 hover:text-destructive"
                        onClick={(e) => {
                            e.preventDefault();
                            if (canConfirm) {
                                onConfirm();
                            }
                        }}
                        disabled={isResetting || !canConfirm}
                    >
                        {isResetting ? t("Resetting...") : isEncryptionEnabled ? t("Reset & Delete All") : t("Reset & Delete Notes")}
                    </AlertDialogAction>
                </AlertDialogFooter>
            </AlertDialogContent>
        </AlertDialog>
    );
};

export default ResetDialog;
