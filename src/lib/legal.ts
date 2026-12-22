// Copyright (c) 2026. Licensed under AGPLv3.
// The privacy policy and terms of use, shown in the app (Settings → About) and on the web at
// app.openkeep.net/privacy and /terms, which the App Store, Play Store and Microsoft Store listings link to.
// Keep them true to what the app does: when data handling changes, update the text and the date.

export const LEGAL_CONTACT = "jack@openkeep.net";
export const LEGAL_SITE = "https://app.openkeep.net";

export type LegalDocId = "privacy" | "terms";

export interface LegalSection {
  title: string;
  /** Paragraphs. A paragraph starting "Label: " shows the label in bold. */
  body: string[];
}

export interface LegalDoc {
  id: LegalDocId;
  title: string;
  updated: string;
  intro: string;
  sections: LegalSection[];
}

export const PRIVACY_POLICY: LegalDoc = {
  id: "privacy",
  title: "Privacy Policy",
  updated: "21 December 2026",
  intro:
    "Open Keep (\"we\", \"us\") is a free, open-source note-taking app for Android, iPhone and iPad, Windows, Linux and the web (app.openkeep.net), made by Jack Barker Apps in the United Kingdom. This policy explains what data the app and its websites handle, and your rights under UK GDPR, EU GDPR and the CCPA/CPRA.",
  sections: [
    {
      title: "The short version",
      body: [
        "Your notes stay on your device, or go to cloud storage you choose. We can't read them, and you can set a PIN to encrypt them. You don't create an account and we never ask for your name or email. We don't show ads, use advertising identifiers or sell data.",
      ],
    },
    {
      title: "Your notes",
      body: [
        "Your notes, images and labels are stored on your device, not on our servers. We cannot read, recover or delete them.",
        "Android and iPhone/iPad: set a PIN in Settings to encrypt the database on your device, and the copies you sync to the cloud, with AES-256.",
        "Windows: the database on your device is always encrypted with AES-256, with its key held in Windows Credential Manager. A PIN also encrypts the copies you sync to the cloud.",
        "Linux: the database on your device is always encrypted with AES-256, with its key held in your system keyring (such as GNOME Keyring or KDE Wallet). If your computer has no keyring, the key is kept only locked by your PIN, so the app asks for your PIN each time it starts; without a PIN, the database is then not protected from anyone who can read your files. A PIN also encrypts the copies you sync to the cloud.",
        "Web app: notes are kept in your browser's storage on your device. A PIN encrypts the copies you sync to the cloud with AES-256; the notes in your browser itself are not encrypted.",
        "You can delete your local data at any time by uninstalling the app or clearing your browser data.",
      ],
    },
    {
      title: "Optional cloud sync",
      body: [
        "You can choose to sync notes with Dropbox, Google Drive, OneDrive or a WebDAV server (such as Nextcloud). If you have set a PIN, notes are encrypted on your device before upload. They go straight from your device to the provider you choose. Your sign-in for that provider stays on your device.",
        "For Google Drive, and for OneDrive in the web app, sign-in codes and token refreshes pass through our server (Supabase) so they can be exchanged with Google or Microsoft; they are not stored. The provider's own privacy policy applies to files stored with it. You can delete cloud data by removing the Open Keep folder from your storage. We, not the storage provider, are responsible for the privacy, security and integrity of the data Open Keep collects or accesses through your cloud storage.",
        "You can instead sync through a folder on your device. Open Keep then reads and writes its own files in the folder you choose and sends them nowhere; the app you use to copy the folder between devices, such as Syncthing, does that. If you set an encryption password, the notes in the folder are encrypted. If you don't, anyone who can open the folder can read them.",
      ],
    },
    {
      title: "What the app sends to us",
      body: [
        "Anonymous ID: the app signs in anonymously with Supabase, which gives your install a random ID (shown in Settings) that isn't linked to your name, email or device. Once a day at most, the app records the date it was last used, so that IDs unused for 3 months can be deleted automatically, and which kind of Open Keep it is (Android from Google Play or F-Droid, iPhone or iPad, web, Windows or Linux), so we can count how many people use each.",
        "Feedback: if you answer \"Would you recommend Open Keep?\", we receive your answer, any comments you write and the date, stored against your anonymous ID. After a thumbs up, the App Store or Google Play may show its own rating card; anything you do there goes to Apple or Google, not us.",
        "Error reports: the app uses Sentry to report crashes and errors, with device and app details (such as operating system, app version and the error itself) and a sample of performance data.",
        "Page views: the web app at app.openkeep.net is hosted by Vercel, which counts page views with Vercel Web Analytics. It uses no cookies and doesn't identify you. The phone and desktop apps don't use it.",
        "Update checks: the Windows and Linux apps check GitHub for new versions, which shares your IP address with GitHub as any download does.",
      ],
    },
    {
      title: "AI assistant access",
      body: [
        "AI assistant access is off by default. If you turn it on, an AI tool you connect (such as Claude Desktop) can read your notes and, if you allow it, change them, over a connection that stays on your computer. Anything the AI tool reads is then handled under that AI provider's privacy policy.",
      ],
    },
    {
      title: "Permissions",
      body: [
        "The app asks only for internet access (for sync), notifications (if you set a reminder on a note) and, if you turn on app lock, biometric authentication (fingerprint or face). Reminders are scheduled on your device. Biometric data never leaves your device's secure hardware.",
      ],
    },
    {
      title: "The openkeep.net website",
      body: [
        "Hosting: openkeep.net is hosted by SiteGround, whose servers keep standard access logs (such as IP address and browser) for security.",
        "Contact form: if you use the contact form, we receive your name, email address and message, and use them only to reply to you.",
        "Analytics: openkeep.net (not the app) uses Google Analytics to count visits and see which pages are used. It sets cookies (named _ga) and sends Google details such as your IP address, browser, device and the pages you visit. You can block it with your browser's privacy settings or an ad blocker.",
        "Donations: the \"Support the Project\" buttons open Ko-fi. Ko-fi's privacy policy applies to anything you do there.",
      ],
    },
    {
      title: "Supporter subscriptions",
      body: [
        "In the Google Play version of the app you can subscribe as an Open Keep Supporter. Google Play handles the payment, and Google's privacy policy applies to it. We don't receive your payment details. The app asks Google Play whether you have a subscription and keeps only the answer (yes or no) on your device. Google Play shares order records with us, such as the order number, price, country and date, which we use only for refunds and accounting. They aren't linked to your notes.",
      ],
    },
    {
      title: "Self-hosted Open Keep",
      body: [
        "If you use a copy of Open Keep that someone runs on their own server, it doesn't contact Supabase or Vercel Web Analytics, and only syncs with WebDAV or a folder on your device. Whoever runs that server is responsible for it.",
      ],
    },
    {
      title: "Who we share data with",
      body: [
        "We never sell data or share it for anyone else's own use. These providers process it only to run Open Keep: Supabase (anonymous ID, feedback and the Google Drive and OneDrive sign-in exchanges), Sentry (error reports), Vercel (web app hosting and page views), GitHub (Windows and Linux app updates), SiteGround and Google Analytics (openkeep.net only), and Dropbox, Google Drive and Microsoft OneDrive (only if you choose them for sync). All data is sent over encrypted (HTTPS) connections.",
      ],
    },
    {
      title: "How long we keep data",
      body: [
        "Anonymous IDs, and the feedback stored with them, are deleted after 3 months without use. Error reports are kept by Sentry for a limited period (up to 90 days). Contact form messages are kept only as long as needed to deal with your message.",
      ],
    },
    {
      title: "Children",
      body: [
        "Open Keep doesn't ask for personal information and is suitable for all ages. We don't knowingly collect personal information from children.",
      ],
    },
    {
      title: "Your rights",
      body: [
        `You can ask to access, correct or delete data we hold about you, or object to its use, by emailing ${LEGAL_CONTACT} with the User ID from Settings. Because notes stay on your device or in your own cloud storage, we can't access, recover or delete them for you. In the UK you can also complain to the Information Commissioner's Office (ico.org.uk).`,
      ],
    },
    {
      title: "Changes",
      body: [
        "If we change this policy we will update it here and in the app, and change the date above. The latest version is always at app.openkeep.net/privacy.",
      ],
    },
  ],
};

