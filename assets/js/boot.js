"use strict";
/* ---------- Boot: runs last, after everything above is defined ---------- */
async function boot(){
  // one tab at a time, so two tabs never overwrite each other's saved chats
  if(navigator.locks){
    const got=await new Promise(res=>navigator.locks.request("chatly-tab",{ifAvailable:true},l=>{res(!!l);return l?new Promise(()=>{}):null}));
    if(!got){
      $("lf").innerHTML=`<div class="mark">${ic("msg")}</div><h1>Already open</h1><p>ZeroLog is open in another tab. Close it, then reload this one.</p><button type="button" class="btn" id="rl">Reload</button>`;
      $("rl").onclick=()=>location.reload();$("login").classList.remove("hide");return;
    }
  }
  let m=null;
  try{m=JSON.parse(localStorage.getItem(LS_ME)||"null")}catch{}
  if(lockOn()){await unlockScreen();if(m?.__e){try{m=await openLS(m)}catch{m=null}}}
  else if(m?.__e)m=null;
  // phones linked by the older version can't verify the computer: link again
  if(m?.linked&&(!m.linked.hpk||m.linked.secret||!m.linked.certExp)){await idb.wipe();try{localStorage.removeItem(LS_ME)}catch{}m=null}
  // Session check (network) and local data (IndexedDB) load in parallel
  // instead of one after the other, so a slow server no longer delays
  // reading keys/chats from disk. Nothing is shown until both finish.
  // Phones linked by QR have no account of their own; everyone else must
  // be signed in. Never wait forever: if the server is slow or blocked,
  // don't hang on a white screen. A timeout is NOT a sign-out, so saved
  // chats are kept and only a real "signed out" answer wipes them.
  const TIMEOUT=Symbol();
  const authWait=m?.linked?Promise.resolve(null)
    :Promise.race([typeof authReady!=="undefined"?authReady:null,new Promise(r=>setTimeout(()=>r(TIMEOUT),8000))]);
  const localWait=(async()=>{
    try{await loadKeys()}catch(e){console.warn(e)}
    try{const l=await idb.get("kv","links");if(Array.isArray(l))lkDevs=l;else{const o=JSON.parse(localStorage.getItem(LK_KEY)||"null");if(Array.isArray(o)){lkDevs=o;idb.put("kv","links",o).catch(()=>{})}}localStorage.removeItem(LK_KEY)}catch{}
    if(m){try{const s=await idb.get("kv","state");chats=s?.chats||{};store=s?.store||{}}catch(e){console.warn(e)}}
  })();
  const [u]=await Promise.all([authWait,localWait]);
  if(!m?.linked&&m){
    await idb.put("kv","owner",m.id).catch(()=>{});
    // keep chats until we know who signs in; a different/signed-out
    // account must never see the previous account's local state
    if(u!==TIMEOUT&&(!u||u.id!==m.id||!m.username)){m=null;chats={};store={}}
  }
  Object.values(chats).forEach(c=>{c.typing={};c.ctl=c.ctl||[]});
  const lk=parseLink(location.hash||("#"+pendingOpen));
  if(lk){pendingOpen="";history.replaceState(null,"",location.pathname+location.search)}
  if(m?.id&&m?.name)start(m);
  else{$("login").classList.remove("hide");if(lk)linkFrom(lk)}
}
boot().catch(e=>{console.error(e);$("login").classList.remove("hide")}).finally(()=>document.body.classList.add("ready"));
// safety net: never leave the loading screen on forever
setTimeout(()=>document.body.classList.add("ready"),12000);
