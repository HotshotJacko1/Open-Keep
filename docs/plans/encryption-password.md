# App PIN and encryption password: splitting the PIN without losing a note

**Status:** Released in 6.5.0 (2026-12-16); device tests run on web and Android before release (§12). §4.4's fixes are on `main` · **Written:** 2026-12-16 · Part of [open-keep-cloud.md](open-keep-cloud.md) §6.1

**The rule above every other:** no user loses a note, in any mix of app versions, platforms and providers. Thousands of people sync encrypted notes today, and phones, F-Droid, iOS and the Windows and Linux apps update weeks apart, while the web app updates within a day. So mixed versions on one account are certain, not an edge case.

## 1. What changes, in one paragraph

Today one PIN opens the app, unlocks the local database and locks the key that travels with the cloud copy. After this change the **app PIN** (new ones exactly 4 digits) only opens the app and unlocks the local database, as now. A separate **encryption password** (at least 8 characters for new or changed ones) locks the travelling key, in a **new key file** with a much stronger lock. Existing users' PIN becomes their encryption password without them doing anything. The old key file is **left exactly as it is** for app versions that don't know the new one, and removed only once no old version has written to the cloud for 180 days. Removing it is safe even if an old phone comes back later (§4).

## 2. Decisions so far

| Decision | Source |
|---|---|
| Separate app PIN and encryption password, Joplin's model | open-keep-cloud.md §15 |
| New app PINs exactly 4 digits; existing 5–6 digit PINs keep working | " |
| New or changed encryption passwords at least 8 characters, on every provider | " |
| Existing users' PIN becomes their encryption password; no prompt to change it | " |
| Own-cloud sync with encryption off needs no password, as today | " |
| No recovery key | " |
| Old versions must never lose notes because of the new key file: the old file stays untouched, then is retired after 180 days without an old-version write | this plan §4 (revises an earlier decision, §4.3) |

## 3. What I found in the code

| Fact | Where | Consequence |
|---|---|---|
| Every provider keeps the travelling key in `encrypted_master_key.json` next to the notes file | `dropbox.ts:11`, `google-drive.ts:10`, `one-drive.ts:17`, `webdav.ts:29` | A second file is invisible to old versions: they only ever read this name. |
| The notes file is encrypted with the **master key**, not with the PIN | provider `uploadNotes` / `downloadNotes` | Re-locking the travelling key never changes the notes file, so old versions keep reading the notes as long as the master key is the same. This change never touches the master key. |
| The key file is the master key locked with the PIN: PBKDF2-SHA256, 10,000 rounds, one fixed salt for everyone | `KeyManager.kt:86-92`, `web-crypto.ts:68-75` | The weakness this fixes. |
| Old version, key file **unchanged** since it last checked: syncs without looking further | `cloud-sync-runner.ts`, `cloudKey.payload === cache` | Keeping the old file as it is keeps old versions working untouched. |
| Old version, key file **missing**: plans to upload its own. Dropbox, OneDrive and WebDAV first download and decrypt the notes file and stop if that fails (`"aborting sync to prevent data loss"`). **Google Drive uploads the key first**, then reads the notes | `cloud-sync-runner.ts` (`!cloudKey.exists`); `dropbox.ts`, `one-drive.ts`, `webdav.ts` (key after download); `google-drive.ts:481-483` (key before download) | Dropbox, OneDrive, WebDAV: **safe either way** (same master key → merge; different key → nothing written). Google Drive with a different master key: the notes are untouched, but the key file no longer matches them (next row). |
| **"Use cloud" wipes this device before knowing the cloud notes can be read.** `resolveCloudKeyImport` checks that the PIN opens the cloud key, wipes, and imports it; if the notes file then fails to decrypt with that key, the sync throws, and the wiped notes are put back only for "Merge" (`restoreOnFailure` is set only when `forceResolution === "merge"`) | `cloud-sync-resolver.ts`, `cloud-sync-runner.ts:221` | **A data-loss path that exists today**, reached whenever the key file and the notes file don't match (e.g. Google Drive's order above). To be fixed before the split (§4.4). |
| Old version, key file **present but unreadable** with its PIN: shows the key conflict dialog | `cloud-sync-runner.ts` (`key_mismatch`) | "Use cloud" and "Merge" check the key before wiping, so they fail safely (`resolveCloudKeyImport`). **"Keep local" replaces the cloud copy with this device's notes** (`takeSide(local)`). If the person's other device is lost, notes only in the cloud are gone. |
| `parseSyncData` ignores `formatVersion` and unknown fields | `sync-data.ts` | The notes file can carry a new marker that old versions ignore. They drop it when they re-upload, which tells new versions an old one wrote. |
| Changing the PIN today re-locks the cloud key (`isCloudKeyPushPending`), and a device that later meets the new lock asks for "the other device's PIN", then adopts it (`adoptImportedPin`) | `cloud-sync-runner.ts`, `cloud-sync-resolver.ts` | Devices usually share one PIN, but not always for a while. §5.1 covers a PIN that differs between devices. |
| Native code never hands the raw master key to JavaScript; it locks it with a key-encryption key (`encryptWithKEK`) | `KeyManager.kt:94`, `NoteStoragePlugin.swift`, `src-tauri/src/storage/` | The stronger lock (Argon2id) runs once, in TypeScript; native code gets only the derived 32-byte key and does the AES-GCM locking itself (§6). |
| PIN rules: 4–6 digits | `validateNewPin` in `pin.ts:82` | New PINs become exactly 4; unlock still accepts 4–6. |

