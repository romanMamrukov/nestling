# Nestling family sync — free two-parent setup

Nestling remains local-first: all sleep events are stored in IndexedDB and work offline. Optional sync checks for changes while Nestling is **open in the foreground**, at approximately 30-second intervals and after local saves. It does not require user accounts or a paid app store.

## 1. Free hosting and relay

- **Website:** GitHub Pages at https://romanmamrukov.github.io/nestling/ (static HTML/JS/PWA).
- **Relay:** one Cloudflare Workers Free worker, with a Cloudflare D1 Free database.
- **No external analytics, accounts, subscriptions, or paid API credentials.**
- The free tiers have limits. Workers Free currently allows 100,000 requests/day. D1 has separate daily read/write and storage limits; exceeding Free limits causes operations to fail, not guaranteed unlimited free service.

This repository cannot automatically create a Cloudflare account or deploy into your account. The following steps are performed by the owner after logging into Cloudflare.

## 2. Deploy Cloudflare Worker + D1

Install Node.js and sign in to a free Cloudflare account.

```bash
cd sync-relay
npx wrangler login
npx wrangler d1 create nestling-family-sync
```

Copy the `database_id` returned by Cloudflare into the `database_id` field of `sync-relay/wrangler.toml`, replacing `REPLACE_WITH_YOUR_D1_DATABASE_ID`.

Create the database table on the remote Cloudflare database:

```bash
npx wrangler d1 execute nestling-family-sync --remote --file=./migrations/0001_init.sql
```

Deploy the worker:

```bash
npx wrangler deploy
```

Copy the Worker URL shown by Wrangler (for example `https://nestling-family-sync.<subdomain>.workers.dev`). Do not guess or hard-code the subdomain. The allowed CORS origin is configured for `https://romanmamrukov.github.io`.

These commands do not make a payment or require paid services by themselves, but review Cloudflare's Free plan and stay within its usage limits.

## Testing on phones before production

Create a **separate Cloudflare Pages preview site** for the `feature/family-sync-v4` branch, using the same repository. A preview is an independent browser origin, so it cannot see your production IndexedDB history.

For preview tests, set `ALLOWED_ORIGIN` in the Worker's `wrangler.toml` to **the exact preview origin**, e.g. `https://<preview-name>.pages.dev`, and deploy a **test D1 database**. Do not use wildcard origins or connect the preview to the live family's relay. Once tested and approved, deploy the production Worker with `ALLOWED_ORIGIN = "https://romanmamrukov.github.io"` (or the chosen public production origin).

## 3. Connect the first parent

**Before enabling synchronization, export the latest JSON sleep backup** from the phone that has the most complete history.

1. Open Nestling on the phone with the authoritative history.
2. Open **Settings → Family synchronization**.
3. Enter the deployed Worker URL.
4. Leave the pairing code empty and choose **Create or join family**.
5. The app creates a random 256-bit access token and a separate random 256-bit encryption key, encrypts the shared record set locally, and uploads an encrypted snapshot.
6. Select **Copy pairing code** and share it privately with the second parent. The code grants read/write access. It is not stored on the server.

**The shared data includes** baby profile, completed sessions, active timer and bedtime. **Device-local settings** (language, reminder preferences, automatic backup prompts) stay independent on each phone.

## 4. Connect the second parent

1. Install/open the same Nestling website on the other phone.
2. Open **Settings → Family synchronization** and enter the **same Worker URL**.
3. Paste the copied pairing code and press **Create or join family**.
4. If the second phone has no sleep history, it imports the remote snapshot after validating it.
5. If the second phone already has sleep records, Nestling attempts a conservative reconciliation: distinct non-overlapping sessions are combined and identical sessions are retained once. Conflicting edits to the same session, incompatible profiles or timers are **not** silently overwritten. Always export JSON backups from both phones first.\n6. Compare **Family ID** on both devices: the 12-character IDs must match. If they differ, the devices have joined different rooms, even when both point to the same Worker URL.

**Do not create a new family on the second phone.** Both parents must use the exact same Worker URL and pairing code.

## 5. Conflicts and recovery

