// Create/upgrade all tables: Better Auth tables first, then db/schema.sql.
import "../lib/env.js"; // local .env if present
// Usage: DATABASE_URL=... BETTER_AUTH_SECRET=... npm run db:migrate
import { readFile } from "node:fs/promises";
import { getMigrations } from "better-auth/db/migration";
import { getPool } from "../lib/db.js";
import { migrationOptions } from "../lib/auth.js";

if (!process.env.DATABASE_URL) { console.error("DATABASE_URL is not set"); process.exit(1); }
if (!process.env.BETTER_AUTH_SECRET) { console.error("BETTER_AUTH_SECRET is not set"); process.exit(1); }

const pool = getPool();
const { runMigrations, toBeCreated, toBeAdded } = await getMigrations(migrationOptions(pool));
console.log("Better Auth tables to create:", toBeCreated.map((t) => t.table).join(", ") || "none");
console.log("Better Auth columns to add:", toBeAdded.map((t) => t.table).join(", ") || "none");
await runMigrations();

const sql = await readFile(new URL("../db/schema.sql", import.meta.url), "utf8");
await pool.query(sql);
console.log("App tables ready: connections, devices");
await pool.end();
