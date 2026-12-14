# ZeroLog — Render deploy (Vercel নয়)

ZeroLog Render-এ **একটাই Web Service** হিসেবে চলবে। একই Node process,
একই port-এ সাইট, `/api/app`, Better Auth আর PeerJS signalling
WebSocket (`/peerjs`) — আলাদা PeerServer service লাগবে না।

Render-এর proxy HTTPS/WSS শেষ করে ভেতরে HTTP/WebSocket upgrade
পাঠায়, আর `server.js` `0.0.0.0:$PORT`-এ শোনে। তাই browser থেকে
signalling হবে একই domain-এ: `wss://তোমার-service.onrender.com/peerjs`
— আলাদা port বা `PEER_HOST` বসাতে হবে না।

## Deploy

1. `ZeroLog-render.zip` extract করে **`ZeroLog` ফোল্ডারের ভেতরের
   ফাইলগুলো** GitHub repo-র root-এ upload করো। `render.yaml` যেন
   repo root-এ থাকে। এই zip-এ `.env` নেই — local secret GitHub-এ
   যাবে না।
2. Render Dashboard → **New → Blueprint** → repo connect করো।
3. Blueprint দুটো জিনিস চাইবে:
   - `DATABASE_URL`: Neon-এর **pooled** URL বসাও (host-এ
     `-pooler` থাকবে)। Chat/screenshot-এ দেখানো পুরোনো password
     হলে আগে Neon থেকে rotate করে নতুন URL নাও।
   - `ADMIN_USERNAME`: নিজের পছন্দের username বসাও (ছোট হাতের
     অক্ষর, সংখ্যা, `_`)। এই username দিয়ে যে register করবে,
     সে-ই admin হবে।
4. **Apply** করো। `render.yaml` নিজে থেকে বসাবে: free plan,
   Singapore region, একটাই instance, build
   `npm ci && npm run db:migrate`, start `npm start`, health check
   `/health`, আর `BETTER_AUTH_SECRET`/`PEER_SECRET` Render নিজে
   নতুন করে বানিয়ে দেবে।
5. `BETTER_AUTH_URL`/`TRUSTED_ORIGINS` বসাতে হবে না — কোড Render-এর
   `RENDER_EXTERNAL_URL` থেকে নিজে বের করে নেয়, তাই WebSocket origin
   check-ও ঠিকঠাক মিলবে।

হাতে Web Service বানালে একই setting: Runtime Node, Build
`npm ci && npm run db:migrate`, Start `npm start`, Health Check Path
`/health`, env-তে `NODE_ENV=production`, `DATABASE_URL`,
`BETTER_AUTH_SECRET`, `PEER_SECRET`, `ADMIN_USERNAME=তোমার-username`।

**যা বসাবে না:** `PORT` (Render নিজে দেয়), `PEER_HOST`,
`PEER_PORT`, `PEER_SECURE` (signalling same-origin)। Instance
কখনো 1-এর বেশি করবে না — signalling state এক process-এ থাকে।

## Sleep bypass — external cron

Render free service 15 মিনিট inbound traffic না পেলে ঘুমিয়ে যায়;
পরের request-এ জাগতে প্রায় 1 মিনিট লাগে। ভেতরে `setInterval`
দিয়ে নিজেকে ping করলে কাজ হবে না — process ঘুমালে সেটাও ঘুমায়,
আর outbound traffic idle timer reset করে না। **বাইরের cron**
লাগবে:

- cron-job.org বা UptimeRobot-এ একটা job/monitor বানাও।
- URL: `https://তোমার-service.onrender.com/health`
- Method: `GET`, প্রতি **10 মিনিটে** (15 মিনিটের আগেই, delay-র
  margin রেখে)।
- সফল উত্তর: HTTP 200, `{"ok":true,...}`।

`/health` হালকা endpoint — database/auth ছোঁয় না, তাই ping-এ খরচ
নেই বললেই চলে। Homepage বা `/peerjs` ping করবে না।

