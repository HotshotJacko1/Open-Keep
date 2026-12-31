// Copyright (c) 2026. Licensed under AGPLv3.
//
// The text Rust draws itself: the tray menu and the one-time "still running"
// notification. Everything else is the web app's (src/i18n), which tells this
// module its language at launch and on every change (`desktop_set_language`,
// from src/lib/language-setting.ts). The language is also kept in a file, so
// the next start's tray menu is right before the web app has loaded.

use std::path::{Path, PathBuf};
use std::sync::Mutex;

use tauri::menu::MenuItem;
use tauri::{AppHandle, Manager, Wry};

/// The languages of src/i18n/languages.ts.
pub const LANGUAGES: [&str; 8] = ["en", "ar", "de", "es", "fr", "he", "id", "pt"];

/// File in the app's local data folder holding the last language the web app set.
const LANGUAGE_FILE: &str = "language";

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Key {
  /// Tray menu: shows the window.
  OpenApp,
  /// Tray menu: quits.
  QuitApp,
  /// The notification shown the first time the window is closed to the tray.
  StillRunningTitle,
  StillRunningBody,
  /// The same, when there's no tray (Linux without one) and the window was minimised.
  StillRunningMinimisedBody,
}

/// `key` in `language`; English for a language the app doesn't have.
pub fn text(language: &str, key: Key) -> &'static str {
  use Key::*;
  match (language, key) {
    ("ar", OpenApp) => "فتح Open Keep",
    ("ar", QuitApp) => "إنهاء Open Keep",
    ("ar", StillRunningTitle) => "Open Keep لا يزال يعمل",
    ("ar", StillRunningBody) => {
      "يبقى يعمل في علبة النظام حتى تصلك التذكيرات. انقر بزر الماوس الأيمن على أيقونته هناك للإنهاء."
    }
    ("ar", StillRunningMinimisedBody) => "يبقى مفتوحًا ومصغّرًا حتى تصلك التذكيرات. اضغط Ctrl+Q للإنهاء.",

    ("de", OpenApp) => "Open Keep öffnen",
    ("de", QuitApp) => "Open Keep beenden",
    ("de", StillRunningTitle) => "Open Keep läuft noch",
    ("de", StillRunningBody) => {
      "Es läuft im Infobereich weiter, damit Erinnerungen ankommen. Zum Beenden mit der rechten Maustaste auf das Symbol klicken."
    }
    ("de", StillRunningMinimisedBody) => "Es bleibt minimiert geöffnet, damit Erinnerungen ankommen. Zum Beenden Strg+Q drücken.",

    ("es", OpenApp) => "Abrir Open Keep",
    ("es", QuitApp) => "Salir de Open Keep",
    ("es", StillRunningTitle) => "Open Keep sigue en ejecución",
    ("es", StillRunningBody) => {
      "Sigue en la bandeja del sistema para que lleguen los recordatorios. Haz clic derecho en su icono para salir."
    }
    ("es", StillRunningMinimisedBody) => "Sigue abierto y minimizado para que lleguen los recordatorios. Pulsa Ctrl+Q para salir.",

    ("fr", OpenApp) => "Ouvrir Open Keep",
    ("fr", QuitApp) => "Quitter Open Keep",
    ("fr", StillRunningTitle) => "Open Keep est toujours ouvert",
    ("fr", StillRunningBody) => {
      "Il reste dans la zone de notification pour que les rappels arrivent. Faites un clic droit sur son icône pour quitter."
    }
    ("fr", StillRunningMinimisedBody) => "Il reste ouvert et réduit pour que les rappels arrivent. Appuyez sur Ctrl+Q pour quitter.",

    ("he", OpenApp) => "פתיחת Open Keep",
    ("he", QuitApp) => "יציאה מ-Open Keep",
    ("he", StillRunningTitle) => "Open Keep עדיין פועל",
    ("he", StillRunningBody) => {
      "הוא ממשיך לפעול במגש המערכת כדי שהתזכורות יגיעו. כדי לצאת, יש ללחוץ לחיצה ימנית על הסמל שלו שם."
    }
    ("he", StillRunningMinimisedBody) => "הוא נשאר פתוח וממוזער כדי שהתזכורות יגיעו. כדי לצאת, יש להקיש Ctrl+Q.",

    ("id", OpenApp) => "Buka Open Keep",
    ("id", QuitApp) => "Keluar dari Open Keep",
    ("id", StillRunningTitle) => "Open Keep masih berjalan",
    ("id", StillRunningBody) => {
      "Open Keep tetap berjalan di baki sistem agar pengingat tetap muncul. Klik kanan ikonnya di sana untuk keluar."
    }
    ("id", StillRunningMinimisedBody) => "Open Keep tetap terbuka dan diminimalkan agar pengingat tetap muncul. Tekan Ctrl+Q untuk keluar.",

    ("pt", OpenApp) => "Abrir o Open Keep",
    ("pt", QuitApp) => "Sair do Open Keep",
    ("pt", StillRunningTitle) => "O Open Keep continua em execução",
    ("pt", StillRunningBody) => {
      "Ele continua na bandeja do sistema para que os lembretes cheguem. Clique com o botão direito no ícone para sair."
    }
    ("pt", StillRunningMinimisedBody) => "Ele continua aberto e minimizado para que os lembretes cheguem. Pressione Ctrl+Q para sair.",

    (_, OpenApp) => "Open Open Keep",
    (_, QuitApp) => "Quit Open Keep",
    (_, StillRunningTitle) => "Open Keep is still running",
    (_, StillRunningBody) => {
      "It keeps running in the system tray so reminders still arrive. Right-click the tray icon to quit."
    }
    (_, StillRunningMinimisedBody) => "It stays open, minimised, so reminders still arrive. Press Ctrl+Q to quit.",
  }
}

