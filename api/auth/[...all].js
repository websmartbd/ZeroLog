// Better Auth catch-all: /api/auth/sign-in/username, /sign-up/email,
// /request-password-reset, /reset-password, /get-session, /sign-out, ...
// Wrapped so `image` never crosses the API in either direction: profile
// photos live on the device and travel peer-to-peer only.
import { createHash, randomUUID } from "node:crypto";
import { getAuth } from "../../lib/auth.js";
import { query } from "../../lib/db.js";

// Only the auth routes the app actually uses. The admin plugin's
// impersonation/set-role/create-user endpoints stay unreachable.
const ALLOWED = new Set([
  "sign-in/username", "sign-in/email", "sign-up/email", "sign-out",
  "get-session", "request-password-reset", "reset-password",
  "forget-password", "verify-password",
]);
const acctId = (u) => "acct-fail:" + createHash("sha256").update(String(u).toLowerCase()).digest("hex");
async function acctLocked(u) {
  try {
    const r = await query(
      "SELECT value FROM verifications WHERE identifier = $1 AND expires_at > now()", [acctId(u)]);
    return (JSON.parse(r.rows[0]?.value || "{}").count || 0) >= 20;
  } catch { return false; }
}
async function acctFailed(u) {
  try {
    await query(
      `INSERT INTO verifications (id, identifier, value, expires_at, created_at, updated_at)
       VALUES ($1, $2, '{"count":1}', now() + interval '1 hour', now(), now())
       ON CONFLICT (identifier) WHERE identifier LIKE 'acct-fail:%'
       DO UPDATE SET
         value = CASE WHEN verifications.expires_at <= now() THEN '{"count":1}'
                      ELSE jsonb_build_object('count',
                             COALESCE((verifications.value::jsonb ->> 'count')::int, 0) + 1)::text END,
         expires_at = CASE WHEN verifications.expires_at <= now()
                           THEN now() + interval '1 hour' ELSE verifications.expires_at END,
         updated_at = now()`,
      [randomUUID(), acctId(u)]);
  } catch { /* lockout is best-effort */ }
}


function stripImage(v) {
  if (Array.isArray(v)) return v.map(stripImage);
  if (v && typeof v === "object") {
    const out = {};
    for (const [k, x] of Object.entries(v)) if (k !== "image") out[k] = stripImage(x);
    return out;
  }
  return v;
}

export default async function handler(req, res) {
  const authPath = String(req.originalUrl || req.url || "").split("?")[0].replace(/^\/api\/auth\//, "");
  if (!ALLOWED.has(authPath)) {
    res.statusCode = 404;
    res.setHeader("content-type", "application/json");
    return res.end(JSON.stringify({ error: "not-found" }));
  }
  const host = req.headers.host || "";
  const proto = String(req.headers["x-forwarded-proto"] || "").split(",")[0].trim()
    || req.protocol
    || (/^(localhost|127\.0\.0\.1|\[::1\])(:|$)/.test(host) ? "http" : "https");
  const url = `${proto}://${host}${req.originalUrl || req.url}`;
  const headers = new Headers();
  for (const [k, v] of Object.entries(req.headers)) if (v) headers.set(k, Array.isArray(v) ? v.join(", ") : v);

  let body, signInUser = "";
  if (req.method !== "GET" && req.method !== "HEAD") {
    const chunks = [];
    let size = 0;
    for await (const c of req) {
      size += c.length;
      if (size > 65536) { // auth payloads are tiny; stop memory DoS
        res.statusCode = 413;
        res.setHeader("content-type", "application/json");
        return res.end(JSON.stringify({ error: "too-large" }));
      }
      chunks.push(c);
    }
    let text = Buffer.concat(chunks).toString("utf8");
    try {
      const j = JSON.parse(text);
      if (j && typeof j === "object" && "image" in j) { delete j.image; text = JSON.stringify(j); }
      if (authPath.startsWith("sign-in/") && j && typeof j === "object")
        signInUser = String(j.username || j.email || "").slice(0, 80);
    } catch { /* not JSON: pass through untouched */ }
    body = text;
  }

  // Per-account lockout on top of the per-IP limit: 20 failed sign-ins
  // in an hour locks the account name, whatever IP they came from.
  if (signInUser && await acctLocked(signInUser)) {
    res.statusCode = 429;
    res.setHeader("content-type", "application/json");
    return res.end(JSON.stringify({ error: "too-many-requests" }));
  }
  const response = await getAuth().handler(new Request(url, { method: req.method, headers, body }));
  if (signInUser && response.status === 401) acctFailed(signInUser);
  res.statusCode = response.status;
  response.headers.forEach((v, k) => { if (k !== "set-cookie") res.setHeader(k, v); });
  const cookies = response.headers.getSetCookie?.() || [];
  if (cookies.length) res.setHeader("set-cookie", cookies);

  const text = await response.text();
  if ((response.headers.get("content-type") || "").includes("application/json") && text) {
    try {
      const clean = JSON.stringify(stripImage(JSON.parse(text)));
      res.setHeader("content-length", Buffer.byteLength(clean));
      return res.end(clean);
    } catch { /* fall through */ }
  }
  res.end(text);
}
