// /api/auth/*: the few routes the app uses, translated to Neon Auth.
import { query } from "../../lib/db.js";
import { upstream, authCookies, localCookie, forgetSession } from "../../lib/auth.js";

const USERNAME_RE = /^[a-z0-9_]{3,20}$/;

const buckets = new Map();
function limited(key, max, windowMs, count = true) {
  const now = Date.now();
  let w = buckets.get(key);
  if (!w || now - w.start >= windowMs) {
    if (buckets.size > 10000) for (const [k, v] of buckets) if (now - v.start >= v.windowMs) buckets.delete(k);
    buckets.set(key, (w = { start: now, n: 0, windowMs }));
  }
  if (count) w.n++;
  return count ? w.n > max : w.n >= max;
}
const ipOf = (req) => {
  const secret = process.env.TRUSTED_PROXY_SECRET;
  if (process.env.NODE_ENV === "production" && req.headers["cf-connecting-ip"]
      && (!secret || req.headers["x-proxy-secret"] === secret)) return String(req.headers["cf-connecting-ip"]);
  const xff = String(req.headers["x-forwarded-for"] || "").split(",").map((s) => s.trim()).filter(Boolean);
  return xff.length ? xff[xff.length - 1] : String(req.socket?.remoteAddress || "");
};

function send(res, status, body, cookies) {
  res.statusCode = status;
  res.setHeader("content-type", "application/json");
  res.setHeader("cache-control", "no-store");
  if (cookies?.length) res.setHeader("set-cookie", cookies.map(localCookie));
  res.end(JSON.stringify(body));
}
// pass an upstream answer on, without the session token or any image
function relay(res, r) {
  const d = r.data || {};
  send(res, r.status, r.ok ? { ok: true } : { code: d.code || "auth/error", message: d.message || "error" }, r.cookies);
}

const NOT_IN_AUTH = 'NOT EXISTS (SELECT 1 FROM neon_auth."user" n WHERE n.id::text = users.id)';

async function signUp(req, res, b) {
  const name = String(b.name || "").trim().slice(0, 24);
  const username = String(b.username || "").trim().toLowerCase();
  const email = String(b.email || "").trim().toLowerCase();
  const password = String(b.password || "");
  if (!name || !USERNAME_RE.test(username)) return send(res, 400, { code: "INVALID_USERNAME" });
  if (email.length > 254 || !/^\S+@\S+\.\S+$/.test(email)) return send(res, 400, { code: "INVALID_EMAIL" });
  if (password.length < 8 || password.length > 128) return send(res, 400, { code: "PASSWORD_TOO_SHORT" });
  // drop profiles left over from accounts that no longer exist in Neon Auth
  await query(`DELETE FROM users WHERE (username = $1 OR lower(email) = $2) AND ${NOT_IN_AUTH}`, [username, email]);
  const taken = await query("SELECT 1 FROM users WHERE username = $1", [username]);
  if (taken.rows.length) return send(res, 422, { code: "USERNAME_IS_ALREADY_TAKEN" });

  const r = await upstream("sign-up/email", { body: { name, email, password } });
  if (!r.ok || !r.data?.user?.id) return relay(res, r);
  const id = String(r.data.user.id);
  try {
    let role = "user";
    const wanted = String(process.env.ADMIN_USERNAME || "").trim().toLowerCase();
    if (wanted && username === wanted) {
      const a = await query(`SELECT 1 FROM users WHERE role = 'admin' AND NOT (${NOT_IN_AUTH}) LIMIT 1`);
      if (!a.rows.length) role = "admin";
    }
    await query(
      `INSERT INTO users (id, name, email, email_verified, username, role, banned, created_at, updated_at)
       VALUES ($1,$2,$3,false,$4,$5,false,now(),now())`, [id, name, email, username, role]);
  } catch (e) {
    await query('DELETE FROM neon_auth."user" WHERE id::text = $1', [id]).catch(() => {});
    if (e.code === "23505") return send(res, 422, { code: "USERNAME_IS_ALREADY_TAKEN" });
    throw e;
  }
  return relay(res, r);
}

async function signIn(req, res, b) {
  const username = String(b.username || "").trim().toLowerCase().slice(0, 80);
  const failKey = "acct:" + username;
  if (limited(failKey, 20, 3600e3, false)) return send(res, 429, { code: "too-many-requests" });
  const u = await query("SELECT email FROM users WHERE username = $1", [username]);
  const r = u.rows.length
    ? await upstream("sign-in/email", { body: { email: u.rows[0].email, password: String(b.password || "") } })
    : { ok: false, status: 401, data: null, cookies: [] };
  if (!r.ok && (r.status === 401 || r.status === 400)) {
    limited(failKey, 20, 3600e3);
    return send(res, 401, { code: "INVALID_USERNAME_OR_PASSWORD" });
  }
  return relay(res, r);
}

const LIMITS = {
  "sign-in/username": [10, 900e3], "sign-up/email": [10, 3600e3],
  "request-password-reset": [5, 3600e3], "reset-password": [10, 3600e3], "sign-out": [60, 3600e3],
};

export default async function handler(req, res) {
  try {
    const path = String(req.originalUrl || req.url || "").split("?")[0].replace(/^\/api\/auth\//, "");
    if (req.method !== "POST" || !Object.hasOwn(LIMITS, path)) return send(res, 404, { error: "not-found" });
    // cookies are involved: only accept requests from our own pages
    const origin = req.headers.origin;
    if (origin) {
      let same = false;
      try { same = new URL(origin).host === (req.headers["x-forwarded-host"] || req.headers.host); } catch { /* bad origin */ }
      if (!same) return send(res, 403, { code: "origin" });
    }
    if (!/^application\/json/.test(req.headers["content-type"] || "")) return send(res, 415, { code: "content-type" });
    if (limited(`${ipOf(req)}|${path}`, ...LIMITS[path])) return send(res, 429, { code: "too-many-requests" });

    let text = "", size = 0;
    for await (const c of req) {
      size += c.length;
      if (size > 65536) return send(res, 413, { error: "too-large" });
      text += c;
    }
    let b;
    try { b = JSON.parse(text || "{}") || {}; } catch { return send(res, 400, { code: "bad-json" }); }
    const cookie = authCookies(req.headers.cookie);

    if (path === "sign-up/email") return await signUp(req, res, b);
    if (path === "sign-in/username") return await signIn(req, res, b);
    if (path === "sign-out") {
      const r = await upstream("sign-out", { cookie, body: {} });
      forgetSession(req.headers.cookie);
      return relay(res, r);
    }
    if (path === "request-password-reset") {
      const appUrl = new URL(process.env.APP_URL || "http://localhost:3000").origin;
      return relay(res, await upstream(path, { body: { email: String(b.email || ""), redirectTo: appUrl + "/reset" } }));
    }
    return relay(res, await upstream(path, { body: { newPassword: String(b.newPassword || ""), token: String(b.token || "") } }));
  } catch (e) {
    console.error(e);
    if (!res.headersSent) send(res, 503, { code: "unavailable" });
  }
}
