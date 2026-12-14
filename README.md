# ZeroLog

**Private chat, voice calls and video calls in the browser.**

Create an account with a username and password, then start chatting.
Messages, photos and files travel between devices and are saved on those
devices, not in a chat database.

## How it works

| Piece | Used for |
|---|---|
| Better Auth (self-hosted, `/api/auth/*`) | Accounts: email + password, username sign-in, admin/ban, revocable 30-day sessions, rate limiting |
| Neon PostgreSQL | Exactly six tables: `users` (username, role, banned, last-seen), `sessions`, `accounts`, `verifications` (rate-limit counters are rows here, no separate table), plus app tables `connections` and `devices` |
| `server.js` (one Node process, one port) | Everything: static site, `/api/app`, `/api/auth/*`, and PeerJS signalling at `/peerjs`. Signalling only introduces two devices (account ids need a 1-hour signed token, origin allowlist); every API operation re-checks session, role and ban state server-side |
| WebRTC | Messages, files and calls, encrypted in transit, device to device (via TURN relay when a direct path is impossible) |
| IndexedDB / localStorage | Chats and files on your device |

**No content is stored on the server** — messages, photos, videos, files
and the profile photo stay on the user's device and are shared/displayed
peer-to-peer only. Neon holds only account info (username, email, password
hash), sessions, connection state, device public keys and last-seen
metadata. Better Auth's core schema requires a `users.image` column; in
ZeroLog it is forced to `NULL` by database hooks, constrained `NULL` in
`db/schema.sql`, stripped from API input/output, and there is no avatar
upload or storage endpoint anywhere.

There is deliberately **no public PeerJS cloud fallback**: signalling is
served by this same server at `/peerjs`, never a third-party service.

### One connections table

A pair of users has exactly one row in `connections`
(`user_low_id`, `user_high_id` sorted + unique):

- `pending` + `requested_by_id` — a message request
- `accepted` — contacts; only then can they message/call
- `declined` — kept (not deleted) so requests cannot spam; the requester
  may ask again after 7 days
- `blocked` + `blocked_by_id` — only the blocker can unblock; the blocked
  person is never told

Admin ban is separate: `users.banned` / `ban_reason` / `ban_expires`
(Better Auth admin plugin). Banning revokes all sessions immediately.

### Devices and identity keys

Each browser has an ECDSA P-256 signing key (private half non-extractable).
The public key is registered in `devices` (`main` or `linked`, with expiry
and `revoked_at`). Contacts pin the main key on first contact; **if it ever
changes, the user must explicitly approve the new key** — it is never
accepted silently. A linked phone gets a certificate signed by the main
device (30-day expiry); contacts check the server that the device is still
registered, so unlinking actually revokes it.

QR linking: the one-time QR key never travels — not in PeerJS metadata
(which the signalling server sees) and not over the data channel. The phone
proves it holds the key with an HMAC over the computer's challenge, signs
the challenge with its device key, both devices must be on the same local
network, and the computer asks the user to approve the named device before
sending any chats.

## Features

- Text, replies, reactions, unsend, delivery/seen ticks
- Photos, videos and files up to 100 MB (chunk size/rate/timeout checked)
- One-to-one voice and video calls with adaptive quality
- Message requests; no public user list; exact-username search (signed-in,
  rate-limited)
- QR-linked phone (same Wi-Fi; computer stays the main device)
- Optional app lock: PBKDF2-SHA-256 (310k) + AES-256-GCM at rest
- Password-protected text backup; profile photo; themes; notifications
- Admin panel at `/admin` (role checked on the server): search, filter,
  pagination, ban/unban/delete

## Limitations (by design)

- No server copy of messages: delivery needs both people online with the
  app open; there is no push notification when the app is closed.
- Logging out deletes chats and the identity key on that device.
- Clearing browser data deletes chats. No cloud backup (text backup only).
- Without a TURN server, strict NATs/mobile networks may not connect.
- ZeroLog has not had an independent security audit.

