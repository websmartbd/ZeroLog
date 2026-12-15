// ZeroLog application API (Neon PostgreSQL + Better Auth sessions).
// The browser only ever talks to /api/auth/* (Better Auth) and here.
// Every operation re-checks the session and the users row (role/banned)
// server-side; client-supplied status/ownership is never trusted.
import crypto from "node:crypto";
import { query, tx } from "../lib/db.js";
import { getAuth } from "../lib/auth.js";
import { transition, ApiError, fail } from "../lib/connections.js";
import { peerToken, iceServers, turnConfigured } from "../lib/peer.js";

const USERNAME_RE = /^[a-z0-9_]{3,20}$/;
const ID_RE = /^[A-Za-z0-9_-]{1,64}$/;
const PK_RE = /^[A-Za-z0-9+/=_-]{40,200}$/;
const str = (v, max) => typeof v === "string" && v.length <= max;

/* Small per-instance rate limiter for app ops (auth endpoints use Better
   Auth's database-backed limiter). */
const buckets = new Map();
function rate(key, max, windowMs) {
  const now = Date.now();
  let w = buckets.get(key);
  if (!w || now - w.start >= windowMs) { w = { start: now, count: 0 }; buckets.set(key, w); }
  if (++w.count > max) fail(429, "too-many-requests");
  if (buckets.size > 10000) { // evict expired only, never reset everyone
    for (const [k, v] of buckets) if (now - v.start >= windowMs) buckets.delete(k);
  }
}
const ipOf = (req) => {
  const cfSecret = process.env.TRUSTED_PROXY_SECRET;
  if (process.env.NODE_ENV === "production" && req.headers["cf-connecting-ip"]
      && (!cfSecret || req.headers["x-proxy-secret"] === cfSecret))
    return String(req.headers["cf-connecting-ip"]);
  const xff = String(req.headers["x-forwarded-for"] || "").split(",").map((x) => x.trim()).filter(Boolean);
  return xff.length ? xff[xff.length - 1] : String(req.socket?.remoteAddress || "");
};
// Proof that the caller holds the private half of a device key:
// ECDSA P-256 signature over chatly-reg|<pk>|<kind>|<ts>, fresh 5 min.
function verifyDeviceProof(pk, kind, proof) {
  try {
    const ts = +proof?.ts, sig = String(proof?.sig || "");
    if (!ts || Math.abs(Date.now() - ts) > 300000 || sig.length > 200) return false;
    const raw = Buffer.from(pk, "base64");
    if (raw.length !== 65 || raw[0] !== 4) return false;
    const key = crypto.createPublicKey({ format: "jwk", key: {
      kty: "EC", crv: "P-256",
      x: raw.subarray(1, 33).toString("base64url"),
      y: raw.subarray(33, 65).toString("base64url"),
    }});
    return crypto.verify("sha256", Buffer.from(`chatly-reg|${pk}|${kind}|${ts}`),
      { key, dsaEncoding: "ieee-p1363" }, Buffer.from(sig, "base64"));
  } catch { return false; }
}

const headersOf = (req) => {
  const h = new Headers();
  for (const [k, v] of Object.entries(req.headers)) if (v) h.set(k, Array.isArray(v) ? v.join(", ") : v);
  return h;
};

async function sessionUser(req) {
  let s;
  try { s = await getAuth().api.getSession({ headers: headersOf(req) }); }
  catch { fail(503, "unavailable"); } // DB down != logged out
  if (!s?.user) return null;
  const r = await query(
    `SELECT id, name, username, email, role, banned, ban_reason, ban_expires, last_seen_at
     FROM users WHERE id = $1`, [s.user.id]);
  const u = r.rows[0];
  if (!u) return null;
  const banned = u.banned && (!u.ban_expires || +new Date(u.ban_expires) > Date.now());
  return { ...u, banned: Boolean(banned), session: s.session };
}

const pubUser = (u) => u && ({
  id: u.id, name: u.name, username: u.username,
  seen: u.last_seen_at ? +new Date(u.last_seen_at) : 0,
  ...(u.pk !== undefined ? { pk: u.pk || "" } : {}),
});

async function requireUser(req) {
  const me = await sessionUser(req);
  if (!me) fail(401, "unauthorized");
  if (me.banned) fail(403, "banned");
  return me;
}
const requireAdmin = (me) => { if (me.role !== "admin") fail(403, "permission-denied"); };

