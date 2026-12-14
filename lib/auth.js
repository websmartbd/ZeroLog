// Better Auth, self-hosted in our single Node server with Neon PostgreSQL.
// Exactly six physical tables: users/sessions/accounts/verifications
// (Better Auth) + connections/devices (db/schema.sql). Username + banned
// live on users. Rate-limit counters reuse the verifications table via
// customStorage below, so there is no seventh rate_limit table and the
// limit is still shared across serverless instances (unlike memory).
import "./env.js"; // .env locally; RENDER_EXTERNAL_URL fallback on Render
import { createHash, randomUUID } from "node:crypto";
import { betterAuth } from "better-auth";
import { username, admin } from "better-auth/plugins";
import { getPool } from "./db.js";
import { sendEmail } from "./email.js";

const DAY = 60 * 60 * 24;

/**
 * Distributed rate limiting without a rate_limit table: counters are
 * rows in the existing verifications table (identifier 'rate-limit:<hash>'),
 * updated with a single atomic upsert so concurrent requests across
 * serverless instances cannot slip past a stale read. db/schema.sql adds
 * the partial unique index this relies on. Fixed window from first hit.
 */
export function rateLimitStorage(database) {
  return {
    async consume(key, rule) {
      if (!database?.query) throw new Error("rate limit storage needs a database pool");
      const identifier = "rate-limit:" + createHash("sha256").update(String(key)).digest("hex");
      const { rows } = await database.query(
        `INSERT INTO verifications (id, identifier, value, expires_at, created_at, updated_at)
         VALUES ($1, $2, '{"count":1}', now() + make_interval(secs => $3), now(), now())
         ON CONFLICT (identifier) WHERE identifier LIKE 'rate-limit:%'
         DO UPDATE SET
           value = CASE WHEN verifications.expires_at <= now() THEN '{"count":1}'
                        ELSE jsonb_build_object('count',
                               COALESCE((verifications.value::jsonb ->> 'count')::int, 0) + 1)::text END,
           expires_at = CASE WHEN verifications.expires_at <= now()
                             THEN now() + make_interval(secs => $3)
                             ELSE verifications.expires_at END,
           updated_at = now()
         RETURNING (value::jsonb ->> 'count')::int AS count,
                   EXTRACT(EPOCH FROM (expires_at - now())) AS retry_after`,
        [randomUUID(), identifier, rule.window],
      );
      // Opportunistic cleanup so expired counter rows do not accumulate.
      if (Math.random() < 0.01) {
        await database.query(
          "DELETE FROM verifications WHERE identifier LIKE 'rate-limit:%' AND expires_at <= now()",
        ).catch(() => {});
      }
      const count = rows[0]?.count ?? 1;
      const allowed = count <= rule.max;
      return {
        allowed,
        retryAfter: allowed ? null : Math.max(1, Math.ceil(Number(rows[0]?.retry_after) || rule.window)),
      };
    },
  };
}

