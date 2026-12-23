# Sync to a folder on your device (Syncthing and similar)

**Status:** Built on the `folder-sync` branch, not released; what is tested so far is in §14 · **Written:** 2026-12-21 · Covers Android (Play and F-Droid), iOS, Windows, Linux and the web app

**The rule above every other:** no user loses a note, whatever order Syncthing delivers the files in.

## 1. The request in one paragraph

An Android user on 6.3.0 asked to save the encrypted files to a folder of their choosing, because they use Syncthing and don't want their notes with Google or Microsoft. Today notes live in an encrypted database in the app's private storage, which Syncthing can't reach, and the only sync option without a cloud company is WebDAV, which needs a server.

## 2. The design in one paragraph

A fifth sync option, **Sync to local device folder**. The person picks a folder once, and Open Keep keeps the same three files there that it keeps on every other provider: `notes.json`, `encrypted_master_key_v2.json` and `encrypted_master_key.json`. Open Keep only reads and writes that folder; Syncthing, or any other tool, moves it between devices. The merge, deletions, encryption password and conflict dialog are the existing ones. The new work is a small folder plugin per platform, and handling files that arrive late, out of order or twice.

## 3. What I found in the code

| Fact | Where | Consequence |
|---|---|---|
| A provider plugs in through `CloudSyncAdapter`: read the two key files, sync the notes, classify errors | `cloud-sync-runner.ts` | Folder sync is one more adapter. The key and write-back logic stays shared. |
| WebDAV already reads the notes, merges, writes only if the file is unchanged, and retries up to 3 times | `syncNotesWithWebDav` in `webdav.ts` | The closest model to copy. |
| Every device keeps all its notes in its own database, and the merge is a union by note id | `sync-merge.ts` rule 1 | If Syncthing replaces `notes.json` with another device's copy, this device puts its own notes back on its next sync. |
| A missing `notes.json` is read as an empty set | `downloadNotes` in `webdav.ts` | Safe in a merge. **Not safe for "Use cloud"**, which would replace this device's notes with nothing. A folder can hold the key files before the notes arrive, so this needs its own rule (§5, rule 3). |
| Merged notes are saved to the local database only after the upload returns | `runCloudSync` | A write cut off halfway must not destroy the only copy in the folder (§5, rule 5). |
| Sync runs at launch, on resume, when the editor closes and 30 seconds after an edit | `Index.tsx` | Enough for sending. Changes that arrive while the app is open need a check (§7). |
| Provider names are listed by hand in several places | `cloud-sync-state.ts`, `cloud-sync-runner.ts` (`clearKeepLocalPending`), `cloud-reset.ts`, `Index.tsx`, `TopBar.tsx`, `SyncDialog.tsx`, `SyncProviderIcons.tsx` | All need the new one. |
| The desktop app can only write to a path just picked in a Save dialog | `capabilities/default.json` | Folder access goes through our own Rust commands (§6.3). |

## 4. How Syncthing behaves

