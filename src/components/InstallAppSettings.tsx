// Copyright (c) 2026. Licensed under AGPLv3.
import { useEffect, useState } from "react";
import { MonitorDown, Download } from "lucide-react";
import { t } from "@/i18n";
import { Rich } from "@/i18n/react";
import { SettingsGroup, SettingsRow } from "@/components/SettingsList";
import { Button } from "@/components/ui/button";
import { getInstallOption, subscribeInstallOption, InstallOption, DESKTOP_APP_URL } from "@/lib/pwa";

/**
 * Settings → App, in desktop browsers. On Windows and Linux it offers the
 * desktop app first, with installing the web app as a smaller second choice. Elsewhere it
 * offers the web app: Chrome and Edge through their install prompt, Safari on
 * a Mac through Add to Dock. Hidden once running installed, and on phones,
 * which have the store apps.
 */
const InstallAppSettings = () => {
    const [option, setOption] = useState<InstallOption | null>(getInstallOption);

    useEffect(() => subscribeInstallOption(() => setOption(getInstallOption())), []);

    if (!option) return null;

    return (
        <SettingsGroup label={t("App")}>
            {option.desktopApp && (
                <SettingsRow
                    icon={<Download />}
                    title={option.desktopApp === "linux" ? t("Get the Linux App") : t("Get the Windows App")}
                    onClick={() => window.open(DESKTOP_APP_URL[option.desktopApp!], "_blank")}
                />
            )}
            {option.install && (option.desktopApp ? (
                <Button
                    variant="link"
                    onClick={() => void option.install?.()}
                    className="mt-1 h-auto self-start px-4 py-1 text-xs text-brand-strong underline"
                >
                    {t("or install the web app")}
                </Button>
            ) : (
                <SettingsRow icon={<MonitorDown />} title={t("Install Open Keep as an App")} onClick={() => void option.install?.()} />
            ))}
            {option.safari && (
                <SettingsRow
                    icon={<MonitorDown />}
                    title={
                        <Rich
                            text={t("To install Open Keep as an app, choose <b>File → Add to Dock</b> in Safari's menu bar.")}
                            tags={{ b: (text) => <strong>{text}</strong> }}
                        />
                    }
                    // Safari gives Dock apps their own storage, separate from its tabs.
                    supporting={t("The app keeps its own copy of your notes: turn on sync to bring them across.")}
                />
            )}
        </SettingsGroup>
    );
};

export default InstallAppSettings;
