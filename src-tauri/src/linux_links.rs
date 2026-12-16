// Copyright (c) 2026. Licensed under AGPLv3.
//
// Keeps openkeep:// (Dropbox and OneDrive sign-in) reaching the app on Linux,
// as link_repair.rs does on Windows.
//
// - AppImage: there's no installer, and the file can be moved or replaced by an
//   update, so register this copy at every start. The deep-link plugin writes
//   ~/.local/share/applications/<exe>-handler.desktop with the AppImage's path
//   (rewritten only when it changed) and makes it the default with xdg-mime.
// - .deb/.rpm: the package's own .desktop file declares the scheme. Register
//   only when nothing handles openkeep:// at all, so a working handler (even
//   another copy) isn't taken over at every start.

use tauri::{AppHandle, Manager};
use tauri_plugin_deep_link::DeepLinkExt;

pub fn ensure_registered(app: &AppHandle) {
    if app.env().appimage.is_none() && has_handler() {
        return;
    }
    if let Err(error) = app.deep_link().register_all() {
        log::warn!("Could not register openkeep:// links: {error}");
    }
}

/// True when xdg-mime names any handler, or can't be asked (registering needs
/// it too, so there's nothing to do then).
fn has_handler() -> bool {
    std::process::Command::new("xdg-mime")
        .args(["query", "default", "x-scheme-handler/openkeep"])
        .output()
        .map(|out| out.status.success() && !String::from_utf8_lossy(&out.stdout).trim().is_empty())
        .unwrap_or(true)
}
