// Copyright (c) 2026. Licensed under AGPLv3.
//
// The folder for folder sync (src/lib/folder-access.ts, docs/plans/folder-sync.md)
// on Windows and Linux. The web app never sends a path: the folder comes from the
// system's own dialog and is kept here, and only the names is_sync_file() knows can
// be read, written or deleted in it.
//
// Errors the web app acts on start with a code: "FOLDER_UNAVAILABLE: ...".

use std::fs::{self, File};
use std::io::{self, Write};
use std::path::{Path, PathBuf};
use std::time::{Duration, UNIX_EPOCH};

use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use tauri::{AppHandle, Manager, WebviewWindow};
use tauri_plugin_dialog::DialogExt;

/// In the app's own data folder. Holds the chosen path.
const CONFIG_FILE: &str = "folder-sync.json";

/// Replacing a file fails on Windows while another program has it open, as
/// Syncthing does for a moment after every change.
const REPLACE_ATTEMPTS: u32 = 20;
const REPLACE_WAIT: Duration = Duration::from_millis(100);

#[derive(Serialize, Deserialize)]
struct Config {
  path: PathBuf,
}

/// The app's files, and Syncthing's conflict copies of them. The same rule as
/// FOLDER_FILE_RE in src/lib/folder-access.ts.
fn is_sync_file(name: &str) -> bool {
  let Some(stem) = name.strip_suffix(".json") else { return false };
  let (base, copy) = match stem.split_once(".sync-conflict-") {
    Some((base, copy)) => (base, Some(copy)),
    None => (stem, None),
  };
  if !matches!(base, "notes" | "encrypted_master_key" | "encrypted_master_key_v2") {
    return false;
  }
  let Some(copy) = copy else { return true };
  let digits = |part: &str, length: usize| part.len() == length && part.bytes().all(|b| b.is_ascii_digit());
  let parts: Vec<&str> = copy.split('-').collect();
  match parts.as_slice() {
    [date, time] => digits(date, 8) && digits(time, 6),
    [date, time, device] => {
      digits(date, 8)
        && digits(time, 6)
        && (1..=20).contains(&device.len())
        && device.bytes().all(|b| b.is_ascii_alphanumeric())
    }
    _ => false,
  }
}

fn check_name(name: &str) -> Result<(), String> {
  if is_sync_file(name) { Ok(()) } else { Err("Not a sync file name".into()) }
}

/// An error from inside `folder`: whether the folder itself is what's missing.
fn describe(folder: &Path, error: &io::Error) -> String {
  if folder.is_dir() { error.to_string() } else { format!("FOLDER_UNAVAILABLE: {error}") }
}

fn list_files(folder: &Path) -> Result<Value, String> {
  let mut files = Vec::new();
  for entry in fs::read_dir(folder).map_err(|e| format!("FOLDER_UNAVAILABLE: {e}"))? {
    let entry = entry.map_err(|e| describe(folder, &e))?;
    let name = entry.file_name();
    let Some(name) = name.to_str().filter(|name| is_sync_file(name)) else { continue };
    // Not a link: it could lead to a file outside the folder.
    let metadata = match entry.metadata() {
      Ok(metadata) if metadata.is_file() => metadata,
      Ok(_) => continue,
      // Deleted or replaced since it was listed.
      Err(e) if e.kind() == io::ErrorKind::NotFound => continue,
      Err(e) => return Err(describe(folder, &e)),
    };
    let modified = metadata
      .modified()
      .ok()
      .and_then(|time| time.duration_since(UNIX_EPOCH).ok())
      .map_or(0, |since| since.as_millis() as u64);
    files.push(json!({ "name": name, "size": metadata.len(), "modified": modified }));
  }
  Ok(json!({ "files": files }))
}

/// The path of a sync file, refusing a link in its place.
fn file_in(folder: &Path, name: &str) -> Result<PathBuf, String> {
  check_name(name)?;
  let path = folder.join(name);
  match fs::symlink_metadata(&path) {
    Ok(metadata) if !metadata.is_file() => Err("Not a file".into()),
    _ => Ok(path),
  }
}

fn read_file(folder: &Path, name: &str) -> Result<Option<String>, String> {
  match fs::read(file_in(folder, name)?) {
    // Damage shows up as text that doesn't parse, which the web app handles.
    Ok(bytes) => Ok(Some(String::from_utf8_lossy(&bytes).into_owned())),
    Err(e) if e.kind() == io::ErrorKind::NotFound && folder.is_dir() => Ok(None),
    Err(e) => Err(describe(folder, &e)),
  }
}

/// Written in full beside the original, then renamed over it, so the original
/// is whole until the new one is.
fn write_file(folder: &Path, name: &str, data: &str) -> Result<(), String> {
  let path = file_in(folder, name)?;
  let temporary = folder.join(format!(".open-keep-{name}.tmp"));
  let written = (|| {
    let mut file = File::create(&temporary)?;
    file.write_all(data.as_bytes())?;
    file.sync_all()?;
    drop(file);
    replace(&temporary, &path)
  })();
  written.map_err(|e: io::Error| {
    let _ = fs::remove_file(&temporary);
    describe(folder, &e)
  })
}

