// Copyright (c) 2026. Licensed under AGPLv3.
import { useEffect, useState } from "react";
import { msg, t, type Message } from "@/i18n";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { settingsRowClass } from "@/components/SettingsList";
import { canCheckForUpdates, findUpdate, type UpdateCheckResult } from "@/lib/desktop-updater";

const MESSAGES: Record<Exclude<UpdateCheckResult["status"], "available">, Message> = {
    none: msg("You're on the latest version."),
    failed: msg("Couldn't check for updates. Are you online?"),
    installing: msg("The update is downloading."),
};

/**
 * Settings → About, under App Version, in the GitHub `.exe` version only (the Store,
 * web and phone versions are updated by their stores). The same check the app
 * runs daily, with the answer shown here.
 */
const CheckForUpdatesButton = () => {
    const [visible, setVisible] = useState(false);
    const [checking, setChecking] = useState(false);
    const [result, setResult] = useState<UpdateCheckResult | null>(null);

    useEffect(() => {
        let cancelled = false;
        void canCheckForUpdates().then((can) => { if (!cancelled) setVisible(can); });
        return () => { cancelled = true; };
    }, []);

    if (!visible) return null;

    const handleCheck = async () => {
        setChecking(true);
        setResult(null);
        setResult(await findUpdate());
        setChecking(false);
    };

    const handleInstall = async () => {
        if (result?.status !== "available") return;
        setResult({ status: "installing" });
        // On success the installer closes the app, so this only returns after a
        // failure, which install() reports in a toast.
        await result.install();
        setResult(null);
    };

    return (
        <div className={cn(settingsRowClass, "justify-between")}>
            <span className="text-body-md text-muted-foreground" aria-live="polite">
                {result?.status === "available"
                    ? t("Version {{version}} is available.", { version: result.version })
                    : result ? t(MESSAGES[result.status]) : ""}
            </span>
            {result?.status === "available" ? (
                <Button size="sm" onClick={() => void handleInstall()}>{t("Restart to update")}</Button>
            ) : (
                <Button size="sm" variant="outline" onClick={handleCheck} disabled={checking || result?.status === "installing"}>
                    {checking ? t("Checking…") : t("Check for updates")}
                </Button>
            )}
        </div>
    );
};

export default CheckForUpdatesButton;
