// One connections row per pair of users carries the whole relationship:
// pending request, accepted contact, declined request, or block.
// All transitions are decided here on the server, inside a transaction,
// from the stored row — never from client-supplied status.

export const DECLINE_COOLDOWN_MS = 7 * 24 * 3600 * 1000;

export const pairOf = (a, b) => (a < b ? [a, b] : [b, a]);

export class ApiError extends Error {
  constructor(status, code) { super(code); this.status = status; this.code = code; }
}
export const fail = (status, code) => { throw new ApiError(status, code); };

/**
 * Pure transition decision. row = existing connection row or null.
 * Returns { action: 'insert'|'update'|'delete'|'noop', status, requestedBy, blockedBy }
 * or throws ApiError. `now` is ms epoch (injectable for tests).
 */
export function decide(row, me, other, op, now = Date.now()) {
  if (me === other) fail(400, "self");
  const mine = (v) => v === me;
  switch (op) {
    case "request": {
      if (!row) return { action: "insert", status: "pending", requestedBy: me, blockedBy: null };
      if (row.status === "accepted") return { action: "noop" };
      if (row.status === "blocked") {
        // Never reveal that the other person blocked you.
        if (mine(row.blocked_by_id) || mine(row.blocked_by2_id)) fail(409, "you-blocked");
        fail(404, "not-found");
      }
      if (row.status === "pending") {
        if (mine(row.requested_by_id)) return { action: "noop" };
        // They already asked me: sending a request back accepts theirs.
        return { action: "update", status: "accepted", requestedBy: row.requested_by_id, blockedBy: null };
      }
      // declined
      if (mine(row.requested_by_id)) {
        const at = row.responded_at ? +new Date(row.responded_at) : 0;
        if (now - at < DECLINE_COOLDOWN_MS) fail(429, "request-cooldown");
      }
      // Cooldown over, or the person who declined changed their mind.
      return { action: "update", status: "pending", requestedBy: me, blockedBy: null };
    }
    case "accept": {
      if (!row || row.status !== "pending" || mine(row.requested_by_id)) fail(409, "no-request");
      return { action: "update", status: "accepted", requestedBy: row.requested_by_id, blockedBy: null };
    }
    case "decline": {
      if (!row || row.status !== "pending" || mine(row.requested_by_id)) fail(409, "no-request");
      // Keep the row so the requester cannot spam; cooldown applies to them.
      return { action: "update", status: "declined", requestedBy: row.requested_by_id, blockedBy: null };
    }
    case "cancel": { // requester withdraws a pending request: delete the
      // row so no decline cooldown applies to their own withdrawal
      if (!row || row.status !== "pending" || !mine(row.requested_by_id)) fail(409, "no-request");
      return { action: "delete" };
    }
    case "remove": { // remove an accepted contact (either side)
      if (!row || row.status !== "accepted") fail(409, "not-contact");
      return { action: "delete" };
    }
    case "block": {
      if (row?.status === "blocked") {
        if (mine(row.blocked_by_id) || mine(row.blocked_by2_id)) return { action: "noop" };
        // They blocked me first; record my block too, so their later
        // unblock cannot silently undo mine.
        return { action: "update", status: "blocked", requestedBy: row.requested_by_id, blockedBy: row.blocked_by_id, blockedBy2: me, prevStatus: row.prev_status || null };
      }
      if (!row) return { action: "insert", status: "blocked", requestedBy: null, blockedBy: me, blockedBy2: null, prevStatus: null };
      return { action: "update", status: "blocked", requestedBy: row.requested_by_id, blockedBy: me, blockedBy2: null, prevStatus: row.status };
    }
    case "unblock": {
      if (!row || row.status !== "blocked" || !(mine(row.blocked_by_id) || mine(row.blocked_by2_id))) fail(409, "not-blocked-by-you");
      const otherBlocker = mine(row.blocked_by_id) ? row.blocked_by2_id : row.blocked_by_id;
      if (otherBlocker) return { action: "update", status: "blocked", requestedBy: row.requested_by_id, blockedBy: otherBlocker, blockedBy2: null, prevStatus: row.prev_status || null };
      // Unblocking restores the relationship from before the block:
      // contacts become contacts again, no new request needed.
      if (row.prev_status === "accepted") return { action: "update", status: "accepted", requestedBy: row.requested_by_id, blockedBy: null, blockedBy2: null, prevStatus: null };
      if (row.prev_status === "pending" && row.requested_by_id) return { action: "update", status: "pending", requestedBy: row.requested_by_id, blockedBy: null, blockedBy2: null, prevStatus: null };
      return { action: "delete" };
    }
    default:
      fail(400, "bad-op");
  }
}

