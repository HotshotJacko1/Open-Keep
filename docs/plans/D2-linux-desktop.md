# D2 — Linux desktop app

Status: released in 6.5.0 (2026-12-16), phases 1 to 3 done; the CI AppImage was tried on Linux
Mint 22.3 XFCE and the CI .deb on Ubuntu 26.04 GNOME (Wayland) (see "Tried on
Linux Mint" and "Tried on Ubuntu"). Not tried yet: KDE, Fedora and the .rpm,
GNOME on X11 (Ubuntu 26.04 has no X11 session), a real update. ARM64 (aarch64)
packages are set up in the workflows but not built or run yet (see "ARM64").
Decisions agreed (below).

Goal: the Windows app (D1, `src-tauri/`) on Linux, from the same project: the
same SQLCipher database, sync, App Lock and `--mcp` server, installed as an
AppImage and `.deb`/`.rpm`, with Flathub later.

## Starting point

D1 chose Tauri partly because "macOS/Linux later" is the same project, and the
Rust side mostly already has non-Windows fallbacks: `autostart.rs`, `lang.rs`,
`store_package.rs` and `link_repair.rs` are behind `cfg(windows)` with stubs.
What stops a Linux build today:

| Where | Problem | Fix |
|---|---|---|
| `hello.rs` | Uses `windows::Security::Credentials::UI` and `window.hwnd()` with no `cfg`: **won't compile on Linux** | Gate the Hello parts behind `cfg(windows)`; on Linux `bio_is_available` returns false (App Lock's biometric switch hides itself). Keep the `bio_*_credential` commands, they're keyring only |
| `Cargo.toml` | `windows` and `windows-future` are unconditional dependencies | Move them under `[target."cfg(windows)".dependencies]` |
| `Cargo.toml` | `keyring` has only `windows-native`. With no Linux feature keyring 3 falls back to its **in-memory mock store**: it would build and seem to work, then lose the auto-unlock key at every restart | Add `sync-secret-service` + `crypto-rust` (Secret Service over D-Bus: GNOME Keyring, KWallet; no OpenSSL). See "Key storage" |
| SQLCipher link | On Linux `libsqlite3-sys` asks pkg-config first, and a system `libsqlite3` (present on most dev machines and CI runners) could be linked instead of the SQLCipher build. `PRAGMA key` is then silently ignored and **the notes database is plain SQLite**. `VCPKGRS_NO_SQLITE3` only covers vcpkg | Set `SQLITE3_NO_PKG_CONFIG=1` in `.cargo/config.toml`, and at open check `PRAGMA cipher_version` is non-empty or refuse to open (worth having on Windows too). `cargo test`'s `notes_round_trip_and_file_is_encrypted` catches it, so CI must run it on Linux |
| `build.rs` | Fine: the `-include` branch is already there for non-MSVC compilers, and LibTomCrypt reads `/dev/urandom` | None expected |

## Platform pieces

