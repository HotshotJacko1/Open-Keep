// Copyright (c) 2026. Licensed under AGPLv3.
import { useState } from "react";
import { Check, ChevronDown, Languages } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Label } from "@/components/ui/label";
import { t } from "@/i18n";
import { LANGUAGES, type LanguageSetting } from "@/i18n/languages";
import { getLanguageSetting, setLanguageSetting } from "@/lib/language-setting";
import { syncWidgetOptions } from "@/lib/widget-options";

/**
 * Settings → Language: "System default", then each language under its own
 * name, so someone who can't read the current one can still find theirs.
 * Changing it redraws the app (LanguageBoundary in App.tsx).
 */
const LanguageSettings = () => {
  const [setting, setSetting] = useState<LanguageSetting>(getLanguageSetting);
  const choices: [LanguageSetting, string][] = [
    ["system", t("System default")],
    ...(Object.entries(LANGUAGES) as [LanguageSetting, string][]),
  ];
  const label = choices.find(([value]) => value === setting)?.[1];

  const choose = (value: LanguageSetting) => {
    setSetting(value);
    setLanguageSetting(value);
    syncWidgetOptions();
  };

  return (
    <div className="flex flex-col gap-2 mt-4">
      <Label id="language-label">{t("Language")}</Label>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button variant="outline" className="w-full justify-start" aria-labelledby="language-label language-value">
            <Languages className="h-4 w-4 me-2" />
            <span id="language-value" className="flex-1 truncate text-start">{label}</span>
            <ChevronDown className="h-4 w-4 opacity-60" />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="start" className="min-w-[14rem]">
          {choices.map(([value, name]) => (
            <DropdownMenuItem
              key={value}
              onSelect={() => choose(value)}
              // Each language's name is in that language.
              lang={value === "system" ? undefined : value}
              className="gap-2"
            >
              <Check className={`h-4 w-4 shrink-0 ${value === setting ? "opacity-100" : "opacity-0"}`} />
              {name}
            </DropdownMenuItem>
          ))}
        </DropdownMenuContent>
      </DropdownMenu>
    </div>
  );
};

export default LanguageSettings;