Sync uses an optimistic revision number (compare-and-swap in D1). If both devices make changes offline before receiving each other's updates, neither device silently overwrites the other. The UI shows a **conflict** and leaves local records intact.

The app now merges compatible independent changes using a local last-synced baseline and Cloudflare D1 revision checks. Automatic reconciliation is intentionally rejected for conflicting edits, overlapping sessions, incompatible profile/timer changes, or an unknown legacy baseline with divergent records. In those cases conflict resolution is **manual**:
- Save the latest JSON backup from each phone.
- Inspect and merge relevant edits with care.
- Disconnect sync on the device whose records must be restored, then import the reconciled JSON.
- Do not overwrite or reset the remote room without taking independent backups.

The relay stores a *single encrypted snapshot*, not a searchable per-session database. Metadata such as client IP, request times and ciphertext size may be visible to Cloudflare; record contents are encrypted client-side (AES-GCM).

## 6. Important limitations

- No push-based or closed-app/background synchronization. Updates propagate when the app is running and internet is available.
- No automatic merging of concurrently edited sessions, to prevent silent data loss.
- Anyone with the pairing code can read **and modify** the family's shared data. Keep it secret.
- The pairing code is locally stored by the website for convenience. Device compromise or malicious website JavaScript could expose it.
- A lost code cannot be recovered from the relay. Keep a separate encrypted backup.
- Disconnecting sync removes the connection on that phone but does **not** delete the encrypted remote data. Deletion and device revocation will require an additional release.
- The relay is a single household-oriented prototype; it has not received an independent security audit. For a public service, add key rotation, abuse controls, retention policy, and a documented deletion flow.
- The code has not been deployed to a Cloudflare account yet. Keep family sleep records in the proven local-only version until end-to-end testing succeeds.

## 7. Manual acceptance test

1. Import *test* records only on parent A and create a room.
2. Pair parent B, verify the number of sessions and bedtime.
3. Add a test nap on A; while B is open, check it appears on B.
4. Add a different nap on B; verify it appears on A.
5. Disable network on B; add a record on A while A is online and later reconnect B. Confirm records are preserved and synced.
6. Edit the same sleep session offline on both phones. Confirm sync reports a conflict rather than silently deleting an edit.
7. Disconnect B. Confirm B's local records remain.
8. With an active shared room, attempt a full reset/JSON import: the app must block these until the device is disconnected.
9. Confirm both languages, offline PWA resources, and normal sleep forecasts work unaffected.

Do not merge the sync branch to `main` until these tests and the backend deployment have been verified.


## Upgrade and verification checklist (sync merge v4.2)

1. Export JSON backups from **both devices** and verify the downloads exist before updating.
2. Install/reload the newer PWA on both devices. The service worker cache must be `nestling-shell-v4-2` or later.
3. Open Settings → Family synchronization. Confirm the same **Family ID** on both phones. An identical relay URL alone does not ensure the same room: the pairing code determines it.
4. If the IDs differ, keep the parent with the more complete history as the source, make backups of both histories, then **disconnect sync only** on the other phone and reconnect with the first parent's existing pairing code. Never enter an empty code on the second phone: that creates a different room.
5. Press Sync now with the app visible on parent A and then parent B. Compatible additional sessions are merged automatically. The displayed sync status should say synchronized on both.
6. Create a test session on A, manually sync A then B, and verify it appears once on B; repeat in the opposite direction. Also test a session made while offline and synchronized after reconnection.
7. In D1, run `SELECT revision, updated_at, LENGTH(ciphertext) AS encrypted_bytes FROM family_snapshot;`. Watch the revision of the shared room advance. Multiple rows are separate rooms, not version history. **Do not delete older rows until backups and recovery are independently confirmed.**
8. Check the browser console for network failures, if any. An incorrect Worker binding `DB` or missing production `ALLOWED_ORIGIN` blocks synchronization.

The relay remains zero-knowledge and unchanged. These automated merge tests do not replace real two-device acceptance testing. Conflicting edits intentionally require manual intervention; importing family history replaces local records and must not be used without backups.
