# What differs on iOS

A running list of what the App Store version does differently from the other versions. Add to it whenever
something becomes iOS-only, or stops being.

## Branding (since 6.8.0)

On 23 December 2026 App Review said the app was too close to other companies' branding (guidelines 4.1 and
5.6). They didn't say which parts they meant. The name Open Keep stays; everything below changed to
answer them. Apple warned against bringing removed parts back, so **don't undo any of this on iOS** without
their agreement.

In the web code these all go through `usesIosBranding()` in [src/lib/ios-branding.ts](../src/lib/ios-branding.ts).

| Where | iOS | Everywhere else | Code |
|---|---|---|---|
| App icon | A pencil writing on a yellow note, on near-black, drawn for Open Keep | Yellow light bulb | `ios/App/App/Assets.xcassets/AppIcon.appiconset`, drawn from `docs/store/ios-icon.svg` |
| Launch screen | The iOS icon on white | Yellow light bulb | `ios/App/App/Assets.xcassets/Splash.imageset` |
| Font | Apple's system font | Google Sans Flex, and Vazirmatn for Arabic | `:root.ios-branding` in `src/globals.css`, set by `src/main.tsx` |
| Side menu heading | "Open Keep", no icon | Light bulb and "Keep" | `src/pages/Index.tsx` |
| "Notes" in the side menu | Note icon | Light bulb | `src/components/SidebarNav.tsx` |
| Empty notes page | Note icon | Light bulb | `src/components/EmptyNotes.tsx` |
| Lock screen | Padlock | App icon | `src/components/LockScreen.tsx` |
| Google Drive, OneDrive and Dropbox in Sync Options | The same plain cloud icon, names in text | Their logos | `src/components/SyncDialog.tsx` |
| Import Notes description | ".zip, Markdown or JSON" | "Google Keep, Markdown or JSON" | `src/components/SettingsDialog.tsx` |
| Google Keep Import Guide | Hidden (importing itself still works) | Shown in Settings | `src/components/SettingsDialog.tsx` |
| Message after an import | "from Takeout" | "from Google Keep" | `src/utils/importers/google-keep.ts` |

What's New is one file for every version (`public/CHANGELOG.md`), so it must not name Google Keep.

### App Store listing

The current text is in [store/app-store-listing.md](store/app-store-listing.md).

Keep these out of the name, subtitle, keywords, promotional text, description, What's New and screenshots:

- Google Keep, and any "alternative to" another app
- Google Drive, OneDrive, Dropbox and other companies' names or logos. Say "your own cloud storage".
  The one exception is the Cloud Sync screenshot, where the Sync Options page lists the services in plain text
- light bulbs, and a yellow background or yellow headings (the icon uses yellow only for its note)

### Still the same as other versions

- **Colours:** amber buttons and highlights.
- **Cloud folder name:** "Open Keep Notes". Don't change it: existing sync depends on it.

## Other differences

| Where | iOS | Everywhere else | Code |
|---|---|---|---|
| Ko-fi link and support card | Hidden (guideline 3.1.1) | Shown, or Play subscriptions on Google Play | `canLinkToKofi()` in `src/lib/launch-prompts.ts` |
| WebDAV requests | Wait for the local network prompt | Sent straight away | `src/lib/webdav.ts` |
| Sharing into the app | A share extension saves text and links as notes the next time the app opens | Android and the installed web app open the new note straight away | `ios/App/OpenKeepShare`, `src/lib/share-intent.ts` |
