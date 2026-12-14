/* ZeroLog connection diagnostics (/diag). Not part of the app bundle.
   Checks every step a message or call needs and says which one fails. */
const out = document.getElementById("out"), raw = document.getElementById("raw"), btn = document.getElementById("go");
const dump = {};
function row(kind, title, detail) {
  const d = document.createElement("div");
  d.className = "r " + kind;
  d.innerHTML = "<b></b>" + (detail ? "<small></small>" : "");
  d.firstChild.textContent = (kind === "ok" ? "✓ " : kind === "warn" ? "! " : "✗ ") + title;
  if (detail) d.lastChild.textContent = detail;
  out.appendChild(d);
}
const post = async (op, body = {}) => {
  const r = await fetch("/api/app", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ op, ...body }) });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw Object.assign(new Error(j.error || "http " + r.status), { status: r.status });
  return j;
};

async function checkServer() {
  const t = performance.now();
  try {
    const r = await fetch("/health", { cache: "no-store" }), j = await r.json();
    dump.health = j;
    row("ok", "সার্ভার চালু আছে", `${Math.round(performance.now() - t)}ms, এখন ${j.peers} জন signalling-এ যুক্ত, আপটাইম ${j.up}s` + (j.up < 120 ? " (সার্ভার এইমাত্র জেগেছে বা রিস্টার্ট হয়েছে)" : ""));
  } catch (e) { row("bad", "সার্ভারে পৌঁছানো যাচ্ছে না", "ইন্টারনেট বা Render সার্ভিস ঠিক আছে কি না দেখুন। Free প্ল্যানে ঘুমিয়ে থাকলে ১ মিনিট পর আবার চেষ্টা করুন।"); return false; }
  return true;
}

async function checkLogin() {
  try {
    const j = await post("me");
    if (!j.user) { row("warn", "লগইন করা নেই", "মূল সাইটে লগইন করে এই পেজ আবার খুলুন, তাহলে token আর TURN-ও চেক হবে।"); return null; }
    row("ok", "লগইন করা আছে", "@" + (j.user.username || j.user.id));
    return j.user;
  } catch (e) { row("bad", "API উত্তর দিচ্ছে না", String(e.message)); return null; }
}

async function checkConfig(user) {
  let cfg;
  try { cfg = await post("config"); } catch (e) { row("bad", "peer config আনা যায়নি", e.status === 429 ? "429: রেট লিমিট। কিছুক্ষণ পর আবার চেষ্টা করুন।" : String(e.message)); return null; }
  dump.config = { peer: cfg.peer, turn: cfg.turn, ice: (cfg.iceServers || []).map((s) => ({ urls: s.urls })) };
  if (!cfg.peer) { row("bad", "সার্ভার কোনো peer host দিচ্ছে না", "Host header পাওয়া যায়নি।"); return null; }
  const p = cfg.peer;
  row("ok", "signalling ঠিকানা", `${p.secure ? "wss" : "ws"}://${p.host}:${p.port}${p.path}`);
  if (p.host !== location.hostname) row("warn", "peer host সাইটের host থেকে আলাদা", `সাইট: ${location.hostname}, peer: ${p.host}। Render-এ PEER_HOST সেট করা থাকলে মুছে দিন।`);
  if (location.protocol === "https:" && !p.secure) row("bad", "সাইট https কিন্তু signalling ws (secure নয়)", "ব্রাউজার এটা আটকে দেবে। PEER_SECURE env মুছে দিন বা true করুন।");
  const turn = (cfg.iceServers || []).some((s) => [].concat(s.urls).some((u) => /^turns?:/.test(u)));
  if (user && !turn) row("warn", "TURN সার্ভার সেট করা নেই", "শুধু STUN আছে। দুই ডিভাইস আলাদা নেটওয়ার্কে (বিশেষ করে মোবাইল ডেটা) থাকলে সরাসরি কানেকশন নাও হতে পারে। তখন মেসেজ ও কল দুটোই যাবে না।");
  else if (user) row("ok", "TURN সেট করা আছে");
  return cfg;
}

async function checkToken(user) {
  if (!user) return;
  try {
    const j = await post("peerToken"), exp = +String(j.token).split(".")[1] || 0;
    row("ok", "peer token পাওয়া গেছে", `মেয়াদ আরও ${Math.max(0, Math.round((exp - Date.now()) / 60000))} মিনিট`);
  } catch (e) { row("bad", "peer token পাওয়া যায়নি", e.status === 503 ? "সার্ভারে PEER_SECRET সেট নেই (Render env দেখুন)।" : e.status === 429 ? "রেট লিমিট (ঘণ্টায় ৩০ বার)। কিছুক্ষণ পর চেষ্টা করুন।" : String(e.message)); }
}