fn replace(from: &Path, to: &Path) -> io::Result<()> {
  let mut attempt = 1;
  loop {
    match fs::rename(from, to) {
      Err(e) if cfg!(windows) && attempt < REPLACE_ATTEMPTS && is_in_use(&e) => {
        attempt += 1;
        std::thread::sleep(REPLACE_WAIT);
      }
      result => return result,
    }
  }
}

/// Windows: ERROR_ACCESS_DENIED or ERROR_SHARING_VIOLATION.
fn is_in_use(error: &io::Error) -> bool {
  matches!(error.raw_os_error(), Some(5 | 32))
}

fn remove_file(folder: &Path, name: &str) -> Result<(), String> {
  match fs::remove_file(file_in(folder, name)?) {
    Err(e) if e.kind() == io::ErrorKind::NotFound && folder.is_dir() => Ok(()),
    result => result.map_err(|e| describe(folder, &e)),
  }
}

/// Before a folder is accepted: that files can be saved in it.
fn check_writable(folder: &Path) -> Result<(), String> {
  let probe = folder.join(".open-keep-check.tmp");
  let result = File::create(&probe).and_then(|mut file| file.write_all(b"ok"));
  let _ = fs::remove_file(&probe);
  result.map_err(|e| format!("FOLDER_READ_ONLY: {e}"))
}

fn config_path(app: &AppHandle) -> Result<PathBuf, String> {
  Ok(app.path().app_local_data_dir().map_err(|e| e.to_string())?.join(CONFIG_FILE))
}

fn chosen_folder(app: &AppHandle) -> Result<PathBuf, String> {
  let config = fs::read(config_path(app)?).map_err(|e| format!("FOLDER_UNAVAILABLE: {e}"))?;
  let config: Config = serde_json::from_slice(&config).map_err(|e| format!("FOLDER_UNAVAILABLE: {e}"))?;
  Ok(config.path)
}

/// Runs file work off the main thread.
async fn in_folder<T: Send + 'static>(
  app: AppHandle,
  work: impl FnOnce(&Path) -> Result<T, String> + Send + 'static,
) -> Result<T, String> {
  tauri::async_runtime::spawn_blocking(move || work(&chosen_folder(&app)?)).await.map_err(|e| e.to_string())?
}

#[tauri::command]
pub async fn folder_pick(app: AppHandle, window: WebviewWindow) -> Result<Value, String> {
  tauri::async_runtime::spawn_blocking(move || {
    let Some(picked) = app.dialog().file().set_parent(&window).blocking_pick_folder() else {
      return Ok(json!({ "name": null }));
    };
    let path = picked.into_path().map_err(|e| e.to_string())?;
    check_writable(&path)?;
    let config = config_path(&app)?;
    if let Some(dir) = config.parent() {
      fs::create_dir_all(dir).map_err(|e| e.to_string())?;
    }
    let text = serde_json::to_vec(&Config { path: path.clone() }).map_err(|e| e.to_string())?;
    fs::write(config, text).map_err(|e| e.to_string())?;
    // The whole path is the clearest name on a computer.
    Ok(json!({ "name": path.display().to_string() }))
  })
  .await
  .map_err(|e| e.to_string())?
}

#[tauri::command]
pub async fn folder_list(app: AppHandle) -> Result<Value, String> {
  in_folder(app, list_files).await
}

#[tauri::command]
pub async fn folder_read(app: AppHandle, name: String) -> Result<Value, String> {
  in_folder(app, move |folder| Ok(json!({ "data": read_file(folder, &name)? }))).await
}

#[tauri::command]
pub async fn folder_write(app: AppHandle, name: String, data: String) -> Result<(), String> {
  in_folder(app, move |folder| write_file(folder, &name, &data)).await
}

#[tauri::command]
pub async fn folder_remove(app: AppHandle, name: String) -> Result<(), String> {
  in_folder(app, move |folder| remove_file(folder, &name)).await
}

#[tauri::command]
pub async fn folder_forget(app: AppHandle) -> Result<(), String> {
  match fs::remove_file(config_path(&app)?) {
    Err(e) if e.kind() != io::ErrorKind::NotFound => Err(e.to_string()),
    _ => Ok(()),
  }
}

#[cfg(test)]
mod tests {
  use super::*;

  /// A folder of its own for one test, deleted afterwards.
  struct TestFolder(PathBuf);
  impl TestFolder {
    fn new(name: &str) -> Self {
      let path = std::env::temp_dir().join(format!("open-keep-folder-test-{}-{name}", std::process::id()));
      let _ = fs::remove_dir_all(&path);
      fs::create_dir_all(&path).unwrap();
      Self(path)
    }
  }
  impl Drop for TestFolder {
    fn drop(&mut self) {
      let _ = fs::remove_dir_all(&self.0);
    }
  }

