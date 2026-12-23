// Copyright (c) 2026. Licensed under AGPLv3.
import React, { useState, useEffect } from 'react';
import { dateLocale, t } from "@/i18n";
import {
  Dialog,
  DialogContent,
} from '@/components/ui/dialog';
import { Sparkles } from 'lucide-react';
import ReactMarkdown from 'react-markdown';
import { useBackToClose } from "@/hooks/use-back-to-close";
import { parseChangelog, type ChangelogVersion } from "@/lib/changelog";
import PageHeader from "./PageHeader";
import { SettingsRow } from "./SettingsList";

interface ChangelogDialogProps {
  /** Controlled open state; omit to let the built-in "What's New" row drive it. */
  open?: boolean;
  onOpenChange?: (open: boolean) => void;
  /** Show the "What's New" Settings row (default true). */
  showTrigger?: boolean;
}

// The day as written in the file, whatever the device's time zone.
const formatDate = (date: Date) => date.toLocaleDateString(dateLocale(), { dateStyle: "long", timeZone: "UTC" });

const ChangelogDialog: React.FC<ChangelogDialogProps> = ({ open, onOpenChange, showTrigger = true }) => {
  const [internalOpen, setInternalOpen] = useState(false);
  const isOpen = open ?? internalOpen;
  const setIsOpen = (next: boolean) => {
    if (open === undefined) setInternalOpen(next);
    onOpenChange?.(next);
  };
  // null while loading. The change log itself is English only.
  const [versions, setVersions] = useState<ChangelogVersion[] | null>(null);
  const [loadFailed, setLoadFailed] = useState(false);

  useBackToClose(showTrigger ? "changelog" : "changelog-update", isOpen, () => setIsOpen(false));

  useEffect(() => {
    if (isOpen) {
      fetch('/CHANGELOG.md')
        .then((response) => response.text())
        .then((text) => {
          const parsed = parseChangelog(text);
          if (parsed.length === 0) throw new Error("No versions in the changelog");
          setVersions(parsed);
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
        <SettingsRow icon={<Sparkles />} title={t("What's New")} onClick={() => setIsOpen(true)} />
      )}
      <DialogContent 
        aria-describedby={undefined}
        className="page-dialog w-full h-full max-w-full sm:max-w-[500px] sm:h-auto sm:max-h-[85vh] !rounded-none sm:!rounded-dialog bg-background sm:bg-surface-container-high text-text-primary border-0 sm:border p-0 pb-[max(var(--safe-area-inset-bottom,env(safe-area-inset-bottom,0px)),1.5rem)] flex flex-col overflow-hidden"
      >
        <div className="flex flex-col h-full min-h-0">
          <PageHeader title={t("What's New")} onBack={() => setIsOpen(false)} className="px-6 pt-[max(var(--safe-area-inset-top,env(safe-area-inset-top,0px)),0.75rem)] pb-2 sm:pt-4" />
          <div className="flex flex-1 flex-col gap-2 overflow-y-auto px-4 py-2 sm:px-6">
            {versions === null ? (
              <p className="px-2 text-text-primary">{loadFailed ? t("Failed to load changelog.") : t("Loading...")}</p>
            ) : versions.map(({ version, date, body }) => (
              <section key={version} className="rounded-[20px] bg-surface-container-high p-4 sm:bg-background">
                <div className="flex flex-wrap items-baseline justify-between gap-x-4">
                  <h3 className="text-title-md">{t("Version {{version}}", { version })}</h3>
                  {date && <span className="text-body-sm text-muted-foreground">{formatDate(date)}</span>}
                </div>
                <div dir="ltr" lang="en" className="prose prose-sm dark:prose-invert max-w-none text-start
                  prose-headings:mb-1 prose-headings:mt-3 prose-headings:text-label-lg prose-headings:text-brand-strong
                  prose-p:text-text-primary prose-ul:my-1 prose-li:my-0.5 prose-li:text-text-primary marker:prose-li:text-brand">
                  <ReactMarkdown>{body}</ReactMarkdown>
                </div>
              </section>
            ))}
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
};

export default ChangelogDialog;
