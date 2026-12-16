// Load .env if present (local test). On Render the platform injects env
// vars directly and there is no .env file; existing values win.
import { existsSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const envPath = path.join(path.dirname(fileURLToPath(import.meta.url)), "..", ".env");
if (existsSync(envPath) && typeof process.loadEnvFile === "function") {
  try { process.loadEnvFile(envPath); } catch { /* malformed .env: env checks below will complain */ }
}

// Render gives every web service RENDER_EXTERNAL_URL (its public
// https://<name>.onrender.com origin). Use it as the site URL unless
// APP_URL is set explicitly (required for a custom domain), so a
// first Render deploy works before the final URL is known and the
// WebSocket origin allowlist matches the real origin automatically.
const renderUrl = String(process.env.RENDER_EXTERNAL_URL || "").trim().replace(/\/$/, "");
if (renderUrl) {
  if (!process.env.APP_URL) process.env.APP_URL = process.env.BETTER_AUTH_URL || renderUrl;
  if (!process.env.TRUSTED_ORIGINS) process.env.TRUSTED_ORIGINS = process.env.APP_URL;
}

if (!process.env.APP_URL && process.env.BETTER_AUTH_URL) process.env.APP_URL = process.env.BETTER_AUTH_URL;
