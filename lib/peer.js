// Short-lived PeerServer token + ephemeral TURN credentials.
// Peer token format (verified by server.js verifyClient): uid.exp.mac
// TURN uses the coturn REST scheme: username "<exp>:<uid>",
// credential = base64(HMAC-SHA1(TURN_SECRET, username)).
import crypto from "node:crypto";

export const PEER_TOKEN_TTL_MS = 15 * 60 * 1000; // 15 minutes
export const TURN_TTL_SEC = 3600;

export function peerToken(uid, secret, now = Date.now()) {
  const exp = now + PEER_TOKEN_TTL_MS;
  const mac = crypto.createHmac("sha256", secret).update(`peer.${uid}.${exp}`).digest("base64url");
  return { token: `${uid}.${exp}.${mac}`, expiresAt: exp };
}

export function verifyPeerToken(id, token, secret, now = Date.now()) {
  if (!secret) return false;
  const [uid, exp, mac] = String(token || "").split(".");
  if (!uid || uid !== id || !(+exp > now) || !mac) return false;
  const good = crypto.createHmac("sha256", secret).update(`peer.${uid}.${exp}`).digest("base64url");
  return mac.length === good.length && crypto.timingSafeEqual(Buffer.from(mac), Buffer.from(good));
}

/** ICE servers from env. TURN entries only when fully configured. */
export function iceServers(uid, env = process.env, now = Date.now()) {
  const list = [{ urls: "stun:stun.l.google.com:19302" }, { urls: "stun:stun1.l.google.com:19302" }];
  const turnUrls = (env.TURN_URLS || "").split(",").map((s) => s.trim()).filter(Boolean);
  if (turnUrls.length && env.TURN_SECRET) {
    const exp = Math.floor(now / 1000) + TURN_TTL_SEC;
    const username = `${exp}:${uid}`;
    const credential = crypto.createHmac("sha1", env.TURN_SECRET).update(username).digest("base64");
    list.push({ urls: turnUrls, username, credential });
  } else if (turnUrls.length && env.TURN_USERNAME && env.TURN_CREDENTIAL) {
    // Managed TURN with static credentials (less preferred than ephemeral).
    list.push({ urls: turnUrls, username: env.TURN_USERNAME, credential: env.TURN_CREDENTIAL });
  }
  return list;
}

export const turnConfigured = (env = process.env) =>
  Boolean((env.TURN_URLS || "").trim() && (env.TURN_SECRET || (env.TURN_USERNAME && env.TURN_CREDENTIAL)));
