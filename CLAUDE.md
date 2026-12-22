# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Project

Open Keep — an open-source, privacy-focused, cross-platform (web/iOS/Android via Capacitor) note-taking app with local AES-256 encryption, optional sync (Dropbox, Google Drive, OneDrive, WebDAV, or a folder for Syncthing), and a local MCP bridge that lets AI tools read/write notes. AGPL-3.0.

## Commands

Package manager is **pnpm** (`packageManager: pnpm@10.34.5`). Node version is pinned in `.nvmrc` (24.21.0). It must match the Node that F-Droid installs from Debian forky, or the F-Droid reproducible-build check fails (see `metadata/com.jackbarkerapps.openkeep.yml` in fdroiddata). For the same check, the fdroid flavor's JS files are named by `stableJsName` in `vite.config.ts`, not by Rolldown's hashes, which differ between machines for identical code (6.4.0 to 6.5.1 never reached F-Droid because of them).

```bash
pnpm install
pnpm dev            # vite dev server on port 8080
pnpm build           # production build: prebuild (scripts/sync-version.cjs), then tsc -b, then vite build
pnpm typecheck       # tsc -b only (app + vite config projects)
pnpm build:dev        # development-mode build
pnpm lint            # version check (sync-version.cjs --check: iOS MARKETING_VERSION must match build.gradle), then eslint .
pnpm preview          # preview a production build
```

The main app's unit tests run with `pnpm test` (Vitest). They cover the sync merge rules (`src/lib/sync-merge.test.ts`), the shared sync pipeline's conflict-resolution and write-back paths (`src/lib/cloud-sync-runner.test.ts`, with the database and providers mocked), WebDAV transport on web (`src/lib/webdav.test.ts`) and through the phone apps' CapacitorHttp (`src/lib/webdav-native.test.ts`), connecting while iOS shows its local network prompt (`src/lib/webdav-network-prompt.test.ts`), Android's line-wrapped cloud key (`src/lib/cloud-key-line-breaks.test.ts`), encrypting the existing cloud copy when encryption is turned on, on all four providers (`src/lib/encrypt-cloud-copy.test.ts`), the sync that turning encryption on or changing its password starts (`src/lib/encryption-turn-on-sync.test.ts`), the encryption password's key file (`src/lib/cloud-key-v2.test.ts`) and how it syncs across devices and older versions (`src/lib/encryption-password-sync.test.ts`), opening the cloud copy with its password without touching App Lock (`src/lib/adopt-cloud-pin.test.ts`), the iOS plugins' two method lists matching (`src/lib/ios-plugin-methods.test.ts`), folder sync between simulated devices with files arriving late, out of order or in conflict (`src/lib/folder-sync.test.ts`), App Lock relocking (`src/lib/app-relock.test.ts`), keeping the OneDrive sign-in across app restarts (`src/lib/msal-cache-key.test.ts`), OneDrive with no network, as right after a phone restarts: a "check your connection" message and a time limit on phone token requests (`src/lib/one-drive-offline.test.ts`), showing the Dropbox account (`src/lib/dropbox-account.test.ts`), the platform the daily usage report names (`src/lib/usage-reporting.test.ts`), checklist undo/redo (`src/lib/checklist-history.test.ts`), Play subscription plans and entitlements (`src/lib/subscriptions.test.ts`), custom note order keys and drop planning (`src/lib/note-order.test.ts`), the AI tools' checklist edits (`src/lib/mcp-bridge/checklist-ops.test.ts`), matching text for Find in note (`src/lib/find-in-note.test.ts`), and helpers in `src/utils/` (markdown, text direction, note import/export). Codemagic and the release workflow both run them. The **mcp-server** sub-package has its own tests:

```bash
cd mcp-server
npm install
npm run build         # tsc -p tsconfig.json
npm test              # build, then run test/mock-roundtrip.mjs (end-to-end bridge protocol; prints a pass/fail count)
npm run pack:mcpb      # bundle the Claude Desktop extension into build/open-keep.mcpb
```

