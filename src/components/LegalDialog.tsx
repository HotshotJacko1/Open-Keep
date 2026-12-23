// Copyright (c) 2026. Licensed under AGPLv3.
import React, { useState } from "react";
import { t } from "@/i18n";
import { Dialog, DialogContent } from "@/components/ui/dialog";
import { FileText, Shield } from "lucide-react";
import { useBackToClose } from "@/hooks/use-back-to-close";
import { LEGAL_DOCS, type LegalDocId } from "@/lib/legal";
import LegalDocument from "./LegalDocument";
import PageHeader from "./PageHeader";
import { SettingsRow } from "./SettingsList";

/** A Settings row that opens the privacy policy or terms of use in the app, readable offline. */
const LegalDialog: React.FC<{ docId: LegalDocId }> = ({ docId }) => {
  const [isOpen, setIsOpen] = useState(false);
  const doc = LEGAL_DOCS[docId];
  const Icon = docId === "privacy" ? Shield : FileText;
  // The document itself stays English (LegalDocument); only its name is translated here.
  const title = docId === "privacy" ? t("Privacy Policy") : t("Terms of Use");

  useBackToClose(`legal-${docId}`, isOpen, () => setIsOpen(false));

  return (
    <Dialog open={isOpen} onOpenChange={setIsOpen}>
      <SettingsRow icon={<Icon />} title={title} onClick={() => setIsOpen(true)} />
      <DialogContent
        aria-describedby={undefined}
        className="page-dialog w-full h-full max-w-full sm:max-w-[600px] sm:h-auto sm:max-h-[85vh] !rounded-none sm:!rounded-dialog bg-background sm:bg-surface-container-high text-text-primary border-0 sm:border p-0 pb-[max(var(--safe-area-inset-bottom,env(safe-area-inset-bottom,0px)),1.5rem)] flex flex-col overflow-hidden"
      >
        <div className="flex flex-col h-full min-h-0">
          <PageHeader title={title} onBack={() => setIsOpen(false)} className="px-6 pt-[max(var(--safe-area-inset-top,env(safe-area-inset-top,0px)),0.75rem)] pb-2 sm:pt-4" />
          <div className="flex-1 overflow-y-auto px-6 py-4">
            <LegalDocument doc={doc} showTitle={false} />
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
};

export default LegalDialog;