export const TERMS_OF_USE: LegalDoc = {
  id: "terms",
  title: "Terms of Use",
  updated: "21 December 2026",
  intro:
    "These terms cover your use of Open Keep, made by Jack Barker Apps in the United Kingdom (\"we\", \"us\"): the Android, iPhone and iPad, Windows and Linux apps and the web app at app.openkeep.net (together, the \"App\"). By downloading, installing or using the App you agree to them; if you don't agree, please don't use it.",
  sections: [
    {
      title: "What Open Keep is",
      body: [
        "Open Keep is a note-taking app for creating and storing text notes, checklists, images and labels. It can optionally sync with cloud services you choose, such as Dropbox, Google Drive, OneDrive or a WebDAV server (such as Nextcloud), or through a folder on your device. It is free to use.",
      ],
    },
    {
      title: "Your devices, PIN and backups",
      body: [
        "Open Keep uses an anonymous sign-in, not an account, so there is no account recovery. You are responsible for your own devices, your cloud storage accounts and your PIN.",
        "We cannot access, restore or decrypt your notes. If you forget your PIN, lose your device or delete your data, we can't get your notes back. Keep a backup, for example with cloud sync or Settings → Export All Notes.",
      ],
    },
    {
      title: "Your content",
      body: [
        "You own everything you create or store in the App. We don't review, access or share it.",
        "You are responsible for what you create, upload or sync, and must make sure it doesn't break the law or the rights of others.",
      ],
    },
    {
      title: "AI assistant access",
      body: [
        "If you turn on AI assistant access, the AI tools you connect can read your notes and, if you allow it, change them. You choose which tools to connect and what they may do, and their own terms apply to them. Every AI change is tagged and can be undone, but check what an AI tool does before you rely on it.",
      ],
    },
    {
      title: "Third-party services",
      body: [
        "Sync and some other features rely on services we don't control, such as the app stores, Dropbox, Google Drive, OneDrive, your WebDAV server and the AI tools you connect. Their own terms apply to your use of them, and we aren't responsible for their availability or for what they do with your data.",
      ],
    },
    {
      title: "Supporter subscriptions",
      body: [
        "An Open Keep Supporter subscription, sold through Google Play, is a way to fund the project. It doesn't unlock any features or content. It renews automatically at the price and period shown until you cancel it in Google Play, and a free trial, where offered, turns into a paid subscription unless you cancel before it ends. Google Play's terms cover the payment, cancellation and refunds.",
      ],
    },
    {
      title: "Open source and ownership",
      body: [
        "Open Keep is open source. Its source code is licensed under the GNU Affero General Public License v3.0 (AGPL-3.0), and you may use, copy, modify and distribute it under the terms of that licence. The source code is on GitHub.",
        "The Open Keep name and logo belong to Jack Barker Apps. The AGPL-3.0 licence does not give any rights to use them.",
      ],
    },
    {
      title: "Availability",
      body: [
        "We don't promise the App will always be available or free of errors, and we may change, suspend or stop any part of it. You can stop using Open Keep at any time by uninstalling it.",
      ],
    },
    {
      title: "Liability",
      body: [
        "The App is provided \"as is\", without warranty, as set out in the AGPL-3.0 licence. As far as the law allows, we aren't liable for loss of notes or cloud data, for damage caused by the App, for misuse of the App or of third-party services, or for any indirect or consequential loss. Nothing in these terms limits liability that can't be limited by law, such as for death or personal injury caused by negligence, or affects your statutory rights as a consumer.",
      ],
    },
    {
      title: "Governing law",
      body: [
        "These terms are governed by the laws of England and Wales. If you live elsewhere in the UK, you may also bring a claim in the courts of your home nation.",
      ],
    },
    {
      title: "Changes",
      body: [
        "We may update these terms. We'll post the new version here and in the app, and change the date above; continuing to use the App means you accept it.",
      ],
    },
  ],
};

export const LEGAL_DOCS: Record<LegalDocId, LegalDoc> = {
  privacy: PRIVACY_POLICY,
  terms: TERMS_OF_USE,
};

/** The public page for a path such as "/privacy" or "/terms/", or null for any other path. */
export const legalDocForPath = (pathname: string): LegalDocId | null => {
  const path = pathname.replace(/\/+$/, "");
  return path === "/privacy" || path === "/terms" ? (path.slice(1) as LegalDocId) : null;
};