### Native mobile builds

After changing web code that affects the native shell, sync Capacitor:

```bash
npx cap sync ios
npx cap sync android
```

iOS builds are done via Codemagic (`codemagic.yaml`), triggered on push to `main`; it runs `pnpm install --frozen-lockfile` (via Corepack) then `pnpm lint` then `pnpm test` then `pnpm build` then `pnpm exec cap sync ios` then an Xcode archive/IPA build.

### App versioning

The **single source of truth for app version is `android/app/build.gradle`'s `versionName`**. `scripts/sync-version.cjs` runs as a `prebuild` step and copies that value into iOS's `MARKETING_VERSION` (`ios/App/App.xcodeproj/project.pbxproj`); `vite.config.ts` reads `build.gradle` itself for the `__APP_VERSION__` define. `pnpm lint` fails if the two have drifted. Bump the version by editing `build.gradle` only — do not hand-edit the iOS project version.

## Architecture

### Storage: native SQLCipher vs. web localStorage+WebCrypto

All note persistence goes through [src/lib/note-storage.ts](src/lib/note-storage.ts), which branches on `hasNativeStorage()` from [src/lib/platform.ts](src/lib/platform.ts) (Capacitor native, or the desktop app):

- **Native (iOS/Android)**: calls through a Capacitor plugin (`registerPlugin<NoteStoragePlugin>("NoteStorage")`) implemented natively in [android/app/src/main/java/com/jackbarkerapps/openkeep/NoteStoragePlugin.kt](android/app/src/main/java/com/jackbarkerapps/openkeep/NoteStoragePlugin.kt) and [ios/App/App/NoteStoragePlugin.swift](ios/App/App/NoteStoragePlugin.swift), backed by an on-disk SQLCipher-encrypted SQLite database (pulled in via Swift Package Manager from `sqlcipher/SQLCipher.swift`, declared in `ios/App/App.xcodeproj/project.pbxproj`). The PIN/passcode is the encryption key.
- **Windows desktop (Tauri, `src-tauri/`)**: Capacitor reports `web` there, so `isDesktopApp()` picks [src/lib/desktop-note-storage.ts](src/lib/desktop-note-storage.ts), the same plugin interface implemented in Rust ([src-tauri/src/storage/](src-tauri/src/storage/)) over SQLCipher built with LibTomCrypt in `src-tauri/build.rs`. Its key format must stay byte-compatible with Android's `KeyManager.kt` and `web-crypto.ts`; the auto-unlock key is in Windows Credential Manager. Use `hasNativeStorage()` for storage/encryption/lock behaviour and keep `Capacitor.isNativePlatform()` for things that need a Capacitor plugin. Plan and status: [docs/plans/D1-windows-desktop.md](docs/plans/D1-windows-desktop.md). **Linux** builds from the same `src-tauri/` (WebKitGTK; keys in Secret Service, and without one the PIN is asked at start; `tauri.linux.conf.json` for AppImage/`.deb`/`.rpm`; checked by `.github/workflows/linux-desktop.yml`; x86_64 and ARM64, whose release `latest.json` entries come from `scripts/add-linux-to-latest-json.mjs`): [docs/plans/D2-linux-desktop.md](docs/plans/D2-linux-desktop.md). Windows-only Rust code and crates go behind `cfg(windows)`. Every keyring call goes through [keyring_store.rs](src-tauri/src/keyring_store.rs), which gives up after 15 seconds, because a locked Linux keyring can wait for ever. Release builds log this crate's own lines to `logs/open-keep.log`, so never log note text, PINs or keys. Run with `pnpm desktop:dev`, build the installer with `pnpm desktop:build`, Rust tests with `cargo test` in `src-tauri`.
- **Web**: notes live in `localStorage` (`open-keep-notes` key) and are encrypted/decrypted via the WebCrypto API in [src/lib/web-crypto.ts](src/lib/web-crypto.ts), mirroring the native plugin's method signatures (`initializeDatabaseWeb`, `encryptDataWeb`, etc.).

