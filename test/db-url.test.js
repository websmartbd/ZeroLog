// DATABASE_URL guard: pg-protocol <= 1.16.1 (CVE-2026-142201) accepts NUL
// bytes in startup parameters, so ZeroLog rejects them before connecting.
import { test } from "node:test";
import assert from "node:assert/strict";
import { assertSafeDatabaseUrl } from "../lib/db.js";

test("normal Neon pooled URL passes", () => {
  const url = "postgresql://user:pass@ep-x-pooler.ap-southeast-1.aws.neon.tech/neondb?sslmode=require&channel_binding=require";
  assert.equal(assertSafeDatabaseUrl(url), url);
});

test("percent-encoded NUL in database name or params is rejected", () => {
  assert.throws(
    () => assertSafeDatabaseUrl("postgresql://user:pass@host/db%00search_path%3Devil"),
    /NUL\/control/,
  );
  assert.throws(
    () => assertSafeDatabaseUrl("postgresql://user:pass@host/db?application_name=a%00b"),
    /NUL\/control/,
  );
});

test("raw control byte and malformed URL are rejected", () => {
  assert.throws(
    () => assertSafeDatabaseUrl("postgresql://user:pass@host/db\u0000x"),
    /NUL\/control/,
  );
  assert.throws(() => assertSafeDatabaseUrl("not a url"), /not a valid URL/);
});
