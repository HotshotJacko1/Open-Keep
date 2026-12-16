// Copyright (c) 2026. Licensed under AGPLv3.
//
// What the web app needs to know about the desktop it runs on, and the few
// things that differ between Windows and Linux (docs/plans/D2-linux-desktop.md):
// whether a tray is showing, where the app's own launcher is, and whether the
// system keyring works.

use serde::Serialize;
use tauri::AppHandle;

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DesktopInfo {
    /// "windows" or "linux".
    os: &'static str,
    /// How this copy was installed: "nsis", "msi", "appimage", "deb", "rpm",
    /// or None for a build the bundler didn't make (dev, from source). Decides
    /// whether and how it updates itself (src/lib/desktop-updater.ts).
    bundle: Option<&'static str>,
    /// The Microsoft Store (MSIX) package, which the Store updates.
    store_package: bool,
    /// The system keyring holds the auto-unlock key. Without it (Linux with no
    /// Secret Service) the PIN is asked at each start, and AI tools need the
    /// pairing token in their own settings.
    keyring_available: bool,
}

#[tauri::command]
pub async fn desktop_info() -> Result<DesktopInfo, String> {
    tauri::async_runtime::spawn_blocking(|| DesktopInfo {
        os: if cfg!(windows) { "windows" } else { "linux" },
        bundle: bundle(),
        store_package: crate::store_package::is_packaged(),
        keyring_available: keyring_available(),
    })
    .await
    .map_err(|e| e.to_string())
}

/// Ctrl+Q and Settings → Quit: on a desktop with no tray there is no other way
/// to quit, because closing the window only minimises it.
#[tauri::command]
pub fn desktop_quit(app: AppHandle) {
    app.exit(0);
}

fn bundle() -> Option<&'static str> {
    use tauri::utils::config::BundleType;
    Some(match tauri::utils::platform::bundle_type()? {
        BundleType::Nsis => "nsis",
        BundleType::Msi => "msi",
        BundleType::AppImage => "appimage",
        BundleType::Deb => "deb",
        BundleType::Rpm => "rpm",
        _ => return None,
    })
}

/// Reading an entry that doesn't exist answers NoEntry when the store works.
fn keyring_available() -> bool {
    if cfg!(windows) {
        return true;
    }
    match keyring::Entry::new("com.jackbarkerapps.openkeep", "keyring_check") {
        Ok(entry) => matches!(entry.get_password(), Ok(_) | Err(keyring::Error::NoEntry)),
        Err(_) => false,
    }
}

/// The program that starts this copy: the AppImage file itself when running
/// as one (the executable is inside a temporary mount that's gone after
/// exit), else this executable. For start at login and AI tools' settings.
pub fn launcher() -> Result<std::path::PathBuf, String> {
    if let Some(appimage) = std::env::var_os("APPIMAGE").filter(|_| cfg!(target_os = "linux")) {
        return Ok(appimage.into());
    }
    std::env::current_exe().map_err(|e| format!("Could not find the app's own path: {e}"))
}

/// Whether a system tray is showing, so closing the window can hide it there.
/// Windows always has one. On Linux the tray is a StatusNotifier host, which
/// KDE, Cinnamon, XFCE and Ubuntu's GNOME have and stock GNOME doesn't. The
/// tray library makes its icon either way, so ask D-Bus whether anything is
/// there to show it. Checked at each close: an extension can be turned on
/// while the app runs.
#[cfg(windows)]
pub fn tray_visible() -> bool {
    true
}

#[cfg(target_os = "linux")]
pub fn tray_visible() -> bool {
    use dbus::blocking::Connection;
    use std::time::Duration;
    let Ok(conn) = Connection::new_session() else { return false };
    let proxy = conn.with_proxy("org.freedesktop.DBus", "/org/freedesktop/DBus", Duration::from_millis(500));
    let owned: Result<(bool,), _> =
        proxy.method_call("org.freedesktop.DBus", "NameHasOwner", ("org.kde.StatusNotifierWatcher",));
    owned.is_ok_and(|(owned,)| owned)
}
