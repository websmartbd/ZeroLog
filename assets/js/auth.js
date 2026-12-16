"use strict";
const LS_ME="chatly_me";
const idb=(()=>{let p;
  const open=()=>p=p||new Promise((res,rej)=>{const r=indexedDB.open("chatly",1);r.onupgradeneeded=()=>{r.result.createObjectStore("kv");r.result.createObjectStore("media")};r.onsuccess=()=>res(r.result);r.onerror=()=>rej(r.error)});
  const run=async(st,mode,fn)=>{const d=await open();return new Promise((res,rej)=>{const t=d.transaction(st,mode),r=fn(t.objectStore(st));t.oncomplete=()=>res(r?.result);t.onerror=t.onabort=()=>rej(t.error)})};
  return{
    get:(st,k)=>run(st,"readonly",o=>o.get(k)).then(unseal),
    // with app lock on, everything except the signing key is encrypted before it is written
    put:(st,k,v,g)=>(async()=>{const x=encKey&&k!=="sig"?await seal(v):v;if(g!==undefined&&g!==saveGen)return;return run(st,"readwrite",o=>o.put(x,k))})().finally(()=>liveStorage()),
    del:(st,k)=>run(st,"readwrite",o=>o.delete(k)).finally(()=>liveStorage()),
    // raw write with no encryption step (app-lock re-key prepares values itself)
    putRaw:(st,k,v)=>run(st,"readwrite",o=>o.put(v,k)),
    keys:st=>run(st,"readonly",o=>o.getAllKeys()),
    // adds up saved photos/videos and other files separately
    sizes:async()=>{const d=await open();return new Promise((res,rej)=>{
      const o={m:0,mn:0,f:0,fn:0},t=d.transaction("media","readonly"),r=t.objectStore("media").openCursor();
      r.onsuccess=()=>{const c=r.result;if(!c)return;const v=c.value,z=v?.__e?(v.sz||v.d?.byteLength||0):(v?.size||0);
        if(/^(image|video)\//.test((v?.__e?v.ty:v?.type)||"")){o.m+=z;o.mn++}else{o.f+=z;o.fn++}c.continue()};
      t.oncomplete=()=>res(o);t.onerror=t.onabort=()=>rej(t.error)})},
    wipe:async()=>{saveGen++;encKey=null;oldKey=null;try{localStorage.removeItem("chatly_lock")}catch{}try{(await p)?.close()}catch{}p=null;await new Promise(r=>{const q=indexedDB.deleteDatabase("chatly");q.onsuccess=q.onerror=q.onblocked=()=>r()})}
  };
})();
let saveT,saveGen=0;
function save(){clearTimeout(saveT);saveT=setTimeout(saveNow,300)}
function saveNow(){clearTimeout(saveT);if(!me)return;if(!LINKED())lkPush();const g=saveGen;return idb.put("kv","state",{chats,store},g).catch(e=>{console.warn(e);toast("Couldn't save on this device. Storage may be full.")})}
addEventListener("pagehide",()=>saveNow());
// marks us offline right away (instead of waiting for the heartbeat to go stale)
const leave=()=>{if(me&&!LINKED())api.heartbeat(true,true).catch(()=>{})};
let beatNow=()=>{};
let askQ=Promise.resolve();
function ask(title,body,ok){const run=()=>new Promise(res=>{
  $("dlgT").textContent=title;$("dlgP").textContent=body;$("dlgOk").textContent=ok;$("dlg").classList.remove("hide");
  const done=v=>{$("dlg").classList.add("hide");removeEventListener("keydown",key,true);res(v)};
  const key=e=>{if(e.key==="Escape"){e.stopPropagation();done(false)}else if(e.key==="Enter"){e.preventDefault();done(true)}};
  addEventListener("keydown",key,true);
  $("dlgOk").onclick=()=>done(true);$("dlgNo").onclick=()=>done(false);
  $("dlg").onclick=e=>{if(e.target.id==="dlg")done(false)};
});const p=askQ.then(run,run);askQ=p.catch(()=>{});return p}
// styled notice (replaces the browser's plain alert box)
const notice=(icon,title,body,bad)=>new Promise(res=>{
  $("noteI").className="modal-ic"+(bad?" bad":"");$("noteI").innerHTML=ic(icon);
  $("noteT").textContent=title;$("noteP").textContent=body;$("note").classList.remove("hide");
  const done=()=>{$("note").classList.add("hide");removeEventListener("keydown",key,true);res()};
  const key=e=>{if(e.key==="Escape"||e.key==="Enter"){e.preventDefault();e.stopPropagation();done()}};
  addEventListener("keydown",key,true);$("noteOk").onclick=done;$("noteOk").focus();
});
async function kicked(){
  if(!me)return;
  clearTimeout(saveT);me=null;
  try{localStorage.removeItem(LS_ME)}catch{}
  try{peer?.destroy()}catch{}
  await idb.wipe();
  await notice("ban","Access removed","The admin has removed your access to ZeroLog. You've been logged out and the chats on this device were deleted.",true);
  location.reload();
}
$("out").onclick=async()=>{
  if(LINKED()){
    if(!await ask("Unlink this device?","Chats will be removed from this device. Your computer keeps everything.","Unlink"))return;
    try{hostC?.send({t:"lk-out"})}catch{}await sleep(300);return lkLocalOut();
  }
  if(!await ask("Log out?","All chats, photos, videos and files on this device will be deleted. Linked devices will be unlinked.","Log out"))return;
  Object.values(lkConns).forEach(c=>{try{c.send({t:"lk-bye"})}catch{}});try{localStorage.removeItem(LK_KEY)}catch{}await sleep(200);
  clearTimeout(saveT);
  await api.heartbeat(true).catch(()=>{});
  // Revoke linked devices server-side so their certificates die with the session.
  for(const d of lkDevs)await api.revokeDevice(null,d.pk).catch(()=>{});
  me=null;
  try{localStorage.removeItem(LS_ME)}catch{}
  try{peer?.destroy()}catch{}
  await signOut().catch(()=>{});
  await idb.wipe();location.reload();
};

