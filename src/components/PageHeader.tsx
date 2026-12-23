// Copyright (c) 2026. Licensed under AGPLv3.
import { ArrowLeft } from "lucide-react";
import { t } from "@/i18n";
import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import { DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";

interface PageHeaderProps {
  title: string;
  description?: string;
  onBack: () => void;
  className?: string;
}

/**
 * The header of every full-screen page (Settings, Sync Options, What's New …):
 * on phones a back arrow with a large title under it (M3 large app bar), on
 * wider screens, where the page is a dialog, both on one line.
 */
const PageHeader = ({ title, description, onBack, className }: PageHeaderProps) => (
  <DialogHeader className={cn("shrink-0 space-y-0 text-start sm:text-start sm:flex-row sm:items-center sm:gap-1", className)}>
    {/* -ms-3 lines the arrow itself up with the title and the page's text. */}
    <Button variant="ghost" size="icon" onClick={onBack} className="-ms-3 h-12 w-12 shrink-0">
      <ArrowLeft className="rtl:-scale-x-100" />
      <span className="sr-only">{t("Back")}</span>
    </Button>
    <div className="flex min-w-0 flex-col gap-1 pb-2 pt-3 sm:py-0">
      <DialogTitle className="text-headline-md sm:text-headline-sm">{title}</DialogTitle>
      {description && <DialogDescription>{description}</DialogDescription>}
    </div>
  </DialogHeader>
);

export default PageHeader;