export function authOptions(database) {
  const baseURL = process.env.BETTER_AUTH_URL || process.env.APP_URL || undefined;
  const trusted = (process.env.TRUSTED_ORIGINS || "")
    .split(",").map((s) => s.trim()).filter(Boolean);
  if (baseURL && !trusted.includes(baseURL)) trusted.push(baseURL);
  return {
    appName: "ZeroLog",
    database,
    secret: process.env.BETTER_AUTH_SECRET,
    baseURL,
    trustedOrigins: trusted,
    emailAndPassword: {
      enabled: true,
      minPasswordLength: 8,
      maxPasswordLength: 128,
      // A reset must kill any stolen session.
      revokeSessionsOnPasswordReset: true,
      resetPasswordTokenExpiresIn: 3600,
      sendResetPassword: async ({ user, url }) => {
        await sendEmail({
          to: user.email,
          subject: "Reset your ZeroLog password",
          text: `Someone asked to reset the password for your ZeroLog account.\n\nOpen this link within 1 hour to choose a new password:\n${url}\n\nIf this was not you, ignore this email.`,
        });
      },
    },
    session: {
      expiresIn: 30 * DAY, // revocable server-side, unlike the old 180-day cookie
      updateAge: DAY,
      cookieCache: { enabled: false }, // always check the DB so bans/revokes apply at once
    },
    rateLimit: {
      enabled: true,
      // Shared across instances via verifications-table rows;
      // no separate rate_limit table (six tables total, as approved).
      customStorage: rateLimitStorage(database),
      window: 60,
      max: 100,
      customRules: {
        "/sign-in/username": { window: 900, max: 10 },
        "/sign-in/email": { window: 900, max: 10 },
        "/sign-up/email": { window: 3600, max: 10 },
        "/request-password-reset": { window: 3600, max: 5 },
        "/reset-password": { window: 3600, max: 10 },
      },
    },
    user: {
      modelName: "users",
      fields: { emailVerified: "email_verified", createdAt: "created_at", updatedAt: "updated_at" },
      additionalFields: {
        lastSeenAt: { type: "date", required: false, input: false, fieldName: "last_seen_at" },
      },
    },
    sessionModel: undefined,
    plugins: [
      username({
        minUsernameLength: 3,
        maxUsernameLength: 20,
        displayUsername: false, // one canonical lowercase username only
        usernameValidator: (u) => /^[a-z0-9_]{3,20}$/.test(u),
        immutableUsername: true,
      }),
      admin({
        defaultRole: "user",
        adminRoles: ["admin"],
        schema: {
          user: { fields: { banReason: "ban_reason", banExpires: "ban_expires" } },
          session: { fields: { impersonatedBy: "impersonated_by" } },
        },
      }),
    ],
    databaseHooks: {
      user: {
        create: {
          before: async (user) => {
            // No content on the server, ever: profile photos live on the
            // device and travel peer-to-peer. Better Auth's core schema
            // requires an `image` column, so it is forced to null here,
            // stripped from API responses, and constrained NULL in
            // db/schema.sql. It is never read or written by ZeroLog.
            const data = { ...user, image: null };
            // Optional bootstrap: the account that registers ADMIN_USERNAME
            // becomes admin. Set it before launch, or use scripts/promote-admin.js.
            const wanted = (process.env.ADMIN_USERNAME || "").trim().toLowerCase();
            if (wanted && user.username === wanted) {
              // Bootstrap only: once an admin exists, re-registering the
              // username (e.g. after the admin deletes their account)
              // must not hand out admin again.
              try {
                const r = await database.query("SELECT 1 FROM users WHERE role = 'admin' LIMIT 1");
                if (!r.rows.length) data.role = "admin";
              } catch { /* table may not exist on first migrate; stay user */ }
            }
            return { data };
          },
        },
        update: {
          before: async (user) => ({ data: { ...user, image: null } }),
        },
      },
    },
    advanced: {
      // The platform proxy sets x-forwarded-for; only trust the client address.
      ipAddress: { ipAddressHeaders: process.env.NODE_ENV === "production" ? ["cf-connecting-ip", "x-forwarded-for"] : ["x-forwarded-for"] },
      useSecureCookies: process.env.NODE_ENV === "production",
    },
  };
}

// Session/account/verification table naming (kept out of authOptions above
// only for readability of the plugin config).
function withTableNames(opts) {
  opts.session = {
    ...opts.session,
    modelName: "sessions",
    fields: {
      expiresAt: "expires_at", createdAt: "created_at", updatedAt: "updated_at",
      ipAddress: "ip_address", userAgent: "user_agent", userId: "user_id",
      impersonatedBy: "impersonated_by",
    },
  };
  opts.account = {
    modelName: "accounts",
    fields: {
      accountId: "account_id", providerId: "provider_id", userId: "user_id",
      accessToken: "access_token", refreshToken: "refresh_token", idToken: "id_token",
      accessTokenExpiresAt: "access_token_expires_at",
      refreshTokenExpiresAt: "refresh_token_expires_at",
      createdAt: "created_at", updatedAt: "updated_at",
    },
  };
  opts.verification = {
    modelName: "verifications",
    fields: { expiresAt: "expires_at", createdAt: "created_at", updatedAt: "updated_at" },
  };
  delete opts.sessionModel;
  return opts;
}

let _auth;
export function getAuth() {
  if (!_auth) {
    if (!process.env.BETTER_AUTH_SECRET) throw new Error("BETTER_AUTH_SECRET is not set");
    _auth = betterAuth(withTableNames(authOptions(getPool())));
  }
  return _auth;
}

/** Options object for migrations/tests without opening a real connection. */
export const migrationOptions = (database) => withTableNames(authOptions(database));
