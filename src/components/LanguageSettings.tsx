// Copyright (c) 2026. Licensed under AGPLv3.
import { useState } from "react";
import { Check, ChevronDown, Languages } from "lucide-react";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { SettingsRow } from "@/components/SettingsList";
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
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <SettingsRow
            interactive
            icon={<Languages />}
            title={t("Language")}
            supporting={label}
            trailing={<ChevronDown aria-hidden="true" className="h-5 w-5 shrink-0 text-muted-foreground" />}
          />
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
  );
};

export default LanguageSettings;