/// The language to start in: the one the web app last set, else the system's
/// own if the app has it, else English.
fn starting_language(dir: &Path) -> &'static str {
  std::fs::read_to_string(dir.join(LANGUAGE_FILE))
    .ok()
    .and_then(|stored| known(stored.trim()))
    .or_else(system_language)
    .unwrap_or("en")
}

/// `language` if the app has it. Old Linux locales call Hebrew "iw" and Indonesian "in".
fn known(language: &str) -> Option<&'static str> {
  let language = match language {
    "iw" => "he",
    "in" => "id",
    other => other,
  };
  LANGUAGES.iter().copied().find(|l| *l == language)
}

/// Windows' display language, if it is one of the app's.
#[cfg(windows)]
fn system_language() -> Option<&'static str> {
  // SAFETY: takes no arguments and only reads the user's settings.
  let id = unsafe { windows::Win32::Globalization::GetUserDefaultUILanguage() };
  from_lang_id(id)
}

/// Linux: the locale's language, from the variables in the order gettext reads
/// them (LANGUAGE can list several, colon-separated).
#[cfg(not(windows))]
fn system_language() -> Option<&'static str> {
  ["LANGUAGE", "LC_ALL", "LC_MESSAGES", "LANG"]
    .iter()
    .filter_map(|name| std::env::var(name).ok())
    .find(|value| !value.is_empty())
    .and_then(|value| from_locale(&value))
}

/// "de_DE.UTF-8", "pt_BR", "fr:en" → the first language the app has. "C" and
/// "POSIX" (no locale set) are none.
#[cfg_attr(windows, allow(dead_code))]
fn from_locale(value: &str) -> Option<&'static str> {
  value
    .split(':')
    .filter_map(|locale| locale.split(['_', '.', '@']).next())
    .find_map(|language| known(&language.to_ascii_lowercase()))
}

/// A Windows LANGID's language, by its primary language (the low ten bits).
#[cfg_attr(not(windows), allow(dead_code))]
fn from_lang_id(id: u16) -> Option<&'static str> {
  match id & 0x3ff {
    0x09 => Some("en"),
    0x01 => Some("ar"),
    0x07 => Some("de"),
    0x0a => Some("es"),
    0x0c => Some("fr"),
    0x0d => Some("he"),
    0x21 => Some("id"),
    0x16 => Some("pt"),
    _ => None,
  }
}

/// The current language and the tray menu items that show it.
pub struct Language {
  current: Mutex<&'static str>,
  file: PathBuf,
  tray_items: Mutex<Vec<(MenuItem<Wry>, Key)>>,
}

impl Language {
  /// `dir` is the app's local data folder.
  pub fn new(dir: &Path) -> Self {
    Language {
      current: Mutex::new(starting_language(dir)),
      file: dir.join(LANGUAGE_FILE),
      tray_items: Mutex::new(Vec::new()),
    }
  }

  pub fn text(&self, key: Key) -> &'static str {
    text(*self.current.lock().unwrap(), key)
  }

  /// A tray menu item showing `key`, renamed when the language changes.
  pub fn keep_updated(&self, item: MenuItem<Wry>, key: Key) {
    self.tray_items.lock().unwrap().push((item, key));
  }
}