## Setup and deployment

Everything runs as **one server** (`server.js`): site, API, auth and
PeerJS signalling on one port. Deploy it as a single Web Service on
**Render** using the included `render.yaml` Blueprint — see
`RENDER-DEPLOY.md` (including the external `/health` cron that keeps
the free service awake). Not Vercel: serverless functions cannot hold
the long-lived WebSocket signalling needs.

1. **Neon**: create a project, copy the **pooled** `DATABASE_URL`.
2. **Env** (see `.env.example`): `DATABASE_URL`, `BETTER_AUTH_SECRET`
   (`openssl rand -base64 32`), `BETTER_AUTH_URL` (your public URL),
   `TRUSTED_ORIGINS`, `PEER_SECRET` (`openssl rand -base64 32`),
   optional `ADMIN_USERNAME`, `RESEND_API_KEY` + `EMAIL_FROM` for password
   reset mail, `TURN_URLS`/`TURN_SECRET`. In production the server
   refuses to start without `DATABASE_URL`, `BETTER_AUTH_SECRET`,
   `BETTER_AUTH_URL` and a 24+ char `PEER_SECRET`.
3. **Migrate**: `npm install && npm run db:migrate`
   (Better Auth tables first, then `db/schema.sql`).
4. **Deploy one Render service** via `render.yaml` (free plan,
   Singapore, one instance, build `npm ci && npm run db:migrate`,
   start `npm start`, health check `/health`). Render injects `PORT`
   and generates the two secrets; `BETTER_AUTH_URL`/`TRUSTED_ORIGINS`
   derive from `RENDER_EXTERNAL_URL`. Keep it awake with an external
   cron hitting `GET /health` every 10 minutes. Custom domain: point
   it at the service and set `BETTER_AUTH_URL`/`TRUSTED_ORIGINS` to
   that domain. Full guide: `RENDER-DEPLOY.md`.
5. **Admin**: register normally, then either set `ADMIN_USERNAME` before
   that account registers, or run
   `npm run db:promote-admin -- <username>`. Open `/admin` signed in.
6. **TURN** (strongly recommended): run coturn with
   `use-auth-secret` + `static-auth-secret`, set `TURN_URLS` and
   `TURN_SECRET`; the API issues 1-hour ephemeral credentials.

Local test (one command, no second terminal): see `LOCAL-TEST.md`.
Tests: `npm test` (in-memory Postgres via PGlite; no credentials needed).
Syntax: `npm run check`.

Frontend performance: the many small files in `assets/css` and
`assets/js` are bundled and minified into content-hashed files in
`assets/dist/` (served gzip/brotli-compressed with immutable caching),
so first load is one CSS + one JS request instead of ~45. Bundles are
committed; after changing frontend source run `npm run build:assets`
(`npm run check` fails if they are stale). The app is installable
(`assets/manifest.webmanifest` + icons) and the service worker caches
the app shell for instant repeat visits.

## Project structure

```text
ZeroLog/
├── index.html  admin.html  reset.html  privacy.html  error.html
├── api/
│   ├── auth/[...all].js   Better Auth handler
│   └── app.js             application operations
├── lib/
│   ├── db.js              Neon pg Pool + transactions
│   ├── auth.js            Better Auth config (username + admin plugins)
│   ├── connections.js     connection status transitions (pure + DB)
│   ├── peer.js            peer token + TURN credentials
│   └── email.js           reset-mail provider hook (Resend)
├── db/schema.sql          connections + devices
├── scripts/               migrate, promote-admin, syntax check, asset bundler
├── test/                  node:test + PGlite integration tests
├── server.js              single server: site + API + auth + PeerJS /peerjs
└── assets/                css/ + js/ source, dist/ hashed bundles, icons, manifest
```

Some internal names still use `chatly` (storage keys, signature strings).
Changing them would break saved data and verification between users.
# ZeroLog-render
