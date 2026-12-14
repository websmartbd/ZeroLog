// Client for the ZeroLog API: Better Auth (/api/auth/*) for accounts and
// /api/app for profile/connections/devices/peer config. No keys in the
// browser; the session is an HttpOnly cookie managed by Better Auth.

async function call(op, body = {}, keepalive) {
  let r;
  try {
    r = await fetch("/api/app", {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ op, ...body }), keepalive,
      signal: keepalive ? undefined : AbortSignal.timeout(20000),
    });
  } catch { throw { code: "unavailable" }; }
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw { code: j.error || "unavailable", message: j.error || "server" };
  return j;
}

async function authCall(path, body) {
  let r;
  try {
    r = await fetch("/api/auth/" + path, {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body || {}),
      signal: AbortSignal.timeout(20000),
    });
  } catch { throw { code: "unavailable" }; }
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw { code: j.code || j.error || "auth/error", message: j.message || j.error || "server" };
  return j;
}

const listeners = new Set();
let currentUser = null;
const setUser = (u) => {
  currentUser = u;
  try { u ? localStorage.setItem("zl_uid", u.id) : localStorage.removeItem("zl_uid"); } catch {}
  listeners.forEach((f) => f(u));
};

export const authReady = call("me").then(
  (j) => j.user,
  () => { // offline / server down: keep the last user, chats stay local
    let id; try { id = localStorage.getItem("zl_uid"); } catch {}
    return id ? { id } : null;
  }
).then((u) => { setUser(u); return u; });

export const onAuth = (f) => {
  let on = true;
  authReady.then(() => { if (on) { f(currentUser); listeners.add(f); } });
  return () => { on = false; listeners.delete(f); };
};

export async function signInUsername(username, password) {
  const j = await authCall("sign-in/username", { username, password });
  const me = (await call("me")).user;
  setUser(me);
  return me || j.user;
}
export async function signUp({ name, username, email, password }) {
  await authCall("sign-up/email", { name, username, email, password });
  const me = (await call("me")).user;
  setUser(me);
  return me;
}
export async function signOut() {
  await authCall("sign-out", {}).catch(() => {});
  setUser(null);
}
export const requestPasswordReset = (email) =>
  authCall("request-password-reset", { email, redirectTo: location.origin + "/reset" });

export const api = {
  me: () => call("me").then((j) => j.user),
  config: () => call("config"),
  peerToken: () => call("peerToken").then((j) => j.token || ""),
  updateName: (name) => call("updateName", { name }),
  heartbeat: (offline, keepalive) => call("heartbeat", { offline: !!offline }, keepalive),
  search: (username) => call("search", { username }),
  connections: () => call("connections").then((j) => j.connections),
  connection: (action, userId) => call("connection", { action, userId }),
  profile: (userId) => call("profile", { userId }).then((j) => j.user),
  registerDevice: async (kind, publicKey, name, proof) => {
    if (!proof && typeof window.signStr === "function") {
      const ts = Date.now();
      proof = { ts, sig: await window.signStr(`chatly-reg|${publicKey}|${kind}|${ts}`) };
    }
    return call("registerDevice", { kind, publicKey, name, proof });
  },
  devices: () => call("devices").then((j) => j.devices),
  revokeDevice: (deviceId, publicKey) => call("revokeDevice", { deviceId, publicKey }),
  verifyDevice: (userId, publicKey) => call("verifyDevice", { userId, publicKey }),
  deleteAccount: (password) => call("deleteAccount", { password }),
  adminList: (opts) => call("adminList", opts),
  adminBan: (userIds, reason) => call("adminBan", { userIds, reason }),
  adminUnban: (userIds) => call("adminUnban", { userIds }),
  adminDelete: (userIds) => call("adminDelete", { userIds }),
};

/* Presence/contact polling: 4s in front, 3min hidden, paused offline.
   Subscribers get the connections list + my fresh profile each round. */
const FG = 4000, BG = 180000;
const subs = new Set();
let meAt = 0;
let timer, busy = false, again = false, lastTxt = "";
async function poll() {
  clearTimeout(timer);
  if (busy) { again = true; return; }
  if (navigator.onLine === false) { timer = setTimeout(poll, FG); return; }
  busy = true;
  if (subs.size) {
    try {
      const [connections, me] = await Promise.all([api.connections(), Date.now() - meAt > 30000 ? api.me().then((u) => { meAt = Date.now(); return u; }) : null]);
      const txt = JSON.stringify(connections);
      if (txt !== lastTxt) {
        let okAll = true;
        subs.forEach((s) => { try { s.next(connections); } catch (e) { okAll = false; console.warn(e); } });
        if (okAll) lastTxt = txt; // a throwing subscriber gets a retry next poll
      }
      if (me && currentUser && me.id === currentUser.id) currentUser = me;
      subs.forEach((s) => s.ok?.());
    } catch (e) {
      subs.forEach((s) => s.err?.(e));
    }
  }
  busy = false;
  if (again) { again = false; return poll(); }
  timer = setTimeout(poll, document.hidden ? BG : FG);
}
const soon = () => { lastTxt = ""; clearTimeout(timer); timer = setTimeout(poll, 100); };
addEventListener("online", soon);
document.addEventListener("visibilitychange", () => { if (!document.hidden) soon(); });
export const pollConnections = (next, err, ok) => {
  const s = { next, err, ok };
  subs.add(s); soon();
  return () => subs.delete(s);
};
export const refreshSoon = soon;

Object.assign(window, {
  api, authReady, onAuth, signInUsername, signUp, signOut,
  requestPasswordReset, pollConnections, refreshSoon,
  get currentUser() { return currentUser; },
});
