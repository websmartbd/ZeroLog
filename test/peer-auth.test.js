import { test } from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import { peerToken, verifyPeerToken, iceServers, PEER_TOKEN_TTL_MS } from "../lib/peer.js";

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

