// Copyright (c) 2026. Licensed under AGPLv3.
import React, { useState, useEffect } from 'react';
import { t } from "@/i18n";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from '@/components/ui/dialog';
import { Button } from '@/components/ui/button';
import { Sparkles, ArrowLeft } from 'lucide-react';
import ReactMarkdown from 'react-markdown';
import { useBackToClose } from "@/hooks/use-back-to-close";

interface ChangelogDialogProps {
  /** Controlled open state; omit to let the built-in "What's New" button drive it. */
  open?: boolean;
  onOpenChange?: (open: boolean) => void;
  /** Show the "What's New" trigger button (default true). */
  showTrigger?: boolean;
}

const ChangelogDialog: React.FC<ChangelogDialogProps> = ({ open, onOpenChange, showTrigger = true }) => {
  const [internalOpen, setInternalOpen] = useState(false);
  const isOpen = open ?? internalOpen;
  const setIsOpen = (next: boolean) => {
    if (open === undefined) setInternalOpen(next);
    onOpenChange?.(next);
  };
  // null while loading. The change log itself is English only.
  const [changelogContent, setChangelogContent] = useState<string | null>(null);
  const [loadFailed, setLoadFailed] = useState(false);

  useBackToClose(showTrigger ? "changelog" : "changelog-update", isOpen, () => setIsOpen(false));

  useEffect(() => {
    if (isOpen) {
      fetch('/CHANGELOG.md')
        .then((response) => response.text())
        .then((text) => {
          setChangelogContent(text);
          setLoadFailed(false);
        })
        .catch((error) => {
          console.error('Failed to load changelog:', error);
          setLoadFailed(true);
        });
    }
  }, [isOpen]);

  return (
    <Dialog open={isOpen} onOpenChange={setIsOpen}>
      {showTrigger && (
        <DialogTrigger asChild>
          <Button variant="outline" className="w-full justify-start">
            <Sparkles className="h-4 w-4 me-2" />{" "}{t("What's New")}
          </Button>
        </DialogTrigger>
      )}
      <DialogContent 
        aria-describedby={undefined}
        className="w-full h-full max-w-full sm:max-w-[500px] sm:h-auto sm:max-h-[85vh] !rounded-none sm:!rounded-dialog bg-background sm:bg-surface-container-high text-text-primary border-0 sm:border p-0 pb-[max(var(--safe-area-inset-bottom,env(safe-area-inset-bottom,0px)),1.5rem)] flex flex-col overflow-hidden"
      >
        <div className="flex flex-col h-full min-h-0">
          <DialogHeader className="flex flex-row items-center gap-2 space-y-0 text-start px-6 pt-[max(var(--safe-area-inset-top,env(safe-area-inset-top,0px)),1.5rem)] pb-4 border-b">
            <Button variant="ghost" size="icon" onClick={() => setIsOpen(false)} className="touch-target shrink-0 mt-0 h-8 w-8">
              <ArrowLeft className="h-5 w-5 text-secondary rtl:-scale-x-100" />
              <span className="sr-only">{t("Back")}</span>
            </Button>
            <DialogTitle className="">{t("What's New")}</DialogTitle>
          </DialogHeader>
          <div className="flex-1 overflow-y-auto px-6 py-4">
            {changelogContent === null ? (
              <p className="text-text-primary">{loadFailed ? t("Failed to load changelog.") : t("Loading...")}</p>
            ) : (
              <div dir="ltr" lang="en" className="prose dark:prose-invert max-w-none text-start
                prose-headings:font-bold prose-headings:text-text-primary
                prose-p:text-text-primary
                prose-li:text-text-primary">
                <ReactMarkdown>{changelogContent}</ReactMarkdown>
              </div>
            )}
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
};

export default ChangelogDialog;