async function mainKeys(ids) {
  if (!ids.length) return new Map();
  const r = await query(
    `SELECT DISTINCT ON (user_id) user_id, public_key FROM devices
     WHERE user_id = ANY($1) AND kind = 'main' AND revoked_at IS NULL
     ORDER BY user_id, updated_at DESC`, [ids]);
  return new Map(r.rows.map((x) => [x.user_id, x.public_key]));
}

async function areContacts(a, b) {
  const r = await query(
    `SELECT 1 FROM connections WHERE status = 'accepted'
     AND ((user_low_id = $1 AND user_high_id = $2) OR (user_low_id = $2 AND user_high_id = $1))`,
    [a, b]);
  return r.rows.length > 0;
}

const ops = {
  async me(b, req) {
    rate(`me:${ipOf(req)}`, 120, 60000);
    const me = await sessionUser(req);
    if (!me) return { user: null };
    return { user: { ...pubUser(me), email: me.email, role: me.role, banned: me.banned } };
  },

  /* Peer/ICE config from the server: production never falls back to the
     public PeerJS cloud. Missing host => client fails closed. */
  async config(b, req) {
    rate(`cfg:${ipOf(req)}`, 60, 60000);
    // Linked phones have no session, so host/STUN are public; TURN
    // credentials are only issued to a signed-in account.
    const me = await sessionUser(req).catch(() => null);
    // Signalling lives on this same server (path /peerjs), so the default
    // peer config is same-origin: host/port/secure derived from the
    // request. PEER_HOST/PEER_PORT/PEER_PATH/PEER_SECURE only override it
    // (e.g. an external PeerServer). No Host header => fail closed.
    const rawHost = String(req.headers["x-forwarded-host"] || req.headers.host || "").split(",")[0].trim();
    const proto = String(req.headers["x-forwarded-proto"] || "").split(",")[0].trim()
      || (/^(localhost|127\.0\.0\.1|\[::1\])(:|$)/.test(rawHost) ? "http" : "https");
    const m = rawHost.match(/^(\[[^\]]+\]|[^:]+)(?::(\d+))?$/);
    const host = (process.env.PEER_HOST || m?.[1] || "").trim();
    const secure = process.env.PEER_SECURE ? process.env.PEER_SECURE !== "false" : proto === "https";
    return {
      peer: host ? {
        host,
        port: +(process.env.PEER_PORT || m?.[2] || (secure ? 443 : 80)),
        path: process.env.PEER_PATH || "/peerjs",
        secure,
        key: process.env.PEER_KEY || "zerolog",
      } : null,
      iceServers: me && !me.banned ? iceServers(me.id) : iceServers("anon").filter(s=>String(s.urls).startsWith("stun:")),
      turn: turnConfigured(),
    };
  },

  async peerToken(b, req) {
    const me = await requireUser(req);
    rate(`peer:${me.id}`, 30, 3600e3);
    if (!process.env.PEER_SECRET) fail(503, "peer-not-configured");
    return peerToken(me.id, process.env.PEER_SECRET);
  },

  async updateName(b, req) {
    const me = await requireUser(req);
    const name = String(b.name || "").replace(/[\u0000-\u001f\u007f\u202a-\u202e\u2066-\u2069]/g, "").trim();
    if (!name || name.length > 24) fail(400, "bad-name");
    await query("UPDATE users SET name = $2, updated_at = now() WHERE id = $1", [me.id, name]);
    return { user: { ...pubUser(me), name } };
  },

  async heartbeat(b, req) {
    const me = await requireUser(req);
    rate(`beat:${me.id}`, 120, 3600e3);
    const at = b.offline ? new Date(Date.now() - 160_000) : new Date();
    await query("UPDATE users SET last_seen_at = $2 WHERE id = $1", [me.id, at]);
    return {};
  },

  /* Exact-username search, signed-in only, rate-limited. Banned users and
     people who blocked me are invisible. */
  async search(b, req) {
    const me = await requireUser(req);
    rate(`search:${me.id}`, 30, 600e3);
    const name = String(b.username || "").trim().toLowerCase().replace(/^@/, "");
    if (!USERNAME_RE.test(name)) return { user: null };
    const r = await query(
      `SELECT id, name, username, last_seen_at FROM users
       WHERE username = $1 AND id <> $2
         AND NOT (banned AND (ban_expires IS NULL OR ban_expires > now()))`,
      [name, me.id]);
    if (!r.rows.length) return { user: null };
    const u = r.rows[0];
    const rel = await query(
      `SELECT status, blocked_by_id, blocked_by2_id FROM connections
       WHERE (user_low_id = $1 AND user_high_id = $2) OR (user_low_id = $2 AND user_high_id = $1)`,
      [me.id, u.id]);
    const row = rel.rows[0];
    if (row?.status === "blocked" && row.blocked_by_id !== me.id && row.blocked_by2_id !== me.id) return { user: null };
    return { user: pubUser(u), relation: row ? row.status : null };
  },

  /* Contact list in one poll: accepted, pending in/out, blocked-by-me.
     Rows where the other person blocked me, and declined rows, are hidden. */
  async connections(b, req) {
    const me = await requireUser(req);
    rate(`poll:${me.id}`, 60, 60000);
    const r = await query(
      `SELECT c.status, c.requested_by_id, c.blocked_by_id, c.blocked_by2_id, c.updated_at,
              u.id, u.name, u.username, u.last_seen_at
       FROM connections c
       JOIN users u ON u.id = CASE WHEN c.user_low_id = $1 THEN c.user_high_id ELSE c.user_low_id END
       WHERE (c.user_low_id = $1 OR c.user_high_id = $1)
         AND NOT (c.status = 'blocked' AND c.blocked_by_id <> $1 AND COALESCE(c.blocked_by2_id, '') <> $1)
         AND c.status <> 'declined'
       ORDER BY c.updated_at DESC LIMIT 1000`, [me.id]);
    const keys = await mainKeys(r.rows.filter((x) => x.status === "accepted").map((x) => x.id));
    return {
      connections: r.rows.map((x) => ({
        user: { ...pubUser(x), pk: keys.get(x.id) || "" },
        status: x.status,
        direction: x.status === "pending" ? (x.requested_by_id === me.id ? "outgoing" : "incoming") : null,
        blockedByMe: x.status === "blocked" && (x.blocked_by_id === me.id || x.blocked_by2_id === me.id),
      })),
    };
  },

  async connection(b, req) {
    const me = await requireUser(req);
    rate(`conn:${me.id}`, 120, 3600e3);
    const other = String(b.userId || "");
    const op = String(b.action || "");
    if (!ID_RE.test(other)) fail(400, "bad-user");
    if (!["request", "accept", "decline", "cancel", "remove", "block", "unblock"].includes(op)) fail(400, "bad-op");
    const row = await tx((q) => transition(q, me.id, other, op));
    return { status: row?.status || null };
  },

  async profile(b, req) {
    const me = await requireUser(req);
    const id = String(b.userId || "");
    if (!ID_RE.test(id)) fail(400, "bad-user");
    if (id !== me.id && !(await areContacts(me.id, id))) fail(403, "not-contact");
    const r = await query("SELECT id, name, username, last_seen_at FROM users WHERE id = $1", [id]);
    if (!r.rows.length) fail(404, "not-found");
    const keys = await mainKeys([id]);
    return { user: { ...pubUser(r.rows[0]), pk: keys.get(id) || "" } };
  },

  /* Register/refresh a device key. A new main key revokes previous main
     devices; linked devices get a 30-day certificate expiry. */
  async registerDevice(b, req) {
    const me = await requireUser(req);
    rate(`dev:${me.id}`, 60, 3600e3);
    const kind = b.kind === "linked" ? "linked" : "main";
    const pk = String(b.publicKey || "");
    const name = str(b.name, 40) ? b.name : "";
    if (!PK_RE.test(pk)) fail(400, "bad-key");
    if (!verifyDeviceProof(pk, kind, b.proof)) fail(403, "bad-proof");
    const expires = kind === "linked" ? new Date(Date.now() + 30 * 86400e3) : null;
    const device = await tx(async (q) => {
      if (kind === "main") {
        await q(
          `UPDATE devices SET revoked_at = now(), updated_at = now()
           WHERE user_id = $1 AND kind = 'main' AND public_key <> $2 AND revoked_at IS NULL`,
          [me.id, pk]);
      }
      const r = await q(
        `INSERT INTO devices (id, user_id, public_key, kind, name, cert_expires_at, last_seen_at)
         VALUES ($1,$2,$3,$4,$5,$6,now())
         ON CONFLICT (user_id, public_key) WHERE revoked_at IS NULL
         DO UPDATE SET kind = EXCLUDED.kind, name = EXCLUDED.name,
           cert_expires_at = EXCLUDED.cert_expires_at, last_seen_at = now(), updated_at = now()
         RETURNING id, kind, cert_expires_at`,
        [crypto.randomUUID(), me.id, pk, kind, name, expires]);
      // Prune old revoked rows so device history cannot grow forever.
      await q(`DELETE FROM devices WHERE user_id = $1 AND revoked_at IS NOT NULL
               AND id NOT IN (SELECT id FROM devices WHERE user_id = $1
                              ORDER BY created_at DESC LIMIT 50)`, [me.id]);
      return r.rows[0];
    });
    return { device: { id: device.id, kind: device.kind, certExpiresAt: device.cert_expires_at ? +new Date(device.cert_expires_at) : null } };
  },

  async devices(b, req) {
    const me = await requireUser(req);
    const r = await query(
      `SELECT id, public_key, kind, name, cert_expires_at, revoked_at, last_seen_at
       FROM devices WHERE user_id = $1 ORDER BY created_at DESC LIMIT 100`, [me.id]);
    return { devices: r.rows.map((d) => ({
      id: d.id, publicKey: d.public_key, kind: d.kind, name: d.name,
      certExpiresAt: d.cert_expires_at ? +new Date(d.cert_expires_at) : null,
      revoked: Boolean(d.revoked_at),
      lastSeenAt: d.last_seen_at ? +new Date(d.last_seen_at) : null,
    })) };
  },

  async revokeDevice(b, req) {
    const me = await requireUser(req);
    await query(
      `UPDATE devices SET revoked_at = now(), updated_at = now()
       WHERE user_id = $1 AND revoked_at IS NULL AND (id = $2 OR public_key = $3)`,
      [me.id, String(b.deviceId || ""), String(b.publicKey || "")]);
    return {};
  },

  /* Is this device key still valid for that account? Makes unlinking
     actually revoke linked-device call certificates. */
  async verifyDevice(b, req) {
    const me = await requireUser(req);
    rate(`verify:${me.id}`, 300, 3600e3);
    const userId = String(b.userId || ""), pk = String(b.publicKey || "");
    if (!ID_RE.test(userId) || !PK_RE.test(pk)) return { valid: false };
    if (userId !== me.id && !(await areContacts(me.id, userId))) return { valid: false };
    const r = await query(
      `SELECT kind FROM devices WHERE user_id = $1 AND public_key = $2
       AND revoked_at IS NULL AND (cert_expires_at IS NULL OR cert_expires_at > now())`,
      [userId, pk]);
    return { valid: r.rows.length > 0, kind: r.rows[0]?.kind || null };
  },

  async deleteAccount(b, req) {
    const me = await requireUser(req);
    rate(`del:${me.id}`, 5, 3600e3);
    const ok = await getAuth().api.verifyPassword({
      body: { password: String(b.password || "") }, headers: headersOf(req),
    }).catch(() => null);
    if (!ok?.status) fail(401, "wrong-password");
    await query('DELETE FROM neon_auth."user" WHERE id::text = $1', [me.id]);
    await query("DELETE FROM users WHERE id = $1", [me.id]); // cascades
    return {};
  },

  /* ---------------- admin ---------------- */
  async adminList(b, req) {
    const me = await requireUser(req); requireAdmin(me);
    const limit = Math.min(Math.max(+b.limit || 50, 1), 200);
    const offset = Math.max(+b.offset || 0, 0);
    const q = str(b.query, 80) ? b.query.trim().toLowerCase() : "";
    const filter = ["all", "online", "offline", "banned"].includes(b.filter) ? b.filter : "all";
    const where = [], params = [];
    if (q) { params.push(`%${q.replace(/[%_\\]/g, "\\$&")}%`); where.push(`(lower(name) LIKE $${params.length} OR lower(username) LIKE $${params.length} OR lower(id) LIKE $${params.length})`); }
    if (filter === "banned") where.push("banned AND (ban_expires IS NULL OR ban_expires > now())");
    if (filter === "online") where.push("last_seen_at > now() - interval '150 seconds'");
    if (filter === "offline") where.push("(last_seen_at IS NULL OR last_seen_at <= now() - interval '150 seconds')");
    const w = where.length ? `WHERE ${where.join(" AND ")}` : "";
    const total = await query(`SELECT count(*)::int AS n FROM users ${w}`, params);
    const r = await query(
      `SELECT id, name, username, role, banned, ban_reason, ban_expires, last_seen_at, created_at
       FROM users ${w} ORDER BY last_seen_at DESC NULLS LAST, created_at DESC
       LIMIT $${params.length + 1} OFFSET $${params.length + 2}`,
      [...params, limit, offset]);
    const stats = await query(
      `SELECT count(*)::int AS total,
              count(*) FILTER (WHERE last_seen_at > now() - interval '150 seconds')::int AS online,
              count(*) FILTER (WHERE banned AND (ban_expires IS NULL OR ban_expires > now()))::int AS banned
       FROM users`);
    return {
      users: r.rows.map((u) => ({
        ...pubUser(u), role: u.role,
        banned: Boolean(u.banned && (!u.ban_expires || +new Date(u.ban_expires) > Date.now())),
        banReason: u.ban_reason || null,
        banExpires: u.ban_expires ? +new Date(u.ban_expires) : null,
        createdAt: +new Date(u.created_at),
      })),
      total: total.rows[0].n, limit, offset, stats: stats.rows[0],
    };
  },

  async adminBan(b, req) {
    const me = await requireUser(req); requireAdmin(me);
    const ids = (Array.isArray(b.userIds) ? b.userIds : [b.userId]).filter((x) => ID_RE.test(String(x))).slice(0, 200);
    if (!ids.length) fail(400, "bad-user");
    if (ids.includes(me.id)) fail(400, "self");
    const reason = str(b.reason, 200) ? b.reason : null;
    const expires = b.expiresInSec ? new Date(Date.now() + Math.min(+b.expiresInSec, 365 * 86400) * 1000) : null;
    await tx(async (q) => {
      const r = await q(
        `UPDATE users SET banned = true, ban_reason = $2, ban_expires = $3, updated_at = now()
         WHERE id = ANY($1) AND role <> 'admin' RETURNING id`, [ids, reason, expires]);
      // Sessions stay: every op re-checks banned and returns 403,
      // so the client can tell a ban from a transient DB failure.
    });
    return {};
  },

  async adminUnban(b, req) {
    const me = await requireUser(req); requireAdmin(me);
    const ids = (Array.isArray(b.userIds) ? b.userIds : [b.userId]).filter((x) => ID_RE.test(String(x))).slice(0, 200);
    await query(
      "UPDATE users SET banned = false, ban_reason = NULL, ban_expires = NULL, updated_at = now() WHERE id = ANY($1)",
      [ids]);
    return {};
  },

  async adminDelete(b, req) {
    const me = await requireUser(req); requireAdmin(me);
    const ids = (Array.isArray(b.userIds) ? b.userIds : [b.userId]).filter((x) => ID_RE.test(String(x))).slice(0, 200);
    if (ids.includes(me.id)) fail(400, "self");
    const gone = await query("SELECT id FROM users WHERE id = ANY($1) AND role <> 'admin'", [ids]);
    const list = gone.rows.map((x) => x.id);
    await query('DELETE FROM neon_auth."user" WHERE id::text = ANY($1)', [list]);
    await query("DELETE FROM users WHERE id = ANY($1)", [list]); // cascades
    return {};
  },
};

export default async function handler(req, res) {
  res.setHeader("Cache-Control", "no-store");
  try {
    if (req.method !== "POST" || !/^application\/json/.test(req.headers["content-type"] || "")) {
      return res.status(405).json({ error: "method" });
    }
    const origin = req.headers.origin;
    if (origin) {
      const host = req.headers["x-forwarded-host"] || req.headers.host;
      let ok = false;
      try { ok = new URL(origin).host === host; } catch { ok = false; }
      if (!ok) return res.status(403).json({ error: "origin" });
    }
    rate(`ip:${ipOf(req)}`, 600, 60000);
    const b = typeof req.body === "object" && req.body ? req.body : {};
    if (!Object.hasOwn(ops, b.op)) fail(403, "permission-denied");
    res.status(200).json(await ops[b.op](b, req));
  } catch (e) {
    if (!(e instanceof ApiError)) console.error(e);
    res.status(e.status || 500).json({ error: e.code || "server" });
  }
}