Both backends expose the same async API surface (`loadNotes`, `saveNote`, `deleteNote`, `initializeDatabase`, `checkDatabaseStatus`, `changeEncryptionKey`, `exportMasterKey`/`importMasterKey` for cross-device key transfer, `wipeDatabaseButKeepKeys`, `clearAllData`). Callers (UI code) should generally go through this module rather than branching on platform themselves.

A note's custom order (drag and drop) is a `position` key plus `positionAt`, stored in their own columns on every native backend and merged on their own timestamp, so a move never bumps `updatedAt`: [src/lib/note-order.ts](src/lib/note-order.ts), design in [docs/plans/custom-note-order.md](docs/plans/custom-note-order.md). A new note field needs a column in all three native stores (Room migration, `ensureColumnExists` on iOS, `db.rs` schema version), not just `parseNote`.

Legacy data migration: old "list"-type notes (with an `items` array) are converted on load into markdown checklists (`- [ ] ...`); see `parseNote` in `note-storage.ts`.

### App boot / lock flow

[src/App.tsx](src/App.tsx) drives a state machine (`loading` → `setup`/`locked`/`ready`) that decides whether to show the passcode `LockScreen`, an initialization error screen, or the main `Index` route. Native builds auto-initialize the DB with a transparent (empty) key if none is configured yet; a failed native key verification on first real read dispatches a `window` event (`open-keep-db-unverified`) that forces the app back to the lock screen (see the comment in `App.tsx` for why this can't be decided at `checkStatus` time). Widget deep links (Android/iOS home-screen widgets) are captured via `ensureWidgetDeepLinkCapture()` even while locked, so a tap isn't lost behind the lock screen.

### Cloud sync and multi-device key conflicts

Cloud sync (Dropbox/Google Drive/OneDrive/WebDAV, under `src/lib/dropbox*.ts`, `src/lib/google-drive.ts`, `src/lib/one-drive*.ts`, `src/lib/webdav.ts`) does not store notes in plaintext in the cloud — a "cloud master key" (the local encryption key, wrapped) is synced alongside the notes so another device can decrypt them. [src/lib/cloud-sync-resolver.ts](src/lib/cloud-sync-resolver.ts) and [src/lib/cloud-sync-state.ts](src/lib/cloud-sync-state.ts) handle the conflict case where a device's local PIN doesn't match the cloud-stored key: the user is prompted for the *other* device's PIN, and the resolution can keep local data, replace with cloud data, or merge (`forceResolution: "local" | "cloud" | "merge"`).

Encryption and the PIN are two settings ([src/lib/pin.ts](src/lib/pin.ts)). **Encryption** (`isEncryptionEnabled()`) means the cloud copy and images are encrypted, and asks only for an **encryption password** (8+ characters), which locks the cloud key files: `encrypted_master_key_v2.json` (Argon2id, [src/lib/cloud-key-v2.ts](src/lib/cloud-key-v2.ts)) and the old `encrypted_master_key.json` (PBKDF2 of the password, which older app versions open by typing it as "the other device's PIN"). **App Lock** owns the 4-digit PIN; on phones and desktop that PIN also locks this device's key (`isPinKeyEnabled()`, `app-pin-key`), so use it, not the encryption flag, for anything about unlocking the database. Unset, it follows the encryption flag, which is how existing users keep one PIN that is also their password. The conflict prompt asks for the password and never changes the device's PIN. The old key file is still written for every account; never stop writing it without the retirement plan in [docs/plans/encryption-password.md](docs/plans/encryption-password.md) §4 and §12.

The providers share one cloud file format ([src/lib/sync-data.ts](src/lib/sync-data.ts)) and one merge ([src/lib/sync-merge.ts](src/lib/sync-merge.ts)); each provider owns only transport and the outer encryption wrapping. An unchanged merge skips the upload only through `isCloudCopyCurrent()`, which refuses while encryption is on and the cloud file is still readable. A permanent delete records a **tombstone** ([src/lib/tombstones.ts](src/lib/tombstones.ts)) that syncs in the same file, so other devices drop the note rather than merging it back; tombstones are kept 180 days. Permanent deletes from the Bin (by hand, "Empty bin" or the 30-day cleanup) date the tombstone by the note's last change (`binnedNoteTombstoneTime`), not by now, so a note already restored on another device wins. Custom labels work the same way through `tagChanges` (the latest create or delete per label wins; a rename is a delete plus a create). Older app versions ignore the tombstone fields and re-upload without them, so every device keeps its own copy and restores them on its next sync. Design and rules: [docs/plans/C3-01-tombstones.md](docs/plans/C3-01-tombstones.md).

### WebDAV and self-hosting

WebDAV sync ([src/lib/webdav.ts](src/lib/webdav.ts)) is plain HTTP with Basic auth: `fetch` on web (the server must allow CORS, or be on the same origin), `CapacitorHttp` on native. Android's HttpURLConnection refuses `MKCOL`, so folder creation there goes through [WebDavFolderPlugin.kt](android/app/src/main/java/com/jackbarkerapps/openkeep/WebDavFolderPlugin.kt), registered in both flavors' `MainActivity`. iOS's URL cache is switched off in `AppDelegate.swift`, because it answered reads of `notes.json` with old copies. Writes are conditional (`If-Match`, else `If-Unmodified-Since` when the server only gives weak ETags or refuses its own) and re-merge on 412. Apache's `-gzip` ending is taken off ETags first, because it refuses them with it (`matchableEtag`). Connecting writes and deletes a small test file (`checkWebDavSaving`): it refuses a server that can't be saved to (such as a CORS proxy that blocks those headers) and only warns about one that ignores them, because several servers people use do. `pnpm webdav:dev` runs a local test server (`--proxy <url>` puts a CORS proxy in front of a real server); see [scripts/webdav-dev-server.mjs](scripts/webdav-dev-server.mjs).

`VITE_APP_FLAVOR=selfhost` is the web build for running on your own server ([src/lib/build-flavor.ts](src/lib/build-flavor.ts)): no Supabase session (so no usage counting or feedback prompt), WebDAV and folder sync the only sync options. The [Dockerfile](Dockerfile) builds it and serves it with nginx; [docker/40-open-keep-config.sh](docker/40-open-keep-config.sh) turns `OPENKEEP_*` env vars into `config.js` (read by [src/lib/runtime-config.ts](src/lib/runtime-config.ts)) and an optional `/webdav/` forward. [.github/workflows/docker-image.yml](.github/workflows/docker-image.yml) checks and publishes the image to GHCR on version tags. User docs: [SELF_HOSTING.md](SELF_HOSTING.md).

### Folder sync (Syncthing)

The fifth provider, `"folder"` ([src/lib/folder-sync.ts](src/lib/folder-sync.ts), [use-folder-sync.ts](src/hooks/use-folder-sync.ts)), keeps the same files in a folder the user picked, and another app copies it between devices. Files therefore arrive one by one and out of order: one that is missing or doesn't open is taken to be on its way (`FolderWaitingError`, a quiet pause through the adapter's `isPause`), never to be empty. A merge writes `notes.json` before the key files, so a key without notes always means "still arriving". Syncthing's `notes.sync-conflict-*.json` copies are merged and then deleted. Index checks the folder every 30 seconds while the app is on screen. [folder-access.ts](src/lib/folder-access.ts) is one interface over [FolderSyncPlugin.kt](android/app/src/main/java/com/jackbarkerapps/openkeep/FolderSyncPlugin.kt), [FolderSyncPlugin.swift](ios/App/App/FolderSyncPlugin.swift), [folder_sync.rs](src-tauri/src/folder_sync.rs) and the browser's File System Access API (Chrome and Edge only). The platform side keeps the folder, never takes a path from the web side, and allows only the file names in `FOLDER_FILE_RE`, which is copied in all four. Android can't replace a file through its document API, so a write goes through `.open-keep-*.tmp` and `.new` files, and an interrupted one is finished on the next access. Design and rules: [docs/plans/folder-sync.md](docs/plans/folder-sync.md).

