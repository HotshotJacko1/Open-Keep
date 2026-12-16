// Copyright (c) 2026. Licensed under AGPLv3.
//
// Keeps openkeep:// (Dropbox and OneDrive sign-in) reaching the app on Linux,
// as link_repair.rs does on Windows.
//
// - AppImage: there's no installer, and the file can be moved or replaced by an
//   update, so register this copy at every start. The deep-link plugin writes
//   ~/.local/share/applications/<exe>-handler.desktop with the AppImage's path
//   (rewritten only when it changed) and makes it the default with xdg-mime.
// - .deb/.rpm: the package's own .desktop file declares the scheme
//   (linux/open-keep.desktop.hbs, set in tauri.linux.conf.json: Tauri's default
//   has no %u in Exec, so the link never reached the app and Dropbox and
//   OneDrive sign-in hung). Register only when nothing handles openkeep:// at
//   all, so a working handler (even another copy) isn't taken over at every
//   start.
//
// An AppImage also copies its icon into ~/.local/share/icons. Notifications
// (reminders, the "still running" notice) and the handler's .desktop file name
// the icon "open-keep", which a .deb/.rpm installs into the system theme; an
// AppImage's icon is only inside its own mount, so they showed a blank one.

use std::path::Path;

use tauri::{AppHandle, Manager};
use tauri_plugin_deep_link::DeepLinkExt;

pub fn ensure_registered(app: &AppHandle) {
    if app.env().appimage.is_some() {
        install_appimage_icons();
    } else if has_handler() {
        return;
    }
    if let Err(error) = app.deep_link().register_all() {
        log::warn!("Could not register openkeep:// links: {error}");
    }
}

/// The sizes the bundle ships (tauri.conf.json's icon list), as hicolor names them.
const ICON_SIZES: [&str; 3] = ["32x32", "128x128", "256x256@2"];

fn install_appimage_icons() {
    let Some(appdir) = std::env::var_os("APPDIR") else { return };
    let data_home = match std::env::var_os("XDG_DATA_HOME").filter(|dir| !dir.is_empty()) {
        Some(dir) => dir.into(),
        None => match std::env::var_os("HOME") {
            Some(home) => Path::new(&home).join(".local/share"),
            None => return,
        },
    };
    if let Err(error) = copy_icons(Path::new(&appdir), &data_home) {
        log::warn!("Could not install the app icon: {error}");
    }
}

/// Copies each icon that's missing or different, so a start after an update
/// that changed the icon replaces it, and other starts write nothing.
fn copy_icons(appdir: &Path, data_home: &Path) -> std::io::Result<()> {
    for size in ICON_SIZES {
        let rel = Path::new("icons/hicolor").join(size).join("apps/open-keep.png");
        let Ok(icon) = std::fs::read(appdir.join("usr/share").join(&rel)) else { continue };
        let dest = data_home.join(&rel);
        if std::fs::read(&dest).is_ok_and(|current| current == icon) {
            continue;
        }
        std::fs::create_dir_all(dest.parent().expect("icon path has a folder"))?;
        std::fs::write(&dest, &icon)?;
    }
    Ok(())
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

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn copies_the_appimage_icons_once() {
        let root = std::env::temp_dir().join(format!("openkeep-icons-{}", std::process::id()));
        let appdir = root.join("appdir");
        let data_home = root.join("data");
        let source = appdir.join("usr/share/icons/hicolor/128x128/apps/open-keep.png");
        std::fs::create_dir_all(source.parent().unwrap()).unwrap();
        std::fs::write(&source, b"new icon").unwrap();

        copy_icons(&appdir, &data_home).unwrap();
        let dest = data_home.join("icons/hicolor/128x128/apps/open-keep.png");
        assert_eq!(std::fs::read(&dest).unwrap(), b"new icon");
        // Sizes the bundle lacks are skipped, not created empty.
        assert!(!data_home.join("icons/hicolor/32x32").exists());

        // An older icon is replaced.
        std::fs::write(&dest, b"old icon").unwrap();
        copy_icons(&appdir, &data_home).unwrap();
        assert_eq!(std::fs::read(&dest).unwrap(), b"new icon");

        let _ = std::fs::remove_dir_all(&root);
    }
}