## 4. Old versions: why the old key file stays, then goes

### 4.1 The two ways an old version can meet the change

| What the old version finds | What it does | Can notes be lost? |
|---|---|---|
| Old key file present and unchanged (what we do while any old version may be around) | Syncs as today | **No** |
| Old key file **missing** (after it's retired) | Decrypts the notes file with its own master key. Same key: merges and uploads, recreating the old key file. Different key: stops with an error, writes nothing | **No.** At worst the weak file comes back until it's retired again |
| Old key file present but **unreadable** (a marker, or the new lock under the old name) | Key conflict dialog | **Yes**, if the person taps "Keep local" and another device's notes exist only in the cloud |

### 4.2 The plan

1. New versions write the new lock to **`encrypted_master_key_v2.json`**, beside the old file, and never rewrite the old file except where old versions need it (§5.4, encryption turned on or off).
2. Notes files written by new versions get `formatVersion: 3`. Old versions write 2 (or nothing, before C3-01). A new version that downloads a notes file with `formatVersion` below 3, written since its last sync, records **"an old version wrote here"** with the time, per provider.
3. **Retiring the old file:** a new version deletes `encrypted_master_key.json` when both of these hold:
   - it wrote `_v2` at least **180 days** ago;
   - it hasn't seen an old version write in the last **180 days**.

   If an old phone turns up after that, the "missing" row of §4.1 applies: a merge or a safe stop. Its own notes stay on it and merge in once it's updated.
4. An old version that can't sync (a different master key, or no key file and nothing to merge with) shows today's error. The fix is to update, which the release notes and the in-app "update your other devices" message say.

### 4.3 This revises an earlier decision

Earlier I proposed, and you agreed, that old versions should see the new key as "present but unreadable, never missing". The code says the opposite is safer. "Unreadable" puts the key conflict dialog in front of the person, and its "Keep local" button can replace the cloud copy. "Missing" leads to an ordinary merge, or to a stop that writes nothing. Keeping the old file untouched until it's retired avoids both while old versions are common. **Agreed 2026-12-16**, with 180 days.

### 4.4 Two existing bugs to fix first

Both are reachable today and would be easier to reach once the old key file is retired, so they ship in a release **before** the split:

1. **Google Drive key order:** in the normal (merge) path, upload the key only after the notes file has downloaded and decrypted, as Dropbox, OneDrive and WebDAV do. The "Keep local" path keeps its existing empty-set check (C1-27).
2. **"Use cloud" restores on failure:** keep this device's notes in memory for "Use cloud" too, and put them back if the sync fails after the wipe, as "Merge" already does. Better still, decrypt the cloud notes file with the cloud key before wiping anything.

**Done 2026-12-16** on branch `fix-sync-data-loss` (from `main` at 6.4.6, not yet released): fix 1 as described, fix 2 as restore-on-failure (`restoreOnFailure` now covers "Use cloud"), with tests that fail on the old code (`encrypt-cloud-copy.test.ts`, `cloud-sync-runner.test.ts`).

Old Google Drive versions keep the first bug, which is one more reason retirement ships switched off (§10) and is switched on only with data showing old versions have gone.

## 5. Flows in the new version

### 5.1 Existing user, first sync after updating (encryption on)

The session PIN is known (the app was just unlocked, by PIN or biometrics). The app derives the new lock from it (Argon2id, new random salt), has native code lock the master key with it, and uploads `_v2`. The old file is left alone. Nothing is shown to the user. Their encryption password is now their PIN.

If another device already wrote `_v2` (it updated first, possibly with a different PIN), this device does **not** need the password: it already holds the master key, and it proves that by decrypting the notes file. It carries on syncing. Its encryption password is whatever the first device set, which Settings can change (§5.3).

### 5.2 Adding a device (new version)

| Cloud has | The app asks for | Then |
|---|---|---|
| `_v2` | Encryption password | Open `_v2` → import the master key → sync |
| Only the old file (every other device is old) | "Encryption password (the PIN you use on your other device)" | Open the old file with it → import → write `_v2` → sync |
| Neither | Nothing (sets up a new key, asks for a new 8+ character password) | As today's first connect |

The "Keep local / Use cloud / Merge" choice on first connect stays as today, with the same check-before-wipe rule.

### 5.3 Changing things

- **App PIN:** re-locks only the local database, as today, and never touches the cloud. This removes today's "the other device's PIN" prompt after a PIN change. New PINs are exactly 4 digits.
- **Encryption password:** needs the app PIN, not the old password. The device holds the master key, so it can re-lock `_v2` with the new password (new salt). Other devices carry on without asking, because their master key still opens the notes file. They need the new password only when added again. This also covers "forgot my encryption password" whenever any synced device is still around. 8+ characters.
- **"Forgot PIN?"** still wipes this device. Afterwards, connecting sync asks for the encryption password (§5.2) and everything comes back.

### 5.4 Encryption turned on or off

Kept exactly as today for the old file, so old versions still see what they expect (including the "encryption turned off on another device" choice). `_v2` is written when encryption is on and deleted when it's turned off: with encryption off the cloud notes are plain and need no password.

### 5.5 Open Keep Cloud

Uses the same lock format for its account key (open-keep-cloud.md §6), with no old file and no 4-digit exception.

## 6. The new key file

```json
{ "v": 2, "kdf": "argon2id", "m": 47104, "t": 1, "p": 1,
  "salt": "<16 random bytes, base64>", "iv": "<12 bytes>", "ct": "<AES-256-GCM of the master key>" }
```

- Argon2id at OWASP's 46 MiB / 1 pass, which takes about half a second on a mid-range phone. The parameters travel in the file, so they can be raised later without breaking anything.
- Derived in TypeScript with `hash-wasm`, a small MIT-licensed WebAssembly library that builds from npm (fine for the F-Droid reproducible build). Native code gets `exportMasterKeyWithKek({ kek })` / `importMasterKeyWithKek({ payload, kek })`, added to the Android, iOS and desktop plugins, and reuses their existing AES-GCM `encryptWithKEK`. Web does the same in `web-crypto.ts`. All four must produce and read the same bytes: a shared test vector checks that, as `KeyManager.kt` and `web-crypto.ts` are already kept in step.
- The password is **not stored**. A device needs it only to join (§5.2), and a password change doesn't need the old one (§5.3).

## 7. Mixed versions: every combination

Two devices, A and B, on one provider with encryption on. "Old" means 6.4.x; "new" means the release with this change.

| A | B | What happens | Notes lost? |
|---|---|---|---|
| new | old | A writes `_v2` and leaves the old file; B syncs as today; A sees B's `formatVersion: 2` uploads and keeps the old file | No |
| new | old, B changes its PIN | B re-locks the old file (today's behaviour); A ignores the old file (it has `_v2` and the master key) | No |
| new | old, B taps "Keep local" in some unrelated conflict | B replaces the cloud notes and the old file, as today. A: same master key → merge restores A's notes | No (same as today) |
| new | new, different PINs | First to update sets the password from its PIN; the other carries on without asking | No |
| new | old phone, dormant > 180 days, then returns | Old file retired → B finds it missing → merge (same key) or safe stop. On Google Drive with a different key, B first replaces the old file with its own; only other **old** devices see that, and with §4.4's fixes not in old versions, one choosing "Use cloud" could wipe itself. Hence retirement ships off | No, given §4.4 and retirement off until old versions are gone |
| new | new device joining, old file only | Asks for the PIN of the other device → imports → writes `_v2` | No |
| new (web) | old (F-Droid, weeks behind) | As the first row, for weeks | No |
| any | any, encryption off on one | Today's "encryption turned off on another device" choice, unchanged (§5.4) | No (same as today) |

## 8. App PIN: 4 digits

- `validateNewPin`: exactly 4 digits for a new or changed PIN. The unlock screen still accepts 4–6 (`LockScreen.tsx` `maxLength={6}`).
- New text in all six languages ("PIN must be 4 digits", "New PIN must be 4 digits"); remove the 4–6 strings once nothing uses them.
- Ships in the same release as the split, never before: until the split, the PIN also locks the cloud copy.

## 9. Testing

- **Unit (Vitest):** the runner's key decisions with mocked providers for every row of §7, written as old-version files (the old file built with today's `exportCloudMasterKeyWeb`); retirement timing; `_v2` round trip and tamper checks; the shared test vector across web and each native plugin (Kotlin unit test, Swift test, `cargo test`).
- **Real mixed versions before release:** install 6.4.6 and the new build side by side (Android emulator `parity_pixel` plus the web app; desktop 6.4.6 plus the new desktop build) on one Dropbox and one WebDAV account. Walk through §7 by hand, checking note counts on both sides after every step.
- **Data check after each sync in testing builds:** the number of notes before and after a sync, logged by id count only (never titles), so a drop shows up straight away.

## 10. Rollout

1. Release the new version through Play's staged rollout (10% → 50% → 100%), watching Sentry for sync errors and the new "old version wrote here" signal.
2. Retiring the old file is controlled by a flag that ships **off**, and is switched on in a later release, once Play, F-Droid, iOS, winget and the web app all carry the change.
3. Release notes and an in-app note on the device that sees an old version writing: "Update Open Keep on your other devices."

## 11. Open questions

None. Agreed 2026-12-16: keep the old key file untouched and retire it after 180 days without an old-version write (§4.2, §4.3); fix §4.4's two bugs first, in their own release from `main`.

## 12. As built (2026-12-16)

What this release does, and where it differs from the plan above.

**Two settings, not one.** Encryption and the PIN were one setting; now they are two:

- **Encryption** (Settings → Enable Encryption) asks only for the **encryption password** (8+ characters). It protects the cloud copy and images. It doesn't touch the PIN or the notes database. Flag: `app-encryption-enabled`, as before.
- **App Lock** asks for the 4-digit **PIN**. On phones and the desktop app the PIN also locks this device's key (`app-pin-key`), as encryption used to; in the browser, where notes were never encrypted locally, it only guards the app. Turning App Lock off on phones/desktop takes the PIN off the key (asks for it if it wasn't typed this session).
- **Existing users keep both, with one PIN.** `app-pin-key` is unset for them, and then follows the encryption flag, so nothing changes until they change something. Their PIN stays their encryption password, also after they change the PIN (the key files for it are made first) or turn App Lock off.
- An old App Lock PIN (a verifier, nothing locked with it) keeps working; changing it on a phone/desktop locks the key with the new one.
- Changing the PIN never touches the cloud. Changing the password asks for the current one.

