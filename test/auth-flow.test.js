// End-to-end Better Auth flow on in-memory PostgreSQL (PGlite):
// migrations, sign-up (username plugin), sign-in by username, session,
// image forced null, and the users_image_always_null constraint.
import { test, before } from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { PGlite } from "@electric-sql/pglite";
import { betterAuth } from "better-auth";
import { getMigrations } from "better-auth/db/migration";
import { migrationOptions } from "../lib/auth.js";

let db, auth;
const post = (path, body, cookie) => auth.handler(new Request("http://localhost:3000" + path, {
  method: "POST",
  headers: { "content-type": "application/json", origin: "http://localhost:3000", ...(cookie ? { cookie } : {}) },
  body: JSON.stringify(body),
}));

before(async () => {
  process.env.BETTER_AUTH_SECRET = "test-secret-test-secret-test-secret-0123456789";
  process.env.BETTER_AUTH_URL = "http://localhost:3000";
  db = new PGlite();
  const pool = {
    query: (t, p) => db.query(t, p),
    connect: async () => ({ query: (t, p) => db.query(t, p), release() {} }),
    on() {}, end: async () => {},
  };
  const m = await getMigrations(migrationOptions(pool));
  // Exactly six physical tables in total: these four from Better Auth
  // (no rate_limit table; counters reuse verifications) plus
  // connections + devices from db/schema.sql.
  assert.deepEqual(m.toBeCreated.map((t) => t.table).sort(),
    ["accounts", "sessions", "users", "verifications"]);
  await m.runMigrations();
  await db.exec(await readFile(new URL("../db/schema.sql", import.meta.url), "utf8"));
  auth = betterAuth(migrationOptions(pool));
});

test("sign-up with username; image input is discarded and stored null", async () => {
  const r = await post("/api/auth/sign-up/email", {
    name: "Alice", username: "alice", email: "a@x.io",
    password: "password123", image: "data:image/png;base64,EVIL",
  });
  assert.equal(r.status, 200);
  const j = await r.json();
  assert.equal(j.user.username, "alice");
  assert.equal(j.user.image, null);
  const rows = (await db.query("SELECT username, image, role, banned FROM users")).rows;
  assert.equal(rows.length, 1);
  assert.equal(rows[0].image, null);
  // DB constraint: image can never be set, even bypassing the API
  await assert.rejects(() => db.query("UPDATE users SET image='x' WHERE username='alice'"));
});

test("duplicate username and duplicate email are rejected", async () => {
  const r1 = await post("/api/auth/sign-up/email", {
    name: "Alice2", username: "alice", email: "a2@x.io", password: "password123",
  });
  assert.notEqual(r1.status, 200);
  const r2 = await post("/api/auth/sign-up/email", {
    name: "Alice3", username: "alice3", email: "a@x.io", password: "password123",
  });
  assert.notEqual(r2.status, 200);
});

test("sign-in by username, session cookie, wrong password rejected", async () => {
  const bad = await post("/api/auth/sign-in/username", { username: "alice", password: "wrong-password" });
  assert.notEqual(bad.status, 200);
  const r = await post("/api/auth/sign-in/username", { username: "alice", password: "password123" });
  assert.equal(r.status, 200);
  const cookie = (r.headers.getSetCookie?.() || []).map((c) => c.split(";")[0]).join("; ");
  assert.ok(cookie.includes("session"), cookie);
  const s = await auth.handler(new Request("http://localhost:3000/api/auth/get-session", {
    headers: { cookie, origin: "http://localhost:3000" },
  }));
  assert.equal(s.status, 200);
  const j = await s.json();
  assert.equal(j.user.username, "alice");
  // session is a DB row (revocable), not just a cookie
  const sessions = (await db.query("SELECT count(*)::int AS n FROM sessions")).rows[0].n;
  assert.ok(sessions >= 1);
});

test("rate limit counters reuse verifications; no seventh table", async () => {
  const pool = { query: (t, p) => db.query(t, p) };
  const consume = migrationOptions(pool).rateLimit.customStorage.consume;
  const rule = { window: 900, max: 3 };
  assert.equal((await consume("test-ip|/sign-in/username", rule)).allowed, true);
  assert.equal((await consume("test-ip|/sign-in/username", rule)).allowed, true);
  assert.equal((await consume("test-ip|/sign-in/username", rule)).allowed, true);
  const blocked = await consume("test-ip|/sign-in/username", rule);
  assert.equal(blocked.allowed, false);
  assert.ok(blocked.retryAfter > 0 && blocked.retryAfter <= 900);
  const tables = (await db.query(
    "SELECT table_name FROM information_schema.tables WHERE table_schema='public' ORDER BY 1")).rows
    .map((r) => r.table_name);
  assert.deepEqual(tables,
    ["accounts", "connections", "devices", "sessions", "users", "verifications"]);
});
