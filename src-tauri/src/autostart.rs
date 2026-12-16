// Copyright (c) 2026. Licensed under AGPLv3.
//
// Settings → Desktop → "Launch at startup" and "Start minimised to the tray".
//
// Two ways in, as with openkeep:// (link_repair.rs):
// - The `.exe` install adds `"...\open-keep.exe" --autostart` to
//   HKCU\...\CurrentVersion\Run. The NSIS uninstaller removes it again
//   (nsis/hooks.nsh).
// - The Store package can't: its HKCU writes go to a private copy of the
//   registry that Windows never reads at sign-in. It declares a startup task in
//   its manifest (msix/AppxManifest.xml) instead, switched with the StartupTask API.
//
// Both can be turned off by the user in Windows Settings → Apps → Startup (or
// Task Manager). The app reports that rather than pretending it is on.
//
// Linux: an XDG autostart entry, ~/.config/autostart/<identifier>.desktop,
// running this copy (the AppImage file when it is one) with --autostart.
// Desktop settings that switch it off write Hidden=true or
// X-GNOME-Autostart-enabled=false into it, which reads as off here too; the
// switch then rewrites it.
//
// "Start minimised" is a marker file, read when Windows starts the app at
// sign-in. Starting the app any other way always shows the window.

use serde::Serialize;
use tauri::{AppHandle, Manager};

/// Argument the Run entry passes, so the app knows Windows started it.
#[cfg_attr(not(windows), allow(dead_code))]
const AUTOSTART_ARG: &str = "--autostart";
/// The startup task's TaskId in msix/AppxManifest.xml.
#[cfg_attr(not(windows), allow(dead_code))]
const STARTUP_TASK_ID: &str = "OpenKeepStartup";
/// Marker file in the app's local data folder: present = start minimised.
const MINIMISED_MARKER: &str = "start-minimised";

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AutostartState {
    /// Windows will start the app at sign-in.
    enabled: bool,
    /// Turned off (or forced on) outside the app, so the switch can't change it.
    /// Only the Store version: the `.exe` version can turn itself back on.
    managed_by_windows: bool,
    start_minimised: bool,
}

/// True when Windows started this process at sign-in.
pub fn launched_at_startup() -> bool {
    #[cfg(windows)]
    {
        if crate::store_package::is_packaged() {
            return packaged::launched_by_startup_task();
        }
    }
    std::env::args().skip(1).any(|arg| arg == AUTOSTART_ARG)
}

/// True when this launch should stay in the tray instead of showing the window.
pub fn should_start_hidden(app: &AppHandle) -> bool {
    launched_at_startup() && start_minimised(app)
}

fn marker(app: &AppHandle) -> Option<std::path::PathBuf> {
    app.path().app_local_data_dir().ok().map(|dir| dir.join(MINIMISED_MARKER))
}

fn start_minimised(app: &AppHandle) -> bool {
    marker(app).is_some_and(|path| path.exists())
}

fn state(app: &AppHandle) -> Result<AutostartState, String> {
    let (enabled, managed_by_windows) = platform_state()?;
    Ok(AutostartState { enabled, managed_by_windows, start_minimised: start_minimised(app) })
}

#[tauri::command]
pub async fn autostart_get(app: AppHandle) -> Result<AutostartState, String> {
    tauri::async_runtime::spawn_blocking(move || state(&app))
        .await
        .map_err(|e| e.to_string())?
}

