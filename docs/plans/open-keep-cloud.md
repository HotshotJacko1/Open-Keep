# Open Keep Cloud: paid, end-to-end encrypted sync with shared notes

**Status:** Proposed, not started; option B and most product decisions agreed (§15) · **Written:** 2026-12-16

## 1. The request in one paragraph

Sell the `cloud` Play subscription that already exists (`CLOUD_PRODUCT_ID`, held back by `CLOUD_ON_SALE` in `src/lib/subscriptions.ts`) for sync run by Open Keep itself, on Supabase, and use the same service to let people share notes with each other, as in Google Keep. Today every sync goes through the user's own Dropbox, Google Drive, OneDrive or WebDAV, and nothing can be shared.

## 2. The design in one paragraph

Each note is **one row in Postgres, encrypted on the device** with its own random key, so the server stores only ciphertext and can't read a note, a title or a label. A note's key is locked with the owner's **account key**, which is unlocked by the user's **encryption password** (separate from the app PIN, stretched with Argon2id; §6.1). Devices sync **only what changed** since their last change counter, with conditional writes. The device merges any conflict using the existing per-note rules, since the server can't merge ciphertext. Supabase Realtime only signals that there is something new. Sharing a note means handing its key to another account through an invite link whose secret never reaches the server. Fields that are personal in Keep (pinned, archived, labels, order, reminder) live in a separate encrypted row per user. The subscription is checked on the server (Play Developer API and Play's real-time notifications), and the database refuses writes, but never reads, without it.

## 3. What I found in the code

| Fact | Where | Consequence |
|---|---|---|
| One Supabase project, **free plan**, shared with Pray the World and Barker Game; 69 MB of 500 MB database, no Storage buckets, ~19,500 auth users of which all but 2 are anonymous (checked 2026-12-16) | org `kjvnzkjzbplrmnictrne`, project `qrckwhokwhgwnfpsnude` | Room to build and beta here (§4). Tables go in their own schema so they never mix with the other apps'. |
| Every device already has an anonymous Supabase user | `session-provider.tsx` | An account can be made by **upgrading that user** (`updateUser({ email })` + OTP, or `linkIdentity`), keeping its id and usage row. |
| `cleanup_old_users()` deletes `open_keep_user_entitlements` rows of users not seen for 3 months | migration `20261105094035` | Must never touch cloud accounts, and nothing may ever delete an `auth.users` row that owns cloud data (cascades would wipe notes). |
| All providers share one file format and one merge; the provider only does transport and outer encryption | `sync-data.ts`, `sync-merge.ts`, `CloudSyncAdapter` in `cloud-sync-runner.ts` | The new provider plugs into the runner (scheduling, write-back, toasts, errors) but syncs **per note**, so the per-note merge rules must be callable on their own (§8.3). |
| Images travel as base64 **inside** the notes file | `serializeSyncData` | Fine for a file; wrong for rows. Images go to Storage as separate encrypted objects (§9). |
| The cloud key is the local master key locked with the **4–6 digit PIN**, PBKDF2-SHA256 at **10,000** rounds, with **one fixed salt for every user** (`"OpenKeepCloudExp"`, on Android and web alike) | `KeyManager.kt:23,86-92`, `web-crypto.ts:5,68-75` | Anyone holding the cloud file can try every PIN in minutes, and one precomputed table of all ~1.1 million PINs opens every user's cloud key. On our own server that would make "we can't read your notes" false, so Open Keep Cloud uses a separate account key (§6). The same weakness affects the four existing providers today; the PIN / encryption password split (§6.1) fixes it for all five. |
| Play purchases are acknowledged on the device; entitlements are the device's word | `PlayBillingPlugin.kt`, `subscriptions.ts` | Add server verification and tie each purchase to the account with `setObfuscatedAccountId` (§11). |
| Self-host flavor has no Supabase session | `build-flavor.ts` | Open Keep Cloud isn't offered there; WebDAV stays its sync. |

## 4. Running it on the free plan for now

