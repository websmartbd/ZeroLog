-- ZeroLog application tables. Accounts, passwords and sessions belong to
-- Neon Auth (schema neon_auth). These hold what the app itself needs.
BEGIN;

-- Profile of a Neon Auth user (id = neon_auth."user".id).
CREATE TABLE IF NOT EXISTS users (
    id             text PRIMARY KEY,
    name           text NOT NULL,
    email          text NOT NULL,
    email_verified boolean NOT NULL DEFAULT false,
    username       text UNIQUE,
    role           text NOT NULL DEFAULT 'user',
    banned         boolean NOT NULL DEFAULT false,
    ban_reason     text,
    ban_expires    timestamptz,
    last_seen_at   timestamptz,
    created_at     timestamptz NOT NULL DEFAULT now(),
    updated_at     timestamptz NOT NULL DEFAULT now()
);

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

ALTER TABLE users ADD COLUMN IF NOT EXISTS last_seen_at timestamptz;

COMMIT;
