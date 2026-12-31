# Microsoft Store listing — Open Keep (Store ID 9PH1JT22QHDK)

Text for the Partner Center submission, kept here so the next submission can
reuse it. Based on `fastlane/metadata/android/en-US/` (the Play listing) with
the Windows app's own features. Listing language: English (United Kingdom),
matching the package's `en-gb` resource.

**Status:** the text and screenshots below are for 6.9.0 and aren't in Partner Center yet. The Store shows the
6.7.0 text and the four 6.0.0 screenshots; submit these with the 6.9.0 package.

## Product name

Open Keep

## Short description (max 270 characters, shown in search results on some surfaces)

Private, open-source notes and checklists with 256-bit AES encryption and App Lock. Sync through your own OneDrive, Google Drive, Dropbox, WebDAV server or a folder, or keep notes only on this PC. No account, no ads.

## Description

Open Keep is a simple, private notes app for people who want full control over their data. No account needed and no personal data collection: just your notes, stored how and where you choose.

Write notes and checklists, lock them with a PIN or Windows Hello, and keep them in sync across Windows, Android, iPhone and the web with the storage you already use.

Features:
• Notes and checklists with labels, colours, images and pinning
• Reminders as Windows notifications, once or repeating
• App Lock with a PIN or Windows Hello
• Encrypted on your PC: notes are kept in a database with 256-bit AES encryption, and Windows Credential Manager holds the key
• Optional sync with OneDrive, Google Drive, Dropbox, your own WebDAV server (such as Nextcloud) or a folder on your PC, for Syncthing and similar apps
• Optional end-to-end encryption for your synced notes, with a password only you know
• Import your notes from Google Keep or Markdown files
• Export everything at any time, in standard Markdown (.md) files
• Let AI tools such as Claude read and edit your notes, only if you switch it on (every AI change is labelled and can be undone)
• In English, Arabic, French, German, Hebrew, Indonesian, Portuguese (Brazil) and Spanish
• Open source under the AGPL-3.0: anyone can check how it works

Privacy:
• We can't see your notes
• They stay on your PC unless you turn on sync
• No ads and no login
• Anonymous usage counting (how many people use the app) and an occasional feedback prompt
• Crash reports (Sentry) to fix bugs; your notes aren't included

Your notes. Your storage. Your control.

## What's new in this version

(6.9.0. The Store goes straight from 6.7.0 to this, so it includes 6.8.0's changes. Check it against
`public/CHANGELOG.md` before submitting.)

New
• Hebrew and Indonesian translations

Fixed
• Hidden completed items now stay hidden on note cards
• Imported and pasted notes are no longer double spaced
• Blank lines now show on note cards
• Grid or list view is now remembered
• Scrollbars are no longer white in dark mode

## Product features (one per line, max 20)

Encrypted notes database on your PC
Optional end-to-end encrypted sync
OneDrive, Google Drive, Dropbox and WebDAV sync
Sync to a folder, for Syncthing and similar apps
Notes and checklists with images
Labels, colours, pins and archive
Reminders as Windows notifications
App Lock with PIN or Windows Hello
Import from Google Keep and Markdown
Export all notes as Markdown files
Optional AI assistant access, off by default
Eight languages
Open source (AGPL-3.0)

## Search terms (max 7)

notes, encrypted notes, markdown, checklist, private notes, open source, offline notes

## Category

Productivity (subcategory: none needed)

## Privacy policy URL

https://app.openkeep.net/privacy

## Terms of use URL

https://app.openkeep.net/terms

## Website

https://openkeep.net/

## Support contact

jack@openkeep.net (the address the in-app feedback email uses)

## Copyright and trademark info

Copyright (c) 2026 Jack Barker. Licensed under AGPLv3.

## Pricing and availability

Free, all markets, no in-app purchases.

## Age rating (IARC questionnaire)

Category: Productivity / utility app. Answers: no violence, sexual content,
gambling, drugs or crude humour; no user-to-user communication or sharing
inside the app; no location sharing; no purchases. Expected rating: 3+ / PEGI 3.
Note: notes can contain anything the user types, but they are private to the
user and never shown to anyone else, so "users interact" is **No**.

## Restricted capability: runFullTrust (justification)

Open Keep is a desktop (Win32) app built with Tauri and packaged as MSIX. Like
every packaged desktop app it needs runFullTrust to run as a normal desktop
process: it keeps its encrypted notes database in the user's app data folder,
stores the database key in Windows Credential Manager, shows reminders from the
system tray, and receives sign-in links (openkeep://) from the user's browser
when they connect Dropbox, OneDrive or Google Drive.

## Notes for certification

The app needs no account and works offline. To check cloud sync, any personal
Dropbox, OneDrive or Google account can be connected from Settings → Sync; sign-in opens in the default browser and returns to the app. App Lock
is off by default (Settings → App Lock).

## Screenshots

`docs/store/screenshots/` — six 3840 × 2160 PNGs with sample notes (no real user data), in the order to upload them.
They follow the six Android ones in `fastlane/metadata/android/en-US/images/`: the same scenes and headings, in a
Windows window. The app inside is the real one, run in a throwaway browser profile; the window frame is drawn around it.

1. `01-markdown.png`: Markdown Files (.md)
2. `02-app-lock.png`: App Lock: PIN, Windows Hello
3. `03-cloud-sync.png`: Cloud Sync: Google Drive, OneDrive, Dropbox
4. `04-dark-mode.png`: Dark Mode: Great on OLED screens
5. `05-import-export.png`: Import/Export Notes: As markdown (.md) files
6. `06-encrypted.png`: Encrypted: 256-bit AES