### MCP bridge (AI assistant access)

Three pieces implement "let an AI tool read/write your notes":

- **Browser side**: [src/lib/mcp-bridge/](src/lib/mcp-bridge/) (`bridge-client.ts`, `protocol.ts`) — the open Open Keep tab connects *out* to a local WebSocket server (a tab can't listen for connections itself).
- **Node side**: [mcp-server/](mcp-server/) — a standalone `@openkeep/mcp-server` npm package that implements the actual MCP server (via `@modelcontextprotocol/sdk`) and the WebSocket relay (`bridge-server.ts`) the browser tab connects to. It can be packaged as a Claude Desktop extension (`npm run pack:mcpb`).
- **Desktop app**: `open-keep.exe --mcp` ([src-tauri/src/mcp/](src-tauri/src/mcp/)) is a Rust port of the Node server, so desktop users need no Node or `.mcpb`; Settings → AI Assistant Access sets AI tools up to start it (one click for Claude Desktop). It reads the pairing token from Windows Credential Manager, where the app keeps it. Its tool list, `tools.json`, is generated from `mcp-server/src/server.ts` by `npm run export-tools` (mcp-server's `npm test` fails while stale), and `npm run test:relay` runs mcp-server's tests against it after `cargo build`.

The two `protocol.ts` files (browser-side and mcp-server-side) are **hand-synced mirrors, not a shared import**, and `src-tauri/src/mcp/bridge.rs` is a third copy of the server side — if you change the wire protocol (request/response shapes, `BridgeOp` union, error codes), update all three identically. Read/write access is gated by two independent user-controlled switches in Settings, and every AI write is undoable and tagged (`ai-created`/`ai-edited`); see [MCP.md](MCP.md) for the full user-facing command list and safety model.

### Notes data model

The canonical `Note` shape is [src/types/note.ts](src/types/note.ts). Notes have no separate "list" type anymore in the UI — checklists are represented as markdown checkbox syntax inside `content` (see `CHECKBOX_REGEX` in [src/utils/markdown.ts](src/utils/markdown.ts)); the `type: 'list'` field only exists to keep an all-checkbox note from collapsing when its body would otherwise look empty. Note limits (title/body length, list item counts) live in [src/lib/note-limits.ts](src/lib/note-limits.ts); colors are a fixed palette normalized through [src/lib/note-colors.ts](src/lib/note-colors.ts) (unrecognized ids fall back to default rather than erroring).

### Frontend structure

- Routes live in `src/App.tsx` (per [AI_RULES.md](AI_RULES.md) convention) — currently just `Index` (the whole app) and a catch-all `NotFound`.
- `src/pages/Index.tsx` is the main page composing the note grid/list, sidebar, top bar, and dialogs.
- `src/components/ui/` is shadcn/ui — generated primitives; don't hand-edit, wrap/extend instead.
- `src/components/` holds the app's own components (dialogs, note editor/card, lock screen, settings, etc.).
- Big libraries (a Google Keep import can add hundreds of notes) and long checklists stay fast because note cards and checklist rows are memoised: keep the props they get stable. [SortableNoteCard.tsx](src/components/SortableNoteCard.tsx) and `rowHandlers` in [ChecklistEditor.tsx](src/components/ChecklistEditor.tsx) wrap the changing handlers, and inline dnd-kit sensor options would undo it. Off-screen cards are also skipped ([use-skip-offscreen.ts](src/hooks/use-skip-offscreen.ts), Chromium and WebKit; WebKit draws skipped cards late, so nearby ones are kept drawn), and row heights are measured in one batch ([autosize.ts](src/lib/autosize.ts)).
- Find in note ([FindInNoteBar.tsx](src/components/FindInNoteBar.tsx), [find-in-note.ts](src/lib/find-in-note.ts)) searches the open note's text as drawn and marks matches with the CSS Custom Highlight API, so it never changes the note or redraws its rows. Text shown in the editor outside `LinkHighlightedTextarea` and TipTap needs `data-find-text` to be found.
- Path alias `@/*` → `src/*` (configured in `vite.config.ts` and `tsconfig`).
- The web app is an installable PWA: `vite-plugin-pwa` in `vite.config.ts` builds the manifest and a Workbox service worker into `dist/`. [src/lib/pwa.ts](src/lib/pwa.ts) registers it **only in a browser tab** (never on Capacitor native or the desktop app, which ship the same `dist/`), shows a "new version ready" toast instead of reloading on its own, and keeps the install prompt for Settings → App ([InstallAppSettings.tsx](src/components/InstallAppSettings.tsx), desktop browsers only; on Windows and Linux it offers the desktop app first, with the web app as a smaller second choice). The website's install link, `app.openkeep.net/install`, is caught in `startPwa()` (the address is rewritten to `/` before the router sees it) and opens [InstallAppDialog.tsx](src/components/InstallAppDialog.tsx) with steps for that browser, the desktop app on Windows and Linux (Linux goes to the README's "Install on Linux"), or the store app on phones; `src/lib/pwa.test.ts` covers which browser gets what. `config.js` is never precached, so self-hosted config changes still apply. To remove the worker from browsers that have it, set `selfDestroying: true` and deploy.
- The privacy policy and terms of use are in [src/lib/legal.ts](src/lib/legal.ts): Settings → About opens them in the app ([LegalDialog.tsx](src/components/LegalDialog.tsx)), and `app.openkeep.net/privacy` and `/terms` (the store listings' links) render [pages/Legal.tsx](src/pages/Legal.tsx) from `main.tsx` in place of the app, so no anonymous sign-in or lock screen. When data handling changes, update the text and its date.
- State that needs to survive across the app: `src/context/session-provider.tsx` (Supabase auth session) and `theme-provider.tsx`.

### Backend touchpoints

Supabase is used minimally and not for note storage: anonymous auth for usage counting/feedback prompts, and two edge functions that redeem sign-in codes and refresh tokens with a client secret the app can't hold: [supabase/functions/google-token-exchange](supabase/functions/google-token-exchange) for Google Drive, and [supabase/functions/onedrive-token-exchange](supabase/functions/onedrive-token-exchange) for OneDrive in the web app only (see [GOOGLE_SETUP.md](GOOGLE_SETUP.md) / [AZURE_SETUP.md](AZURE_SETUP.md) for the OAuth app setup those integrations depend on). Web OneDrive doesn't use MSAL, because a Single-page application sign-in dies after 24 hours: [src/lib/one-drive-web-auth.ts](src/lib/one-drive-web-auth.ts) signs in to a Web-platform redirect URI (`/onedrive-auth`, caught by `startPwa()`), tested in `src/lib/one-drive-web-auth.test.ts`; phones and desktop keep MSAL. No user note content ever leaves the device except to the cloud storage provider the user explicitly connects.

### Store rating card

Submitting a thumbs up in [FeedbackDialog.tsx](src/components/FeedbackDialog.tsx) calls `requestAppReview()` ([src/lib/app-review.ts](src/lib/app-review.ts), `@capacitor-community/in-app-review`); the store decides whether its card actually shows, and never says. It does nothing on web, desktop, self-host and F-Droid. The F-Droid build must not contain the plugin or Google's `com.google.android.play:review`: `capacitor.config.ts` leaves the plugin out of `cap sync` when `VITE_APP_FLAVOR=fdroid`, `android/app/build.gradle` excludes Google's library from the flavor as a safety net, and the fdroiddata recipe's `scandelete: node_modules/.pnpm` covers the plugin's files. The dialog's older "Leave a Review" link panel is switched off (`SHOW_STORE_LINK_PANEL`).

### Play subscriptions

The Play build sells two Google Play subscriptions, set up in Play Console: `supporter` (base plans monthly-099, monthly-299, yearly-099, yearly-299, yearly-499, yearly-999; unlocks nothing, it funds the project) and `cloud` (`monthly`, `yearly`; for Open Keep Cloud sync, not on sale in the app until that exists: `CLOUD_ON_SALE` in [src/lib/subscriptions.ts](src/lib/subscriptions.ts)). Every base plan has a `free-trial-7d` offer for accounts that never had that subscription. [PlayBillingPlugin.kt](android/app/src/play/java/com/jackbarkerapps/openkeep/PlayBillingPlugin.kt) lives in the play source set and is registered only in the play `MainActivity`; the library is `playImplementation`, so F-Droid has neither. It acknowledges every purchase itself (Play refunds one left unacknowledged for three days), and `refreshPurchases()` runs once per launch from `LaunchCard`, which retries any that failed. [src/lib/play-billing.ts](src/lib/play-billing.ts) is the plugin wrapper (`isPlayBillingAvailable()`), `subscriptions.ts` turns its output into plans and entitlements (remembered in localStorage), [use-subscriptions.ts](src/hooks/use-subscriptions.ts) drives [SupportDialog.tsx](src/components/SupportDialog.tsx). Where Play Billing is available, Settings and the "Enjoying Open Keep?" card open that dialog instead of Ko-fi (Play's payments policy); on iOS neither is shown (`canLinkToKofi()`, App Review guideline 3.1.1); Supporters don't get the card. Entitlements are only the device's word: before Cloud goes on sale, the server must verify purchase tokens with the Play Developer API. Open Keep Cloud itself (end-to-end encrypted rows per note on Supabase, shared notes, server-checked entitlements) is designed in [docs/plans/open-keep-cloud.md](docs/plans/open-keep-cloud.md), not built yet.

### Sharing into the app

Text or links shared from another app become a new note ([src/lib/share-intent.ts](src/lib/share-intent.ts)): on Android through an `ACTION_SEND` `text/plain` filter and [ShareIntentPlugin.kt](android/app/src/main/java/com/jackbarkerapps/openkeep/ShareIntentPlugin.kt) (registered in both flavors' `MainActivity`), and in the installed web app through the manifest's `share_target` (`/share?title=&text=&url=`, caught in `startPwa()`). The text stays in memory, never in localStorage, until Index saves it once the notes have loaded, so it waits behind the lock screen. iOS would need a Share Extension and isn't done.

### Translations

The app is in English, Arabic, German, Spanish, French and Brazilian Portuguese ([docs/I18N.md](docs/I18N.md)). Every text a user sees goes through `t()` from [src/i18n](src/i18n/), with the English sentence as its key; each language's file is `src/i18n/locales/<language>.json`. Changing or adding English text means adding it to all five files: `pnpm test` (`src/i18n/i18n.test.ts`) and `pnpm i18n:check` fail until you do. Arabic is right to left, so use `ms-`/`me-`/`start-`/`end-`/`text-start` rather than left and right. Anything stored, exported or synced stays English. Widgets and the Windows tray have their own texts (`res/values-<language>/`, `<language>.lproj`, `src-tauri/src/lang.rs`), checked by `src/i18n/native-i18n.test.ts`.

### Importers/exporters

[src/utils/import-manager.ts](src/utils/import-manager.ts) dispatches to format-specific importers in `src/utils/importers/` (`google-keep.ts`, `markdown.ts`). `src/components/GoogleKeepMigrationGuide.tsx` is the Google Keep migration guide referenced in the README's "DeGoogled" positioning, opened from Settings → "Google Keep Import Guide".
