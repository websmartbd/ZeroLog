-- ZeroLog application tables for Neon PostgreSQL.
--
-- Exactly six physical tables in total:
--   users, sessions, accounts, verifications (Better Auth) +
--   connections, devices (this file). There is no rate_limit table:
--   rate-limit counters are rows in verifications (see lib/auth.js).
--
-- Run order:
--   1. Better Auth migration (creates users/sessions/accounts/verifications,
--      including username + admin/banned fields on users).
--   2. This file (connections + devices, plus two small adjustments
--      to the Better Auth users/verifications tables below).
--
-- Deliberately NOT separate tables:
--   * usernames  -> users.username with a UNIQUE index
--   * banned     -> users.banned / ban_reason / ban_expires (Better Auth admin plugin)
--   * requests   -> connections.status = 'pending' + requested_by_id
--   * profiles   -> users.name / username / last_seen_at
--   * loginTries -> Better Auth rate limiting

BEGIN;

-- One row per pair of users, whatever state their relationship is in.
-- user_low_id / user_high_id are the two user ids in sorted order, so the
-- pair can only ever have one row. Direction is kept in requested_by_id
-- (who sent the pending request) and blocked_by_id (who blocked whom).
CREATE TABLE IF NOT EXISTS connections (
    id              text PRIMARY KEY,
    user_low_id     text NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    user_high_id    text NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    requested_by_id text REFERENCES users(id) ON DELETE SET NULL,
    blocked_by_id   text REFERENCES users(id) ON DELETE SET NULL,
    blocked_by2_id  text REFERENCES users(id) ON DELETE SET NULL,
    prev_status     text,
    status          text NOT NULL CHECK (status IN ('pending', 'accepted', 'declined', 'blocked')),
    created_at      timestamptz NOT NULL DEFAULT now(),
    updated_at      timestamptz NOT NULL DEFAULT now(),
    responded_at    timestamptz,
    CONSTRAINT connections_pair_ordered CHECK (user_low_id < user_high_id),
    CONSTRAINT connections_pair_unique UNIQUE (user_low_id, user_high_id),
    CONSTRAINT connections_requester_is_party CHECK (
        requested_by_id IS NULL OR requested_by_id IN (user_low_id, user_high_id)
    ),
    CONSTRAINT connections_blocker_is_party CHECK (
        blocked_by_id IS NULL OR blocked_by_id IN (user_low_id, user_high_id)
    ),
    CONSTRAINT connections_blocked_has_blocker CHECK (
        (status = 'blocked') = (blocked_by_id IS NOT NULL)
    ),
    CONSTRAINT connections_blocker2_is_party CHECK (
        blocked_by2_id IS NULL OR blocked_by2_id IN (user_low_id, user_high_id)
    ),
    CONSTRAINT connections_pending_has_requester CHECK (
        status <> 'pending' OR requested_by_id IS NOT NULL
    )
);

ALTER TABLE connections ADD COLUMN IF NOT EXISTS blocked_by2_id text REFERENCES users(id) ON DELETE SET NULL;
ALTER TABLE connections ADD COLUMN IF NOT EXISTS prev_status text;

CREATE INDEX IF NOT EXISTS connections_low_status_idx
    ON connections (user_low_id, status);
CREATE INDEX IF NOT EXISTS connections_high_status_idx
    ON connections (user_high_id, status);
CREATE INDEX IF NOT EXISTS connections_requested_by_idx
    ON connections (requested_by_id, status);

-- Identity keys live here, not on users: a user can have a main device and
-- linked devices, each with its own key, expiry and revocation. Contacts
-- verify a device against this table, so unlinking actually revokes it.
CREATE TABLE IF NOT EXISTS devices (
    id              text PRIMARY KEY,
    user_id         text NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    public_key      text NOT NULL,
    kind            text NOT NULL CHECK (kind IN ('main', 'linked')),
    name            text NOT NULL DEFAULT '',
    cert_expires_at timestamptz,
    revoked_at      timestamptz,
    last_seen_at    timestamptz,
    created_at      timestamptz NOT NULL DEFAULT now(),
    updated_at      timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS devices_user_idx
    ON devices (user_id) WHERE revoked_at IS NULL;
CREATE UNIQUE INDEX IF NOT EXISTS devices_user_key_unique
    ON devices (user_id, public_key) WHERE revoked_at IS NULL;

-- Presence + fast username lookup live on the Better Auth users table.
-- (username already gets a unique index from the username plugin; this is
-- only the extra app column.)
ALTER TABLE users ADD COLUMN IF NOT EXISTS last_seen_at timestamptz;

-- Rate-limit counters live in verifications as 'rate-limit:<hash>' rows
-- (lib/auth.js customStorage). This partial unique index makes the
-- atomic upsert possible without a seventh rate_limit table.
DO $$
BEGIN
    IF EXISTS (SELECT 1 FROM information_schema.tables
               WHERE table_name = 'verifications') THEN
        CREATE UNIQUE INDEX IF NOT EXISTS verifications_rate_limit_identifier_unique
            ON verifications (identifier) WHERE identifier LIKE 'rate-limit:%';
        CREATE UNIQUE INDEX IF NOT EXISTS verifications_acct_fail_identifier_unique
            ON verifications (identifier) WHERE identifier LIKE 'acct-fail:%';
    END IF;
END $$;

-- No content on the server: profile photos stay on the device and travel
-- peer-to-peer. Better Auth's core schema requires a users.image column,
-- so it exists but is constrained to always be NULL (and the API strips
-- it from input and output). There is no avatar upload/storage anywhere.
DO $$
BEGIN
    IF EXISTS (SELECT 1 FROM information_schema.columns
               WHERE table_name = 'users' AND column_name = 'image')
       AND NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'users_image_always_null') THEN
        ALTER TABLE users ADD CONSTRAINT users_image_always_null CHECK (image IS NULL);
    END IF;
END $$;

COMMIT;
