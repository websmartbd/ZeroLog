"use strict";
/* ---------- Settings drawer: photo, name, theme, log out ---------- */
function paintMe(){
  if(!me)return;
  $("meAv").innerHTML=av(me.name,36,false,me.id);$("meAv").title=me.name;
  $("phAv").innerHTML=av(me.name,76,false,me.id);$("pfN").textContent=me.name;$("nmT").textContent=me.name;
  $("phRm").classList.toggle("hide",!me.photo);
}
const fmtBytes=n=>n<1024?n+" B":n<1048576?(n/1024).toFixed(0)+" KB":n<1073741824?(n/1048576).toFixed(1)+" MB":(n/1073741824).toFixed(1)+" GB";
const plural=(n,w)=>n.toLocaleString()+" "+w+(n===1?"":"s");
let stTok=0,stLive;
// repaints storage (debounced) whenever something is saved or deleted while settings are open
function liveStorage(){if($("drw").classList.contains("hide"))return;clearTimeout(stLive);stLive=setTimeout(paintStorage,250)}
async function storageTotals(){
  let txt=0,n=0,md={m:0,mn:0,f:0,fn:0};
  try{txt=new Blob([JSON.stringify({chats,store})]).size;n=Object.values(store).reduce((a,l)=>a+(l||[]).filter(m=>!m.file).length,0)}catch{}
  try{md=await idb.sizes()}catch{}
  return{txt,n,md,tot:txt+md.m+md.f};
}
// removes data nothing points to any more: empty conversations (with their cached profile photo),
// undeliverable queues for people who are gone, and photos/videos/files whose message was deleted
async function cleanStorage(){
  const b=$("stCl");if(b.disabled)return;b.disabled=true;b.lastChild.textContent="Cleaning…";
  try{
    const before=(await storageTotals()).tot;
    if(!LINKED()){
      const known=new Set(users.map(u=>u.id));
      for(const cid of new Set([...Object.keys(chats),...Object.keys(store)])){
        const l=(store[cid]||[]).filter(Boolean),c=chats[cid],oid=cid.split("_").find(x=>x!==me.id);
        if(l.length)store[cid]=l;else delete store[cid];
        if(c)c.typing={};
        if(!l.length&&!(c?.ctl?.length)&&!c?.pk&&!c?.photo&&!(c?.gone?.length)&&cid!==curCid)delete chats[cid];
      }
      await saveNow();
    }
    const live=new Set();for(const l of Object.values(store))for(const m of l||[])live.add(m.id);
    try{for(const k of await idb.keys("media"))if(!live.has(k)&&!recv[k]&&!lkRecv[k])dropMedia(k)}catch{}
    await sleep(300);
    const freed=Math.max(0,before-(await storageTotals()).tot);
    toast(freed?"Freed "+fmtBytes(freed):"Nothing to clean up");
    renderList();
  }finally{b.disabled=false;b.lastChild.textContent="Clean up unused data";paintStorage()}
}
$("stCl").onclick=cleanStorage;
async function paintStorage(){
  const tok=++stTok;
  const {txt,n,md}=await storageTotals();
  let u=0,q=0;try{const e=await navigator.storage.estimate();u=e.usage||0;q=e.quota||0}catch{}
  if(tok!==stTok)return;
  const tot=txt+md.m+md.f;
  $("stT").textContent=fmtBytes(tot);
  $("stS").textContent=q?fmtBytes(Math.max(0,q-u))+" free":"";
  [txt,md.m,md.f].forEach((v,i)=>{const el=$("stBar").children[i];el.hidden=!v;el.style.flexGrow=v;el.style.flexBasis="0"});
  $("stC").textContent=fmtBytes(txt);$("stCn").textContent=plural(n,"message");
  $("stM").textContent=fmtBytes(md.m);$("stMn").textContent=md.mn?plural(md.mn,"item"):"";
  $("stFl").textContent=fmtBytes(md.f);$("stFn").textContent=md.fn?plural(md.fn,"file"):"";
}
function openDrawer(){
  if(!me)return;paintMe();editName(false);paintTheme();paintStorage();paintDevs();paintLock();
  $("drw").classList.remove("hide");$("drw").setAttribute("aria-hidden","false");
  if(!history.state?.drw)history.pushState({...(history.state||{}),drw:1},"");
}
function hideDrawer(){$("drw").classList.add("hide");$("drw").setAttribute("aria-hidden","true")}
function closeDrawer(){if(history.state?.drw)history.back();else hideDrawer()}
$("meAv").onclick=openDrawer;$("drwX").onclick=closeDrawer;
addEventListener("popstate",()=>{if(!history.state?.drw&&!$("drw").classList.contains("hide"))hideDrawer()});
addEventListener("keydown",e=>{if(e.key==="Escape"&&!$("drw").classList.contains("hide")&&$("dlg").classList.contains("hide"))closeDrawer()});
function saveMe(){storeMe();paintMe();if(LINKED())lkSend({t:"lk-me",name:me.name,photo:me.photo||""});else lkPush();beatNow();Object.values(conns).forEach(c=>{if(c.open&&c.auth)sendProf(c)});renderList();if(cur)renderMsgs()}
// name: shown with a pencil; tap it to edit, tick to save, cross (or Esc) to cancel
function editName(on){
  $("pnV").classList.toggle("hide",on);$("nmF").classList.toggle("hide",!on);
  if(on){$("nmE").value=me.name;$("nmS").disabled=true;$("nmE").focus();try{const l=$("nmE").value.length;$("nmE").setSelectionRange(l,l)}catch{}}
}
$("pnE").onclick=()=>editName(true);$("nmX").onclick=()=>editName(false);
$("nmE").oninput=()=>{const v=$("nmE").value.trim();$("nmS").disabled=!v||v===me.name};
$("nmE").addEventListener("keydown",e=>{if(e.key==="Escape"){e.stopPropagation();editName(false)}});
$("nmF").onsubmit=async e=>{e.preventDefault();const v=$("nmE").value.trim().slice(0,24);if(!v)return;editName(false);if(v===me.name)return;
  if(!LINKED()){try{await api.updateName(v)}catch{return toast("Couldn't update your name. Try again.")}}
  me.name=v;saveMe();toast("Name updated")};
