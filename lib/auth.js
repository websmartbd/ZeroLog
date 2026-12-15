// Neon Auth (Neon's managed Better Auth) client. Accounts, passwords and
// sessions live in Neon Auth (schema neon_auth). This server forwards the
// browser's auth cookies to it; username, role and ban state stay in
// public.users, keyed by the Neon Auth user id.
import "./env.js";
import { createHash } from "node:crypto";

const base = () => {
  const u = String(process.env.NEON_AUTH_URL || "").trim().replace(/\/+$/, "");
  if (!u) throw new Error("NEON_AUTH_URL is not set");
  return u;
};
const appOrigin = () => new URL(process.env.APP_URL || "http://localhost:3000").origin;
const OURS = /(neonauth|neon-auth|better-auth)\./;

export const authCookies = (header) =>
  String(header || "").split(";").map((s) => s.trim()).filter((s) => OURS.test(s.split("=")[0])).join("; ");

/** Make an upstream cookie belong to our own origin. */
export const localCookie = (c) =>
  c.split(";").map((s) => s.trim())
    .filter((s) => !/^(domain=|samesite=|partitioned$)/i.test(s))
    .concat("SameSite=Lax").join("; ");

export async function upstream(path, { method = "POST", cookie = "", body } = {}) {
  const headers = { origin: appOrigin() };
  if (cookie) headers.cookie = cookie;
  if (body !== undefined) headers["content-type"] = "application/json";
  const r = await fetch(`${base()}/${path}`, {
    method, headers, redirect: "manual",
    body: body === undefined ? undefined : JSON.stringify(body),
    signal: AbortSignal.timeout(15000),
  });
  const data = await r.json().catch(() => null);
  return { status: r.status, ok: r.ok, data, cookies: r.headers.getSetCookie?.() || [] };
}

// The app polls every few seconds; cache sessions briefly so each poll is not
// a call to Neon Auth. Bans are checked in our own table on every request.
const cache = new Map();
const TTL = 30_000;
const keyOf = (cookie) => createHash("sha256").update(cookie).digest("hex");
export const forgetSession = (header) => cache.delete(keyOf(authCookies(header)));

export async function getSession({ headers }) {
  const cookie = authCookies(headers.get("cookie"));
  if (!cookie) return null;
  const key = keyOf(cookie), hit = cache.get(key);
  if (hit && Date.now() - hit.at < TTL) return hit.value;
  const r = await upstream("get-session", { method: "GET", cookie });
  // an outage or a rate limit is not the same as being signed out
  if (r.status === 429 || r.status >= 500) throw new Error("auth unavailable " + r.status);
  const value = r.ok && r.data?.user ? r.data : null;
  if (cache.size > 5000) cache.clear();
  if (value) cache.set(key, { value, at: Date.now() });
  return value;
}

async function verifyPassword({ body, headers }) {
  const s = await getSession({ headers });
  if (!s) return null;
  const r = await upstream("sign-in/email", { body: { email: s.user.email, password: body.password } });
  if (!r.ok) return null;
  const extra = r.cookies.map((c) => c.split(";")[0]).join("; ");
  await upstream("sign-out", { cookie: extra, body: {} }).catch(() => {});
  return { status: true };
}

export const getAuth = () => ({ api: { getSession, verifyPassword } });