/** Apply a transition transactionally. q = query(text, params) bound to a tx client. */
export async function transition(q, me, other, op, now = Date.now()) {
  const [low, high] = pairOf(me, other);
  const target = await q(
    "SELECT id, banned, ban_expires FROM users WHERE id = $1", [other]);
  if (!target.rows.length) fail(404, "not-found");
  const t = target.rows[0];
  if (t.banned && (!t.ban_expires || +new Date(t.ban_expires) > now) && !["unblock", "remove"].includes(op)) fail(404, "not-found");

  const cur = await q(
    `SELECT * FROM connections WHERE user_low_id = $1 AND user_high_id = $2 FOR UPDATE`,
    [low, high]);
  const row = cur.rows[0] || null;
  const d = decide(row, me, other, op, now);
  if (d.action === "noop") return row;
  if (d.action === "delete") {
    await q("DELETE FROM connections WHERE id = $1", [row.id]);
    return null;
  }
  const responded = ["accept", "decline", "cancel"].includes(op) ? new Date(now) : null;
  if (d.action === "insert") {
    const id = `${low}_${high}`;
    const r = await q(
      `INSERT INTO connections (id, user_low_id, user_high_id, requested_by_id, blocked_by_id, blocked_by2_id, prev_status, status, responded_at)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)
       ON CONFLICT (user_low_id, user_high_id) DO NOTHING RETURNING *`,
      [id, low, high, d.requestedBy, d.blockedBy, d.blockedBy2 || null, d.prevStatus || null, d.status, responded]);
    if (!r.rows.length) {
      // Lost an insert race (both sides acted at once): re-read the row
      // and decide again instead of failing with a spurious conflict.
      const again = await q(
        `SELECT * FROM connections WHERE user_low_id = $1 AND user_high_id = $2 FOR UPDATE`,
        [low, high]);
      const row2 = again.rows[0] || null;
      const d2 = decide(row2, me, other, op, now);
      if (d2.action === "noop") return row2;
      if (d2.action === "delete") { await q("DELETE FROM connections WHERE id = $1", [row2.id]); return null; }
      if (d2.action === "update") {
        const r2 = await q(
          `UPDATE connections SET status = $2, requested_by_id = $3, blocked_by_id = $4, blocked_by2_id = $5, prev_status = $6,
             responded_at = COALESCE($7, responded_at), updated_at = now()
           WHERE id = $1 RETURNING *`,
          [row2.id, d2.status, d2.requestedBy, d2.blockedBy, d2.blockedBy2 || null, d2.prevStatus || null, responded]);
        return r2.rows[0];
      }
      fail(409, "conflict");
    }
    return r.rows[0];
  }
  const r = await q(
    `UPDATE connections SET status = $2, requested_by_id = $3, blocked_by_id = $4, blocked_by2_id = $5, prev_status = $6,
       responded_at = COALESCE($7, responded_at), updated_at = now()
     WHERE id = $1 RETURNING *`,
    [row.id, d.status, d.requestedBy, d.blockedBy, d.blockedBy2 || null, d.prevStatus || null, responded]);
  return r.rows[0];
}
