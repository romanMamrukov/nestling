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
5. If it already contains sleep records, Nestling stops and asks for an explicit import decision. Use **Export JSON** before pressing **Import family history**, because this replaces the second phone's local baby and sleep records.

**Do not create a new family on the second phone.** Both parents must use the exact same Worker URL and pairing code.

## 5. Conflicts and recovery

Sync uses an optimistic revision number (compare-and-swap in D1). If both devices make changes offline before receiving each other's updates, neither device silently overwrites the other. The UI shows a **conflict** and leaves local records intact.

For the first version, conflict resolution is **manual**:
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
