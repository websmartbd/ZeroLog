// Create the app tables. Enable Neon Auth in the Neon console first.
import "../lib/env.js"; // local .env if present
import { readFile } from "node:fs/promises";
import { getPool } from "../lib/db.js";

if (!process.env.DATABASE_URL) { console.error("DATABASE_URL is not set"); process.exit(1); }
const pool = getPool();
const found = await pool.query("SELECT to_regclass('neon_auth.\"user\"') AS t");
if (!found.rows[0].t) { console.error("Neon Auth is not enabled on this database (neon_auth.user is missing)."); process.exit(1); }
await pool.query(await readFile(new URL("../db/schema.sql", import.meta.url), "utf8"));
console.log("schema ready");
await pool.end();