**Yes, for building it and for a closed beta. Not for selling it.** Free plan limits as of December 2026 (from third-party summaries; check [supabase.com/pricing](https://supabase.com/pricing) before relying on them):

| Free plan limit | Used now | What it means here |
|---|---|---|
| 500 MB database per project | 69 MB | Encrypted text notes are small (a heavy user is ~1–5 MB). Thousands of beta users fit. |
| ~1 GB file storage | 0 | **Images are the real limit.** Beta: a small per-user image quota (say 50 MB), or text only (§9). |
| ~5 GB egress a month | low | Change-only sync keeps this small; a full resync of every device would not. |
| 50,000 monthly active users | ~19,500 users in total, mostly anonymous | Anonymous sign-ins count too. Watch it, unrelated to Cloud. |
| No backups included (Pro has daily backups kept 7 days) | — | We run our own nightly backup instead (§4.1), so this doesn't block anything. Even without one, the server holds only ciphertext and every device keeps a full local copy, so losing the server means re-uploading, not losing notes. |
| 2 active projects | 2 already | No room for a dedicated Cloud project without upgrading or pausing one. **Stay in this project.** |
| Pauses after a week without traffic | n/a | Daily traffic from the app keeps it awake. |
| Built-in auth email is heavily rate-limited | — | Even the beta needs custom SMTP (Resend, Brevo, etc.) for sign-in codes. |
| Realtime concurrent connections / messages | — | Not confirmed for the free plan. Connect Realtime only while the app is in the foreground, and sync on resume anyway. |

**When to go Pro:** with our own backups, the free plan can carry the start of sales too, as long as images stay within a small quota. Upgrade the org to Pro (about $25/month, plus roughly $10 for the org's second project's compute: 8 GB database, 100 GB storage, 250 GB egress, daily backups) when storage or egress reaches about 70% of the free limits, or when subscriptions cover it (about 23 subscribers, §11.1), whichever comes first. Pro applies to the existing project, so nothing has to move. A separate project would be better isolated but needs a migration of `auth.users`; only do it if the other apps' traffic or rules become a risk.

**Images elsewhere (option):** Cloudflare R2 has 10 GB free and charges nothing for downloads. Keeping images there, through signed links from an edge function, would let the free plan last much longer. It adds a second service to run, so only worth it if Pro's cost matters before income covers it.

### 4.1 Backups

The free plan has no backups in the dashboard, but the database and files can still be copied out. A nightly GitHub Actions job:

1. `pg_dump` of schema `open_keep_cloud` plus the `auth.users` and `auth.identities` rows of Cloud accounts, through the **session pooler** connection string (the direct connection is IPv6-only on the free plan). The connection string is a repository secret.
2. A copy of bucket `open-keep-cloud` through Supabase Storage's S3-compatible endpoint (`rclone sync`).
3. Both encrypted with `age` to a public key whose private half is kept offline (the notes are already ciphertext, but account emails are personal data), and uploaded to a separate store, e.g. Backblaze B2 or Cloudflare R2. Keep 30 nightly copies.
4. A restore test into a local Supabase (`supabase start`) once a month, run by the same workflow, that checks row counts match.

Keep this after moving to Pro as well: Pro's backups last 7 days and live with the same provider.

**Keeping a later move cheap:** everything lives in schema `open_keep_cloud` (tables, functions, policies) and Storage bucket `open-keep-cloud`, created only by migrations in `supabase/migrations/`, with no reference to the other apps' tables. A move is then a dump of that schema, the auth users and the bucket.

## 5. Accounts

- **Sign-in:** email one-time code first; Google next (the OAuth client already exists for Drive); Apple when the iOS build gets Cloud (required once other social sign-ins are offered there).
- **Upgrade in place:** the anonymous user on the first device becomes the account, keeping its id. On a second device, signing in to an existing account replaces that device's anonymous session; its orphaned usage row is harmless.
- **Who needs an account:** anyone using Open Keep Cloud, including people a note is shared with. **Only the note's owner needs a subscription** (decided 2026-12-16): a free account can be invited to, read and edit a shared note, and can't sync anything of its own.
- Signing out stops syncing and forgets the account key on that device, but keeps the notes. Deleting the account deletes every row and object it owns and removes it from shared notes. **A shared note whose owner deletes their account passes to the next member** (the one who joined earliest), who must have, or be asked to start, a subscription for the note to keep accepting edits.

## 6. Keys

| Key | What it is | Where it's kept |
|---|---|---|
| **Account key (AK)** | Random AES-256 key, made at sign-up | Server: locked with the **encryption password** (§6.1). Device: with the local database's key material (Keystore / Keychain / Credential Manager; on web, wrapped with the local master key). |
| **Encryption password** | Chosen by the user; at least 8 characters | Only with the user, and remembered on each device after first entry. Stretched with Argon2id and a random salt per account (§6.1). |
| **Key pair** | ECDH P-256 through WebCrypto (works in every webview Open Keep runs in, no new dependency) | Public key on the server; private key locked with AK. Needed for sharing by email later; invite links don't need it. |
| **Note key (NK)** | Random AES-256-GCM key per note | Locked with AK in the owner's member row; with each member's AK in theirs. |
| **Image key** | Random key per image | Inside the encrypted note body, next to the image's id, so rotating a note key doesn't re-encrypt old images. |

- Every ciphertext is AES-GCM with **the row's id as additional data**, so the server can't swap one note's body into another.
- The app PIN and the account key stay **independent**: changing the PIN, or turning local encryption on and off, never touches the cloud. This provider therefore never needs the "enter the other device's PIN" key-conflict flow.
- Open Keep Cloud is **always** encrypted, whatever the device's own encryption setting.
- **New device:** enter the encryption password (phase 1), or approve it from a signed-in device by QR code (phase 2: the new device shows a one-off public key, the old one sends AK encrypted to it through a short-lived row).
- **Forgotten password and no signed-in device:** the cloud copy can't be opened by anyone, us included. Each device still has its notes locally, so the user sets a new password and uploads again. The sign-up screen must say this plainly.

### 6.1 App PIN and encryption password, for every provider (decided 2026-12-16)

Today one PIN does two jobs: it opens the app (and unlocks the local database), and it locks the cloud key for Dropbox, Google Drive, OneDrive and WebDAV, with a fixed salt and 10,000 PBKDF2 rounds (§3). The two jobs split:

| | App PIN | Encryption password |
|---|---|---|
| Does | Opens the app; with encryption on, unlocks the notes on this device as today | Locks the key that travels with the cloud copy, on all five providers |
| Format | **New PINs exactly 4 digits**; existing 5–6 digit PINs keep working (`validateNewPin` in `pin.ts` accepts 4–6 today) | **At least 8 characters**, on every provider. The only exception is an existing PIN carried over (below), until it's changed |
| Asked for | Every unlock (biometrics as now) | Once per device, when sync is set up there; then remembered on the device |
| Changing it | Never affects the cloud | Re-locks the cloud key; other devices ask for it once |
| Stretching | Unchanged | Argon2id (WebAssembly library, e.g. `hash-wasm`) with a random salt per user stored beside the locked key |

- **Existing users keep their PIN as their encryption password**, so the update is seamless: nothing to type. On the first sync after updating, the app (which holds the session PIN) re-locks the cloud key with the new stretching and a random salt, on its own. They can change it later in Settings (to 8+ characters); the app doesn't prompt them to.
- **Own-cloud sync with encryption off needs no password**, as today: the cloud file is plain JSON in the user's own account.
- **Settings shows the two separately**, and says plainly that changing the app PIN doesn't change the encryption password.
- **"Forgot PIN?"** still wipes this device's notes, but with sync on they come back from the cloud with the encryption password.
- **4-digit PINs only arrive with the split.** Until then the PIN still locks the notes and the cloud key, and shortening it would weaken both.
- **Older app versions and the re-locked cloud key:** the detailed plan is [encryption-password.md](encryption-password.md). No user may lose a note in any mix of versions. The new lock goes in a new file, and the old file stays untouched until no old version has written for 180 days. The code shows that "missing" is safe for old versions, while "present but unreadable" opens a dialog whose "Keep local" can overwrite the cloud. This revises the earlier choice (agreed 2026-12-16, encryption-password.md §4.3).
- **No recovery key**, as in Joplin, whose forgotten master password can't be recovered either. Devices keep their notes, and QR approval covers adding a device. Can be added later.
- The local database's own encryption (PIN-wrapped master key, SQLCipher) is unchanged.

## 7. Database (schema `open_keep_cloud`)

```sql
accounts        (user_id pk → auth.users, public_key, wrapped_private_key,
                 wrapped_account_key /* by the encryption password */, kdf_salt, kdf_params,
                 created_at)
notes           (id text pk, owner_id, body /* ciphertext, null once deleted */,
                 version int, seq bigint, size int, deleted_at, updated_by)
note_members    (note_id, user_id, role /* owner | editor */, wrapped_note_key,
                 seq, primary key (note_id, user_id))
note_user_state (note_id, user_id, body /* pinned, archived, labels, position,
                 positionAt, reminder, recurrence, own Bin state */, version, seq)
user_records    (user_id, kind /* 'labels' */, body, version, seq)   -- customTags + tagChanges
invites         (id, note_id, created_by, wrapped_note_key /* by invite secret */,
                 expires_at, used_by, used_at)
entitlements    (user_id, product, expires_at, source /* play | apple | web */,
                 token_hash, updated_at)                                -- edge functions only
```

- **No direct table writes.** Clients get `select` through row level security (own rows, or rows of notes they're a member of) and write only through `security definer` functions that check `auth.uid()`, membership, and the entitlement.
- **Change counter:** every write sets `seq` from one sequence. Sequence numbers can commit out of order, which would make a device skip a row, so the write function takes a transaction advisory lock before `nextval()`, making commit order match `seq` order. Writes are tiny, so one lock is fine at this scale; switch to `xid8` snapshots if it ever isn't.
- Deleted notes keep their row (body null) as the tombstone, pruned after 180 days like today's tombstones.
- The schema is exposed to the API (Settings → API → Exposed schemas) and called with `supabase.schema("open_keep_cloud")`.

## 8. Sync

### 8.1 Pull

`pull(since, limit)` returns every visible row in the four synced tables with `seq > since`, oldest first, paged. The device decrypts the rows, merges them into local notes, and saves the new cursor only after the local write succeeds. A device whose cursor is older than the 180-day prune runs a full pull and applies rule 3 of today's merge (local notes the server doesn't have that weren't edited since the last sync go to the Bin).

### 8.2 Push

The device keeps, per note, the `version`, `updatedAt` and `positionAt` it last saw on the server (a small local index, no content). Notes whose local timestamps are newer, or that the server doesn't have, are pushed with `push(changes)`, each with its expected `version`. Rows whose version moved on come back in the response; the device merges and pushes again.

### 8.3 Merge

The per-note rules in `mergeSyncData` (newer `updatedAt` wins, position by `positionAt`, delete vs. later edit, label changes) are pulled out into functions that work on one note, and both the file providers and this one use them. The file-only parts (whole-file union, tombstone pruning) stay where they are.

### 8.4 Fitting into the runner

A fifth `CloudSyncProvider`, `"openkeep"`, implemented as a `CloudSyncAdapter`, so scheduling, the sync button, write-back and error toasts carry over. `checkMasterKey` and the PIN-conflict resolution don't apply (§6); the adapter's `syncNotes` does pull → merge → push and returns the merged notes and the ids to remove.

### 8.5 Realtime

The push function sends a Broadcast message (`realtime.send`) on a private topic per affected user (`user:<id>`), with no content. A device that hears it while open runs a pull. Sync on launch, resume and after edits stays as it is, so missing a message only delays a sync.

## 9. Images

Private Storage bucket `open-keep-cloud`, object path `<note id>/<image id>`, content encrypted with the image key. Storage policies allow a read to members of the note and a write to the note's editors with an active entitlement. Images upload and download separately from the note row, and only when missing. Each account has a storage quota, counted by the write function: 50 MB while on the free plan, 1 GB once on Pro.

## 10. Sharing

- **Shared:** title, content, type, images, colour, `createdAt`, `updatedAt`.
- **Personal, in `note_user_state`:** pinned, archived, labels, position, reminder, recurrence, and Bin. Changing these must not bump the shared `updatedAt`, so they get their own timestamp (`stateAt`), like `positionAt`. They need new local columns in all three native stores (Room migration, `ensureColumnExists`, `db.rs` schema version), plus `ownerId`/`role` so the UI can show a shared badge.
- **Invite link (phase 3):** the owner makes a random secret S, stores NK locked with a key derived from S in `invites`, and shares `https://app.openkeep.net/share#<invite id>.<S>`. The part after `#` never reaches a server. The recipient signs in, the app opens NK with S, locks it with their own AK, and becomes a member. Invites expire and work once.
- **Invite by email (later):** lock NK to the recipient's public key. The server could hand over a fake public key, so show a short fingerprint both people can compare.
- **Removing someone, or leaving:** delete their member row and give the note a new key (re-encrypt the body, re-lock the key for the remaining members). They keep whatever they had already seen.
- **Delete:** the owner's permanent delete removes the note for everyone; a member's "delete" only leaves.
- **Conflicts (phase 4):** whole-note last-write-wins loses one person's edit when two people edit at once. Keep the last synced body locally as a base and merge three ways line by line (`node-diff3` or similar), which suits checklists; title stays last-write-wins. A CRDT (encrypted Yjs updates) only if people ask for live co-editing.
- The AI tools (MCP bridge) are unaffected: they read and write local notes, which then sync.

## 11. Payments and entitlements

- **Play (phase 0):** the purchase flow sets `obfuscatedAccountId` to the Supabase user id. Edge function `cloud-verify-play` takes a purchase token, checks it with `purchases.subscriptionsv2.get` (service account secret), handles `linkedPurchaseToken`, and writes `entitlements`. Edge function `cloud-play-rtdn` receives Play's real-time developer notifications through Pub/Sub push (verifying the Pub/Sub token) to record renewals, holds, cancels and refunds. `refreshPurchases()` on launch also posts tokens, which covers missed notifications.
- **Writes** need `expires_at > now()` (plus a few days' grace). For a shared note, it's the **owner's** subscription that counts, so invited members edit for free. **Reads never do:** a lapsed account can always pull and export. **After 12 months lapsed** the account's data is deleted, with warning emails at 11 months and one week before; its shared notes pass to the next member as on account deletion (§5).
- **iOS and web** come later: App Store Server API + notifications v2, and a merchant of record (Paddle, Lemon Squeezy) for web, desktop and F-Droid users so VAT is handled. RevenueCat could replace most of this plumbing; worth reconsidering once more than Play is involved.
- Play's payments policy: inside the Play build, Cloud is sold only through Play; an account paid for elsewhere still works there.

### 11.1 Price

**Decided: £1.99 a month or £17.99 a year** (base plans `monthly` and `yearly`, with the existing 7-day free trial), set in GBP and left to Play's local conversion elsewhere. Includes sharing, and images up to 50 MB per account while on the free plan, raised to 1 GB on Pro.

| Compared with | Price (Dec 2026) | Notes |
|---|---|---|
| Joplin Cloud Basic | €2.99/month, €28.69/year | 2 GB; **no sharing** |
| Joplin Cloud Pro | €5.99/month, €57.48/year | Sharing, 30 GB |
| Obsidian Sync | about $5/month, $48/year | E2E encrypted |
| Open Keep's own Dropbox/Drive/OneDrive/WebDAV sync | free | The real competitor: Cloud has to be cheap enough that convenience and sharing are worth it |

Why this level:

- **Below Joplin Basic, with sharing included.** Keep-style notes are small and images are capped, so storage per user stays low; and Cloud competes with free sync through the user's own storage, which Joplin also offers.
- **What a subscriber brings in:** £1.99 is £1.66 after UK VAT and £1.41 after Play's 15%. The yearly plan is £14.99 after VAT and £12.74 a year after the fee, about £1.06 a month. With half on each, about **£1.24 a month per subscriber**.
- **Costs:** £0 on the free plan; about £28 a month on Pro (both projects' compute included). Email sending and backup storage fit in free tiers.
- **With 5,000 active Android users:** paid add-ons in free apps usually convert 1–3%. That's **50–150 subscribers, about £62–£186 a month**. Pro breaks even at about **23 subscribers**, so the free plan is enough until then.
- **Yearly at about 25% off** (9× the monthly) nudges people to the plan that churns less; Joplin gives 20%.
- Going lower (£0.99) would need about 50 subscribers just to pay for Pro; going higher (£2.99) matches Joplin Basic without its brand, and is worth testing only once sharing has proven itself.

## 12. Privacy, text and other platforms

- `src/lib/legal.ts`: what the server sees (account email, how many notes and images, their sizes, when they change, who shares with whom; never content), where it is (EU, Supabase), retention after a lapse or account deletion. Update the date. Play's Data safety form: email address and encrypted user content.
- Every new screen string goes through `t()` in all six languages.
- Works the same on Android, iOS, web, Windows and Linux: the crypto and the engine are TypeScript over WebCrypto, and notes reach the runner already decrypted from local storage.
- Self-host: not offered. F-Droid: offered once web payments exist.

## 13. Phases

| Phase | Contents | Runs on |
|---|---|---|
| 0 | Schema and write functions, custom SMTP, sign-in (upgrade the anonymous user), Play verification and notifications, `cleanup_old_users()` guarded, nightly backup (§4.1) | Free plan |
| 1 | Keys and encryption password, personal text sync (notes, personal state, labels), the `openkeep` adapter, Realtime signal; closed beta (testers' accounts granted entitlements by hand) | Free plan |
| 2 | Images, QR device approval, quotas | Free plan, small quota |
| 3 | Sharing: invite links, members, personal fields split out, share dialog, shared badge, leave/remove, key rotation | Free plan |
| 4 | Three-way merge for shared notes | — |
| 5 | Legal text, store forms, `CLOUD_ON_SALE = true`; then iOS and web payments. Pro when §4's thresholds are reached | Free plan, then Pro |

## 14. Risks

- **Forgotten encryption passwords** become support requests nobody can solve. Mitigated by QR device approval, a clear sign-up screen, and every device keeping its notes.
- **Existing users' encryption password is their 4–6 digit PIN**, which a determined attacker holding the cloud file can still guess (hours rather than seconds, thanks to the random salt and Argon2id). Accepted for a seamless update; every new or changed password is 8+ characters.
- **The server can roll a row back** to an older ciphertext or withhold rows. It can't forge content. Acceptable; noted in the privacy text.
- **Metadata** (counts, sizes, timing, sharing graph) is visible to the server.
- **Shared Supabase project:** a mistake in another app's migrations or a noisy neighbour affects Cloud. The separate schema and Pro upgrade reduce it; a separate project removes it.
- **Scope:** sharing is most of the work (§10). Phase 1 alone is a useful, sellable product.

## 15. Decisions

Decided 2026-12-16:

- Option B: encrypted rows per note on Supabase, starting on the existing free project.
- Only a note's owner needs a subscription; people it's shared with need only an account (§5, §11).
- Colour is shared (§10).
- A lapsed account's data is kept 12 months (§11).
- A shared note whose owner deletes their account passes to the next member (§5).
- Images: 50 MB per account on the free plan, 1 GB on Pro (§9).
- Cloud stays in the existing Supabase project after the Pro upgrade (§4).
- Price: £1.99 a month, £17.99 a year (§11.1).

- The PIN splits into an **app PIN** (new ones exactly 4 digits) and an **encryption password** that locks the cloud key on all five providers; existing users' PIN becomes their encryption password, with no prompt to change it; every new or changed encryption password is at least 8 characters; Open Keep Cloud is always encrypted (§6, §6.1). This is Joplin's model (a random master key locked with a user-chosen master password).
- No recovery key for now, as in Joplin.
- No user may lose a note in any mix of app versions; the split is planned in detail in [encryption-password.md](encryption-password.md).

- Old versions: the old key file stays untouched and is retired after 180 days without an old-version write, so old versions see it as missing, never unreadable (encryption-password.md §4).

## 16. Testing

- Vitest: crypto round trips and tamper checks (wrong id as additional data, wrong key), per-note merge functions, the adapter's pull/merge/push with the Supabase client mocked (like `cloud-sync-runner.test.ts`), conflict retry, stale cursor.
- Database: row level security and write-function tests against a local Supabase (`supabase start`, pgTAP): a non-member can't read, a lapsed account can't write, a removed member loses access.
- Edge functions: Play verification against Play's test purchases (licence testers) and a recorded notification.
- Two devices: Android emulator (`parity_pixel`) and the web app on one account; then two accounts sharing a note.