function checkSocket(cfg) {
  return new Promise((done) => {
    if (!cfg?.peer) return done();
    const p = cfg.peer, id = "L" + Math.random().toString(36).slice(2, 14).padEnd(10, "x");
    const url = `${p.secure ? "wss" : "ws"}://${p.host}:${p.port}${p.path.replace(/\/$/, "")}/peerjs?key=${encodeURIComponent(p.key)}&id=${id}&token=t&version=1.5.4`;
    const t = performance.now();
    let ws, finished = false, opened = false;
    const end = (k, a, b) => { if (finished) return; finished = true; try { ws.close(); } catch {} row(k, a, b); done(); };
    try { ws = new WebSocket(url); } catch (e) { return end("bad", "WebSocket খোলা যায়নি", String(e.message)); }
    ws.onmessage = (m) => { if (/OPEN/.test(m.data)) { opened = true; end("ok", "signalling WebSocket কাজ করছে", `${Math.round(performance.now() - t)}ms`); } };
    ws.onerror = () => end("bad", "signalling WebSocket কানেক্ট হয়নি", "সার্ভার ঘুমে ছিল, origin/রেট লিমিট আটকেছে, বা প্রক্সি WebSocket আটকাচ্ছে। Render লগে \"origin\" বা \"rate\" লেখা আছে কি দেখুন।");
    ws.onclose = () => { if (!opened) end("bad", "signalling WebSocket বন্ধ হয়ে গেছে"); };
    setTimeout(() => end("bad", "signalling WebSocket ১০ সেকেন্ডে সাড়া দেয়নি"), 10000);
  });
}

function checkIce(cfg) {
  return new Promise((done) => {
    if (typeof RTCPeerConnection === "undefined") { row("bad", "এই ব্রাউজারে WebRTC নেই"); return done(); }
    const types = { host: 0, srflx: 0, relay: 0, prflx: 0 };
    const pc = new RTCPeerConnection({ iceServers: cfg?.iceServers || [{ urls: "stun:stun.l.google.com:19302" }] });
    pc.createDataChannel("t");
    const fin = () => {
      pc.close();
      dump.candidates = types;
      if (types.srflx) row("ok", "STUN কাজ করছে", `পাবলিক ঠিকানা পাওয়া গেছে (srflx: ${types.srflx})`);
      else row("bad", "STUN থেকে পাবলিক ঠিকানা পাওয়া যায়নি", "নেটওয়ার্ক বা ফায়ারওয়াল UDP আটকাচ্ছে। এই ডিভাইসে সরাসরি P2P হবে না, TURN লাগবে।");
      if (types.relay) row("ok", "TURN রিলে কাজ করছে", `relay candidate: ${types.relay}`);
      else if ((cfg?.iceServers || []).some((s) => [].concat(s.urls).some((u) => /^turns?:/.test(u)))) row("bad", "TURN সেট আছে কিন্তু রিলে পাওয়া যায়নি", "TURN_URLS, username বা secret ভুল হতে পারে।");
      done();
    };
    pc.onicecandidate = (e) => { if (!e.candidate) return fin(); const m = / typ (\w+)/.exec(e.candidate.candidate); if (m) types[m[1]] = (types[m[1]] || 0) + 1; };
    pc.createOffer().then((o) => pc.setLocalDescription(o)).catch(() => fin());
    setTimeout(fin, 8000);
  });
}

async function checkLoopback() {
  // two connections inside this page: proves the browser's WebRTC data channel itself works
  try {
    const a = new RTCPeerConnection(), b = new RTCPeerConnection();
    a.onicecandidate = (e) => e.candidate && b.addIceCandidate(e.candidate);
    b.onicecandidate = (e) => e.candidate && a.addIceCandidate(e.candidate);
    const ch = a.createDataChannel("x");
    const got = new Promise((res, rej) => { b.ondatachannel = (e) => { e.channel.onmessage = (m) => res(m.data); }; setTimeout(() => rej(new Error("timeout")), 6000); });
    ch.onopen = () => ch.send("ping");
    const o = await a.createOffer(); await a.setLocalDescription(o); await b.setRemoteDescription(o);
    const ans = await b.createAnswer(); await b.setLocalDescription(ans); await a.setRemoteDescription(ans);
    await got; a.close(); b.close();
    row("ok", "ব্রাউজারের WebRTC data channel ঠিক আছে");
  } catch (e) { row("bad", "ব্রাউজারের WebRTC data channel কাজ করছে না", String(e.message)); }
}

async function checkMedia() {
  if (!navigator.mediaDevices?.getUserMedia) { row("warn", "মাইক্রোফোন API নেই", "সাইট https-এ আছে কি দেখুন। কলের জন্য লাগবে।"); return; }
  try {
    const s = await navigator.mediaDevices.getUserMedia({ audio: true });
    s.getTracks().forEach((t) => t.stop());
    row("ok", "মাইক্রোফোনের অনুমতি আছে");
  } catch (e) { row("warn", "মাইক্রোফোন ব্যবহার করা যাচ্ছে না", e.name === "NotAllowedError" ? "ব্রাউজারে মাইক্রোফোনের অনুমতি দিন।" : String(e.name)); }
}

async function checkSw() {
  if (!("serviceWorker" in navigator)) return;
  const regs = await navigator.serviceWorker.getRegistrations().catch(() => []);
  const keys = await (self.caches ? caches.keys() : []);
  dump.sw = { registrations: regs.length, caches: keys };
  if (keys.length > 1) row("warn", "পুরনো ক্যাশ জমে আছে", keys.join(", ") + "। সাইট একবার রিলোড করুন, না হলে ব্রাউজারের Site data মুছুন।");
}

btn.onclick = async () => {
  btn.disabled = true; out.innerHTML = ""; raw.hidden = true;
  if (!(await checkServer())) { btn.disabled = false; return; }
  const user = await checkLogin();
  const cfg = await checkConfig(user);
  await checkToken(user);
  await checkSocket(cfg);
  await checkLoopback();
  await checkIce(cfg);
  await checkMedia();
  await checkSw();
  raw.textContent = "প্রযুক্তিগত তথ্য (সাপোর্টের জন্য কপি করুন):\n" + JSON.stringify(dump, null, 1);
  raw.hidden = false; btn.disabled = false;
};
