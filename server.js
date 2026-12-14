// ZeroLog single server: ONE Node process, ONE port.
// Serves the static site, /api/app, /api/auth/* (Better Auth) and the
// PeerJS signalling server (mounted at /peerjs) on the same HTTP server.
// Deploy as a single Web Service on Render — no separate PeerServer
// deploy, and no Vercel (serverless cannot hold WebSockets). Render's
// proxy terminates HTTPS/WSS and forwards HTTP/WebSocket upgrades to
// this process on $PORT; see render.yaml and RENDER-DEPLOY.md.
// Messages, calls and files never pass through here; signalling only
// introduces two devices, then WebRTC carries everything device-to-device.
import "./lib/env.js";
import http from "node:http";
import path from "node:path";
import { fileURLToPath } from "node:url";
import express from "express";
import compression from "compression";
import { WebSocketServer } from "ws";
import { ExpressPeerServer } from "peer";
import appHandler from "./api/app.js";
import authHandler from "./api/auth/[...all].js";
import { verifyPeerToken } from "./lib/peer.js";
import { query } from "./lib/db.js";

const root = path.dirname(fileURLToPath(import.meta.url));
const PORT = +process.env.PORT || 3000;
const PROD = process.env.NODE_ENV === "production";
const PEER_KEY = process.env.PEER_KEY || "zerolog";
const PEER_PATH = process.env.PEER_PATH || "/peerjs";
const PEER_SECRET = process.env.PEER_SECRET || "";
const MAX_PEERS = +process.env.MAX_PEERS || 5000;
const MAX_PER_IP = +process.env.MAX_PER_IP || 25;
const CONNECTS_PER_MIN = +process.env.CONNECTS_PER_MIN || 40;

// Fail closed in production: without these, anyone could claim another
// user's peer id, sessions could not be signed, or there is no database.
if (PROD) {
  const missing = [];
  if (!process.env.DATABASE_URL) missing.push("DATABASE_URL");
  if (!process.env.BETTER_AUTH_SECRET || process.env.BETTER_AUTH_SECRET.length < 32) missing.push("BETTER_AUTH_SECRET (32+ chars)");
  if (!process.env.BETTER_AUTH_URL) missing.push("BETTER_AUTH_URL");
  else { try { new URL(process.env.BETTER_AUTH_URL); } catch { missing.push("BETTER_AUTH_URL (valid URL)"); } }
  if (!PEER_SECRET || PEER_SECRET.length < 24) missing.push("PEER_SECRET (24+ chars)");
  if (missing.length) {
    console.error(`Refusing to start in production: set ${missing.join(", ")}`);
    process.exit(1);
  }
} else if (!PEER_SECRET || PEER_SECRET.length < 24) {
  console.warn("WARNING: PEER_SECRET missing/short — peer tokens will not verify. Set it in .env (openssl rand -base64 32).");
}

/* ---------- peer origin allowlist ----------
   Derived from BETTER_AUTH_URL + TRUSTED_ORIGINS (same values Better Auth
   trusts). Same-host origins are always allowed (the signalling socket is
   same-origin by design); localhost origins are allowed outside production
   so local test works on any port. */
const ALLOWED_ORIGINS = new Set();
for (const v of [process.env.BETTER_AUTH_URL, ...(process.env.TRUSTED_ORIGINS || "").split(",")]) {
  const s = String(v || "").trim().replace(/\/$/, "");
  if (s) { try { ALLOWED_ORIGINS.add(new URL(s).origin); } catch { /* ignore malformed */ } }
}
function originOk(origin, host) {
  if (!origin) return false;
  let u;
  try { u = new URL(origin); } catch { return false; }
  if (ALLOWED_ORIGINS.has(u.origin)) return true;
  if (host && u.host === host) return true;
  if (!PROD && ["localhost", "127.0.0.1", "[::1]"].includes(u.hostname)) return true;
  return false;
}

// ids of linked devices are random one-time strings ("L" + base36);
// everything else is a user id and needs a signed token
const LINK_ID = /^L[0-9a-z]{10,26}$/;
const ipOf = (req) => {
  // On Render the request arrives via Cloudflare: cf-connecting-ip is
  // set by the edge (client-supplied values are overwritten), while
  // x-forwarded-for ends with the Cloudflare edge address, which many
  // users share. Only trust the header in production.
  const cfSecret = process.env.TRUSTED_PROXY_SECRET;
  if (PROD && req.headers["cf-connecting-ip"] && (!cfSecret || req.headers["x-proxy-secret"] === cfSecret))
    return String(req.headers["cf-connecting-ip"]);
  const xff = String(req.headers["x-forwarded-for"] || "").split(",").map((s) => s.trim()).filter(Boolean);
  return xff.length ? xff[xff.length - 1] : String(req.socket.remoteAddress || "");
};
const perIp = new Map(), recent = new Map();
const tooMany = (ip) => {
  const now = Date.now();
  let w = recent.get(ip);
  if (!w || now - w.start >= 6e4) { w = { start: now, count: 0 }; recent.set(ip, w); }
  w.count++;
  return w.count > CONNECTS_PER_MIN || (perIp.get(ip) || 0) >= MAX_PER_IP;
};
setInterval(() => { const now = Date.now(); for (const [k, w] of recent) if (now - w.start >= 6e4) recent.delete(k); }, 6e4).unref();