From its [syncing](https://docs.syncthing.net/users/syncing) and [configuration](https://docs.syncthing.net/users/config) pages (v2.1.0):

- It writes to a temporary file and moves it into place, so we never read half of a file **it** wrote.
- It treats each file separately. The key files and `notes.json` can arrive minutes apart, or come from different devices.
- When two devices changed the same file, the copy with the older modification time becomes `notes.sync-conflict-<date>-<time>-<device>.json`, which then syncs like any other file. Up to 10 are kept by default, and the user can set that to 0.
- It notices changes after about 10 seconds, and deletions about a minute later. A full scan runs about once an hour.

**What this means for losing edits.** Conflict copies are not the only copy: the device that made the edits still has them and merges them back when it next syncs. Reading the conflict copies gets those edits to other devices sooner, and rescues them if that device never comes back.

## 5. The rules

1. **An unreadable file stops the sync.** Never treat it as empty, and write nothing. The next check tries again.
2. **A folder that can't be opened is an error, not an empty folder.** This covers a removed SD card, an unmounted drive, a revoked permission and a deleted folder. Only a file missing from a folder that opens counts as missing.
3. **"Use cloud" is refused while `notes.json` is missing.** The message says the notes haven't arrived yet.
4. **Key and notes that don't match mean "still arriving" first.** A merge writes `notes.json` before the key files, so a key without notes, or notes without a key on a device that hasn't synced here, means the rest is on its way: show "Waiting for your notes to arrive in this folder" and check again, until they arrive or the person taps "Continue anyway". Notes that are there but don't open wait 2 minutes with nothing in the folder changing, then lead to the usual choices. This also covers two devices set up at once with different keys.
5. **Writes never leave the folder without a good copy.** Write a temporary file, read it back, then replace the original. If the original is gone but a complete temporary file exists, recover it.
6. **Check before writing.** Read `notes.json` again just before replacing it. If it changed since the merge, merge again, up to 3 times, as WebDAV does.
7. **Merge conflict copies, then delete them:**
   - Combine `notes.json` and every readable conflict copy first, then merge the result with this device's notes.
   - Delete a copy only after the merged `notes.json` is written.
   - Leave alone any copy that doesn't open with this device's key. It must not fail the sync.
   - Merge each copy as if it were a device last synced at the copy's newest change. A note from a copy older than the 180 days we keep deletions for then goes to the Bin, rather than coming back or being lost.
   - Never merge conflict copies of key files. They trigger rule 4.
8. **Only known file names.** Each native plugin accepts the three names, our temporary names and the conflict pattern, and refuses anything else. The web code can never use it to read other files.

## 6. Each platform

| | Pick the folder | Remember it | Safe replace | Main limit |
|---|---|---|---|---|
| **Android** | System folder picker | Saved permission, survives restarts | Temporary file, delete, rename, with recovery | No true replace; some folders can't be picked |
| **iOS** | Files folder picker | Saved bookmark | Atomic write | Syncthing apps run little in the background |
| **Windows, Linux** | System folder dialog | Path, kept by the Rust side | Atomic rename | None significant |
| **Web** | Browser folder picker | Handle in IndexedDB | Browser's own write | Chrome and Edge only; may ask for permission again |

### 6.1 Android (Play and F-Droid)

- New `FolderSyncPlugin.kt` in the main source set, registered in both flavors' `MainActivity`. It uses only Android's own APIs, so F-Droid needs nothing special.
- `ACTION_OPEN_DOCUMENT_TREE` with a persisted read and write permission. No storage permission in the manifest.
- Android 11 and later [refuse](https://developer.android.com/about/versions/11/privacy/storage) the top of internal storage and the Download folder itself. The setup text suggests a folder such as `Documents/Open Keep`.
- Accept only folders on the device or SD card. Other apps' folders, such as a cloud app's, get a message to use that provider's own sync option.
- **To confirm in a prototype:** I expect renaming onto an existing file to create `notes (1).json` rather than replace it, hence delete then rename. The gap should be far shorter than Syncthing's delay for deletions.

### 6.2 iOS

- New Swift plugin, added to the Xcode project and registered in `BridgeViewController.swift` beside `NoteStoragePlugin`.
- The system folder picker, a security-scoped bookmark saved for later launches, and coordinated reads and atomic writes.
- [Synctrain](https://apps.apple.com/us/app/id6553985316) and [Möbius Sync](https://apps.apple.com/us/app/id1539203216) show their folders in the Files app, so the person should be able to pick one. **This is the least certain part of the plan and is prototyped first.** Apple's page on folder access couldn't be read while writing this, so check the details then.
- iOS limits background work, so changes may arrive only when the Syncthing app is opened. The setup text says so.
- An iCloud Drive folder may work through the same picker. Don't advertise it: iCloud handles conflicts its own way, and that isn't covered here.

### 6.3 Windows and Linux

- One Rust module, `src-tauri/src/folder_sync.rs`, for both.
- Rust opens the folder dialog and stores the path itself, so the web code never supplies one.
- Write a temporary file in the same folder, flush it, then rename it over the original.
- The Store version has `runFullTrust`, so it can use ordinary folders. Test it anyway, as well as the AppImage, `.deb` and `.rpm`.

### 6.4 Web

- `showDirectoryPicker`, with the folder handle kept in IndexedDB. It needs HTTPS and a click.
- Chrome and Edge on computers support it. Chrome on Android gained it in version 132, though sources differ, so detect the feature rather than the browser. Firefox and Safari don't have it.
- Since Chrome 122 people can [allow access on every visit](https://developer.chrome.com/blog/persistent-permissions-for-the-file-system-access-api), and an installed web app keeps it once granted. Otherwise show a "Reconnect folder" button and hold automatic sync until it's pressed.
- **In Firefox and Safari** the option shows as unavailable and points to WebDAV. Someone whose Syncthing folder is on a home server can serve that same folder over WebDAV, because the files are identical.
- The self-hosted build gets the option too. It contacts no service.

## 7. Noticing changes while the app is open

While the app is visible, check the folder every 30 seconds: list the files and compare size and modification time with the last sync. Read and sync only if something changed. One timer in TypeScript works on every platform, with no file-watching library. Launch and resume checks stay as they are.

## 8. What the person sees

- **Settings → Sync → "Sync to local device folder"**, with one line: "Use Syncthing or another app to copy the folder between your devices."
- **Encryption:** if it's off, setup asks for an encryption password and offers "Continue without encryption", with a warning that anyone who can open the folder can read the notes.
- **Second device:** "Wait until the folder has finished copying here before you connect." Rule 4 covers people who don't.
- **Connected:** the folder's name, last sync time, Sync now and Disconnect. Disconnecting leaves the files.
- **"Reset & Delete All" and "Start over"** delete our files, including conflict copies. The confirmation says that Syncthing will delete them on the other devices' folders too.
- All text goes into the five language files. The privacy policy gains a sentence on folder sync and a new date.

## 9. The encryption password and the old key file

The folder uses the encryption password from 6.5.0 (8 or more characters). As on every provider, `encrypted_master_key.json` is written too, and it uses the weaker, older key stretching. Someone holding the files would attack that one, so a long password matters.

No older app version can use folder sync, so the old file could be left out here. **Recommendation: keep it in the first version.** The sync code uses it to work out whose key the folder has, and it lets the same folder be served over WebDAV. Removing it belongs in the retirement work already planned in [encryption-password.md](encryption-password.md) §4.

## 10. Build order

1. **Prototypes, before anything else:** iOS picking a Synctrain or Möbius folder and still reaching it after a restart; Android replacing a file.
2. **Shared code:** `src/lib/folder-sync.ts` (adapter and rules), `folder-access.ts` (one interface, four implementations), the hook, and tests against a fake folder.
3. **Windows and Linux.** The simplest access, so it proves the shared code against real Syncthing.
4. **Android**, both flavors.
5. **iOS.**
6. **Web.**
7. Text, translations, README, privacy policy, `CLAUDE.md`.

All platforms are released together (§13).

## 11. Testing

**Unit tests (Vitest)** use a fake folder shared by simulated devices, which can delay, reorder and conflict files:

- every rule in §5, each with a test that fails without it;
- two devices editing while apart, with conflict copies kept, and with them switched off;
- key files arriving before the notes, and after;
- two devices set up at once with different keys;
- a write cut off at each step;
- a year-old conflict copy not bringing back a deleted note;
- a password change, and encryption turned on and off.

**Rust, Kotlin and Swift:** safe replace, recovery, and refusing other file names.

**Real devices with real Syncthing:** Android and Windows, Android and Linux, iPhone and Windows, and the web app beside the desktop app. Edit on both sides while offline, reconnect, and compare note counts and contents after every step.

## 12. Not included

- Running Syncthing inside Open Keep.
- One readable Markdown file per note. It's a different feature: it would be unencrypted and need its own merge.
- Using a folder and a cloud provider at the same time. One sync option at a time, as now.
- A Mac app. Mac users have the web app in Chrome or Edge.

## 13. Decisions (2026-12-21)

1. **iOS holds up the release.** Folder sync ships on every platform together, so nothing is released until iOS passes its device tests. If the iOS prototype (§10, step 1) shows it can't work, come back to this decision before building the rest.
2. **Encryption is not required.** Setup asks for an encryption password by default, and the person can continue without one after the warning in §8.

## 14. What is tested (2026-12-22)

| Part | Checked | Still to do |
|---|---|---|
| Shared rules | 41 unit tests with simulated devices, with and without encryption | |
| **Android** | On a **Pixel 6 (Android 17)**, Play flavor, and an emulator (Android 15), F-Droid flavor: setup through the app, picking a folder, replacing files, finishing a cut-off write, a missing or moved folder, access after a restart. | Real Syncthing; an SD card |
| **Web** | Chromium: connecting, waiting for files, merging, conflict copies, a dropped permission. The browser's private folder stood in for the system dialog. | The real folder dialog in Chrome and Edge; an installed web app |
| **Android and web together** | On the Pixel 6 and on the emulator: both edited while apart, with files carried between them by hand. Every note reached both, a wrong password changed nothing, and the conflict copies were removed. | The same through Syncthing |
| **Windows** | Unit tests of the file handling | The folder dialog and a sync in the running app; the Store version |
| **Linux** | Nothing yet: same code as Windows | Build and try it |
| **iOS** | On an iPhone (6.7.0 and 6.7.1): choosing a new folder under On My iPhone, setup with and without encryption, saving, access after a restart, and a renamed folder, which iOS follows. A deleted folder, restoring it, and Choose Folder Again (6.7.1, below). Edits made apart on the iPhone and in a browser were merged, and the conflict copies were removed. | Synctrain and Möbius Sync folders; iCloud Drive |

On Android the build order's prototype question is answered: writing through temporary, delete and rename works, and nothing named `notes (1).json` appears.

**Android withdraws access for good when the folder is moved or renamed**, even if it comes back under its old name and even while Open Keep is closed (seen on the Pixel 6). Only choosing it again helps, so the message says that, and the phone apps show it once on the main screen each time the folder is lost. Choosing the same folder again carries on with no conflict question and no lost notes.

**On iOS a bookmark follows a deleted folder too**, into the Files app's Recently Deleted, and 6.7.0 went on syncing there as if nothing had happened (seen on an iPhone). From 6.7.1 a folder under `.Trash` counts as one that can't be opened. Checked on the iPhone: syncing stops and the message shows, once per launch. Restoring the folder in Files resumes syncing by itself, and Choose Folder Again works with a new folder. A note written while the folder was gone was saved both times.
