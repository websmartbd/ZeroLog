// Neon PostgreSQL access. DATABASE_URL must be Neon's *pooled* connection
// string (the host containing "-pooler") so serverless instances do not
// exhaust direct connections.
import pg from "pg";

/**
 * Reject NUL/control bytes in the connection string before pg sees it.
 * pg-protocol <= 1.16.1 (pg <= 8.23.1, CVE-2026-142201) does not reject NUL
 * bytes in startup parameters, so a crafted value (e.g. in application_name
 * or the database name) could inject extra server parameters such as
 * search_path. DATABASE_URL is operator-supplied, so this is defence in
 * depth: a legitimate Neon URL never contains NUL, raw or percent-encoded.
 */
export function assertSafeDatabaseUrl(url) {
  if (/[\u0000-\u001f\u007f]/.test(url) || /%00/i.test(url)) {
    throw new Error("DATABASE_URL contains a NUL/control byte; refusing to connect");
  }
  let parsed;
  try {
    parsed = new URL(url);
  } catch {
    throw new Error("DATABASE_URL is not a valid URL");
  }
  const parts = [parsed.username, parsed.password, parsed.pathname];
  for (const [k, v] of parsed.searchParams) parts.push(k, v);
  for (const part of parts) {
    let decoded = part;
    try { decoded = decodeURIComponent(part); } catch { /* keep raw */ }
    if (/[\u0000-\u001f\u007f]/.test(decoded)) {
      throw new Error("DATABASE_URL contains a NUL/control byte; refusing to connect");
    }
  }
  return url;
}

let pool;
export function getPool() {
  if (!pool) {
    if (!process.env.DATABASE_URL) throw new Error("DATABASE_URL is not set");
    assertSafeDatabaseUrl(process.env.DATABASE_URL);
    pool = new pg.Pool({
      connectionString: process.env.DATABASE_URL,
      max: 5,
      idleTimeoutMillis: 30_000,
      connectionTimeoutMillis: 10_000,
      statement_timeout: 10_000,
      query_timeout: 15_000,
      // Neon requires TLS; the connection string normally carries sslmode=require.
      ssl: /sslmode=disable/.test(process.env.DATABASE_URL) ? false : { rejectUnauthorized: true },
    });
    pool.on("error", (e) => console.error("pg pool error", e.message));
  }
  return pool;
}

export const query = (text, params) => getPool().query(text, params);

/** Run fn(client) inside a transaction; fn receives a query(text, params). */
export async function tx(fn) {
  const client = await getPool().connect();
  try {
    await client.query("BEGIN");
    const out = await fn((text, params) => client.query(text, params));
    await client.query("COMMIT");
    return out;
  } catch (e) {
    await client.query("ROLLBACK").catch(() => {});
    throw e;
  } finally {
    client.release();
  }
}