| Area | Windows today | Linux |
|---|---|---|
| Webview | WebView2 (Chromium) | WebKitGTK 4.1. Same engine family as iOS, so `use-skip-offscreen.ts`'s WebKit handling applies. Known problem: blank or flickering windows on NVIDIA + Wayland; the usual workaround is `WEBKIT_DISABLE_DMABUF_RENDERER=1`, set by the app at startup if needed |
| Data folder | `%LOCALAPPDATA%\com.jackbarkerapps.openkeep` | `~/.local/share/com.jackbarkerapps.openkeep` (same `app_local_data_dir()` call, no change) |
| Auto-unlock key, MCP token, biometric PIN | Credential Manager | Secret Service (see below) |
| Biometric unlock | Windows Hello | None at first. fprintd/polkit is possible later but not comparable to Hello |
| Tray | Always available | Needs `libayatana-appindicator`. Ubuntu shows it; **stock GNOME (Fedora, Debian) has no tray** without an extension. Tray left-click events aren't delivered on Linux, only the menu (it already has Open). So "close hides to tray" could strand the window on GNOME: relaunching still focuses it (single-instance), but close-to-tray should become a setting, off when no tray is present, or at least the first-close notice should say how to get back |
| Notifications | Toasts via the notification plugin | Same plugin, `notify-rust` over D-Bus. Works on every mainstream desktop |
| Single instance | Plugin | Same plugin, over D-Bus |
| `openkeep://` sign-in links | Installer registry keys, `link_repair.rs` | `.deb`/`.rpm`: the bundled `.desktop` file's `MimeType=x-scheme-handler/openkeep`. AppImage: no installer, so call `deep_link().register_all()` at startup (writes a `.desktop` file to `~/.local/share/applications`), with a Linux version of the "re-register if it points at a deleted file" check, since AppImages get moved |
| Google Drive sign-in | Loopback on 127.0.0.1 | Same, no change |
| Start at login | HKCU `Run` / Store startup task | `~/.config/autostart/open-keep.desktop` with `--autostart` (a few lines in `autostart.rs`); Flatpak would need the Background portal instead |
| Tray language before the web app loads | `GetUserDefaultUILanguage` | `LC_ALL`/`LC_MESSAGES`/`LANG` in `lang.rs` |
| Save dialog | Windows Save As | GTK file chooser (or the portal in Flatpak), same plugin |
| `--mcp` relay | `open-keep.exe --mcp` | `open-keep --mcp`, same code. For AppImage the command must be the AppImage's own path (`$APPIMAGE`), not `current_exe()`, which points inside the temporary mount |
| Add to Claude Desktop | Writes `claude_desktop_config.json` | Check whether Claude Desktop has an official Linux build by then; if not, hide the button and keep the Claude Code / Codex / JSON copy buttons, which work as they are |
| Auto-update | Updater plugin, NSIS installer, `latest.json` | The updater plugin (2.14) handles all three: it replaces an AppImage in place, and runs `dpkg -i` / `rpm -U` through `pkexec` for a `.deb`/`.rpm` (see decision 1) |

### Key storage

Secret Service is the Linux equivalent of Credential Manager and is there on
GNOME and KDE desktops. It isn't everywhere: minimal window managers and some
distros have no Secret Service running, and the keyring call then fails. The
database must still open: see decision 2 below.

## Frontend

The web app only knows "desktop", and its texts say Windows. Needs a desktop OS
check (`@tauri-apps/plugin-os`, or `navigator.userAgent`) in `platform.ts`, then:

- App Lock's "Use Windows Hello to unlock" (hidden on Linux anyway once
  `bio_is_available` is false).
- Settings → Startup ("Windows Settings controls this…").
- Sentry: `+windows` release and `windows-desktop` tag in `main.tsx`; the
  support email's `windows-desktop` in `SettingsDialog.tsx`.
- `pwa.ts` / `InstallAppDialog.tsx` / `InstallAppSettings.tsx`: offer the Linux
  app to Linux browsers as Windows does.
- `WebDavConnectForm.tsx` ("The Android, iOS and Windows apps…").
- Privacy policy (`legal.ts`): Linux key storage and update checks, with a new
  date.
- Every new or changed string in all five locale files, and `lang.rs` for the tray.

## Packaging and distribution

1. **GitHub Releases**: AppImage, `.deb` and `.rpm` from a new `linux-desktop`
   job in `release.yml` on Ubuntu 22.04 (the oldest glibc we want to support,
   since the AppImage only runs on glibc at least that new). Needs
   `libwebkit2gtk-4.1-dev`, `libayatana-appindicator3-dev`, `librsvg2-dev`. Fixed
   names like Windows (`OpenKeep-linux-x86_64.AppImage`, …).
2. **`latest.json`**: today the Windows job writes it with only
   `windows-x86_64`. The Linux job must add `linux-x86_64` (AppImage URL and
   signature) to the same file, so one job has to wait for the other and write
   it once.
3. **Flathub** not in the first release (decision 4): the most-used route for privacy-minded Linux users, but
   builds from source offline (generated cargo and pnpm source lists), with the
   sandbox affecting Secret Service (portal), autostart (Background portal) and
   `--mcp` (an AI tool outside the sandbox runs `flatpak run … --mcp`). AUR
   could come from the community.