**In this release**

- `encrypted_master_key_v2.json` beside the old file on all four providers (`{v:2,kdf:"argon2id",m:47104,t:1,p:1,salt,key}`), Argon2id in TypeScript (`hash-wasm`), in [src/lib/cloud-key-v2.ts](../../src/lib/cloud-key-v2.ts). The four native/web key methods take an optional `kek`; a shared test vector is checked by `cargo test` (keys.rs) and Vitest (web).
- The old key file is **still written for every account**: with encryption on, the key under PBKDF2 of the **password** (`cloud-key-own-old`); off, under the empty one, as before. Older versions open it by typing the password where they ask for "the PIN from your other device", so a numeric password works there. A password with letters can't be typed into 6.4.6's PIN field: those devices must update to join. No notes are lost; they keep their own.
- Existing users: the PIN becomes the password on the first sync after updating, once (`cloud-key-v2-migrated`).
- A device that has synced before keeps syncing when the key file was re-wrapped elsewhere (a new password on another device, a new PIN on an older version): its notes opening with its key prove the key is unchanged. Only if they don't does it ask. A wrap of a password it no longer knows is never uploaded over the new one.
- A password set here never overwrites one another device set since; it says so.
- Disable encryption deletes the password's file, so other devices still get "encryption turned off elsewhere" from the old file. A browser vault from before the split also takes the PIN off its key then.
- New PINs are exactly 4 digits; unlock still takes 4–6.
- "Forgot PIN?" deletes this device's notes but **keeps the cloud copy**; reconnecting and entering the password brings the notes back.
- The sync conflict dialog asks only for the encryption password ("before this update, it's the PIN you used then"). Opening an encrypted copy turns encryption on here; the device's PIN stays as it was.
- **Start over**: in that dialog, for someone who has forgotten the password too. Typing DELETE deletes the copy in that provider (notes and both key files), then syncs this device's notes as a new one.
- **Update your other devices**: the notes file's `formatVersion` is now 3, and an older file is rewritten once. A sync that finds an older version's file where this device last left a current one records it (`cloud-old-writer-seen-at`), and the sync dialog says to update Open Keep on all devices for two weeks.

