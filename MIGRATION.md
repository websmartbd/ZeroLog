> **Update (single server):** site, API, auth and PeerJS signalling now run in one Node process (`server.js`, PeerJS at `/peerjs`). The separate PeerServer/Vercel split described below is historical.

# ZeroLog: Firebase → Neon + Better Auth

সিদ্ধান্ত (১৪ ডিসেম্বর ২০২৬): Firebase বাদ। ডাটাবেস Neon PostgreSQL,
অথেন্টিকেশন Better Auth (নিজেদের Vercel API-তে self-hosted, Neon-এর
managed auth নয়—যাতে username/admin plugin ও কাস্টম ফিল্ডে পুরো নিয়ন্ত্রণ থাকে)।
কম টেবিলের (৩ টেবিল, নিজস্ব auth) বিকল্প বিবেচনার পর ব্যবহারকারী
Better Auth-ই রাখার সিদ্ধান্ত নিয়েছেন।

## টেবিল: মোট ঠিক ৬টি

Better Auth নিজে বানায় (migration দিয়ে):

| টেবিল | কাজ |
|---|---|
| `users` | id, name, email, email_verified, **username (unique)**, role, **banned, ban_reason, ban_expires**, last_seen_at, created/updated. **কোনো image/profile photo নয়** |
| `sessions` | লগইন সেশন; server থেকে revoke করা যায় |
| `accounts` | password hash / provider account |
| `verifications` | password reset ও email verification token |

আমরা যোগ করি (`db/schema.sql`):

| টেবিল | কাজ |
|---|---|
| `connections` | request + contact + block—সব এক টেবিলে |
| `devices` | main/linked ডিভাইসের public key, মেয়াদ, revocation |

আলাদা `usernames`, `banned`, `requests`, `profiles`, `loginTries`
টেবিল লাগবে না। আলাদা `rate_limit` টেবিলও নেই: rate-limit counter
`verifications` টেবিলের row হিসেবে থাকে (`lib/auth.js`-এর
customStorage, atomic upsert), তাই মোট টেবিল ঠিক ৬টাই থাকে এবং
serverless-এর সব instance মিলিয়ে সীমা কাজ করে—memory storage-এর
মতো প্রতি instance-এ আলাদা হিসাব নয়।

**সার্ভারে কোনো content থাকবে না:** মেসেজ, ছবি, ভিডিও, ফাইল ও
profile photo—সব ব্যবহারকারীর ডিভাইসে থাকবে এবং P2P (WebRTC) দিয়ে
শেয়ার/display হবে। Better Auth-এর core schema-তে `users.image` কলাম
বাধ্যতামূলক, তাই কলামটা আছে কিন্তু সবসময় `NULL` থাকতে বাধ্য:
database hook দিয়ে null করা হয়, `db/schema.sql`-এ
`CHECK (image IS NULL)` constraint আছে, API input/output থেকে
`image` ছেঁটে ফেলা হয়, আর avatar upload/storage-এর কোনো endpoint নেই।
সার্ভারে থাকবে শুধু অ্যাকাউন্টের তথ্য (username, email, password hash),
session, connection-এর অবস্থা, device public key ও last-seen-এর মতো
কারিগরি তথ্য।

## connections দিয়ে request যেভাবে চলবে

এক জোড়া ব্যবহারকারীর জন্য সবসময় একটাই row
(`user_low_id`, `user_high_id` sorted + unique)।

- **Request পাঠানো:** row তৈরি/আপডেট, `status='pending'`,
  `requested_by_id = আমি`।
- **Accept:** শুধু যাকে request পাঠানো হয়েছে সে পারবে →
  `status='accepted'`।
- **Decline:** `status='declined'` রেখে দেওয়া হবে, row মুছব না—নইলে
  বারবার request পাঠিয়ে spam করা যায়। নির্দিষ্ট সময় পর আবার request
  করা যাবে।
- **Remove contact:** accepted row মুছে ফেলা।
- **Block (ব্যবহারকারীর নিজের):** `status='blocked'`,
  `blocked_by_id = আমি`। Unblock শুধু blocker-ই পারবে।
- **Admin ban:** এটা আলাদা জিনিস—`users.banned`। Ban করলে Better Auth
  সব session revoke করে দেয়।

সব transition API-তে transaction দিয়ে, status যাচাই করে হবে—client
যা পাঠাল তাই বিশ্বাস করা হবে না।

## বাকি fix-এর ক্রম

1. Better Auth + Neon API (`api/auth/*`, `api/app.js` নতুন করে),
   frontend থেকে Firebase shim সরানো।
2. PeerServer বাধ্যতামূলক secret/origin, fail-closed; peer host ও TURN
   credential API config থেকে আসবে (static ফাইলে নয়)।
3. Device linking: secret metadata-তে নয়, data channel-এ
   challenge-response; device key signature বাধ্যতামূলক;
   certificate-এর মেয়াদ + `devices.revoked_at` যাচাই।
4. Identity key বদলালে ব্যবহারকারীর স্পষ্ট সম্মতি ছাড়া গ্রহণ নয়।
5. File chunk-এর আকার/rate/timeout যাচাই, অসম্পূর্ণ receive পরিষ্কার।
6. App lock re-key ব্যর্থ হলে নিরাপদ অবস্থা, signing key সুরক্ষা।
7. Security header, README/privacy হালনাগাদ, test + lockfile।

## বাইরে থেকে যা লাগবে (secret চ্যাটে নয়)

- Neon `DATABASE_URL` (pooled connection string)
- `BETTER_AUTH_SECRET`, সাইটের আসল URL
- Password reset email পাঠানোর provider (Resend/SMTP)
- PeerServer-এর host (Render) ও `PEER_SECRET`
- TURN server (coturn VPS বা managed TURN) — credential ছাড়া strict
  NAT-এ কল চলবে না, এটা কোড দিয়ে বানানো যায় না