খেয়াল রেখো: Render workspace-এ মাসে 750 free instance-hour থাকে।
একটা service 24/7 জাগিয়ে রাখলে মাসে প্রায় 744 ঘণ্টা — একটাই
service হলে চলবে, কিন্তু একই workspace-এ আরও free service জাগিয়ে
রাখলে ঘণ্টা শেষ হয়ে মাসের বাকি সময় service বন্ধ থাকতে পারে।
Cron বন্ধ হলে বা deploy/restart হলে WebSocket সাময়িক ছিন্ন হবে;
app নিজে reconnect করে, প্রথম load-এ cold start লাগতে পারে।

## Deploy-এর পর যাচাই

1. `https://তোমার-service.onrender.com/health` → `{"ok":true}`।
2. URL কাউকে দেওয়ার **আগেই** `ADMIN_USERNAME`-এ দেওয়া username
   দিয়ে নিজে register করো — ওই username যে আগে register করবে,
   সে-ই admin পেয়ে যাবে।
3. দুটো browser/device-এ দুটো account খুলে request → accept →
   message/call test করো।
4. সন্দেহ হলে browser DevTools → Network → WS: `peerjs` socket-এ
   status **101 Switching Protocols** দেখলেই WebSocket ঠিক আছে।

## Admin user আর admin panel

Admin আলাদা account/password নয় — সাধারণ account-এরই
`users.role = 'admin'`।

**নতুন admin set করা (deploy-এর সময়):** Blueprint-এ
`ADMIN_USERNAME`-এ নিজের username দাও, deploy শেষ হলে মূল
সাইটে ঠিক ওই username দিয়ে register করো। Registration-এর
মুহূর্তেই role admin হয়ে যাবে। পরে env বদলালে আগের তৈরি
account admin হবে না — role শুধু register-এর সময় বসে। Admin
হয়ে গেলে চাইলে Render env থেকে `ADMIN_USERNAME` মুছে দিতে
পারো, যাতে ভবিষ্যতে ওই username আবার register হলে কেউ admin
না পায়।

**আগে তৈরি account-কে admin করা:** Neon Console → SQL Editor-এ
চালাও (username বদলে নিজেরটা):

```sql
UPDATE users SET role = 'admin' WHERE username = 'তোমার-username';
```

অথবা local project থেকে, `.env`-তে একই Neon `DATABASE_URL`
থাকলে: `npm run db:promote-admin -- তোমার-username`।

**Panel খোলা:** আগে মূল সাইটে admin account দিয়ে login করো,
তারপর একই browser-এ `https://তোমার-service.onrender.com/admin`
খোলো। Panel-এ আলাদা login নেই — chat app-এর session-ই ব্যবহার
হয়। Login করা না থাকলে বা account admin না হলে ইচ্ছে করেই 404
দেখায়, যাতে বাইরের কেউ panel-এর অস্তিত্ব বুঝতে না পারে।

## পরে যোগ করা যাবে (Render env-তে)

- Password-reset email: `RESEND_API_KEY`, `EMAIL_FROM`
- Strict NAT/mobile network-এ call নির্ভরযোগ্য করতে TURN:
  `TURN_URLS`, `TURN_SECRET` (বা managed TURN-এর
  `TURN_USERNAME`/`TURN_CREDENTIAL`)
- Custom domain যোগ করলে: `BETTER_AUTH_URL` আর
  `TRUSTED_ORIGINS`-এ সেই exact `https://domain` বসিয়ে redeploy,
  আর cron-এর URL-ও নতুন domain-এর `/health` করে দাও।

## Optional: trusted proxy secret (rate-limit hardening)

In production the server reads the real client IP from Cloudflare's
`cf-connecting-ip` header. If someone reaches the Render origin directly
they could spoof that header and dodge per-IP rate limits. To prevent
it: set `TRUSTED_PROXY_SECRET` (a long random value) in Render env, and
add a Cloudflare Transform Rule that sets request header
`x-proxy-secret` to the same value. The header is then only trusted
when the secret matches.
