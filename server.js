// ZeroLog single server: ONE Node process, ONE port.
// Serves the static site, /api/app and /api/auth/* (Neon Auth).
// Deploy as a single Web Service on Render; see render.yaml and README.md.
// Messages, calls and files never pass through here: devices find each other
// through the public PeerJS cloud, then WebRTC carries everything directly.
import "./lib/env.js";
import http from "node:http";
import { readFileSync, statSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import express from "express";
import compression from "compression";
import appHandler from "./api/app.js";
import authHandler from "./api/auth/[...all].js";
import { query } from "./lib/db.js";

const root = path.dirname(fileURLToPath(import.meta.url));
const PORT = +process.env.PORT || 3000;
const PROD = process.env.NODE_ENV === "production";

// Fail closed in production: without these there is no database or auth.
if (PROD) {
  const missing = [];
  if (!process.env.DATABASE_URL) missing.push("DATABASE_URL");
  if (!process.env.NEON_AUTH_URL) missing.push("NEON_AUTH_URL");
  if (!process.env.APP_URL) missing.push("APP_URL");
  else { try { new URL(process.env.APP_URL); } catch { missing.push("APP_URL (valid URL)"); } }
  if (missing.length) {
    console.error(`Refusing to start in production: set ${missing.join(", ")}`);
    process.exit(1);
  }
}

/* ---------- express app ---------- */
const app = express();
app.set("trust proxy", 1); // one proxy hop (Render/Railway/Fly)
app.disable("x-powered-by");

// Security headers (formerly vercel.json).
app.use((req, res, next) => {
  res.set({
    "Content-Security-Policy": "default-src 'self'; script-src 'self' 'sha256-1mzVyK0cBWBbnPHcpzBay30eVtCZtRNfQH8xUgupbMo=' 'sha256-CQVnOJ2lgXe7ejD3ATOW09rhX4737LY3Gaf/KDk88sc=' 'sha256-EJ6U/Dfc3Wj3ELw195Eggi5229QxwxDHJ1+DlyR4jbA=' 'sha256-W8EKtwDx7vXchOg4suYyNSj9Gs7PTkm4KLDvfhVUVpM=' 'sha256-kltq6xJKHw8w+BJuuTO8gRUv1dqS2g9xZG34lLVZviM=' 'sha256-oUkegRKhlwpJCGVVgLoxPCL6l+M6P+BrEFuVuz/TP34=' 'sha256-wo3CTf3fWR09ZxpD0v6PgW0bDXqk7TkPdp20Zkx1wDE='; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; media-src 'self' blob: data:; font-src 'self'; connect-src 'self' wss://0.peerjs.com https://0.peerjs.com; worker-src 'self'; manifest-src 'self'; base-uri 'self'; form-action 'self'; frame-ancestors 'none'; object-src 'none'",
    "X-Content-Type-Options": "nosniff",
    "Referrer-Policy": "no-referrer",
    "Permissions-Policy": "camera=(self), microphone=(self), geolocation=(), payment=()",
    "Cross-Origin-Opener-Policy": "same-origin",
    "X-Frame-Options": "DENY",
    ...(PROD ? { "Strict-Transport-Security": "max-age=31536000; includeSubDomains" } : {}),
  });
  next();
});

// gzip/brotli for pages, bundles and API JSON.
app.use(compression({ threshold: 1024 }));

app.get("/health", (req, res) => res.set("Cache-Control", "no-store").json({ ok: true, up: Math.round(process.uptime()) }));

// Auth routes first, BEFORE any body parser: its handler reads the raw
// request stream itself.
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
const PAGES = { "/app": "index.html", "/admin": "admin.html", "/reset": "reset.html", "/error": "error.html" };
// The chat app lives at /app; "/" is the public landing page. Keep the app out of search results.
app.use((req, res, next) => {
  if (/^\/(app|admin|reset|error|api)(\/|$)/.test(req.path)) res.set("X-Robots-Tag", "noindex, nofollow");
  next();
});
app.use((req, res, next) => (req.path === "/app/" ? res.redirect(301, "/app") : next())); // keeps relative asset URLs working

// Public pages with the site address filled in (canonical and share tags), read once at startup.
const SITE = new URL(process.env.APP_URL || "http://localhost:3000").origin;
const gsc = process.env.GOOGLE_SITE_VERIFICATION
  ? `<meta name="google-site-verification" content="${String(process.env.GOOGLE_SITE_VERIFICATION).replace(/[^\w-]/g, "")}">` : "";
const publicPage = (file) => readFileSync(path.join(root, file), "utf8").replaceAll("__SITE__", SITE).replace("<!--GSC-->", gsc);
const PUBLIC = { "/": publicPage("landing.html"), "/privacy": publicPage("privacy.html"), "/terms": publicPage("terms.html") };
const modified = Object.fromEntries(["landing.html", "privacy.html", "terms.html"].map((f) => [f, statSync(path.join(root, f)).mtime.toISOString().slice(0, 10)]));
for (const [route, html] of Object.entries(PUBLIC)) {
  app.get(route, (req, res) => res.set("Cache-Control", "no-cache").type("html").send(html));
}
app.get("/robots.txt", (req, res) => res.type("text/plain").set("Cache-Control", "public, max-age=3600")
  .send(`User-agent: *\nAllow: /\nDisallow: /api/\nDisallow: /admin\nDisallow: /reset\nDisallow: /error\n\nSitemap: ${SITE}/sitemap.xml\n`));
app.get("/sitemap.xml", (req, res) => res.type("application/xml").set("Cache-Control", "public, max-age=3600").send(
`<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
  <url><loc>${SITE}/</loc><lastmod>${modified["landing.html"]}</lastmod><changefreq>monthly</changefreq><priority>1.0</priority></url>
  <url><loc>${SITE}/privacy</loc><lastmod>${modified["privacy.html"]}</lastmod><changefreq>yearly</changefreq><priority>0.3</priority></url>
  <url><loc>${SITE}/terms</loc><lastmod>${modified["terms.html"]}</lastmod><changefreq>yearly</changefreq><priority>0.3</priority></url>
</urlset>
`));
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

const server = http.createServer(app);

// Unknown page routes get the error page; unknown files/assets 404.
app.use((req, res) => {
  if (req.method === "GET" && !path.extname(req.path)) {
    return res.status(404).set("Cache-Control", "no-cache").sendFile(path.join(root, "error.html"));
  }
  res.status(404).type("text").send("Not found");
});

// One-time schema upgrade at startup (outside any transaction), so
// connection operations never run DDL under a table lock.
if (process.env.DATABASE_URL) {
  query("ALTER TABLE connections ADD COLUMN IF NOT EXISTS blocked_by2_id text")
    .then(() => query("ALTER TABLE connections ADD COLUMN IF NOT EXISTS prev_status text"))
    .catch((e) => console.warn("schema ensure:", e.message));
}

// Bind all interfaces explicitly: Render's proxy is not on loopback.
server.listen(PORT, "0.0.0.0", () => console.log(`ZeroLog listening on 0.0.0.0:${PORT} (site + API)`));

// Platform sends SIGTERM on deploy: stop taking new connections and exit
// quickly; open sockets close and the apps reconnect to the new instance.
process.on("SIGTERM", () => { console.log("SIGTERM"); server.close(); setTimeout(() => process.exit(0), 1000).unref(); });