// profile photo: a small square copy, sent only to the people you chat with
function avatarFrom(f){return new Promise((res,rej)=>{
  const i=new Image(),u=URL.createObjectURL(f);
  i.onload=()=>{URL.revokeObjectURL(u);const S=192,c=document.createElement("canvas");c.width=c.height=S;
    const m=Math.min(i.width,i.height),g=c.getContext("2d");g.fillStyle="#fff";g.fillRect(0,0,S,S);
    g.drawImage(i,(i.width-m)/2,(i.height-m)/2,m,m,0,0,S,S);
    let q=.82,d=c.toDataURL("image/jpeg",q);while(d.length>30000&&q>.3){q-=.12;d=c.toDataURL("image/jpeg",q)}
    d.length<=30000?res(d):rej()};
  i.onerror=()=>{URL.revokeObjectURL(u);rej()};i.src=u;
})}
$("phB").onclick=()=>$("phF").click();
$("phF").onchange=async()=>{
  const f=$("phF").files[0];$("phF").value="";if(!f)return;
  try{me.photo=await avatarFrom(f)}catch{return toast("Couldn't use that photo")}
  saveMe();toast("Profile photo updated");
};
$("phRm").onclick=()=>{delete me.photo;saveMe();toast("Profile photo removed")};
// theme
const TH_KEY="chatly_theme";
const getTheme=()=>{try{const t=localStorage.getItem(TH_KEY);return t==="light"||t==="dark"?t:"system"}catch{return"system"}};
function applyTheme(t){
  if(t==="system")delete document.documentElement.dataset.theme;else document.documentElement.dataset.theme=t;
  $("tc").content=getComputedStyle(document.documentElement).getPropertyValue("--bg").trim()||"#fff";
}
function paintTheme(){const t=getTheme();[...$("thm").children].forEach(b=>{b.classList.toggle("on",b.dataset.t===t);b.setAttribute("aria-checked",b.dataset.t===t)})}
$("thm").onclick=e=>{const b=e.target.closest("[data-t]");if(!b)return;try{localStorage.setItem(TH_KEY,b.dataset.t)}catch{}applyTheme(b.dataset.t);paintTheme()};
matchMedia("(prefers-color-scheme: dark)").addEventListener?.("change",()=>applyTheme(getTheme()));
applyTheme(getTheme());

function start(m){
  if(me)return;me=m;
  storeMe();
  navigator.storage?.persist?.().catch(()=>{});
  save();
  $("login").classList.add("hide");$("app").classList.remove("hide");
  paintMe();
  listLoading=!LINKED();renderList();setTimeout(()=>{if(listLoading){listLoading=false;renderList()}},10000);
  document.body.classList.toggle("linked",LINKED());
  authReady.then(()=>{if(!me)return;
  let gotSnap=false;
  beatNow=LINKED()?()=>{}:()=>api.heartbeat().then(()=>netOk("write")).catch(e=>{if(e?.code==="banned")kicked();else netErr(e,"write")});
  const beat=()=>beatNow();beat();setInterval(beat,45000);
    if(!LINKED())addEventListener("pagehide",leave);
  document.addEventListener("visibilitychange",()=>{if(!document.hidden){beat();markSeen()}});
  if(!LINKED())watchContacts();else gotSnap=true;
  },()=>{});
  setInterval(()=>{renderList();if(cur)renderHead()},30000);
  setInterval(flushAll,4000);
  peerReady.then(()=>{if(!me)return;if(typeof Peer==="undefined")netErr({code:"peerjs"},"peer");else try{LINKED()?initLinkPeer():initPeer()}catch(e){netErr(e,"peer")}});
  updBell();
  addEventListener("pageshow",e=>{if(e.persisted)location.reload()});
  if("serviceWorker"in navigator){
    navigator.serviceWorker.register("sw.js").catch(()=>{});
    navigator.serviceWorker.addEventListener("message",e=>{if(e.data?.open)openByCid(e.data.open)});
  }
}