const linkedPerIp = new Map();
const bannedCache = new Map(); // id -> {ok, at}
async function accountOk(id) {
  const hit = bannedCache.get(id);
  if (hit && Date.now() - hit.at < 60000) return hit.ok;
  let ok = false;
  try {
    const r = await query(
      "SELECT banned, ban_expires FROM users WHERE id = $1", [id]);
    const u = r.rows[0];
    ok = Boolean(u) && !(u.banned && (!u.ban_expires || +new Date(u.ban_expires) > Date.now()));
  } catch { return true; } // DB down: valid token still signals, messaging must not stop
  if (bannedCache.size > 5000) bannedCache.clear();
  bannedCache.set(id, { ok, at: Date.now() });
  return ok;
}
function verifyClient(info, done) {
  const { req } = info;
  const origin = String(req.headers.origin || "").replace(/\/$/, "");
  if (!originOk(origin, req.headers["x-forwarded-host"] || req.headers.host)) return done(false, 403, "origin");
  const q = new URL(req.url || "", "http://x").searchParams;
  const id = q.get("id") || "";
  if (!/^[A-Za-z0-9_-]{1,64}$/.test(id)) return done(false, 400, "id");
  const ip = ipOf(req);
  if (tooMany(ip)) return done(false, 429, "rate");
  // Account ids need the short-lived signed token, and the account must
  // still exist and not be banned (ban/delete kills signalling at once,
  // not when the token expires). Linked-device ids (random, unguessable)
  // prove themselves with their device key over the data channel.
  if (LINK_ID.test(id)) {
    if ((linkedPerIp.get(ip) || 0) >= 5) return done(false, 429, "rate");
    linkedPerIp.set(ip, (linkedPerIp.get(ip) || 0) + 1);
    req.once("close", () => {
      const n = (linkedPerIp.get(ip) || 1) - 1;
      n ? linkedPerIp.set(ip, n) : linkedPerIp.delete(ip);
    });
    return done(true);
  }
  if (!verifyPeerToken(id, q.get("token") || "", PEER_SECRET)) return done(false, 401, "token");
  accountOk(id).then((ok) => done(ok, ok ? undefined : 403, ok ? undefined : "banned"));
}

/* ---------- express app ---------- */
const app = express();
app.set("trust proxy", 1); // one proxy hop (Render/Railway/Fly)
app.disable("x-powered-by");

// Security headers (formerly vercel.json).
app.use((req, res, next) => {
  res.set({
    "Content-Security-Policy": "default-src 'self'; script-src 'self' 'sha256-1mzVyK0cBWBbnPHcpzBay30eVtCZtRNfQH8xUgupbMo=' 'sha256-CQVnOJ2lgXe7ejD3ATOW09rhX4737LY3Gaf/KDk88sc=' 'sha256-EJ6U/Dfc3Wj3ELw195Eggi5229QxwxDHJ1+DlyR4jbA=' 'sha256-W8EKtwDx7vXchOg4suYyNSj9Gs7PTkm4KLDvfhVUVpM=' 'sha256-kltq6xJKHw8w+BJuuTO8gRUv1dqS2g9xZG34lLVZviM=' 'sha256-oUkegRKhlwpJCGVVgLoxPCL6l+M6P+BrEFuVuz/TP34=' 'sha256-wo3CTf3fWR09ZxpD0v6PgW0bDXqk7TkPdp20Zkx1wDE='; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; media-src 'self' blob: data:; font-src 'self'; connect-src 'self' ws: wss:; worker-src 'self'; manifest-src 'self'; base-uri 'self'; form-action 'self'; frame-ancestors 'none'; object-src 'none'",
    "X-Content-Type-Options": "nosniff",
    "Referrer-Policy": "no-referrer",
    "Permissions-Policy": "camera=(self), microphone=(self), geolocation=(), payment=()",
    "Cross-Origin-Opener-Policy": "same-origin",
    "X-Frame-Options": "DENY",
    ...(PROD ? { "Strict-Transport-Security": "max-age=31536000; includeSubDomains" } : {}),
  });
  next();
});

// gzip/brotli for pages, bundles and API JSON (WebSocket upgrades bypass
// Express middleware, so signalling is unaffected).
app.use(compression({ threshold: 1024 }));

let peers = 0;
app.get("/health", (req, res) => res.set("Cache-Control", "no-store").json({ ok: true, peers, up: Math.round(process.uptime()) }));

// Better Auth first, BEFORE any body parser: its handler reads the raw
// request stream itself (and strips `image` in both directions).
app.all("/api/auth/*", (req, res) => {
  authHandler(req, res).catch((e) => { console.error(e); if (!res.headersSent) res.status(500).json({ error: "server" }); });
});