/// The text of `key` in the app's language.
pub fn text_for(app: &AppHandle, key: Key) -> &'static str {
  match app.try_state::<Language>() {
    Some(language) => language.text(key),
    None => text("en", key),
  }
}

/// The web app's language changed, or it has just loaded: `language` is a
/// code from src/i18n/languages.ts, already resolved from "system".
#[tauri::command]
pub fn desktop_set_language(state: tauri::State<'_, Language>, language: String) -> Result<(), String> {
  let Some(language) = known(&language) else {
    return Err(format!("Unknown language: {language}"));
  };
  {
    let mut current = state.current.lock().unwrap();
    if *current == language {
      return Ok(());
    }
    *current = language;
  }
  if let Some(dir) = state.file.parent() {
    let _ = std::fs::create_dir_all(dir);
  }
  if let Err(error) = std::fs::write(&state.file, language) {
    log::warn!("Could not keep the language for the next start: {error}");
  }
  for (item, key) in state.tray_items.lock().unwrap().iter() {
    if let Err(error) = item.set_text(text(language, *key)) {
      log::warn!("Could not rename a tray menu item: {error}");
    }
  }
  Ok(())
}

#[cfg(test)]
mod tests {
  use super::*;

  const KEYS: [Key; 5] = [
    Key::OpenApp,
    Key::QuitApp,
    Key::StillRunningTitle,
    Key::StillRunningBody,
    Key::StillRunningMinimisedBody,
  ];

  #[test]
  fn reads_the_language_of_a_linux_locale() {
    assert_eq!(from_locale("de_DE.UTF-8"), Some("de"));
    assert_eq!(from_locale("pt_BR"), Some("pt"));
    assert_eq!(from_locale("nl:fr:en"), Some("fr"));
    assert_eq!(from_locale("ar_EG.utf8@latin"), Some("ar"));
    assert_eq!(from_locale("he_IL.UTF-8"), Some("he"));
    assert_eq!(from_locale("iw_IL"), Some("he"));
    assert_eq!(from_locale("id_ID.UTF-8"), Some("id"));
    assert_eq!(from_locale("in_ID"), Some("id"));
    assert_eq!(from_locale("C.UTF-8"), None);
    assert_eq!(from_locale("POSIX"), None);
  }

  #[test]
  fn every_language_has_its_own_text() {
    for language in LANGUAGES.iter().filter(|l| **l != "en") {
      for key in KEYS {
        let translated = text(language, key);
        assert!(!translated.trim().is_empty(), "{language} {key:?}");
        assert_ne!(translated, text("en", key), "{language} {key:?} is still English");
        assert!(translated.contains("Open Keep") || matches!(key, Key::StillRunningBody | Key::StillRunningMinimisedBody), "{language} {key:?} names the app");
      }
    }
  }

  #[test]
  fn an_unknown_language_is_english() {
    for key in KEYS {
      assert_eq!(text("it", key), text("en", key));
    }
    assert_eq!(text("en", Key::QuitApp), "Quit Open Keep");
  }

  #[test]
  fn starts_in_the_stored_language() {
    let dir = std::env::temp_dir().join(format!("open-keep-language-test-{}", std::process::id()));
    std::fs::create_dir_all(&dir).unwrap();
    std::fs::write(dir.join(LANGUAGE_FILE), "fr\n").unwrap();
    assert_eq!(starting_language(&dir), "fr");
    // Anything else falls back to Windows' language or English.
    std::fs::write(dir.join(LANGUAGE_FILE), "xx").unwrap();
    let fallback = starting_language(&dir);
    assert!(LANGUAGES.contains(&fallback));
    std::fs::remove_dir_all(&dir).unwrap();
  }

  #[test]
  fn reads_windows_language_ids() {
    assert_eq!(from_lang_id(0x0407), Some("de")); // de-DE
    assert_eq!(from_lang_id(0x0c07), Some("de")); // de-AT
    assert_eq!(from_lang_id(0x0416), Some("pt")); // pt-BR
    assert_eq!(from_lang_id(0x0816), Some("pt")); // pt-PT
    assert_eq!(from_lang_id(0x0c01), Some("ar")); // ar-EG
    assert_eq!(from_lang_id(0x040d), Some("he")); // he-IL
    assert_eq!(from_lang_id(0x0421), Some("id")); // id-ID
    assert_eq!(from_lang_id(0x0809), Some("en")); // en-GB
    assert_eq!(from_lang_id(0x0410), None); // it-IT
  }
}
