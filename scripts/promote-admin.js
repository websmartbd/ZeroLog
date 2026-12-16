// Make an existing account an admin:  npm run db:promote-admin -- <username>
import "../lib/env.js"; // local .env if present
import { getPool } from "../lib/db.js";

const username = (process.argv[2] || "").trim().toLowerCase();
if (!username) { console.error("usage: npm run db:promote-admin -- <username>"); process.exit(1); }
const pool = getPool();
const r = await pool.query(
  "UPDATE users SET role = 'admin', updated_at = now() WHERE username = $1 RETURNING id, username",
  [username]);
console.log(r.rows.length ? `admin: ${r.rows[0].username} (${r.rows[0].id})` : "no such username");
await pool.end();
process.exit(r.rows.length ? 0 : 1);
