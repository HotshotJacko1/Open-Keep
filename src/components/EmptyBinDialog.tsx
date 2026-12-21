// Copyright (c) 2026. Licensed under AGPLv3.
import React from "react";
import { t } from "@/i18n";
import { useBackToClose } from "@/hooks/use-back-to-close";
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

interface EmptyBinDialogProps {
    isOpen: boolean;
    onOpenChange: (open: boolean) => void;
    onConfirm: () => void;
}

const EmptyBinDialog: React.FC<EmptyBinDialogProps> = ({ isOpen, onOpenChange, onConfirm }) => {
    useBackToClose("empty-bin", isOpen, () => onOpenChange(false));

    return (
        <AlertDialog open={isOpen} onOpenChange={onOpenChange}>
            <AlertDialogContent className="w-[calc(100%-2rem)] rounded-dialog">
                <AlertDialogHeader>
                    <AlertDialogTitle className="text-foreground">{t("Empty bin?")}</AlertDialogTitle>
                    <AlertDialogDescription>
                        {t("All notes in the bin will be permanently deleted. This can't be undone.")}
                    </AlertDialogDescription>
                </AlertDialogHeader>
                <AlertDialogFooter>
                    <AlertDialogCancel>{t("Cancel")}</AlertDialogCancel>
                    <AlertDialogAction
                        className="text-destructive hover:bg-destructive/10 hover:text-destructive"
                        onClick={onConfirm}
                    >
                        {t("Empty bin")}
                    </AlertDialogAction>
                </AlertDialogFooter>
            </AlertDialogContent>
        </AlertDialog>
    );
};

export default EmptyBinDialog;
