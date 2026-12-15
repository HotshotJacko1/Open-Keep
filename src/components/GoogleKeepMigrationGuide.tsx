// Copyright (c) 2026. Licensed under AGPLv3.
import React from "react";
import { t } from "@/i18n";
import { Rich } from "@/i18n/react";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { ArrowLeft } from "lucide-react";
import { useBackToClose } from "@/hooks/use-back-to-close";

interface GoogleKeepMigrationGuideProps {
  isOpen: boolean;
  onClose: () => void;
}

const bold = { b: (text: string) => <strong>{text}</strong> };
const takeoutLink = {
  link: (text: string) => (
    <a href="https://takeout.google.com/" target="_blank" rel="noopener noreferrer" className="text-info hover:underline font-medium">{text}</a>
  ),
};

// Google translates Takeout's own buttons, so the names in bold are translated
// too, to match what the reader sees there.
const GoogleKeepMigrationGuide: React.FC<GoogleKeepMigrationGuideProps> = ({ isOpen, onClose }) => {
  useBackToClose("migration-guide", isOpen, onClose);

  return (
    <Dialog open={isOpen} onOpenChange={onClose}>
      <DialogContent
        aria-describedby={undefined}
        className="w-full h-full max-w-full sm:max-w-[500px] sm:h-auto sm:max-h-[85vh] sm:rounded-dialog !rounded-none sm:!rounded-dialog flex flex-col overflow-hidden bg-background sm:bg-surface-container-high text-text-primary border-0 sm:border pt-[max(var(--safe-area-inset-top,env(safe-area-inset-top,0px)),1.5rem)] pb-[max(var(--safe-area-inset-bottom,env(safe-area-inset-bottom,0px)),1.5rem)] px-6"
      >
        <DialogHeader className="flex flex-row items-center gap-2 space-y-0 text-start mb-4">
          <Button variant="ghost" size="icon" onClick={onClose} className="touch-target shrink-0 mt-0 h-8 w-8">
            <ArrowLeft className="h-5 w-5 text-secondary rtl:-scale-x-100" />
            <span className="sr-only">{t("Back")}</span>
          </Button>
          <DialogTitle className="text-foreground">{t("Google Keep Migration Guide")}</DialogTitle>
        </DialogHeader>

        <div className="space-y-6 text-sm text-foreground pb-4 min-h-0 overflow-y-auto -mx-6 px-6">
          <div className="space-y-2">
            <h3 className="font-semibold text-base">{t("Step 1: Export your notes from Google Keep")}</h3>
            <ol className="list-decimal ps-5 space-y-1">
              <li><Rich text={t("Go to <link>Google Takeout</link>.")} tags={takeoutLink} /></li>
              <li><Rich text={t("Click <b>Deselect all</b> at the top of the list so you don't export unnecessary data.")} tags={bold} /></li>
              <li><Rich text={t("Scroll down until you find <b>Keep</b> and check the box next to it.")} tags={bold} /></li>
              <li><Rich text={t("Scroll to the bottom of the page and click <b>Next step</b>.")} tags={bold} /></li>
              <li>
                <Rich
                  text={t("Choose your preferred file type (<b>.zip is recommended</b>), frequency (Export once), and destination (e.g., Send download link via email).")}
                  tags={bold}
                />
              </li>
              <li><Rich text={t("Click <b>Create export</b>.")} tags={bold} /></li>
              <li>{t("Once Google has prepared your export, download the .zip file to your device.")}</li>
            </ol>
          </div>

          <div className="space-y-2">
            <h3 className="font-semibold text-base">{t("Step 2: Import your notes into Open Keep")}</h3>
            <ol className="list-decimal ps-5 space-y-1">
              <li>{t("Open the Open Keep app.")}</li>
              <li><Rich text={t("Open the <b>Settings</b> menu.")} tags={bold} /></li>
              <li><Rich text={t("Scroll down to the <b>Data Management</b> section.")} tags={bold} /></li>
              <li><Rich text={t("Click on <b>Import Notes</b>.")} tags={bold} /></li>
              <li>{t("Select the .zip file you downloaded from Google Takeout (the app can read .zip, .json, and .md files directly).")}</li>
            </ol>
          </div>

          <div className="bg-primary/10 border border-primary/20 p-4 rounded-md">
            <p className="font-medium text-foreground">
              {t("The app will process the archive and automatically import your Google Keep notes (along with any labels they have)!")}
            </p>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
};

export default GoogleKeepMigrationGuide;