**Different from the plan**

- No new conflict reason (`password_required`): the existing `key_mismatch` view asks for the password, and the resolver tries the old file first, then the password's file.
- No cached key: the device keeps the key files it knows hold its key (`cloud-key-v2-own`, `cloud-key-own-old`), plus the password file at its last sync (`-seen`).
- A device set up before the split, with no PIN typed this session (native without a launch lock), makes its key files once its PIN is next entered. The retirement release must allow for accounts that never got one.
- Known gap: if an older version replaces the account's key (its "Keep local" with another key), the password's file still holds the old key. Devices are asked as before, and the other device's PIN opens the copy; a new device using the password is refused until then. No notes are lost.
- Downgrading one device to an older version after setting an App Lock PIN on phones/desktop: the older version sees encryption off with a key under a PIN, and asks for that PIN. Updating again fixes it.
- The reverse: encryption on with no App Lock PIN on phones/desktop (turned on without App Lock, or App Lock turned off after). An older version assumes the PIN locks the key, so no PIN it's given is right, and its "Forgot PIN?" (which deletes the cloud copy when encryption is on) is the way out it offers. Store apps can't be downgraded, so this needs a sideloaded older APK; say in the release notes not to downgrade.

**Checked:** `pnpm test` (442, incl. `encryption-password-sync.test.ts`: several devices and an older version, joining with the password with and without App Lock, Forgot PIN, password changes, App Lock PIN changes and turning off, encryption off, the older-version note, an App Lock device joining and making a no-password copy, a second updated device turning encryption back on for all, Keep local refusing a mistyped password; and `encryption-turn-on-sync.test.ts`), `pnpm typecheck`, `pnpm lint`, `pnpm i18n:check`, `cargo test`, and the Android Kotlin compile (play and fdroid).

