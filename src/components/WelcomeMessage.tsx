// Copyright (c) 2026. Licensed under AGPLv3.
import React from "react";
import { t } from "@/i18n";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
  DialogFooter,
} from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { AlertCircle } from "lucide-react";

interface WelcomeMessageProps {
  isOpen: boolean;
  onClose: () => void;
}

const WelcomeMessage: React.FC<WelcomeMessageProps> = ({ isOpen, onClose }) => {
  return (
    <Dialog open={isOpen} onOpenChange={(open) => { if (!open) onClose(); }}>
      <DialogContent className="w-[calc(100%-2rem)] sm:max-w-[425px] max-h-[85dvh] overflow-y-auto rounded-dialog">
        <DialogHeader>
          <div className="flex items-center gap-2 mb-1">
            <AlertCircle className="h-5 w-5 text-info" />
            <DialogTitle className="text-text-primary dark:text-text-primary">
              {t("Local Storage Only")}
            </DialogTitle>
          </div>
          <DialogDescription asChild>
            <div className="pt-2 text-sm text-text-primary dark:text-text-primary space-y-3">
              <p>
                {t("Notes are stored in this browser only. Connect cloud sync or export regularly.")}
              </p>
            </div>
          </DialogDescription>
        </DialogHeader>
        <DialogFooter className="flex-row justify-end pt-4">
          <Button variant="text" onClick={onClose}>
            {t("Got it")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
};

export default WelcomeMessage;
