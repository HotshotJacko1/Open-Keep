// Copyright (c) 2026. Licensed under AGPLv3.
import { useEffect, useState } from "react";
import { Power, PanelBottomClose } from "lucide-react";
import { t } from "@/i18n";
import { SettingsGroup, SettingsRow } from "@/components/SettingsList";
import { Switch } from "@/components/ui/switch";
import { showError } from "@/utils/toast";
import { AutostartState, getAutostart, setAutostart, setStartMinimised } from "@/lib/desktop-autostart";
import { desktopOs } from "@/lib/platform";

/** Settings → Startup, in the desktop app only. */
const DesktopStartupSettings = () => {
    const [state, setState] = useState<AutostartState | null>(null);
    const [busy, setBusy] = useState(false);

    useEffect(() => {
        let cancelled = false;
        getAutostart()
            .then((s) => { if (!cancelled) setState(s); })
            .catch((e) => console.warn("Could not read launch at startup:", e));
        return () => { cancelled = true; };
    }, []);

    if (!state) return null;

    const handleToggleLaunch = async (enabled: boolean) => {
        setBusy(true);
        try {
            const next = await setAutostart(enabled);
            setState(next);
            if (next.enabled !== enabled && next.managedByWindows) {
                showError(t("Windows Settings controls this. Change it in Settings → Apps → Startup."));
            }
        } catch (e) {
            showError(e instanceof Error ? e.message : String(e));
        } finally {
            setBusy(false);
        }
    };

    const handleToggleMinimised = async (minimised: boolean) => {
        setState({ ...state, startMinimised: minimised });
        try {
            await setStartMinimised(minimised);
        } catch (e) {
            setState({ ...state, startMinimised: !minimised });
            showError(e instanceof Error ? e.message : String(e));
        }
    };

    return (
        <SettingsGroup label={t("Startup")}>
            <SettingsRow
                icon={<Power />}
                title={<label htmlFor="launch-at-startup" className="cursor-pointer">{t("Launch at Startup")}</label>}
                supporting={state.managedByWindows && t("Set in Windows Settings → Apps → Startup")}
                trailing={
                    <Switch
                        id="launch-at-startup"
                        checked={state.enabled}
                        disabled={busy || state.managedByWindows}
                        onCheckedChange={handleToggleLaunch}
                    />
                }
            />
            <SettingsRow
                icon={<PanelBottomClose className={state.enabled ? "" : "opacity-50"} />}
                title={
                    <label htmlFor="start-minimised" className={state.enabled ? "cursor-pointer" : "text-muted-foreground"}>
                        {t("Start Minimised")}
                    </label>
                }
                supporting={desktopOs() === "linux"
                    ? t("Start without opening the window: in the system tray, or minimised if there isn't one")
                    : t("Start in the system tray, without opening the window")}
                trailing={
                    <Switch
                        id="start-minimised"
                        checked={state.startMinimised}
                        disabled={!state.enabled}
                        onCheckedChange={handleToggleMinimised}
                    />
                }
            />
        </SettingsGroup>
    );
};

export default DesktopStartupSettings;
