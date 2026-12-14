// Connection transitions against a real (in-memory) PostgreSQL via PGlite.
// No Neon credentials needed. The users table here mirrors the columns
// db/schema.sql depends on; Better Auth creates the full table in prod.
import { test, before } from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { PGlite } from "@electric-sql/pglite";
import { decide, transition, DECLINE_COOLDOWN_MS } from "../lib/connections.js";

let db, q;
before(async () => {
  db = new PGlite();
  await db.exec(`
    CREATE TABLE users (
      id text PRIMARY KEY, name text NOT NULL, email text NOT NULL,
      username text UNIQUE, role text DEFAULT 'user',
      banned boolean DEFAULT false, ban_reason text, ban_expires timestamptz,
      last_seen_at timestamptz
    );
    INSERT INTO users (id, name, email, username) VALUES
      ('alice','Alice','a@x.io','alice'),
      ('bob','Bob','b@x.io','bob'),
      ('carol','Carol','c@x.io','carol');
  `);
  await db.exec(await readFile(new URL("../db/schema.sql", import.meta.url), "utf8"));
  q = async (text, params) => db.query(text, params);
});
const row = async (a, b) => {
  const [low, high] = a < b ? [a, b] : [b, a];
  const r = await q("SELECT * FROM connections WHERE user_low_id=$1 AND user_high_id=$2", [low, high]);
  return r.rows[0] || null;
};

test("request -> accept -> remove lifecycle, one row per pair", async () => {
  await transition(q, "alice", "bob", "request");
  let r = await row("alice", "bob");
  assert.equal(r.status, "pending");
  assert.equal(r.requested_by_id, "alice");
  // requester cannot accept their own request
  await assert.rejects(() => transition(q, "alice", "bob", "accept"), /no-request/);
  await transition(q, "bob", "alice", "accept");
  r = await row("alice", "bob");
  assert.equal(r.status, "accepted");
  const n = await q("SELECT count(*)::int AS n FROM connections");
  assert.equal(n.rows[0].n, 1);
  await transition(q, "bob", "alice", "remove");
  assert.equal(await row("alice", "bob"), null);
});

test("decline keeps the row and enforces the re-request cooldown", async () => {
  const t0 = Date.now();
  await transition(q, "alice", "carol", "request", t0);
  await transition(q, "carol", "alice", "decline", t0);
  assert.equal((await row("alice", "carol")).status, "declined");
  await assert.rejects(
    () => transition(q, "alice", "carol", "request", t0 + 1000), /request-cooldown/);
  // after the cooldown the requester may ask again
  await transition(q, "alice", "carol", "request", t0 + DECLINE_COOLDOWN_MS + 1);
  assert.equal((await row("alice", "carol")).status, "pending");
  // the decliner asking back accepts implicitly via request
  await transition(q, "carol", "alice", "decline", t0);
  await transition(q, "carol", "alice", "request", t0 + 1000);
  assert.equal((await row("alice", "carol")).status, "pending");
  assert.equal((await row("alice", "carol")).requested_by_id, "carol");
});

test("block hides the blocker and only the blocker can unblock", async () => {
  await transition(q, "bob", "carol", "block");
  let r = await row("bob", "carol");
  assert.equal(r.status, "blocked");
  assert.equal(r.blocked_by_id, "bob");
  // carol requesting bob gets a generic not-found, not "you are blocked"
  await assert.rejects(() => transition(q, "carol", "bob", "request"), /not-found/);
  // carol cannot unblock bob's block, but can block bob back; both
  // blocks are kept, so bob unblocking does not undo carol's block
  await assert.rejects(() => transition(q, "carol", "bob", "unblock"), /not-blocked-by-you/);
  await transition(q, "carol", "bob", "block");
  let r2 = await row("bob", "carol");
  assert.equal(r2.blocked_by_id, "bob");
  assert.equal(r2.blocked_by2_id, "carol");
  await transition(q, "bob", "carol", "unblock");
  r2 = await row("bob", "carol");
  assert.equal(r2.status, "blocked");
  assert.equal(r2.blocked_by_id, "carol");
  await transition(q, "carol", "bob", "unblock");
  assert.equal(await row("bob", "carol"), null);
});

test("block then unblock restores the contact", async () => {
  await transition(q, "alice", "bob", "request");
  await transition(q, "bob", "alice", "accept");
  await transition(q, "alice", "bob", "block");
  assert.equal((await row("alice", "bob")).status, "blocked");
  const r = await transition(q, "alice", "bob", "unblock");
  assert.equal(r.status, "accepted");
  await transition(q, "bob", "alice", "remove");
});

test("cancel withdraws without a decline cooldown", async () => {
  await transition(q, "alice", "bob", "request");
  await transition(q, "alice", "bob", "cancel");
  assert.equal(await row("alice", "bob"), null);
  await transition(q, "alice", "bob", "request"); // no cooldown
  assert.equal((await row("alice", "bob")).status, "pending");
  await transition(q, "alice", "bob", "cancel");
});

test("banned or missing target looks like not-found", async () => {
  await q("UPDATE users SET banned=true WHERE id='carol'");
  await assert.rejects(() => transition(q, "alice", "carol", "request"), /not-found/);
  await q("UPDATE users SET ban_expires=now() - interval '1 day', banned=true WHERE id='carol'");
  // expired ban no longer hides the user (decide path via transition)
  const r = await transition(q, "alice", "carol", "cancel").catch((e) => e);
  assert.ok(r instanceof Error); // no pending request from alice now, but not not-found
  assert.notEqual(r.code, "not-found");
  await assert.rejects(() => transition(q, "alice", "nobody", "request"), /not-found/);
});

test("schema constraints: pair order, status, blocker consistency", async () => {
  await assert.rejects(() => q(
    `INSERT INTO connections (id,user_low_id,user_high_id,status) VALUES ('x','bob','alice','pending')`));
  await assert.rejects(() => q(
    `INSERT INTO connections (id,user_low_id,user_high_id,status,blocked_by_id) VALUES ('y','alice','bob','blocked',NULL)`));
  await assert.rejects(() => q(
    `INSERT INTO connections (id,user_low_id,user_high_id,status) VALUES ('z','alice','bob','weird')`));
});

test("devices: revocation + expiry fields and unique active key", async () => {
  await q(`INSERT INTO devices (id,user_id,public_key,kind) VALUES ('d1','alice','PK1','main')`);
  await assert.rejects(() => q(
    `INSERT INTO devices (id,user_id,public_key,kind) VALUES ('d2','alice','PK1','linked')`));
  await q("UPDATE devices SET revoked_at=now() WHERE id='d1'");
  await q(`INSERT INTO devices (id,user_id,public_key,kind,cert_expires_at)
           VALUES ('d3','alice','PK1','linked', now() + interval '30 days')`);
  const r = await q(
    `SELECT count(*)::int AS n FROM devices WHERE user_id='alice' AND public_key='PK1'
     AND revoked_at IS NULL AND (cert_expires_at IS NULL OR cert_expires_at > now())`);
  assert.equal(r.rows[0].n, 1);
});

test("decide() pure rules", () => {
  assert.throws(() => decide(null, "a", "a", "request"), /self/);
  assert.equal(decide(null, "a", "b", "request").status, "pending");
  assert.equal(decide({ status: "accepted" }, "a", "b", "request").action, "noop");
  assert.throws(() => decide({ status: "blocked", blocked_by_id: "b" }, "a", "b", "request"), /not-found/);
  assert.throws(() => decide(null, "a", "b", "bogus"), /bad-op/);
});