// Application API: expects a parsed JSON body.
app.post("/api/app", express.json({ limit: "1mb" }), (req, res) => {
  appHandler(req, res).catch((e) => { console.error(e); if (!res.headersSent) res.status(500).json({ error: "server" }); });
});
app.all("/api/*", (req, res) => res.status(404).json({ error: "not-found" }));

/* Static site — whitelist only, so server code, .env, lib/, api/, db/,
   test/ and scripts/ are never reachable over HTTP. */
const PAGES = { "/": "index.html", "/admin": "admin.html", "/privacy": "privacy.html", "/reset": "reset.html", "/error": "error.html", "/diag": "diag.html" };
for (const [route, file] of Object.entries(PAGES)) {
  app.get(route, (req, res) => res.set("Cache-Control", "no-cache").sendFile(path.join(root, file)));
}
app.get("/sw.js", (req, res) => res.set({ "Cache-Control": "no-cache, no-store, must-revalidate", "Service-Worker-Allowed": "/" }).sendFile(path.join(root, "sw.js")));
app.use("/assets", express.static(path.join(root, "assets"), {
  index: false, dotfiles: "deny", fallthrough: true,
  setHeaders(res, filePath) {
    // Content-hashed bundles, fonts and vendor files never change in
    // place: cache forever. Icons/manifest change rarely: one day.
    if (/[/\\]dist[/\\]/.test(filePath)) res.set("Cache-Control", "public, max-age=31536000, immutable");
    else if (/[/\\](fonts|vendor)[/\\]/.test(filePath)) res.set("Cache-Control", "public, max-age=604800");
    else if (/[/\\](icon[^/\\]*|manifest\.webmanifest)$/.test(filePath)) res.set("Cache-Control", "public, max-age=86400");
    else res.set("Cache-Control", "public, max-age=0, must-revalidate");
  },
}));

/* ---------- PeerJS signalling on the same server ---------- */
const server = http.createServer(app);
const peerServer = ExpressPeerServer(server, {
  path: PEER_PATH,
  key: PEER_KEY,
  concurrent_limit: MAX_PEERS,
  allow_discovery: false, // nobody can list the connected ids
  proxied: true,          // behind the platform proxy in production
  alive_timeout: 60000,
  corsOptions: { origin: (origin, cb) => cb(null, !origin || originOk(String(origin).replace(/\/$/, ""), null) || !PROD) },
  createWebSocketServer: (o) => {
    const wss = new WebSocketServer({ ...o, maxPayload: 16 * 1024, verifyClient });
    // Signalling flood guard: a legit client sends a handful of
    // offer/answer/candidate messages; cap sustained volume per socket
    // so one client cannot fill memory with queued offline messages.
    wss.on("connection", (ws) => {
      let start = Date.now(), count = 0;
      ws.on("message", () => {
        const now = Date.now();
        if (now - start >= 10000) { start = now; count = 0; }
        if (++count > 100) { try { ws.close(1008, "rate"); } catch { /* already gone */ } }
      });
    });
    return wss;
  },
});
peerServer.on("connection", () => { peers++; });
peerServer.on("disconnect", () => { peers = Math.max(0, peers - 1); });
app.use(peerServer);

// Unknown page routes get the error page; unknown files/assets 404.
app.use((req, res) => {
  if (req.method === "GET" && !path.extname(req.path)) {
    return res.status(404).set("Cache-Control", "no-cache").sendFile(path.join(root, "error.html"));
  }
  res.status(404).type("text").send("Not found");
});

// Count open signalling sockets per IP so one address cannot hog the server.
server.on("upgrade", (req, socket) => {
  if (!String(req.url || "").startsWith(PEER_PATH)) return;
  const ip = ipOf(req);
  perIp.set(ip, (perIp.get(ip) || 0) + 1);
  socket.once("close", () => { const n = (perIp.get(ip) || 1) - 1; n ? perIp.set(ip, n) : perIp.delete(ip); });
});

// One-time schema upgrade at startup (outside any transaction), so
// connection operations never run DDL under a table lock.
if (process.env.DATABASE_URL) {
  query("ALTER TABLE connections ADD COLUMN IF NOT EXISTS blocked_by2_id text")
    .then(() => query("ALTER TABLE connections ADD COLUMN IF NOT EXISTS prev_status text"))
    .then(() => query("CREATE UNIQUE INDEX IF NOT EXISTS verifications_acct_fail_identifier_unique ON verifications (identifier) WHERE identifier LIKE 'acct-fail:%'"))
    .catch((e) => console.warn("schema ensure:", e.message));
}

// Bind all interfaces explicitly: Render's proxy is not on loopback.
server.listen(PORT, "0.0.0.0", () => console.log(`ZeroLog listening on 0.0.0.0:${PORT} (site + API + PeerJS ${PEER_PATH}, one process)`));

// Platform sends SIGTERM on deploy: stop taking new connections and exit
// quickly; open sockets close and the apps reconnect to the new instance.
process.on("SIGTERM", () => { console.log("SIGTERM"); server.close(); setTimeout(() => process.exit(0), 1000).unref(); });
