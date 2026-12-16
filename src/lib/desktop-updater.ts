// Copyright (c) 2026. Licensed under AGPLv3.
//
// Updates for the desktop app's GitHub downloads (docs/plans/D1-windows-desktop.md,
// D2-linux-desktop.md). Tauri's updater reads latest.json from the newest
// GitHub release, picks the entry for this install's format, checks its
// signature against the public key in tauri.conf.json, and installs it:
// - Windows `.exe`: the installer in passive mode (a progress bar, no
//   questions), which closes the app and reopens it on the new version.
// - Linux AppImage: the file is replaced in place, then the app restarts.
// - Linux .deb/.rpm: dpkg or rpm through pkexec, so the system asks for an
//   administrator password; then the app restarts.
//
// Not used by the Microsoft Store version (the Store updates it), dev builds,
// a build the bundler didn't make (it couldn't tell which file to install), or
// anything that isn't the desktop app.

import { toast } from "sonner";
import type { Update } from "@tauri-apps/plugin-updater";
import { t } from "@/i18n";
import { isDesktopApp } from "./platform";
import { getDesktopInfo } from "./desktop-info";

/** After the notes are on screen, so the check never slows startup. */
const FIRST_CHECK_DELAY_MS = 15_000;
/** The app often lives in the tray for days, so check again daily. */
const CHECK_EVERY_MS = 24 * 60 * 60 * 1000;

/**
 * One toast for the offer, the download and any error. Showing the offer again
 * with the same id updates it in place if it's still open, or brings it back
 * if it was closed, so the daily check never stacks copies.
 */
const UPDATE_TOAST_ID = "desktop-update";

let started = false;
let installing = false;

/** What Settings → "Check for updates" shows. */
export type UpdateCheckResult =
    | { status: "available"; version: string; install: () => Promise<void> }
    | { status: "none" }
    | { status: "failed" }
    /** An update is already downloading. */
    | { status: "installing" };

/**
 * True in the GitHub downloads only: not the Store version (the Store updates
 * it), and on Linux only an AppImage, .deb or .rpm made by the bundler. If the
 * check itself fails, no offer: better none than a wrong one.
 */
export const canCheckForUpdates = async (): Promise<boolean> => {
    if (!isDesktopApp() || import.meta.env.DEV) return false;
    try {
        const info = await getDesktopInfo();
        if (info.storePackage) return false;
        return info.os === "windows" || info.bundle === "appimage" || info.bundle === "deb" || info.bundle === "rpm";
    } catch {
        return false;
    }
};

/** A .deb or .rpm install, which needs an administrator password to update. */
const needsAdminPassword = async (): Promise<boolean> => {
    try {
        const { bundle } = await getDesktopInfo();
        return bundle === "deb" || bundle === "rpm";
    } catch {
        return false;
    }
};

const install = async (update: Update): Promise<void> => {
    installing = true;
    const id = toast.loading(t("Downloading Open Keep {{version}}…", { version: update.version }), { id: UPDATE_TOAST_ID });
    try {
        await update.downloadAndInstall();
        // On Windows the installer closes the app and starts the new version, so
        // this only runs if it didn't. On Linux the files are replaced and the
        // running copy restarts onto them here.
        const { relaunch } = await import("@tauri-apps/plugin-process");
        await relaunch();
    } catch (error) {
        console.error("Update failed:", error);
        // .deb/.rpm: most often the password prompt was cancelled. Offer the
        // download, which the package manager can install instead.
        const releasePage = (await needsAdminPassword())
            ? { action: { label: t("Download"), onClick: () => void openReleasePage() } }
            : {};
        toast.error(t("The update couldn't be installed. Open Keep will offer it again later."), { id, ...releasePage });
        installing = false;
    }
};

/**
 * Asks GitHub for a newer version, for Settings → "Check for updates", which
 * shows the answer itself (a toast's button may not be clickable while the
 * Settings dialog is open).
 */
export const findUpdate = async (): Promise<UpdateCheckResult> => {
    if (installing) return { status: "installing" };
    try {
        const { check } = await import("@tauri-apps/plugin-updater");
        const update = await check();
        if (installing) return { status: "installing" };
        if (!update) return { status: "none" };
        return { status: "available", version: update.version, install: () => install(update) };
    } catch (error) {
        // Offline, or no release with a latest.json yet.
        console.warn("Update check failed:", error);
        return { status: "failed" };
    }
};

/**
 * Offers the newest version. Runs at startup and then daily, so an offer that
 * was closed comes back the next day even if the app stays open in the tray.
 * Exported for tests.
 */
export const checkForUpdate = async (): Promise<void> => {
    const result = await findUpdate();
    if (result.status !== "available") return;
    toast(t("Open Keep {{version}} is available", { version: result.version }), {
        id: UPDATE_TOAST_ID,
        description: (await needsAdminPassword())
            ? t("It asks for your administrator password, then restarts the app; your notes are kept.")
            : t("It restarts the app; your notes are kept."),
        duration: Infinity,
        action: { label: t("Restart to update"), onClick: () => void result.install() },
    });
};

const RELEASE_PAGE = "https://github.com/HotshotJacko1/Open-Keep/releases/latest";

const openReleasePage = async (): Promise<void> => {
    const { openInSystemBrowser } = await import("./platform");
    await openInSystemBrowser(RELEASE_PAGE);
};

/** Starts the update checks. Safe to call more than once. */
export const startDesktopUpdateChecks = async (): Promise<void> => {
    if (started) return;
    started = true;
    if (!(await canCheckForUpdates())) return;
    setTimeout(() => {
        void checkForUpdate();
        setInterval(() => void checkForUpdate(), CHECK_EVERY_MS);
    }, FIRST_CHECK_DELAY_MS);
};
