// Copyright (c) 2026. Licensed under AGPLv3.
//
// What the desktop app knows about where it runs (src-tauri/src/desktop.rs):
// which install it is, and whether the system keyring works. Read once per
// launch: none of it changes while the app runs.

export type DesktopBundle = "nsis" | "msi" | "appimage" | "deb" | "rpm";

export interface DesktopInfo {
    os: "windows" | "linux";
    /** How this copy was installed; null for a dev or from-source build. */
    bundle: DesktopBundle | null;
    /** The Microsoft Store package, which the Store updates. */
    storePackage: boolean;
    /**
     * The system keyring holds the auto-unlock key and the AI pairing token.
     * False on Linux with no Secret Service: the PIN is asked at each start,
     * and AI tools need the token in their own settings.
     */
    keyringAvailable: boolean;
}

let info: Promise<DesktopInfo> | null = null;

export const getDesktopInfo = (): Promise<DesktopInfo> => {
    info ??= import("@tauri-apps/api/core").then(({ invoke }) => invoke<DesktopInfo>("desktop_info"));
    return info;
};

/** Quits the app (Ctrl+Q, Settings): closing the window only hides or minimises it. */
export const quitDesktopApp = async (): Promise<void> => {
    const { invoke } = await import("@tauri-apps/api/core");
    await invoke("desktop_quit");
};
