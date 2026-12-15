# ZeroLog

Private chat, voice calls and video calls in the browser.

Create an account with a username and password, then start chatting. Messages,
photos and files travel between devices and are saved on those devices, not in a
chat database.

## Features

- Text, replies, reactions, unsend, delivery and seen ticks
- Photos, videos and files up to 100 MB; a file is marked sent or seen only after
  the other device has stored all of it
- One-to-one voice and video calls with adaptive quality
- Message requests, blocking, exact-username search (no public user list)
- QR-linked phone (same Wi-Fi; the computer stays the main device)
- Optional app lock, password-protected text backup, themes, notifications
- Admin panel at `/admin`: search, filter, ban, unban, delete

## How it works

| Piece | Used for |
|---|---|
| `server.js` (one Node process) | Static site, `/api/app`, `/api/auth/*` |
| Neon Auth | Accounts, passwords, sessions, password-reset mail |
| Neon PostgreSQL | `neon_auth` schema (Neon Auth); `users`, `connections`, `devices` (the app) |
| PeerJS public cloud (`0.peerjs.com`) | Signalling: introduces two devices to each other |
| WebRTC | Messages, files and calls, encrypted, device to device |
| IndexedDB / localStorage | Chats and files on your device |

`server.js` also mounts a PeerJS server at `/peerjs`. The app does not use it at
present; only the `/diag` page checks it.

## Setup

Requires Node 20+ and a Neon database with **Auth enabled**. Add your site
under the trusted domains in the Neon console (localhost has its own switch).

```bash
cp .env.example .env    # fill in the values
npm install
npm run db:migrate
npm start               # http://localhost:3000
```

| Variable | Notes |
|---|---|
| `DATABASE_URL` | Neon **pooled** connection string |
| `NEON_AUTH_URL` | Auth URL from the Neon console |
| `APP_URL`, `TRUSTED_ORIGINS` | Public URL of the site |
| `PEER_SECRET` | 24+ characters; the server requires it in production |
| `ADMIN_USERNAME` | Optional. The first account registering it becomes admin |

The `TURN_*` variables have no effect while the app uses the PeerJS defaults.

## Deploy on Render

1. Push the project to GitHub.
2. In Render choose **New → Blueprint** and connect the repo (`render.yaml`).
3. Enter `DATABASE_URL`, `NEON_AUTH_URL` and `ADMIN_USERNAME`. Render
   generates `PEER_SECRET` and supplies the port and site URL.
4. Register the admin username yourself before sharing the address.
5. The free plan sleeps when idle. To keep it awake, call `GET /health` every
   10 minutes from an external cron service.

Keep a single instance. For a custom domain, set `APP_URL` and
`TRUSTED_ORIGINS`/`APP_URL` to it.

To make an existing account admin: `npm run db:promote-admin -- <username>`.

## Development

```bash
npm test               # in-memory Postgres, no credentials needed
npm run build:assets   # after changing anything in assets/css or assets/js
npm run check          # syntax check and bundle freshness
```

```text
api/       HTTP handlers          assets/   css, js, built bundles, icons
lib/       auth, db, connections  db/       schema.sql
scripts/   migrate, build, admin  test/     node:test suites
```

Some internal names still use `chatly`. Changing them would break saved data and
verification between users.

## Limitations

- Both people must be online with the app open; no server copy, no push when closed.
- There is no working TURN relay, so some mobile or strict networks may not connect.
- Logging out or clearing browser data deletes chats on that device.
- An interrupted file transfer starts again from the beginning.
- No independent security audit. See [SECURITY.md](SECURITY.md).