/// Turns launching at sign-in on or off, then reports what Windows ended up with.
#[tauri::command]
pub async fn autostart_set(app: AppHandle, enabled: bool) -> Result<AutostartState, String> {
    tauri::async_runtime::spawn_blocking(move || {
        platform_set(enabled)?;
        state(&app)
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
pub fn autostart_set_minimised(app: AppHandle, minimised: bool) -> Result<(), String> {
    let path = marker(&app).ok_or("No app data folder")?;
    if minimised {
        if let Some(dir) = path.parent() {
            std::fs::create_dir_all(dir).map_err(|e| e.to_string())?;
        }
        std::fs::write(&path, b"").map_err(|e| e.to_string())
    } else {
        match std::fs::remove_file(&path) {
            Err(e) if e.kind() != std::io::ErrorKind::NotFound => Err(e.to_string()),
            _ => Ok(()),
        }
    }
}

#[cfg(windows)]
fn platform_state() -> Result<(bool, bool), String> {
    if crate::store_package::is_packaged() {
        packaged::state()
    } else {
        Ok((run_key::is_enabled(), false))
    }
}

#[cfg(windows)]
fn platform_set(enabled: bool) -> Result<(), String> {
    if crate::store_package::is_packaged() {
        packaged::set(enabled)
    } else {
        run_key::set(enabled)
    }
}

#[cfg(not(windows))]
fn platform_state() -> Result<(bool, bool), String> {
    Ok((xdg::is_enabled(), false))
}

#[cfg(not(windows))]
fn platform_set(enabled: bool) -> Result<(), String> {
    xdg::set(enabled)
}

/// Linux: the XDG autostart entry.
#[cfg_attr(windows, allow(dead_code))]
mod xdg {
    use std::path::PathBuf;

    /// A build from the project folder gets its own entry, as on Windows.
    const FILE: &str = if cfg!(debug_assertions) {
        "com.jackbarkerapps.openkeep-dev.desktop"
    } else {
        "com.jackbarkerapps.openkeep.desktop"
    };

    fn path() -> Option<PathBuf> {
        let config = std::env::var_os("XDG_CONFIG_HOME")
            .map(PathBuf::from)
            .filter(|p| p.is_absolute())
            .or_else(|| std::env::var_os("HOME").map(|home| PathBuf::from(home).join(".config")))?;
        Some(config.join("autostart").join(FILE))
    }

    pub fn is_enabled() -> bool {
        path().and_then(|p| std::fs::read_to_string(p).ok()).is_some_and(|text| entry_is_on(&text))
    }

    pub fn set(enabled: bool) -> Result<(), String> {
        let path = path().ok_or("No home folder")?;
        if !enabled {
            return match std::fs::remove_file(&path) {
                Err(e) if e.kind() != std::io::ErrorKind::NotFound => Err(e.to_string()),
                _ => Ok(()),
            };
        }
        let launcher = crate::desktop::launcher()?;
        if let Some(dir) = path.parent() {
            std::fs::create_dir_all(dir).map_err(|e| e.to_string())?;
        }
        std::fs::write(&path, entry(&launcher.to_string_lossy())).map_err(|e| e.to_string())
    }

    pub(super) fn entry_is_on(text: &str) -> bool {
        !text.lines().map(str::trim).any(|line| {
            line.eq_ignore_ascii_case("Hidden=true") || line.eq_ignore_ascii_case("X-GNOME-Autostart-enabled=false")
        })
    }

    pub(super) fn entry(launcher: &str) -> String {
        format!(
            "[Desktop Entry]\nType=Application\nName=Open Keep\nExec={} {}\nIcon=open-keep\nTerminal=false\nX-GNOME-Autostart-enabled=true\n",
            quote_exec(launcher),
            super::AUTOSTART_ARG
        )
    }

    /// The Desktop Entry spec's Exec quoting: the path in double quotes, with
    /// `"`, `` ` ``, `$` and `\` escaped by a backslash, and every backslash
    /// then doubled again for the file's string escaping.
    pub(super) fn quote_exec(arg: &str) -> String {
        let mut out = String::from("\"");
        for c in arg.chars() {
            match c {
                '\\' => out.push_str("\\\\\\\\"),
                '"' | '`' | '$' => {
                    out.push_str("\\\\");
                    out.push(c);
                }
                _ => out.push(c),
            }
        }
        out.push('"');
        out
    }
}

/// The `.exe` install: an entry in HKCU\...\Run.
#[cfg(windows)]
mod run_key {
    use windows_registry::CURRENT_USER;

    const RUN: &str = r"Software\Microsoft\Windows\CurrentVersion\Run";
    /// Where Windows Settings → Startup apps and Task Manager record that the
    /// user turned an entry off, without removing it from Run.
    const APPROVED: &str = r"Software\Microsoft\Windows\CurrentVersion\Explorer\StartupApproved\Run";

    /// A build from the project folder gets its own entry, so trying the switch
    /// there doesn't repoint the installed app's.
    const VALUE: &str = if cfg!(debug_assertions) { "Open Keep (dev)" } else { "Open Keep" };

    pub fn is_enabled() -> bool {
        let present = CURRENT_USER.open(RUN).and_then(|key| key.get_string(VALUE)).is_ok();
        present && !turned_off_in_windows()
    }

    /// StartupApproved holds a 12-byte value per entry: first byte 2 (or 6)
    /// is on, 3 (or 7) is off. No value means on.
    fn turned_off_in_windows() -> bool {
        CURRENT_USER
            .open(APPROVED)
            .and_then(|key| key.get_value(VALUE))
            .is_ok_and(|value| value.first().is_some_and(|flag| flag & 1 == 1))
    }

    pub fn set(enabled: bool) -> Result<(), String> {
        let run = CURRENT_USER.create(RUN).map_err(|e| e.to_string())?;
        if enabled {
            let exe = std::env::current_exe().map_err(|e| e.to_string())?;
            let command = format!("\"{}\" {}", exe.display(), super::AUTOSTART_ARG);
            run.set_string(VALUE, command).map_err(|e| e.to_string())?;
        } else {
            let _ = run.remove_value(VALUE);
        }
        // The user asked for this in the app, so it overrides an earlier "off"
        // in Windows Settings (and a stale flag doesn't outlive the entry).
        // (`open` alone is read-only.)
        if let Ok(approved) = CURRENT_USER.options().read().write().open(APPROVED) {
            let _ = approved.remove_value(VALUE);
        }
        Ok(())
    }
}

/// The Store package: the startup task in its manifest.
#[cfg(windows)]
mod packaged {
    use windows::ApplicationModel::Activation::ActivationKind;
    use windows::ApplicationModel::{AppInstance, StartupTask, StartupTaskState};
    use windows::core::HSTRING;

    pub fn launched_by_startup_task() -> bool {
        AppInstance::GetActivatedEventArgs()
            .and_then(|args| args.Kind())
            .is_ok_and(|kind| kind == ActivationKind::StartupTask)
    }

    fn task() -> Result<StartupTask, String> {
        StartupTask::GetAsync(&HSTRING::from(super::STARTUP_TASK_ID))
            .and_then(|op| op.join())
            .map_err(|e| format!("Could not read the startup task: {e}"))
    }

    fn describe(state: StartupTaskState) -> (bool, bool) {
        match state {
            StartupTaskState::Enabled => (true, false),
            StartupTaskState::EnabledByPolicy => (true, true),
            StartupTaskState::DisabledByUser | StartupTaskState::DisabledByPolicy => (false, true),
            _ => (false, false),
        }
    }

    pub fn state() -> Result<(bool, bool), String> {
        let state = task()?.State().map_err(|e| e.to_string())?;
        Ok(describe(state))
    }

    pub fn set(enabled: bool) -> Result<(), String> {
        let task = task()?;
        let current = task.State().map_err(|e| e.to_string())?;
        if describe(current).1 {
            // Off in Windows Settings: only the user can turn it back on there.
            return Ok(());
        }
        if enabled {
            task.RequestEnableAsync()
                .and_then(|op| op.join())
                .map_err(|e| format!("Could not turn on launch at startup: {e}"))?;
        } else {
            task.Disable().map_err(|e| e.to_string())?;
        }
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::xdg;

    #[test]
    fn writes_a_linux_autostart_entry() {
        let text = xdg::entry("/home/a b/Open Keep.AppImage");
        assert!(text.contains("Exec=\"/home/a b/Open Keep.AppImage\" --autostart\n"));
        assert!(xdg::entry_is_on(&text));
        assert!(!xdg::entry_is_on(&format!("{text}Hidden=true\n")));
        assert!(!xdg::entry_is_on(&text.replace("Autostart-enabled=true", "Autostart-enabled=false")));
    }

    #[test]
    fn quotes_the_path_for_exec() {
        assert_eq!(xdg::quote_exec("/opt/x"), "\"/opt/x\"");
        assert_eq!(xdg::quote_exec("/a$b"), "\"/a\\\\$b\"");
        assert_eq!(xdg::quote_exec("/a\\b"), "\"/a\\\\\\\\b\"");
    }
}