  #[test]
  fn knows_its_own_files() {
    for name in [
      "notes.json",
      "encrypted_master_key.json",
      "encrypted_master_key_v2.json",
      "notes.sync-conflict-20261221-164300-ABCDEFG.json",
      "notes.sync-conflict-20261221-164300.json",
    ] {
      assert!(is_sync_file(name), "{name}");
    }
    for name in [
      "../notes.json",
      "..\\notes.json",
      "notes.json/x",
      "notes",
      "other.json",
      "notes (1).json",
      "notes.sync-conflict-2026-164300-ABCDEFG.json",
      "notes.sync-conflict-20261221-164300-../x.json",
      "notes.sync-conflict-20261221-164300-A-B.json",
      "",
    ] {
      assert!(!is_sync_file(name), "{name}");
    }
  }

  #[test]
  fn writes_reads_replaces_and_removes() {
    let folder = TestFolder::new("files");
    assert_eq!(read_file(&folder.0, "notes.json"), Ok(None));
    write_file(&folder.0, "notes.json", "first").unwrap();
    write_file(&folder.0, "notes.json", "second \u{1F4DD}").unwrap();
    assert_eq!(read_file(&folder.0, "notes.json"), Ok(Some("second \u{1F4DD}".into())));
    // No temporary file left behind.
    assert_eq!(fs::read_dir(&folder.0).unwrap().count(), 1);
    remove_file(&folder.0, "notes.json").unwrap();
    remove_file(&folder.0, "notes.json").unwrap();
    assert_eq!(read_file(&folder.0, "notes.json"), Ok(None));
  }

  #[test]
  fn refuses_other_names() {
    let folder = TestFolder::new("names");
    fs::write(folder.0.join("other.json"), "private").unwrap();
    assert!(read_file(&folder.0, "other.json").is_err());
    assert!(write_file(&folder.0, "../notes.json", "x").is_err());
    assert!(remove_file(&folder.0, "other.json").is_err());
  }

  #[test]
  fn lists_only_its_own_files() {
    let folder = TestFolder::new("list");
    fs::write(folder.0.join("notes.json"), "12345").unwrap();
    fs::write(folder.0.join("holiday.jpg"), "x").unwrap();
    fs::create_dir(folder.0.join("encrypted_master_key.json")).unwrap();
    let listed = list_files(&folder.0).unwrap();
    let files = listed["files"].as_array().unwrap();
    assert_eq!(files.len(), 1);
    assert_eq!(files[0]["name"], "notes.json");
    assert_eq!(files[0]["size"], 5);
    assert!(files[0]["modified"].as_u64().unwrap() > 1_600_000_000_000);
  }

  #[test]
  fn a_missing_folder_is_an_error() {
    let folder = TestFolder::new("missing");
    let gone = folder.0.join("unplugged");
    let is_unavailable = |error: String| assert!(error.starts_with("FOLDER_UNAVAILABLE:"), "{error}");
    is_unavailable(list_files(&gone).unwrap_err());
    is_unavailable(read_file(&gone, "notes.json").unwrap_err());
    is_unavailable(write_file(&gone, "notes.json", "x").unwrap_err());
    is_unavailable(remove_file(&gone, "notes.json").unwrap_err());
    assert!(!gone.exists());
  }

  /// A failed replace leaves the original whole and nothing beside it.
  #[test]
  fn a_failed_write_keeps_the_original() {
    let folder = TestFolder::new("failed");
    write_file(&folder.0, "notes.json", "original").unwrap();
    // The temporary file can't be created: something else has its name.
    fs::create_dir(folder.0.join(".open-keep-notes.json.tmp")).unwrap();
    assert!(write_file(&folder.0, "notes.json", "new").is_err());
    assert_eq!(read_file(&folder.0, "notes.json"), Ok(Some("original".into())));
  }

  /// Another program reading the file doesn't stop it being replaced.
  #[cfg(windows)]
  #[test]
  fn waits_for_a_file_in_use() {
    use std::os::windows::fs::OpenOptionsExt;
    let folder = TestFolder::new("in-use");
    write_file(&folder.0, "notes.json", "original").unwrap();
    // Opened without sharing: a replace fails until it's closed.
    let open = fs::OpenOptions::new().read(true).share_mode(0).open(folder.0.join("notes.json")).unwrap();
    let closer = std::thread::spawn(move || {
      std::thread::sleep(Duration::from_millis(400));
      drop(open);
    });
    write_file(&folder.0, "notes.json", "new").unwrap();
    closer.join().unwrap();
    assert_eq!(read_file(&folder.0, "notes.json"), Ok(Some("new".into())));
  }
}
