// Our auth routes against a stand-in for Neon Auth (real Better Auth with an
// in-memory store) and an in-memory PostgreSQL (PGlite).
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import { readFile } from "node:fs/promises";
import { PGlite } from "@electric-sql/pglite";
import { betterAuth } from "better-auth";
import { memoryAdapter } from "better-auth/adapters/memory";
import { toNodeHandler } from "better-auth/node";
import pg from "pg";

let db, upstreamServer, appServer, app, getSession;
before(async () => {
  db = new PGlite();
  await db.exec('CREATE SCHEMA neon_auth; CREATE TABLE neon_auth."user" (id text PRIMARY KEY)');
  await db.exec(await readFile(new URL("../db/schema.sql", import.meta.url), "utf8"));
  process.env.DATABASE_URL = "postgresql://u:p@localhost:5432/db";
  pg.Pool.prototype.query = (t, p) => db.query(t, p);

  upstreamServer = http.createServer();
  await new Promise((r) => upstreamServer.listen(0, r));
  const authUrl = `http://localhost:${upstreamServer.address().port}`;
  appServer = http.createServer();
  await new Promise((r) => appServer.listen(0, r));
  app = `http://localhost:${appServer.address().port}`;
  const auth = betterAuth({
    database: memoryAdapter({ user: [], session: [], account: [], verification: [] }),
    secret: "test-secret-test-secret-test-secret-0123456789",
    baseURL: authUrl, trustedOrigins: [app], emailAndPassword: { enabled: true },
    rateLimit: { enabled: false },
    databaseHooks: { user: { create: { after: async (u) => { await db.query('INSERT INTO neon_auth."user" VALUES ($1)', [u.id]); } } } },
  });
  upstreamServer.on("request", toNodeHandler(auth));
  process.env.NEON_AUTH_URL = authUrl + "/api/auth";
  process.env.APP_URL = app;
  process.env.ADMIN_USERNAME = "alice";
  const { default: handler } = await import("../api/auth/[...all].js");
  ({ getSession } = await import("../lib/auth.js"));
  appServer.on("request", handler);
});
after(() => { upstreamServer.close(); appServer.close(); upstreamServer.closeAllConnections(); appServer.closeAllConnections(); });

const post = (path, body, headers = {}) => fetch(`${app}/api/auth/${path}`, {
  method: "POST", headers: { "content-type": "application/json", origin: app, ...headers }, body: JSON.stringify(body),
});
const cookieOf = (r) => r.headers.getSetCookie().map((c) => c.split(";")[0]).join("; ");

test("sign-up creates a profile and a first-party session cookie", async () => {
  const r = await post("sign-up/email", { name: "Alice", username: "alice", email: "a@x.io", password: "password123" });
  assert.equal(r.status, 200);
  assert.ok(!r.headers.getSetCookie().some((c) => /domain=/i.test(c)));
  assert.deepEqual(await r.json(), { ok: true });
  const row = (await db.query("SELECT username, role FROM users")).rows[0];
  assert.deepEqual(row, { username: "alice", role: "admin" });
  const s = await getSession({ headers: new Headers({ cookie: cookieOf(r) }) });
  assert.equal(s.user.email, "a@x.io");
});

test("duplicate username and email are rejected", async () => {
  const u = await post("sign-up/email", { name: "B", username: "alice", email: "b@x.io", password: "password123" });
  assert.equal(u.status, 422);
  const e = await post("sign-up/email", { name: "B", username: "bob", email: "a@x.io", password: "password123" });
  assert.notEqual(e.status, 200);
  assert.equal((await db.query("SELECT count(*)::int AS n FROM users")).rows[0].n, 1);
});

test("username sign-in, wrong password, sign-out", async () => {
  assert.equal((await post("sign-in/username", { username: "alice", password: "nope-nope" })).status, 401);
  assert.equal((await post("sign-in/username", { username: "nobody", password: "password123" })).status, 401);
  const r = await post("sign-in/username", { username: "alice", password: "password123" });
  assert.equal(r.status, 200);
  const cookie = cookieOf(r), headers = new Headers({ cookie });
  assert.ok(await getSession({ headers }));
  assert.equal((await post("sign-out", {}, { cookie })).status, 200);
  assert.equal(await getSession({ headers }), null);
});

test("other origins and other auth routes are refused", async () => {
  assert.equal((await post("sign-in/username", {}, { origin: "https://evil.example" })).status, 403);
  assert.equal((await post("admin/set-role", {})).status, 404);
});