4. ARM64: asked for after 6.5.0, see "ARM64" below.

No code signing equivalent to SmartScreen; AppImage and the `.deb` just work.

## Testing

There's no Linux machine and WSL has no distribution installed on this PC.
`wsl --install Ubuntu-24.04` gives a Linux build environment, and WSLg can show
the window, but WSL is not a real desktop (no tray, unusual D-Bus and Secret
Service setup), so the final check needs a real install: a Ubuntu and a Fedora
VM (GNOME without a tray) at least.

## Phase 1 progress (2026-12-16)

- `hello.rs`: Windows Hello only under `cfg(windows)`; elsewhere
  `bio_is_available` is false and `bio_verify` refuses. The credential
  commands are shared.
- `Cargo.toml`: `windows`, `windows-future` and keyring's `windows-native` are
  Windows-only dependencies; Linux gets keyring with `sync-secret-service` +
  `crypto-rust`. `keys.rs` stops the build on any other OS (the mock store).
- `keys.rs`: on Linux, failing to save the auto-unlock key logs a warning (and
  removes an older stored key) instead of failing setup (decision 2). Windows
  still treats it as an error.
- SQLCipher: `.cargo/config.toml` sets `SQLITE3_NO_PKG_CONFIG`, and
  `db::open` refuses a database connection whose SQLite doesn't answer
  `PRAGMA cipher_version`.
- `lib.rs`: dev builds register `openkeep://` on Linux too.
- `tauri.linux.conf.json`: AppImage, `.deb` and `.rpm` targets (merged over
  `tauri.conf.json` on Linux only).
- `.github/workflows/linux-desktop.yml`: on Ubuntu 22.04, `cargo test` inside a
  D-Bus session with GNOME Keyring, then `pnpm desktop:build`; the packages are
  kept as workflow artifacts, not released. Runs on pull requests and pushes to
  main that touch `src-tauri/`, and by hand.
- Tested on Windows: `cargo test` 23/23, no new clippy warnings. **Not yet built
  or run on Linux.**

The workflow's first run built the app and passed the SQLCipher tests on
Linux; two tests failed for CI reasons (a Windows-style path in a test, and a
keyring with no default collection) and were fixed.

## Phase 2 progress (2026-12-16)

Rust:
- `desktop.rs`: `desktop_info` (OS, bundle format from
  `tauri::utils::platform::bundle_type()`, Store package, whether the keyring
  works) and `desktop_quit`; `tray_visible()` asks D-Bus whether
  `org.kde.StatusNotifierWatcher` has an owner (Windows: always); `launcher()`
  is `$APPIMAGE` when running as an AppImage, else the executable.
- `lib.rs`: closing the window hides it to the tray when one is showing, else
  minimises it, each with its own one-time notice (decision 3). A sign-in
  launch with "Start minimised" and no tray starts minimised instead of hidden.