**Device tests (2026-12-16, local WebDAV server):** 6.4.4 web (the newest tagged release; same key handling as 6.4.6) beside this build on web, then this build on the Android emulator `parity_pixel`. Note counts matched on every device after each step, and no step lost a note:
- 6.4.4 turned encryption on with PIN 123456 and synced; this build joined by typing 123456 as the password (no PIN asked, no App Lock set) and merged. 6.4.4 then added notes and synced with no prompt, and this build picked them up with no prompt and showed the older-version note.
- This build changed the password; 6.4.4 was asked for "the other device's PIN" and took the new password (on web; its phone keyboard is digits-only, the caveat above). A new device refused the old password and restored every note with the new one.
- Encryption off from this build: the password file was deleted and the old file opened with the default no-password secret; 6.4.4 kept syncing; the other new device offered the choice, and "Turn back on for all devices" put both files back under the password. The device that had turned it off was asked for the password and merged.
- Start over (typed DELETE) replaced the copy with one device's notes; another device then merged into it without losing its own.
- Android with App Lock (PIN 1234) and encryption off joined a no-password copy with no prompt, and its upload to an empty folder opened with the default secret (the fix for the review's empty-key finding). Turning encryption on there asked only for a password, kept App Lock and the PIN on the key, and wrote both files under the password; the password file opened in an independent Node check (Argon2id from hash-wasm).
- Real Pixel 6 (Android 17), upgraded in place from a 6.4.4 install with encryption on (PIN 123456, App Lock off, two notes): both notes and encryption were kept, and Settings showed Change PIN and Change encryption password. Its first sync asked for the PIN, as 6.4.4 does without App Lock, and wrote both key files under 123456 in about 1 s. Changing the password took 0.8 s (two Argon2id runs) and the next sync moved both files to it, leaving the phone's own key under the PIN. Forgot PIN kept the cloud copy; reconnecting asked only for the encryption password and brought both notes back in 1.3 s, and they still opened after a restart.

**Release tests (6.5.0 / 6.5.1, 2026-12-16 and 17):**

- Ubuntu VM desktop app, updated in place from 6.4.6 by its own updater: it opened without asking for the PIN (no App Lock), kept its note, and Settings showed both new buttons. On the developer's real Google Drive copy, sync asked once for the password (the old PIN), merged, and wrote `encrypted_master_key_v2.json` beside the untouched old key file; the next sync asked nothing. OneDrive and Dropbox connected and were disconnected without writing.
- Android emulator `parity_pixel`, the release-signed 6.4.4 APK with encryption on and **App Lock on**, then `adb install -r` of the 6.5.1 release APK: the lock screen took the same PIN, both notes were there, App Lock stayed on (the window kept `FLAG_SECURE`), and it unlocked again after each cold start. Changing the encryption password to a new 8+ character one left the PIN unlocking the notes after a restart, and the old PIN was then refused as the current password. No sync on this run: the release APKs refuse plain `http://`, and the local test server has no HTTPS.
- Real Pixel 6 (Android 17), debug builds of the `v6.4.4` tag and of 6.5.1 (both with `network_security_config.xml` added so plain `http://` works; nothing else changed). 6.4.4 with two notes, encryption on (4-digit PIN), App Lock on, synced to WebDAV (`encrypted_master_key.json` and `notes.json`). After `adb install -r` of 6.5.1: locked at start, the PIN unlocked, both notes there, Settings showed Change PIN and Change encryption password. Its first sync ran on its own after unlocking, with no prompt: it added `encrypted_master_key_v2.json` (Argon2id) and rewrote `notes.json`, leaving the old key file byte-for-byte unchanged. Sync Now then only read. Changing the password re-wrote both key files at once; after a cold start the PIN still unlocked, the old PIN was refused as the current password, and a new note uploaded.

- Windows 11 desktop, release builds of the `v6.4.4` tag and of 6.5.1 under a test identity (identifier, Credential Manager names, link scheme and autostart name ending `wintest`, so the real Store app was untouched). 6.4.4 with two notes, encryption on (6-digit PIN), App Lock on, synced to WebDAV. Replacing the exe with 6.5.1, as the installer does: locked at start, the PIN unlocked, both notes there, App Lock still on, Settings showed Change PIN and Change encryption password. The first sync added `encrypted_master_key_v2.json` and kept the old key file. A cold restart locked and unlocked again. After a password change the PIN still unlocked and the old PIN was refused as the current password. Credential Manager held the same two entries (`db_master_key`, `mcp_pairing_token`) from turning encryption on to the end.

- iPhone (iOS, ad hoc IPA of 6.5.1 from Codemagic's `ios-adhoc` workflow, installed with 3uTools, so it started empty). The Swift build passed. On the WebDAV test copy from the Pixel: the Local Network prompt, then "Cloud notes are encrypted" took the password and merged all three Pixel notes, writing nothing. Then, each with a cold restart and a sync: App Lock on with encryption on (wrong PIN refused, right one unlocks, a new note uploaded as ciphertext, key files untouched); changing the password with App Lock on (the PIN was refused as the current password, both key files were re-written at once, the PIN still unlocks); App Lock off with no PIN asked (opens without a lock, a new note uploaded encrypted); App Lock on with a new PIN and encryption off ("App Lock stays on", the old password refused, v2 file deleted, `notes.json` plaintext with all six notes, only the new PIN unlocks); encryption back on with a third password while locked (one sync re-created the v2 file and re-encrypted `notes.json`). Forgot PIN then emptied the app; reconnecting refused the second password and opened the copy with the third, bringing back all six notes with reads only. On the developer's real accounts, each time from an emptied app: Google Drive (encrypted) asked for the password and Keep Cloud Data brought the notes, which a different App Lock PIN then unlocked after a restart; OneDrive and Dropbox (unencrypted copies) brought their notes with no prompt and encryption stayed off, and App Lock on with encryption off unlocked after a restart. With encryption off, the Forgot PIN dialog leaves the password out. Seen in passing: iOS names the app "App" in the Google sign-in prompt (`CFBundleName` is `$(PRODUCT_NAME)`), and some dialog buttons are missing from the accessibility tree.
