# ZeroLog local test — একটাই সার্ভার, একটাই command

সবকিছু (সাইট + API + PeerJS signalling) একই `server.js`-এ চলে।
আলাদা PeerServer চালাতে হবে না, দ্বিতীয় terminal-ও লাগবে না।

1. `.env` ফাইলে শুধু `DATABASE_URL` লাইনে নিজের Neon pooled URL বসাও।
   (Secret দুটো local test-এর জন্য বানিয়ে দেওয়া আছে।)
2. একবার migration:
   ```
   npm install
   npm run db:migrate
   ```
3. সার্ভার চালাও:
   ```
   npm start
   ```
4. ব্রাউজারে খোলো: http://localhost:3000
   `admin` username দিয়ে প্রথম অ্যাকাউন্ট খুললেই সে admin হবে।

Local-এ Resend/TURN ফাঁকা: password-reset email যাবে না, strict NAT-এ
কল নাও চলতে পারে। localhost/একই Wi-Fi test-এ সমস্যা নেই।

## Live server (Render, একটাই service)
Vercel নয় — Render-এ `render.yaml` Blueprint দিয়ে একটাই free Web
Service। পুরো ধাপ, WebSocket যাচাই আর sleep bypass-এর external
cron (`GET /health` প্রতি 10 মিনিটে): `RENDER-DEPLOY.md` দেখো।
Live secret Render নিজে বানাবে; local `.env`-এরগুলো live-এ নয়।
