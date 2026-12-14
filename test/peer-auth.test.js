import { test } from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import { peerToken, verifyPeerToken, iceServers, PEER_TOKEN_TTL_MS } from "../lib/peer.js";
import { migrationOptions } from "../lib/auth.js";
import { getAuthTables } from "better-auth";

test("peer token: 15m, bound to uid, tamper-proof", () => {
  const secret = "s".repeat(40), now = 1_700_000_000_000;
  const { token, expiresAt } = peerToken("user1", secret, now);
  assert.equal(expiresAt - now, PEER_TOKEN_TTL_MS);
  assert.equal(PEER_TOKEN_TTL_MS, 900e3);
  assert.ok(verifyPeerToken("user1", token, secret, now + 1000));
  assert.ok(!verifyPeerToken("user2", token, secret, now + 1000));
  assert.ok(!verifyPeerToken("user1", token, secret, now + PEER_TOKEN_TTL_MS + 1));
  assert.ok(!verifyPeerToken("user1", token + "x", secret, now));
  assert.ok(!verifyPeerToken("user1", "", secret, now));
});

test("TURN ephemeral credentials follow coturn REST scheme", () => {
  const env = { TURN_URLS: "turn:turn.example.com:3478,turns:turn.example.com:5349", TURN_SECRET: "turnsecret" };
  const list = iceServers("user1", env, 1_700_000_000_000);
  const turn = list.find((x) => String(x.urls).includes("turn:"));
  assert.ok(turn);
  const [exp, uid] = turn.username.split(":");
  assert.equal(uid, "user1");
  assert.ok(+exp > 1_700_000_000);
  const want = crypto.createHmac("sha1", "turnsecret").update(turn.username).digest("base64");
  assert.equal(turn.credential, want);
  // no TURN env -> STUN only, no invented relay
  assert.ok(iceServers("u", {}).every((x) => String(x.urls).startsWith("stun:")));
});

test("Better Auth tables: plural snake_case, username+banned on users, no rate_limit table", () => {
  process.env.BETTER_AUTH_SECRET = "x".repeat(40);
  const t = getAuthTables(migrationOptions({}));
  assert.equal(t.user.modelName, "users");
  assert.equal(t.session.modelName, "sessions");
  assert.equal(t.account.modelName, "accounts");
  assert.equal(t.verification.modelName, "verifications");
  // Rate limiting uses customStorage over the verifications table, so
  // migrations create no rate_limit table (six tables total; the exact
  // created set is asserted in auth-flow.test.js).
  const opts = migrationOptions({});
  assert.equal(typeof opts.rateLimit.customStorage.consume, "function");
  assert.equal(opts.rateLimit.storage, undefined);
  const cols = Object.entries(t.user.fields).map(([f, d]) => d.fieldName || f);
  for (const c of ["username", "role", "banned", "ban_reason", "ban_expires", "last_seen_at", "email_verified"])
    assert.ok(cols.includes(c), c);
  assert.ok(!cols.includes("displayUsername") && !cols.includes("display_username"));
});

test("image is forced null on create and update (no server-side photos)", async () => {
  const opts = migrationOptions({});
  const created = await opts.databaseHooks.user.create.before(
    { id: "1", username: "someone", image: "data:image/png;base64,AAAA" }, null);
  assert.equal(created.data.image, null);
  const updated = await opts.databaseHooks.user.update.before(
    { image: "https://example.com/a.png", name: "New" }, null);
  assert.equal(updated.data.image, null);
  assert.equal(updated.data.name, "New");
});
