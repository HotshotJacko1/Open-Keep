# Changelog

All notable changes to this project will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.0.0/), but this project does not adhere to [Semantic Versioning](https://semver.org/spec/v2.0.0.html) because there is no public API.

## [6.9.0] - 2026-12-31

### Added
- Indonesian translation.
- Linux: AppImage manager apps can now update Open Keep.
- Importing Markdown files now keeps bold, headings, lists and links.
- Labels now show their archived notes at the bottom.
- iPhone and iPad: share text and links into Open Keep.

### Fixed
- Exported notes are now real Markdown, without HTML code.
- Hidden completed items now stay hidden on note cards.
- Imported and pasted notes are no longer double spaced.
- Blank lines now show on note cards.
- Grid or list view is now remembered.
- Scrollbars are no longer white in dark mode.
- Note card tickboxes now line up with the first line.
- Numbered lists on note cards now keep their starting number.
- Archive button on archived notes now says "Unarchive".

## [6.8.0] - 2026-12-28

### Added
- Hebrew translation.

### Changed
- iPhone and iPad: new app icon and launch screen.
- iPhone and iPad: text now uses the system font.
- iPhone and iPad: simpler menu and Sync Options icons.
- iPhone and iPad: import guide removed; importing still works.

### Fixed
- Linux and iPhone: selection circles are no longer cut off.
- Linux: app no longer gets stuck on "Loading..." at first start.
- Tablets: no empty strip above an open note's toolbar.

## [6.7.0] - 2026-12-23

### Added
- Sync to a local device folder, for Syncthing and similar apps.
- Settings shows your sync service and when it last synced.

### Changed
- Settings has a new look, with related options grouped together.
- What's New has a clearer layout.
- Bigger icons throughout the app, including the note editor.
- Buttons change shape and spring back when pressed.
- Smoother, springier animations throughout the app.
- Settings and other full-screen pages slide in on phones.
- Bigger add button, and smaller gaps between notes on phones.
- Untitled notes no longer have blank space at the top.
- Checklists have larger tick boxes.
- Checklist remove buttons only show on the item you're editing.
- Clearer messages when your notes, archive or search are empty.
- "PIN code" in Settings is now called "Support code".
- Edit Labels shows delete buttons clearly on touch screens.

### Fixed
- Android: the Back button closes open menus, not the app.
- Android: the Back button now closes Note Info.
- Notes no longer flash another colour when opening.
- Android: App Lock no longer mentions FaceID or TouchID.

## [6.6.0] - 2026-12-21

### Added
- Find in note: search inside an open note.
- "Empty bin" button deletes everything in the bin at once.
- Linux app for ARM64 computers.
- Windows and Linux: a log file helps diagnose startup problems.

### Changed
- Sped up Search, Clear search, Delete a note, and Undo the delete by around 90%.
- Anonymous usage counts now include your platform, such as Android.
- Connecting WebDAV now checks that your server can save notes.

### Fixed
- WebDAV: sync no longer stops after your first change.
- Bin cleanup no longer deletes notes restored on another device.
- No more long freeze on opening with hundreds of notes.
- Searching and deleting no longer freeze with hundreds of notes.
- Phones: OneDrive sync no longer gets stuck after a restart.
- OneDrive: clearer message when you're offline.
- Linux: a locked keyring no longer stops the app opening.

## [6.5.0] - 2026-12-17

### Added
- Linux app: AppImage, .deb and .rpm.
- Encryption now uses a password, separate from your PIN.
- Change your encryption password in Settings.
- "Start over" when nobody remembers the encryption password.
- Notice when another device still syncs with an older version.
- Android: WebDAV works with http:// and self-signed certificates.
- Sync settings show your Dropbox account.

### Changed
- Your existing PIN becomes your encryption password.
- New App Lock PINs are 4 digits.
- "Forgot PIN?" now keeps your notes in the cloud.
- Stronger protection for the encryption key stored in your cloud.
- Turning encryption off now syncs straight away.

### Fixed
- Google Drive: an interrupted sync no longer leaves notes unreadable.
- "Keep Cloud Data" restores your notes if the sync fails.
- Opening encrypted cloud notes no longer turns on App Lock.
- Clearer sync messages when connecting a device for the first time.
- iPhone and iPad: WebDAV sync no longer misses other devices' changes.
- iPhone and iPad: turning on encryption encrypts WebDAV notes reliably.
- iPhone and iPad: first WebDAV connection works on home networks.
- iPhone and iPad: widgets no longer show yellow and red stripes.
- iPhone and iPad: the Widget Theme setting now works.
- Items ticked in a widget stay ticked when editing.
- iPhone: the screen no longer stays zoomed after entering PINs.
- iPhone and iPad: sign-in prompts name the app Open Keep.
- Linux (.deb and .rpm): OneDrive and Dropbox sign-in now finishes.
- Grid view no longer breaks after switching from list view.
- F-Droid: updates arrive again.

## [6.4.6] - 2026-12-16

### Fixed
- OneDrive no longer asks you to sign in every day.

## [6.4.5] - 2026-12-15

### Added
- Arabic, German, Spanish, French and Brazilian Portuguese translations.
- Choose the app's language in Settings.
- Widgets and the Windows tray follow the app's language.

### Fixed
- Android: changing your Supporter amount no longer fails.

## [6.4.4] - 2026-12-14

### Fixed
- Turning on encryption now encrypts notes already in the cloud.
- WebDAV sync on phones no longer fails after setup.
- iPhone and iPad can sync with an Android device's notes.
- Android: sync no longer asks for your PIN unnecessarily.
- Android: an interrupted "Keep Local" sync now finishes.
- Large libraries no longer freeze when opening or saving notes.
- Long checklists open and edit without freezing.
- Android: text selection can now cross blank lines.

## [6.4.3] - 2026-12-10

### Fixed
- Android: long-pressing text in a note selects it properly.

## [6.4.2] - 2026-12-09

### Added
- Android: support Open Keep with a Google Play subscription.

### Changed
- Dismissed launch cards fade away instead of vanishing.

## [6.4.0] - 2026-12-07

### Added
- Drag notes into your own custom order.
- Copy or share a note as text.
- Android: share text or links into Open Keep.
- Widgets get a + button for new notes.

## [6.3.0] - 2026-12-02

### Added
- AI tools can add, tick, edit and remove checklist items.

### Fixed
- Clicking a broken link in a note no longer errors.
- Windows Store app: AI tools keep working after app updates.

## [6.2.0] - 2026-11-30

### Added
- Undo and redo buttons for text notes and lists.
- Choose light or dark widgets, in Settings.

### Changed
- Note Collection widget follows the app's sort order.
- Smaller checkbox tap areas on note cards.

### Fixed
- Undo no longer replaces a note with another note's text.
- Resizing the window no longer loses note edits.
- Android: widget ticks show straight away.
- iOS: ticking widget items no longer deletes blank lines.

## [6.1.0] - 2026-11-26

### Added
- Install the web app on desktop, from Settings.
- Web app opens offline, and shows when updates are ready.
- Install link shows steps for your browser or device.
- Windows app: "Check for updates" button in Settings.

### Changed
- Sync options show each service's logo.

## [6.0.0] - 2026-11-25

### Added
- Windows app, with encrypted notes and cloud sync.
- Windows app: Biometric Unlock uses Windows Hello.
- Windows app: connect AI tools with no extension needed.
- Windows app: launch at startup, optionally minimised to tray.
- An occasional card invites a Ko-fi donation.

### Changed
- Feedback request pops up less often, never with another card.
- Less usage data sent: just a daily check-in.

### Removed
- Web: Biometric Unlock, which never checked anything.

### Fixed
- AI tools no longer flip between two open windows.

## [5.5.0] - 2026-11-26

### Added
- WebDAV sync, for Nextcloud and other self-hosted storage.
- Run the web app on your own server (Docker).
- After an update, a card offers What's New.

### Fixed
- Android: screens no longer overlap the status and navigation bars.

## [5.4.1] - 2026-11-10

### Added
- Paste an image into a note to attach it.
- Checklists: Delete key at item end joins the next item.

### Fixed
- Android: pasting an image no longer crashes the app.
- Android: Google Drive sign-in lets you add a Google account.

## [5.4.0] - 2026-11-03

### Changed
- Refreshed look: rounded search bar, dialogs and pop-up messages.
- Pop-up messages now sit above the + button.
- Clearer wording when turning encryption off.
- Forgetting your App Lock PIN now resets this device's notes.
- A PIN reset also signs you out of cloud sync.
- Notes written by AI tools can't load internet content.
- Turning biometrics off deletes its stored PIN.
- Exported files are cleared from the app's cache.
- Unexpected errors show a Reload screen instead of blank.
- Widgets and setup screens match the app, including dark mode.

### Fixed
- Desktop: new lists support sub-items and drag to reorder.
- Android and iOS: Bin now deletes notes after 30 days.
- Biometric unlock can be retried when encryption is on.
- Desktop: a new note no longer sometimes saves twice.
- Resetting a forgotten PIN no longer shows a database error.
- Sync conflict: "Keep Local" waits for this conflict's note count.
- Android: no longer asks for a PIN you never set.
- Opening a note on slower phones no longer crashes.
- Export All no longer drops notes with matching names.
- Exported titles with line breaks import back correctly.
- Imports skip macOS zip clutter and non-Keep Takeout files.
- Parallel AI edits to one note no longer clash.
- Undoing an AI label change keeps your later edits.
- Dropbox and OneDrive sign-in work in GitHub and F-Droid builds.
- Web: a stale page after an update reloads itself.
- Status bar icons now match the app's light/dark theme.
- iOS widgets show note text, not raw formatting.

## [5.3.1] - 2026-10-13

### Fixed
- Your chosen sort order is now remembered between launches.

## [5.3.0] - 2026-10-10

### Added
- Right-to-left support: Persian, Arabic and Hebrew notes display correctly.
- Mixed-language notes: each line follows its own direction.
- Right-to-left checklist items show their checkbox on the right.
- Persian and Arabic text uses the bundled Vazirmatn font.
- Tapping a reminder notification now opens its note.
- App Lock now locks again after 30 seconds away.
- Android: App Lock hides notes in recent apps, blocks screenshots.

### Changed
- With App Lock or encryption, reminders hide note titles.
- Web: clearer that encryption covers cloud notes and images only.
- Checklists: ticked items now slide down instead of jumping.
- Sync conflict: "Merge" turns on App Lock only when needed.

### Fixed
- A failed sync merge no longer loses local notes.
- Notes deleted during a sync no longer come back.
- Labels changed during a sync are no longer lost.
- Google Drive: "Keep Local" with no notes leaves cloud untouched.
- Notes in the Bin no longer get restored by mistake.
- Your last edit is saved when you switch apps.
- Removing a photo always deletes the one you tapped.
- Unreadable photos show a placeholder you can remove.
- Archiving a photo-only note no longer bins it.
- Converting a list to text keeps text in angle brackets.
- Security: converting text to a list ignores embedded code.
- Older devices: closed notes no longer disappear from the grid.
- Undoing an AI edit is no longer reverted by sync.
- Undoing an AI label rename or delete now fully works.
- Imported notes are now sanitised before saving.
- Cloud sync files can no longer reach other app files.
- MCP server: token file is readable only by you.
- MCP server: reports its real version to AI apps.
- Sync: an interrupted "Keep Local" finishes on next sync.
- Web: label names are no longer sent to analytics.
- Checklists: dragging items now works on touchscreens.
- Checklists: moving an item no longer indents it by accident.
- Checklists: un-indenting a sub-item leaves the others in place.

## [5.2.0] - 2026-10-7

### Changed
- Android app launch: notes appear 1-2.5s (40-60%) faster.
- Implemented Material 3 Expressive interface design.

## [5.1.0] - 2026-10-05

### Added
- F-Droid release: a GMS-free build, alongside the existing Play Store build.

### Changed
- Removed the unused Facebook SDK from the Android app.
- F-Droid build has no Google sign-in code, and is smaller.
- Reproducible release builds, so F-Droid matches the GitHub APK.
- Smaller app: lots of unused code removed.
- Theme now follows system light/dark changes instantly.
- Smoother dialog and menu animations.
- Toggle switches are easier to see.

### Fixed
- Repeating reminders now fire at the right time.
- Custom repeats (e.g. every 3 days) now work.
- Monthly reminders on the 31st no longer drift.
- Web: reminders missed while closed show when you return.
- Web: reminders set weeks ahead no longer fire instantly.
- Exports now include note images.
- Importing Keep and Markdown files together imports both.
- Import now tells you how many files were skipped.
- Huge imports show an error instead of freezing.
- Widget checkbox taps no longer lost while the app loads.
- Crashes on older Android devices fixed.
- Google Drive: deleting cloud data keeps your other files.
- Google Drive: clearer message when permission is missing.
- Google Drive: a failed download can't overwrite your cloud key.
- OneDrive: disconnecting now fully signs you out.
- AI-written notes are now sanitised before saving.

## [5.0.3] - 2026-09-24

### Added
- Ko-fi donate button added to Settings.
- The sync button briefly turns green with a "Synced" tick after a successful sync.
- Pasting multi-line text into a checklist item splits it into one item per line.
- Text in a checklist that isn't a list item is now shown, with a "Make item" button to turn it into one.

### Fixed
- Blank lines and stray text in a checklist are no longer deleted when you open the note.
- Text notes are no longer marked as edited just by opening them.
- Line breaks from keyboards that don't send Enter now start a new item instead of hiding text.
- Sub-items now stay under their own parent after being ticked and unticked.
- Deleting or ticking an item no longer takes another item's sub-items with it.
- Ticking an item and unticking it again is now saved.
- Notes with a repeating reminder are no longer marked as edited every time the app starts.
- Checklists with ticked items no longer reorder themselves when you tick something.
- "1 checked items" now reads "1 checked item".

## [5.0.2] - 2026-09-21

### Added
- Pinned notes now appear in their own "Pinned" section at the top of the list, separate from your other notes.
- Web: In checklists, arrow keys now move between items instead of just within one.
- Added "Undo" button to "Note moved to Bin" and new "Note moved to Archive" toast notification.

### Fixed
- Web: Long notes no longer get squeezed into a small scrolling box when opened — the editor now grows to fit the note, up to 90% of the screen.
- Bold text in notes is now visible in dark mode.
- Opening a checklist note no longer silently rewrites its content — an untouched note is never marked as edited.
- Cloud sync: notes are no longer lost when merging with a cloud account that uses a different encryption key.

## [5.0.1] - 2026-09-14

### Added
- Bold, italic and underline formatting for note text, via the new formatting button in the editor toolbar.
- Notes can be written straight from the list on th eweb app, without opening the editor.
- Labels are now shown below the content when editing a note.

### Changed
- Closing a note after editing it now syncs your changes to the cloud straight away, instead of after 30 seconds.

### Fixed
- Checkbox ticks made in a widget now appear in the app.
- Ticking a checkbox now updates every widget showing that note, not just the one you tapped.
- Widget previews in the widget picker now show a proper preview instead of an empty widget.
- The single-note widget's note picker no longer shows raw HTML tags and `- [ ]` markers in note previews.
- The editor toolbar no longer sits under the Android gesture bar.
- Pressing Enter inside checklist items now splits them or creates blank items, and Backspace at the start merges them back into the previous item.
- Checklist items with nested sub-items can now be indented under a preceding item.
- Typing after pasting or writing a link no longer traps newly typed text inside the link.
- Links in titles and checklist items now recognize `www.` addresses and properly ignore trailing punctuation.
- Note previews on the notes list are now sanitised before display.
- The app no longer fails to open if its saved list of labels becomes corrupted.
- The "Disable Encryption" warning now correctly describes what happens to your notes on this device and in the cloud.
- The "page not found" screen now follows your light or dark theme.

## [5.0.0] - 2026-09-08

### Added
- **AI assistant access (experimental).** Let AI tools like Claude Desktop or ChatGPT search, create and edit your notes via MCP. Off by default, desktop browsers only, every change undoable. See [MCP.md](https://github.com/HotshotJacko1/Open-Keep/blob/main/MCP.md).
- **Note colours.** A palette button in the editor offers eleven colours that tint the note in your list and while open. Colour syncs across devices and survives export/re-import.
- **Note size limits.** Titles up to 1,000 characters, text notes up to 20,000 characters, lists up to 1,000 items of 2,000 characters each. You're stopped at the limit — nothing is lost silently.
- Exported notes now include labels, pinned/archived state, and original dates. Re-importing restores all of it.

### Fixed
- **Notes could not be created on some older devices.** Note and image IDs are now generated using an API that older system WebViews support.
- **Importing .md files now works.** Choosing Markdown files had failed with "No supported import format detected" since 4.3.0.
- Imported notes keep their line breaks instead of paragraphs running together into one block.
- A stray .json file alongside .md files in a folder or zip no longer causes every .md file to be skipped.

## [4.4.1] - 2026-08-30

### Changed
- Google Drive sign-in on the web now lasts, matching the mobile apps.

### Fixed
- Resetting a forgotten PIN now also clears the App Lock PIN, so it can't silently reuse the old one.
- The "Reset & Delete All" warning now correctly describes which data and providers are affected.
- Text notes and list notes now use the same body text size on phones.
- Note text no longer grows larger than the note title on wide screens.

## [4.4.0] - 2026-08-21

### Added
- Links in note titles and bodies are now clickable, including inside list items.

### Changed
- Google Drive sign-in now lasts; the app no longer asks you to sign in again roughly every hour.
- The app starts noticeably faster with Google Drive sync on; folder locations are remembered between launches.
- If the app can't open your notes, it shows an on-screen message and pauses cloud sync instead of an empty list.

### Fixed
- **Notes disappearing.** Refreshing a home screen widget could close the notes database mid-session, silently dropping saves. Fixed.
- **Cloud sync no longer deletes notes it can't read.** A read failure now stops the sync instead of treating it as "no notes".
- "Merge Both Together" no longer deletes notes if the merge fails partway through.
- "Keep Local (Overwrites Cloud)" refuses to run when there are no local notes, preventing accidental cloud wipe.
- A temporary network error is no longer mistaken for an empty cloud, preventing orphaned duplicate files in Drive.
- Note images no longer disappear a few seconds after being added.
- Moving to a new device no longer restores a partial database the app can't open.
- A one-off keystore failure no longer permanently destroys encryption keys; the app reports the error instead.
- Google Drive sync connection errors on Android are fixed.
- The note editor title field is no longer over-tall; title text is readable in light mode on web.

## [4.3.0] - 2026-08-14

### Added
- Sidebar width is now remembered between sessions.

### Changed
- Encryption is now optional, enabling a simpler and faster cloud sync experience.
- Feedback pop-up now asks for reviews and plays confetti.
- Toast notifications follow the app's own theme setting rather than the device theme.
- Importing notes, including Markdown, rebuilt around a shared import manager.
- "Later today" reminders are only offered when that time is still in the future.

### Fixed
- OneDrive stability improvements.
- Various bug fixes/improvements.
- OneDrive no longer overwrites cloud notes with an empty list if a download fails.
- Repeating reminders now roll forward to the next occurrence instead of stopping after a missed one.
- Long-pressing a note that disappears mid-press no longer leaves the press active.
- Cloud sync image restore now validates image names before writing.
- Note content is no longer written to the debug console.
- Settings toggle buttons now show the correct selected state.

## [4.2.0] - 2026-07-03

### Added
- Widgets
  - "New note" widget: quickly create text and list notes from the home screen.
  - "Single note" widget: pin a specific note or list to your home screen.
  - "Note collection" widget: view a set of notes or all notes on your home screen.

### Changed
- Early access dialog no longer appears on first launch.

## [4.1.1] - 2026-06-26

### Added
- Long-pressing a note shows its file info and metadata.

### Changed
- Top bar menu items are easier to see; less-used actions are behind a dropdown.
- Notification permission is now requested only when the user sets a reminder.

### Fixed
- Deleting a parent list item now also deletes its child items.
- Improved cloud sync.
- Setting up cloud sync no longer re-asks for the PIN if it matches the local one.
- Swipe-to-sync is fixed.
- Notes deleted then quickly re-fetched from an in-progress sync no longer reappear.
- Scrolling of long notes improved.

## [4.1.0] - 2026-06-11

### Added
- Sort button in the top bar to sort notes by Recent or Alphabetically.
- Layout button in the top bar to switch between grid and card list view.

## [4.0.0] - 2026-06-09

### Added
- Apple App Store release.

### Fixed
- Fixed favicon on the web version.
- Auto-sync notifications are now silent.
- Fixed Google Drive sync on the web version.
- Notes now show tiering on the home screen.
- Ticked items are now shown at the bottom of notes on the home screen.

## [3.0.0] - 2026-06-05

### Added
- Web version released at [app.openkeep.net](https://app.openkeep.net).

### Changed
- Notes sync on launch, on resume from background, and 30 seconds after the last edit.
- Pin colour changed to gold; pin stays visible when a note is pinned.
- Column count on large screens is now responsive.

## [2.1.1] - 2026-05-29

### Added
- Missing icons added to Settings buttons.

### Fixed
- Welcome screen now visible when using a large font size.
- Fixed Google Drive sync.
- Fixed link text colour in dark mode.
- Long words and URLs now wrap correctly on note cards.

## [2.1.0] - 2026-05-21

### Added
- App is now open source under AGPLv3.
- Prepared for F-Droid release.
- Feedback component added; appears occasionally to ask for feedback.
- Anonymous Supabase auth added to count active users and time feedback prompts. No personal data collected.

### Fixed
- Empty note lists no longer change to text lists.
- Label dialog now closes correctly when a note is open.

## [2.0.2] - 2026-05-18

### Fixed
- Parent list items can no longer be indented.
- Fixed a Google Drive sync setup issue.

## [2.0.1] - 2026-05-09

### Changed
- Passcode dialog now opens the on-screen keyboard automatically.

### Fixed
- Biometrics now work when passcode is disabled; enabling biometrics also enables passcode as a backup.
- Swipe-down-to-sync now updates the last synced time in the cloud sync dialog.

## [2.0.0] - 2026-05-08

### Added
- Reminders, including recurring options (daily, weekly, monthly, yearly).
- List item indenting.
- Reddit link.

### Changed
- Checked list items are now expanded by default.

### Fixed
- Open and close animations on the changelog dialog.
- App version now updates correctly in Settings.

## [1.0.2] - 2026-05-05

### Added
- Checked items in list notes are now collapsible.

### Changed
- Checked items are grouped at the bottom of the list, below the input field.
- Backspace on an empty list item deletes it and moves focus to the previous item.
- The last empty item is removed when a list note is closed.

## [1.0.1] - 2026-05-01

### Added
- Welcome dialog on first launch explaining early access.

### Changed
- The import guide no longer appears on first launch.

### Fixed
- Empty list notes are no longer saved.

## [1.0.0] - 2026-04-29

### Added
- Initial release of Open Keep on Google Play Store.