- `lang.rs`: `StillRunningMinimisedBody` in all six languages ("press Ctrl+Q to
  quit"); on Linux the starting language comes from `LANGUAGE`/`LC_ALL`/
  `LC_MESSAGES`/`LANG`.
- `autostart.rs`: an XDG autostart entry in `~/.config/autostart`, read as off
  when the desktop wrote `Hidden=true` or `X-GNOME-Autostart-enabled=false`.
- `linux_links.rs`: release builds register `openkeep://` at every start when
  running as an AppImage, and for `.deb`/`.rpm` only when nothing handles it.
- `mcp/setup.rs`: AI tools get the AppImage's path, not the temporary mount's.

Web app:
- `platform.ts` `desktopOs()` (from the user agent) and `desktop-info.ts`.
- Ctrl+Q and Settings → **Quit Open Keep** on every desktop OS.
- Settings → Security says when there's no system keyring (PIN at each start).
- AI tools: no **Add to Claude Desktop** on Linux (it writes Windows paths);
  with no keyring the copied setup includes the token as `OPENKEEP_MCP_TOKEN`.
- Updater: only for a bundled AppImage, `.deb` or `.rpm` on Linux; the offer
  says a `.deb`/`.rpm` asks for the administrator password, and a failed
  install offers the release page.
- Sentry release and tag, and the support email, name the OS.
- New texts in all five translations.

Release: `release.yml` has a `linux-desktop` job after the Windows one. It
attaches `OpenKeep-linux-x86_64.AppImage`, `OpenKeep-linux-amd64.deb` and
`OpenKeep-linux-x86_64.rpm`, and adds `linux-x86_64-appimage`/`-deb`/`-rpm`
(and plain `linux-x86_64`, the AppImage) to the release's `latest.json`.
**Not run yet**: it only runs on a version tag.

Tested on Windows: `cargo test` 26/26, `pnpm test` 380/380, typecheck, lint
and `i18n:check` clean. The Linux-only Rust (`tray_visible`, `linux_links`,
the locale reading) is compiled and tested by the `linux-desktop` workflow.
### Tried on Linux Mint (2026-12-16)

The CI AppImage on Linux Mint 22.3 XFCE (X11, en_GB, GNOME Keyring), over
Chrome Remote Desktop:
- Starts, saves notes, English (UK) texts; tray icon and its menu work.
- Close hides to the tray with the one-time notice; tray Open and Quit work;
  Settings → Quit Open Keep ends the process.
- Launch at Startup writes the autostart entry with the AppImage's own path
  and `--autostart`; started that way it stays hidden in the tray.
- `openkeep://` registered to the AppImage path; a link focuses the running
  window and the second process exits.
- Encryption on: `keys.json` holds only the PIN-wrapped key, the database
  header is not plain SQLite, and the next start opens without the PIN (key
  from Secret Service).
- On a private D-Bus session (no tray watcher, no keyring): the PIN is asked,
  the Settings notice shows, and close minimises with the Ctrl+Q notice.
- `OpenKeep.AppImage --mcp` reads the token from the keyring, and an AI tool
  listed the notes once "Let AI read notes" was on (the app finds a new relay
  within 30 s).
- WebDAV sync between two copies (the second with its own data folders and
  D-Bus session, so its own "device"), against a local test server: the
  cloud files are encrypted; the second copy asked for the first one's PIN,
  merged, and turned encryption on; new notes, an edit and a move to the Bin
  went both ways, as did notes made on both before either synced. Every
  `notes.json` write was conditional (`If-Match`) and unchanged syncs
  uploaded nothing.
- Sign-in, run as a normal desktop app (Firefox the default browser): Google
  Drive came back to the 127.0.0.1 listener; Dropbox and OneDrive came back
  as `openkeep://` links, which Firefox handed to a second process that passed
  them on and exited. Each then read the account's existing (real) cloud copy
  and stopped at its conflict prompt, which was cancelled, so uploads to
  these three were not tried (they use the same requests as on Windows).
  Firefox asks once before opening an `openkeep://` link; the first Dropbox
  try stopped there.
- Check for updates says up to date (the release's `latest.json` has no Linux
  entry yet, and that isn't an error).

Found and fixed: notifications from an AppImage had a blank icon, because the
icon is named `open-keep` and only a .deb/.rpm installs it. An AppImage now
copies its icons into `~/.local/share/icons/hicolor` at start
(`linux_links.rs`).

Not tested there: Ctrl+Q (Remote Desktop sent no modifier keys) and a real
update. Two notes: with no StatusNotifierWatcher, libappindicator falls back
to an XEmbed tray icon where the panel has one, but close still minimises
(safe, just not hidden). Mouse-wheel scrolling in Settings didn't respond
through Remote Desktop while dragging the scrollbar did; check it on a local
desktop.

Moved to phase 3, so nothing points people at a Linux app before it's
released, and now done: the browser install offer (`pwa.ts`,
`InstallAppDialog.tsx`, `InstallAppSettings.tsx`: Linux desktop browsers get
"Get the Linux App", which opens the README's "Install on Linux"), the WebDAV
form's sentence ("The phone and desktop apps..."), the privacy policy and
terms (`legal.ts`), the README and the changelog.

### Tried on Ubuntu (2026-12-16)

The CI `.deb` (6.4.6, commit cca3837) on a fresh Ubuntu 26.04.1 Desktop
(GNOME Shell 50.1, Wayland, default settings) in a Hyper-V VM:
- `sudo apt install ./OpenKeep-linux-amd64.deb` installs only Open Keep: its
  dependencies (`libwebkit2gtk-4.1-0`, `libgtk-3-0` via `libgtk-3-0t64`,
  `libayatana-appindicator3-1`) are all on a stock desktop. It's in the app
  grid search with its icon, and its `.desktop` file makes it the
  `openkeep://` handler, so the app registers nothing itself.
- Runs as a Wayland client. First start opens without a PIN; the database
  header isn't plain SQLite; the master key and AI token are in GNOME
  Keyring.
- Ubuntu's AppIndicator extension provides the tray: the icon and its menu
  work, close hides to the tray with the one-time notice, Ctrl+Q quits.
- A second launch and `xdg-open openkeep://…` go to the running window; the
  second process exits.
- Launch at Startup + Start Minimised write the autostart entry
  (`/usr/bin/open-keep --autostart`). After a reboot and login (which unlocks
  GNOME Keyring) the app is in the tray with no window; opened from there it
  skips the PIN (encryption was on) and has the note.
- With the AppIndicator extension turned off (plain GNOME, as on Fedora):
  no tray icon, close minimises with the Ctrl+Q notice, the dock restores it.
- `open-keep --mcp` starts, reads the token and lists its 19 tools.

Cosmetic: started from the app grid, the "still running" notice's source
reads `open-keep` (the icon is right); started from a terminal it reads
"Open Keep". Probably the `.desktop` file name (`Open Keep.desktop`, with a
space) not matching the Wayland app ID `open-keep`.

### Stuck on "Loading..." (reported 2026-12-21)

A user on Zorin OS (6.5.0 `.deb`) got a window that stayed on "Loading...",
with no output in the terminal. Not reproduced; the cause below comes from
reading the code:
- The first start saves the master key to the login keyring. If that keyring is
  locked, `dbus-secret-service` 4.2.1 opens the unlock prompt and waits up to a
  year for its answer. GNOME sometimes doesn't show the prompt after automatic
  login (gnome-shell issue 2720), so nothing could end the wait.
- Release builds had no logger, so nothing said why.

Changed: every keyring call goes through `src-tauri/src/keyring_store.rs`. After
15 seconds the app carries on as if there were no keyring (decision 2). If the
prompt is answered later, the latest value is saved then, never an older one.
The commands that set the AI token and the biometric PIN no longer run on the
main thread, where the same wait would have frozen the window. Release builds
write `logs/open-keep.log` in the app's data folder.

To test on a real desktop: lock the login keyring, start the app with a fresh
data folder, and leave the prompt alone, then again answering it late.

**The same user, still stuck on 6.7.0** (2026-12-25, GitHub issue 8, Zorin OS
18.2, Wayland). The log ended at "Notes database found: false", with no keyring
warning, so the wait was inside `ns_initialize` and before the database file
existed, not in the keyring. Likely cause, from the code:
- `ltc_config.h` set `LTC_NO_FILE` and not `LTC_DEVRANDOM`, so on Linux
  LibTomCrypt couldn't read `/dev/urandom` and made its random bytes by timing
  `clock()` (`_rng_ansic`). That loop never ends when each `clock()` call takes a
  microsecond or more. SQLCipher runs it before it opens any file.
- Shown with the real `rng_get_bytes.c`, our config and a simulated clock: it
  finishes below 1 microsecond a call and never at or above it. Not reproduced
  on a Linux computer, and not yet confirmed by the user.

Changed: Linux builds read `/dev/urandom`; `sqlcipher/rng_check.c` stops the
build if that's lost; `ns_initialize` logs each step. It also replaces a weak
random source: the database's salt and page IVs came from it (not the master
key, which comes from Rust's `rand`). Existing databases open as before.

## ARM64 (2026-12-21)

Asked for by a Fedora Asahi Remix user (MacBook Air M1): the x86_64 `.rpm` fails
with "does not have a compatible architecture".

Done:
- `linux-desktop.yml` and `release.yml` build on an x86_64 and an ARM runner
  (native, free for public repositories), both in the container described under
  "Build container", so the same glibc 2.35. Not cross-compiled: linuxdeploy can't make an ARM AppImage elsewhere.
- Release names: `OpenKeep-linux-aarch64.AppImage`, `OpenKeep-linux-arm64.deb`,
  `OpenKeep-linux-aarch64.rpm`. The x86_64 names are unchanged.
- The two builds only hand over their packages. One job after them,
  `linux-release`, attaches the packages and then writes `latest.json` once, with
  `scripts/add-linux-to-latest-json.mjs`. If one architecture fails, the other is
  still released, and entries already in the file are kept.
- Updater keys: `linux-aarch64-appimage`, `-deb`, `-rpm` and plain
  `linux-aarch64` (`updater_arch()` and `get_urls()` in tauri-plugin-updater
  2.14.1). The `.deb` key says `aarch64` although its file says `arm64`.
- A `linux_tag` run rebuilds and replaces both architectures' packages on that
  release.

Checked without an ARM machine: the packaging steps and the script, run locally
on sample files (both architectures, either one missing, unsigned, none). From
reading: the Rust code has nothing x86-specific, LibTomCrypt is built with
`LTC_NO_ASM`, and the lockfile has the ARM build of every native npm tool.

**Not tested: everything on ARM.** The first `linux-desktop` workflow run proves
whether it compiles and passes the Rust tests, SQLCipher's included. After that
it needs a real machine, for:
- Starting at all on Asahi, whose kernel uses **16K memory pages** (the CI runner
  uses 4K, so CI can't show this). A program or library whose segments are
  aligned to only 4K won't load there, and an allocator built for 4K pages can
  crash. The `.rpm` is the safer choice: it uses Fedora's own WebKitGTK, built
  for this. The AppImage matters most, because it brings Ubuntu's WebKitGTK and
  a prebuilt AppImage runtime. `readelf -lW <file> | grep LOAD` on the CI
  packages shows the alignment (last column; `0x4000` or more is needed).
- Then the same checks as on Mint and Ubuntu: encryption on and a restart, the
  keyring, tray or minimise, sign-in links, an update.

### AppImage managers (2026-12-29)

Asked for in https://github.com/HotshotJacko1/Open-Keep/issues/15: apps such as
AppManager and AppImageUpdate update AppImages for people who don't want to use
Open Keep's own update offer. Up to 6.7.0 our AppImages said nothing about where
new versions are.

- Both workflows set `LDAI_UPDATE_INFORMATION`, which Tauri's linuxdeploy AppImage
  plugin writes into the file:
  `gh-releases-zsync|HotshotJacko1|Open-Keep|latest|OpenKeep-linux-<arch>.AppImage.zsync`.
  That happens before Tauri signs the file, so our own updater is unaffected.
- `LDAI_VERSION` puts `X-AppImage-Version` in the desktop entry.
- `release.yml` makes `OpenKeep-linux-<arch>.AppImage.zsync` after renaming the
  AppImage, because the `.zsync` holds the file's name, and attaches it to the release.
- Renaming the AppImages or moving the repository breaks this for copies people
  already have: the address is inside the file.
- The other `X-AppImage-*` keys in the issue are left out. AppManager doesn't read
  `Name` or `Arch`, and uses the update information above in place of `UpdateURL`.

`linux-desktop.yml` checks the label, the version and the `.zsync`; it passed on
x86_64 and ARM64 on 2026-12-29 (each `.zsync` is about 300 KB). The changed steps in
`release.yml` first run with 6.9.0. **Not tried:** a real update through a manager,
which needs two releases that have the label.

### Build container (2026-12-21)

GitHub removes its `ubuntu-22.04` and `ubuntu-22.04-arm` runners on 2027-04-17,
with test outages from 14:00 UTC on 23 and 30 March and 6 and 13 April
(https://github.com/actions/runner-images/issues/14254). So both workflows now
run on `ubuntu-24.04` and `ubuntu-24.04-arm` and build inside an `ubuntu:22.04`
container. That keeps the oldest glibc at 2.35; building on 24.04 itself would
raise it to 2.39 and drop Ubuntu 22.04, Mint 21 and Debian 12. The package and
artifact names are unchanged.

What the container needs that the old runners had:
- git, curl, certificates and zstd, installed before the checkout. No `sudo`:
  the job runs as root.
- `--cap-add IPC_LOCK`. Ubuntu's `gnome-keyring-daemon` carries that capability
  and Docker withholds it, so the keyring test couldn't start it.
- Nothing for FUSE, which containers don't have: Tauri already runs linuxdeploy
  with `--appimage-extract-and-run`.

**Not run yet.** Worked out from Tauri's bundler source and the last green CI
log; there is no Docker on this PC. A run of `linux-desktop.yml` proves it, for
ARM too. Then try its AppImage once on a real desktop before a release.

Ubuntu 22.04's own free updates also end in 2027. The container still works
after that, but the AppImage brings its own WebKitGTK, which would stop getting
security fixes. Move to 24.04 by then, or accept that. The `.deb` and `.rpm` use
the user's own WebKitGTK and aren't affected.

## Phases

1. **It builds and runs**: `cfg` fixes, keyring feature, SQLCipher link guard,
   Linux `cargo test` in CI, `pnpm desktop:build` on Ubuntu/WSL.
2. **Beta**: key storage fallback, tray/close behaviour, deep links (AppImage
   self-registration), autostart, language, frontend texts, AppImage + `.deb` +
   `.rpm` on the release, AppImage auto-update.
3. **Release**: tested on GNOME (Ubuntu) and KDE/Fedora, the .deb/.rpm
   and a real update; privacy policy, browser
   install offer, WebDAV form text, README/website download, changelog.
   Flathub later (decision 4).

## Decisions (agreed 2026-12-16)

Checked against the locked crate sources (`tauri-plugin-updater` 2.14.1,
`keyring` 3.6.3, `tray-icon` 0.25.1) and Flathub's and Tauri's docs.

### 1. Formats: AppImage, `.deb` and `.rpm` from the first release

The updater updates all three. The bundler stamps each build with its format
(`tauri_utils::platform::bundle_type()`), and the plugin looks for
`linux-x86_64-appimage`, `linux-x86_64-deb` or `linux-x86_64-rpm` in
`latest.json` before plain `linux-x86_64`. An AppImage is replaced in place,
with no prompt. A `.deb`/`.rpm` is installed with `pkexec dpkg -i` / `pkexec
rpm -U`, so the user types their password at each update. If pkexec isn't
there, the plugin asks for the password through zenity or kdialog and passes it
to `sudo`; as a last resort it runs `sudo` in a terminal that isn't there.

- Ship all three: `.deb` and `.rpm` give a menu entry, `openkeep://` links and
  uninstall through the distro's own tools, which AppImage doesn't. The bundler
  builds them in the same run, and `latest.json` gets one entry per format.
- On `.deb`/`.rpm`, change the toast's wording to say an administrator
  password is needed. If the install fails (password cancelled), link to the
  release instead of leaving the user stuck.
- No apt/dnf repository for now. It would be a nicer path for `.deb`/`.rpm`
  later, and would replace the in-app update for those formats.
- A build the bundler didn't stamp (from source, or a future Flatpak) must not
  self-update: `bundle_type()` is then `None` and the plugin falls back to its
  AppImage path. Skip the update check when the format is unknown, as the
  Store build already does.

### 2. Key storage without a keyring: ask for the PIN, no key file

keyring 3.6.3 confirms the risk: with no Linux feature, the default store is
the in-memory mock (`pub use mock as default`). Use
`sync-secret-service` + `crypto-rust` (D-Bus via `libdbus`, which every
desktop has; the build needs `libdbus-1-dev`). `linux-native` alone loses its
keys at logout.

When Secret Service is missing or refuses, no key file is needed, because the
pieces are already there:

- `ns_initialize` currently fails the whole setup if `store_master_key`
  fails ("failed to save encryption key state"). On Linux, make that a
  warning: the database is open and `keys.json` still has the PIN-wrapped key.
- At the next launch `ns_check_status` finds no stored key and reports
  locked. With encryption off, `App.tsx` already reopens with the empty PIN
  (`reopenWithoutPin`), so a no-PIN user sees nothing. With a PIN, the lock
  screen asks for it each launch, which is the safe answer.
- Report `keyringAvailable: false` so Settings → Security can say "No
  system keyring found: Open Keep asks for your PIN at each start". The same
  applies to biometric PIN storage (off anyway on Linux) and the MCP pairing
  token. For the token, fall back to `OPENKEEP_MCP_TOKEN` and say so in the AI
  Assistant dialog.

The only cost is on desktops without a keyring: users with a PIN type it at
each start. A key file with `0600` permissions would avoid that, but it would
make a PIN user's database open for anyone who can read their home folder,
which no other platform allows.

Also: when GNOME Keyring is locked (automatic login), the first keyring read
shows the system's "unlock your keyring" prompt at start-up. That's expected
for every Secret Service app. If the user cancels it, the app takes the
no-keyring path above.

### 3. Closing the window: hide to tray only when a tray is showing

`tray-icon` uses libappindicator, which makes the indicator whether or not
anything displays it, so the app can't tell from the tray API. Ask D-Bus
instead: if `org.kde.StatusNotifierWatcher` has an owner, a tray is showing
(KDE, Ubuntu's GNOME, Cinnamon, XFCE with its plugin; not stock GNOME on Fedora
or Debian). Check it at each close, not once, since an extension can be
switched on while the app runs.

- Tray present: hide to tray, as on Windows.
- No tray: **minimise** instead of quitting, so reminders still arrive. The
  window stays in the dock/Activities with its running dot, and opening the
  app again focuses it (single instance). The one-time notice says so.
- Without a tray there's no Quit menu, so add **Ctrl+Q** and a Quit item
  (Settings → App on desktop) on every desktop OS. A Windows user without the
  tray visible gains it too.
- Later, if people ask: a "Keep running in the background when closed" switch
  (on by default) for those who want close to mean quit.

### 4. Flathub: not in the first release; only if you write and submit it yourself

Flathub's requirements rule out the easy routes:

- "All source available submissions must be built entirely from source
  code", offline. Repacking the release `.deb` (the "closed source" path in
  Tauri's guide) isn't allowed. A source build needs generated
  `cargo-sources.json` and `node-sources.json` (flatpak-node-generator
  supports pnpm lockfiles) and has to be re-generated every release.
- Its generative AI policy: manifests "must not contain AI-generated or
  AI-assisted content", AI tools must not open the submission PR or write its
  text, and AI-generated code in the app itself must be disclosed, after which
  reviewers decide at their discretion. Open Keep's code is largely written
  with Claude (the commits say so), so acceptance isn't certain even with a
  hand-written manifest, and **I can't write the manifest or the PR for
  you**.
- Inside the sandbox the app would also need `--talk-name=org.freedesktop.secrets`,
  `--talk-name=org.kde.StatusNotifierWatcher` (tray), the Background portal for
  start at login, and `flatpak run com.jackbarkerapps.openkeep --mcp` as the AI
  tools' command, each of which reviewers ask about.

So: ship GitHub releases first. Decide on Flathub later, based on demand, and
on whether you're willing to write and maintain the manifest by hand and
disclose the AI-written code. A community package (AUR, or a Flathub submission
by someone else) is fine to welcome but can't be counted on. If Flathub
happens, the verified badge needs proof of the domain in the app ID: for
`com.jackbarkerapps.openkeep` that's `jackbarkerapps.com` (a file at
`/.well-known/org.flathub.VerifiedApps.txt` or a DNS TXT record), not
`openkeep.net`. Without that domain the only way to get the badge is a
different ID, such as `io.github.HotshotJacko1.OpenKeep`, verified through
the GitHub login. A different ID would be a separate app from the Windows
one's identifier.
