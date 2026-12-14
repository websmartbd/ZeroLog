"use strict";
/* ---------- Linked devices ----------
   The computer stays the main device. A phone links by scanning a QR code
   (one-time key, valid 2 minutes) and connects straight to the computer.
   The computer only accepts it when both are on the same local network,
   then keeps the phone's copy of every chat up to date. Anything done on
   the phone (send, react, delete, read) is passed to the computer, which
   delivers it. */
const LINKED=()=>!!me?.linked;
const LK_KEY="chatly_links",JSQR="assets/vendor/jsQR.js",QRGEN="assets/vendor/qrcode.js";
const loadScript=src=>new Promise((res,rej)=>{const s=document.createElement("script");s.src=src;s.onload=res;s.onerror=rej;document.head.appendChild(s)});
const parseLink=t=>{const x=/#link=([A-Za-z0-9-]{1,64})\.([a-z0-9]{6,40})\.([A-Za-z0-9_-]{22})/.exec(String(t||""));return x?{host:x[1],key:x[2],fp:x[3]}:null};
const devName=()=>{const u=navigator.userAgent;return /iPhone/.test(u)?"iPhone":/iPad/.test(u)?"iPad":/Android/.test(u)?"Android phone":"Browser"};
const fixBuf=b=>ArrayBuffer.isView(b)?b.buffer.slice(b.byteOffset,b.byteOffset+b.byteLength):b;
const waitBuf=async c=>{while(c.open&&((c.dataChannel?.bufferedAmount||0)>2*1048576||(c.bufferSize||0)>4))await sleep(20)};
// true only when the direct connection uses local addresses on both ends (same Wi-Fi / LAN)
// Is the direct connection inside one local network?
// Phones often see the computer as "prflx" (peer-reflexive) or as a hidden ".local" name even on the
// same Wi-Fi, so instead of the candidate type we look at the addresses actually used: private IPv4,
// IPv6 local / same /64 prefix, or mDNS names count as local. Relayed or public (srflx) paths don't.
const privIp=x=>/\.local$/i.test(x)||/^(10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.|169\.254\.)/.test(x)||/^(f[cd]|fe80)/i.test(x);
const v6net=x=>x.includes(":")?x.toLowerCase().split(":").slice(0,4).join(":"):"";
async function lanInfo(c){
  for(let k=0;k<15;k++){
    try{
      const st=await c.peerConnection.getStats();let pair=null;
      st.forEach(r=>{if(r.type==="transport"&&r.selectedCandidatePairId)pair=st.get(r.selectedCandidatePairId)});
      if(!pair)st.forEach(r=>{if(!pair&&r.type==="candidate-pair"&&r.state==="succeeded"&&(r.selected||r.nominated))pair=r});
      if(!pair)st.forEach(r=>{if(!pair&&r.type==="candidate-pair"&&r.state==="succeeded")pair=r});
      const a=pair&&st.get(pair.localCandidateId),b=pair&&st.get(pair.remoteCandidateId);
      if(a&&b){
        const A=a.address||a.ip||"",B=b.address||b.ip||"",ta=a.candidateType,tb=b.candidateType;
        const local=(t,x)=>t!=="relay"&&t!=="srflx"&&!!x&&privIp(x);
        const ok=(local(ta,A)&&local(tb,B))||(ta!=="relay"&&tb!=="relay"&&!!v6net(A)&&v6net(A)===v6net(B));
        return{ok,info:`${ta} ${A||"?"} ↔ ${tb} ${B||"?"}`};
      }
    }catch{}
    await sleep(400);
  }
  return{ok:false,info:"no connection stats"};
}
async function sameLan(c){const r=await lanInfo(c);console.info("[ZeroLog link] network check:",r.ok?"same network":"different network","—",r.info);return r.ok}

/* --- on the computer --- */
let lkDevs=[];
const lkConns={},lkRecv={};let lkOffer=null,qrTick=null;
const saveDevs=()=>{idb.put("kv","links",lkDevs).catch(()=>{});paintDevs()};
function lkAll(d,except){Object.values(lkConns).forEach(x=>{if(x!==except&&x.open)try{x.send(d)}catch{}})}
function lkPush(only){
  const list=only?[only]:Object.values(lkConns).filter(c=>c.open);if(!list.length||!me)return;
  const snap={t:"lk-snap",me:{id:me.id,name:me.name,photo:me.photo||""},chats,store};
  list.forEach(c=>{try{c.send(snap)}catch{}});
}
function wireLink(c){
  const md=c.metadata||{};
  // Metadata travels through the signalling server, so it carries NOTHING
  // secret: only the intent. Proof happens over the encrypted data channel.
  if(md.lk!=="pair"&&md.lk!=="dev"){try{c.close()}catch{}return}
  let stage=0,dpk="",dn="Phone",chal="";
  const no=why=>{try{c.send({t:"lk-no",why})}catch{}setTimeout(()=>{try{c.close()}catch{}},400)};
  setTimeout(()=>{if(lkConns[c.peer]!==c)try{c.close()}catch{}},30000);
  c.on("data",async d=>{
    if(lkConns[c.peer]===c)return onLink(c,d);
    if(!d||typeof d!=="object"||!me)return;
    try{
      if(stage===0&&d.t==="lk-hello"){
        if(typeof d.n!=="string"||d.n.length>80||typeof d.dpk!=="string"||d.dpk.length>120)return no("auth");
        dpk=d.dpk;dn=String(d.dn||"Phone").slice(0,40);stage=1;
        if(!await sameLan(c)){toast("A phone tried to link from a different network");return no("net")}
        chal=rid()+rid();
        c.send({t:"lk-hi",pk:myPk,s:await signStr(`chatly-link|${d.n}|${me.id}|${c.peer}`),chal});
        return;
      }
      if(stage!==1||d.t!=="lk-proof")return no("auth");
      stage=2;
      // The device key signature is mandatory in both cases.
      if(!await verifySig(dpk,String(d.sig||""),`chatly-link-dev|${chal}|${me.id}|${c.peer}`))return no("auth");
      let dev;
      if(md.lk==="pair"){
        if(!lkOffer||Date.now()>lkOffer.exp)return no("auth");
        // Proof of holding the QR key, without sending the key itself.
        const want=await hmacStr(lkOffer.key,`chatly-pair|${chal}|${c.peer}|${dpk}`);
        if(!eqStr(want,String(d.hmac||"")))return no("auth");
        if(!await ask("Link this device?",`"${dn}" wants to link to your account and copy your chats. Only allow it if this is your phone, on your Wi-Fi.`,"Link device"))return no("auth");
        lkOffer=null;closeQr();
        dev={lid:c.peer,name:dn,pk:dpk};
        lkDevs=lkDevs.filter(x=>x.lid!==dev.lid&&x.pk!==dpk);lkDevs.push(dev);
        toast("Device linked");
      }else{
        dev=lkDevs.find(x=>x.lid===c.peer&&x.pk===dpk);
        if(!dev)return no("auth");
        // Server revocation check: unlinking anywhere kills this device.
        let v=null,verr=false;
        try{v=await api.verifyDevice(me.id,dpk)}catch{verr=true}
        if(verr)return no("retry"); // server unreachable: keep the device, phone retries
        if(!v?.valid){lkDevs=lkDevs.filter(x=>x!==dev);saveDevs();return no("auth")}
      }
      // Register/refresh on the server (30-day cert expiry) and issue cert.
      const reg=await api.registerDevice("linked",dpk,dev.name,{ts:+d.regTs||0,sig:String(d.regSig||"")}).catch(()=>null);
      const exp=reg?.device?.certExpiresAt||(Date.now()+30*86400e3);
      dev.certExp=exp;dev.seen=Date.now();
      lkConns[c.peer]=c;saveDevs();
      c.send({t:"lk-cert",cert:await signStr(`chatly-dev|${me.id}|${c.peer}|${dpk}|${exp}`),exp});
      c.send({t:"lk-ok"});
      lkPush(c);
    }catch(e){console.warn(e);no("auth")}
  });
  c.on("close",()=>{if(lkConns[c.peer]===c){delete lkConns[c.peer];const d=lkDevs.find(x=>x.lid===c.peer);if(d){d.seen=Date.now();saveDevs()}}});
  c.on("error",()=>{});
}
async function lkSendBlob(c,id){
  let b=null;try{b=await idb.get("media",id)}catch{}
  if(!b){try{c.send({t:"lk-nob",id})}catch{}return}
  const n=Math.max(1,Math.ceil(b.size/CH));
  try{c.send({t:"lk-bh",id,n,type:b.type})}catch{return}
  for(let i=0;i<n;i++){if(!c.open)return;const buf=await b.slice(i*CH,(i+1)*CH).arrayBuffer();await waitBuf(c);try{c.send({t:"lk-fc",id,i,b:buf})}catch{return}}
}
function lkUnlink(lid){
  const dev=lkDevs.find(d=>d.lid===lid);
  if(dev?.pk)api.revokeDevice(null,dev.pk).catch(()=>{});
  const c=lkConns[lid];if(c){try{c.send({t:"lk-bye"})}catch{}setTimeout(()=>{try{c.close()}catch{}},300);delete lkConns[lid]}
  lkDevs=lkDevs.filter(d=>d.lid!==lid);saveDevs();
}
async function onLink(c,d){
  if(!d||typeof d!=="object"||!me)return;
  if(d.t==="lk-get")return lkSendBlob(c,String(d.id));
  if(d.t==="lk-take"){
    const ic=incoming;if(!ic||ic._dev||!lkDevs.find(x=>x.lid===c.peer)?.pk)return;
    ctlNow(ic.peer,{t:"fwd",to:c.peer});
    incoming=null;dropIncoming=null;ring(false);clearTimeout(noAns);hideCall();lkAll({t:"lk-stop"},c);
    setTimeout(()=>{try{ic.close()}catch{}},15000);return;
  }
  if(d.t==="lk-decline"){if(incoming){ctlNow(incoming.peer,{t:"cd"});dropIncoming?.()}return}
  if(d.t==="lk-out"){lkUnlink(c.peer);return}
  if(d.t==="lk-me"){const n=String(d.name||"").trim().slice(0,24);if(n&&n!==me.name){me.name=n;api.updateName(n).catch(()=>{})}if(okPhoto(d.photo))me.photo=d.photo;else delete me.photo;saveMe();return}
  if(d.t==="lk-typ"){const x=conns[String(d.to)];if(x?.open&&x.auth)try{x.send({t:"typ",v:!!d.v})}catch{}return}
  if(d.t==="lk-msg"&&d.m?.id&&d.uid){
    const uid=String(d.uid),cid=cidOf(me.id,uid),x=d.m;
    if(uid===me.id||!safeId(uid)||!safeId(x.id)||!contacts.has(uid)||findMsg(cid,x.id)||lkRecv[x.id])return;
    const m={id:String(x.id),from:me.id,text:String(x.text||"").slice(0,4000),at:+x.at||Date.now(),pending:true};
    if(x.type==="call")Object.assign(m,{type:"call",video:!!x.video,missed:!!x.missed,dur:+x.dur||0});
    if(x.reply&&safeId(x.reply.id)&&safeId(x.reply.from))m.reply={id:x.reply.id,from:x.reply.from,text:String(x.reply.text||"").slice(0,140)};
    const u={id:uid,name:String(d.name||"").slice(0,24)||nameOf(uid)};
    if(x.file){
      const f=x.file,size=+f.size||0,n=f.n|0,type=String(f.type||"application/octet-stream").slice(0,100);
      if(!(size>0&&size<=MAXF&&n>0&&n<=Math.ceil(MAXF/CH)+1))return;
      m.file={name:String(f.name||"file").slice(0,120),type,size,kind:kindOf(type),n};m.have=true;
      if(n!==Math.ceil(size/CH))return;
      if(Object.keys(lkRecv).length>=6||Object.values(lkRecv).reduce((a,r)=>a+r.m.file.size,0)+size>400*1048576){try{c.send({t:"lk-nack",id:m.id})}catch{}return}
      lkRecv[m.id]={m,u,cid,parts:new Array(n),got:0,bytes:0,at:Date.now(),
        timer:setTimeout(()=>{if(lkRecv[m.id]){delete lkRecv[m.id];try{c.send({t:"lk-nack",id:m.id})}catch{}}},90000)};return;
    }
    addMine(cid,u,m);flush(uid);return;
  }
  if(d.t==="lk-up"){
    const r=lkRecv[d.id],b=fixBuf(d.b),i=d.i|0;if(!r||!(b instanceof ArrayBuffer)||i<0||i>=r.parts.length||r.parts[i]||b.byteLength!==Math.min(CH,r.m.file.size-i*CH))return;
    r.parts[i]=b;r.bytes+=b.byteLength;if(r.bytes>r.m.file.size){clearTimeout(r.timer);delete lkRecv[d.id];return}
    if(++r.got<r.parts.length)return;clearTimeout(r.timer);delete lkRecv[d.id];
    const blob=new Blob(r.parts,{type:r.m.file.kind==="file"?"application/octet-stream":r.m.file.type});
    try{await idb.put("media",r.m.id,blob)}catch{return toast("Not enough storage on this device")}
    urls[r.m.id]=URL.createObjectURL(blob);addMine(r.cid,r.u,r.m);flush(r.u.id);return;
  }
  const cid=String(d.cid||"");if(!cid.split("_").includes(me.id))return;
  const oid=cid.split("_").find(x=>x!==me.id),ch=chats[cid];if(!oid)return;
  if(d.t==="lk-rx"){const m=findMsg(cid,String(d.id));if(!m)return;const k=REACTS.includes(d.k)?d.k:null;m.reactions=m.reactions||{};if(k)m.reactions[me.id]=k;else delete m.reactions[me.id];send(oid,{t:"rx",id:m.id,k});changed(cid)}
  else if(d.t==="lk-del"){const m=findMsg(cid,String(d.id));if(!m)return;store[cid]=store[cid].filter(x=>x!==m);if(m.file)dropMedia(m.id);if(d.all&&m.from===me.id)send(oid,{t:"del",id:m.id});refreshLast(cid);changed(cid)}
  else if(d.t==="lk-retry"){const m=findMsg(cid,String(d.id));if(m&&m.from===me.id){m.failed=false;m.pending=true;changed(cid);flush(oid)}}
  else if(d.t==="lk-seen"&&ch){ch.unread[me.id]=0;const at=+d.at||0;if(at>(ch.seenSent||0)){ch.seenSent=at;send(oid,{t:"seen",at})}changed(cid)}
  else if(d.t==="lk-delchat"){(store[cid]||[]).forEach(m=>{if(m.file)dropMedia(m.id)});delete chats[cid];delete store[cid];if(curCid===cid)closeChat();changed(cid)}
}
function paintDevs(){
  const g=$("lkGrp");if(!g)return;g.querySelectorAll(".lkdev").forEach(e=>e.remove());
  $("lkAdd").insertAdjacentHTML("beforebegin",lkDevs.map(d=>{const on=lkConns[d.lid]?.open;return `<div class="srow lkdev">${ic("mobile")}<div class="stx"><b>${esc(d.name)}</b><small>${on?"Connected now":d.seen?"Last active "+ago(d.seen):"Not connected"}</small></div><button type="button" class="ib pen" data-un="${esc(d.lid)}" title="Unlink" aria-label="Unlink ${esc(d.name)}">${ic("x")}</button></div>`}).join(""));
}
$("lkGrp").onclick=async e=>{const b=e.target.closest("[data-un]");if(!b)return;const d=lkDevs.find(x=>x.lid===b.dataset.un);if(d&&await ask("Unlink "+d.name+"?","Chats will be removed from that device.","Unlink")){lkUnlink(d.lid);toast("Device unlinked")}};
async function openQr(){
  if(!peer?.open)return toast("Still connecting. Try again in a moment.");
  $("qrBox").innerHTML="";$("qrTm").textContent="";$("qrm").classList.remove("hide");
  if(typeof qrcode==="undefined"){try{await loadScript(QRGEN)}catch{closeQr();return toast("Couldn't load the QR code. Check the internet connection.")}}
  newQr();
}
async function newQr(){
  lkOffer={key:rid(),exp:Date.now()+120000};const fp=await fpOf(myPk);
  const q=qrcode(0,"M");q.addData(location.origin+location.pathname+"#link="+me.id+"."+lkOffer.key+"."+fp);q.make();
  $("qrBox").innerHTML=q.createSvgTag({cellSize:4,margin:0,scalable:true});
  clearInterval(qrTick);
  const tk=()=>{if(!lkOffer)return;const s=Math.max(0,Math.ceil((lkOffer.exp-Date.now())/1000));if(!s)return newQr();$("qrTm").textContent=`New code in ${Math.floor(s/60)}:${String(s%60).padStart(2,"0")}`};
  tk();qrTick=setInterval(tk,1000);
}
function closeQr(){clearInterval(qrTick);lkOffer=null;$("qrm").classList.add("hide")}
$("lkAdd").onclick=openQr;$("qrX").onclick=closeQr;$("qrm").onclick=e=>{if(e.target.id==="qrm")closeQr()};

/* --- on the phone --- */
let hostC=null,hostIds=new Set(),lkTimer=null,scanStream=null,scanning=false,lkNet=false;
const lkSent=new Set(),lkWant={};
const lkSend=d=>{try{if(hostC?.open&&hostC._ok)hostC.send(d)}catch{}};
function lkStatus(s){
  const el=$("lkBar");if(!el)return;
  const t={check:["","Connecting to your computer…"],wait:["bad","Can't reach your computer. Keep ZeroLog open on it and stay on the same Wi-Fi."],net:["bad","Your phone and computer are on different networks. Join the same Wi-Fi to sync."]}[s];
  el.classList.toggle("hide",!t);if(!t)return;
  el.className="lkbar"+(t[0]?" "+t[0]:"");el.innerHTML=ic(t[0]?"wifi":"mobile")+`<span>${t[1]}</span>`;
}
function lkLocalOut(msg){
  clearTimeout(saveT);clearInterval(lkTimer);me=null;
  try{localStorage.removeItem(LS_ME)}catch{}try{peer?.destroy()}catch{}
  idb.wipe().then(async()=>{if(msg)await notice("mobile","Device unlinked",msg+" The chats on this device were removed.");location.reload()});
}
function wireHost(c){
  hostC=c;lkSent.clear();
  let chain=Promise.resolve();
  c.on("data",d=>{chain=chain.then(()=>onHost(d,c)).catch(e=>console.warn(e))});
  c.on("close",()=>{if(hostC===c){hostC=null;if(lkRinging){ring(false);lkRinging=null;hideCall()}lkStatus(lkNet?"net":"wait")}});
  c.on("error",()=>{});
}
function lkDial(){
  if(!LINKED()||!peer?.open||hostC)return;
  const L=me.linked,n=rid()+rid(),c=peer.connect(L.host,{reliable:true,metadata:{lk:"dev"}});if(!c)return;
  c._n=n;c._ok=false;wireHost(c);
  c.on("open",async()=>{
    try{c.send({t:"lk-hello",n,dpk:myPk,dn:devName()})}catch{}
    if(!await sameLan(c)&&hostC===c){lkNet=true;lkStatus("net");try{c.close()}catch{}}
  });
  setTimeout(()=>{if(hostC===c&&!c._ok){hostC=null;try{c.close()}catch{}lkStatus("wait")}},20000);
}
async function initLinkPeer(){
  if(!peer){
    let o;try{o=await peerBase()}catch{netErr({code:"peer-config"},"peer");lkStatus("wait");return}
    if(peer)return initLinkPeer();
    peer=new Peer(me.linked.lid,o);
  }
  const pr=peer;
  if(!pr._lk){
    pr._lk=1;
    pr.on("open",lkDial);
    keepPeer(pr);
    pr.on("error",e=>{
      if(e.type!=="peer-unavailable")return;
      const pid=String(e.message||"").split(" ").pop();
      if(pid&&pid!==me.linked.host){const c=conns[pid];if(c&&!c.open){delete conns[pid];try{c.close()}catch{}}if(cm&&!cm.start&&cm.user?.id===pid){endCall();toast("User is offline right now")}return}
      if(hostC&&!hostC.open){try{hostC.close()}catch{}hostC=null}lkStatus("wait");
    });
    // people connect to the phone for calls; the link itself only ever goes phone → computer
    pr.on("connection",c=>c.metadata?.lk?c.close():wire(c));
    pr.on("call",async c=>{
      const w=lkTake;
      if(!w||w.from!==c.peer||call){try{c.close()}catch{}return}
      if(!await ensureAuth(c.peer)||lkTake!==w){try{c.close()}catch{}return}
      lkTake=null;clearTimeout(w.to);stream=w.stream;cm={caller:false,video:w.v,start:0};c.answer(stream,{sdpTransform:tuneSdp});bind(c,w.v);
    });
  }
  lkStatus(hostC?.open?"":"check");
  clearInterval(lkTimer);lkTimer=setInterval(lkDial,5000);
}
// a call to the computer rings here too; answering asks the caller to call this phone directly
let lkTake=null,lkRinging=null;
function lkIncoming(d){
  if(call||cm||incoming||lkTake||lkRinging||!safeId(d.from))return;
  const v=!!d.v,n=String(d.n||nameOf(d.from)).slice(0,24),label=`Incoming ${v?"video":"audio"} call`;
  if(!me.linked.cert)return;
  lkRinging=d.from;showCall(n,label,d.from);ring(true);if(document.hidden)sysNotify(n,label,"call");
  const stop=()=>{ring(false);lkRinging=null;hideCall()};
  setTimeout(()=>{if(lkRinging===d.from)stop()},45000);
  const drop=()=>{if(lkTake){clearTimeout(lkTake.to);lkTake.stream.getTracks().forEach(t=>t.stop());lkTake=null}hideCall()};
  ctrl([
    ["end","end","Decline",()=>{lkSend({t:"lk-decline"});stop()}],
    [v?"video":"phone","ok","Accept",async()=>{
      ring(false);let st;
      try{st=await media(v)}catch{lkSend({t:"lk-decline"});stop();return toast("Microphone or camera permission needed")}
      if(lkRinging!==d.from){st.getTracks().forEach(t=>t.stop());return}
      lkRinging=null;$("ks").textContent="Connecting…";
      lkTake={from:d.from,v,stream:st,to:setTimeout(()=>{if(lkTake){drop();toast("Couldn't connect the call")}},20000)};
      lkSend({t:"lk-take"});
      ctrl([["end","end","End call",drop]]);
    }]
  ]);
}
function lkFlush(uid){
  if(!hostC?.open||!hostC._ok)return;
  const cid=cidOf(me.id,uid),nm=chats[cid]?.names?.[uid]||nameOf(uid);
  for(const m of store[cid]||[]){
    if(m.from!==me.id||!m.pending||m.deleted||hostIds.has(m.id)||lkSent.has(m.id))continue;
    lkSent.add(m.id);
    try{hostC.send({t:"lk-msg",uid,name:nm,m:pack(m)})}catch{lkSent.delete(m.id);continue}
    if(m.file)lkUpload(hostC,cid,m);
  }
}
async function lkUpload(c,cid,m){
  let b=null;try{b=await idb.get("media",m.id)}catch{}if(!b){lkSent.delete(m.id);m.pending=false;m.failed=true;changed(cid);return}
  const n=m.file.n;setProg(m.id,0);
  for(let i=0;i<n;i++){
    if(!c.open){lkSent.delete(m.id);delete prog[m.id];return}
    const buf=await b.slice(i*CH,(i+1)*CH).arrayBuffer();await waitBuf(c);
    try{c.send({t:"lk-up",id:m.id,i,b:buf})}catch{lkSent.delete(m.id);return}
    setProg(m.id,(i+1)/n);
  }
}
function lkFetch(id){
  if(lkWant[id])return lkWant[id].p;if(!hostC?.open||!hostC._ok)return Promise.resolve(null);
  let res;const p=new Promise(r=>res=r);lkWant[id]={p,res,parts:null,got:0,type:""};
  try{hostC.send({t:"lk-get",id})}catch{delete lkWant[id];return Promise.resolve(null)}
  setTimeout(()=>{const w=lkWant[id];if(w){delete lkWant[id];w.res(null)}},60000);
  return p;
}
function applySnap(d){
  if(!d||typeof d.chats!=="object"||typeof d.store!=="object"||!d.chats||!d.store)return false;
  // Defensive normalization: a malformed/giant snapshot must not break
  // or OOM this phone.
  for(const k of Object.keys(d.chats))if(!d.chats[k]||typeof d.chats[k]!=="object"||Array.isArray(d.chats[k]))delete d.chats[k];
  let total=0;
  for(const k of Object.keys(d.store)){
    if(!Array.isArray(d.store[k])){delete d.store[k];continue}
    d.store[k]=d.store[k].filter(m=>m&&typeof m==="object"&&safeId(m.id)).slice(-2000);
    total+=d.store[k].length;
  }
  if(total>100000)return false;
  const old=chats,keep=[];
  for(const [cid,l] of Object.entries(store))for(const m of l||[])if(lkSent.has(m.id)||(m.pending&&!hostIds.has(m.id)&&m.from===me?.id))keep.push([cid,m]);
  chats=d.chats;store=d.store;hostIds=new Set();
  for(const l of Object.values(store))for(const m of l||[])hostIds.add(m.id);
  for(const [cid,m] of keep){if(hostIds.has(m.id))lkSent.delete(m.id);else(store[cid]=store[cid]||[]).push(m)}
  Object.values(chats).forEach(c=>{c.ctl=[];c.typing=c.typing||{};c.unread=c.unread||{}});
  if(me&&d.me){const n=String(d.me.name||"").slice(0,24),ph=okPhoto(d.me.photo)?d.me.photo:"";if((n&&n!==me.name)||(me.photo||"")!==ph){if(n)me.name=n;if(ph)me.photo=ph;else delete me.photo;storeMe();paintMe()}}
  return old;
}
let lkGcT;
function lkGc(){clearTimeout(lkGcT);lkGcT=setTimeout(async()=>{try{const ks=await idb.keys("media"),live=new Set();for(const l of Object.values(store))for(const m of l||[])live.add(m.id);for(const k of ks)if(!live.has(k))dropMedia(k)}catch{}},3000)}
async function onHost(d,c){
  if(!d||typeof d!=="object"||!LINKED()||hostC!==c)return;
  if(!c._ok){
    if(d.t==="lk-hi"&&d.pk===me.linked.hpk&&typeof d.s==="string"&&typeof d.chal==="string"&&await verifySig(d.pk,d.s,`chatly-link|${c._n}|${me.linked.host}|${me.linked.lid}`)){
      const rts=Date.now();
      c.send({t:"lk-proof",sig:await signStr(`chatly-link-dev|${d.chal}|${me.linked.host}|${me.linked.lid}`),
        regTs:rts,regSig:await signStr(`chatly-reg|${myPk}|linked|${rts}`)});
    }
    else if(d.t==="lk-cert"){if(typeof d.cert==="string"&&d.cert.length<=200&&+d.exp>Date.now()&&+d.exp<Date.now()+31*86400e3
      &&await verifySig(me.linked.hpk,d.cert,`chatly-dev|${me.linked.host}|${me.linked.lid}|${myPk}|${+d.exp}`)){me.linked.cert=d.cert;me.linked.certExp=+d.exp;storeMe()}}
    else if(d.t==="lk-ok"){c._ok=true;lkSent.clear();flushAll()}
    else if(d.t==="lk-no"){if(d.why==="net"){lkNet=true;lkStatus("net")}else if(d.why==="retry"){lkStatus("wait");try{c.close()}catch{}}else lkLocalOut("This device was unlinked from your computer.")}
    return;
  }
  if(d.t==="lk-snap"){
    const old=applySnap(d);if(!old)return;lkNet=false;
    if(!$("lkBar").classList.contains("hide"))lkStatus("");
    flushAll();save();renderList();
    if(cur){if(curCid&&!chats[curCid]&&!store[curCid])closeChat();else{renderHead();renderMsgs()}}
    updTitle();lkGc();
    for(const [cid,c] of Object.entries(chats)){
      const o=old[cid];if(!c.lastAt||c.lastFrom===me.id||!c.lastFrom||(o&&o.lastAt>=c.lastAt)||!o&&!Object.keys(old).length)continue;
      if(curCid===cid&&!document.hidden)markSeen();else alertMsg(cid,c);
    }
    return;
  }
  if(d.t==="lk-no"){if(d.why==="net"){lkNet=true;lkStatus("net")}else if(d.why==="retry")lkStatus("wait");else lkLocalOut("This device was unlinked from your computer.");return}
  if(d.t==="lk-bye")return lkLocalOut("This device was unlinked from your computer.");
  if(d.t==="lk-cert"){if(typeof d.cert==="string"&&d.cert.length<=200&&+d.exp>Date.now()&&+d.exp<Date.now()+31*86400e3
    &&await verifySig(me.linked.hpk,d.cert,`chatly-dev|${me.linked.host}|${me.linked.lid}|${myPk}|${+d.exp}`)){me.linked.cert=d.cert;me.linked.certExp=+d.exp;storeMe()}return}
  if(d.t==="lk-ring")return lkIncoming(d);
  if(d.t==="lk-stop"){if(lkRinging){ring(false);lkRinging=null;hideCall()}return}
  if(d.t==="lk-bh"){const w=lkWant[d.id];const n=d.n|0;if(w&&n>0&&n<=Math.ceil(MAXF/CH)+1){w.parts=new Array(n);w.bytes=0;w.type=String(d.type||"")}return}
  if(d.t==="lk-nob"){const w=lkWant[d.id];if(w){delete lkWant[d.id];w.res(null)}return}
  if(d.t==="lk-nack"){lkSent.delete(String(d.id));setTimeout(flushAll,1000);return}
  if(d.t==="lk-fc"){
    const w=lkWant[d.id],b=fixBuf(d.b),i=d.i|0;if(!w?.parts||!(b instanceof ArrayBuffer)||b.byteLength>CH||i<0||i>=w.parts.length||w.parts[i])return;w.bytes=(w.bytes||0)+b.byteLength;if(w.bytes>MAXF+CH){delete lkWant[d.id];w.res(null);return}
    w.parts[i]=b;if(++w.got<w.parts.length)return;delete lkWant[d.id];
    const blob=new Blob(w.parts,{type:w.type});try{await idb.put("media",String(d.id),blob)}catch{}w.res(blob);
  }
}
// first link: scan, connect, check the network, receive every chat, then open the app
function scanMsg(t,err){const p=$("scanP");p.textContent=t;p.classList.toggle("err",!!err)}
function stopCam(){scanning=false;try{scanStream?.getTracks().forEach(t=>t.stop())}catch{}scanStream=null;$("scanV").srcObject=null}
function closeScan(){scanGen++;stopCam();$("scan").classList.add("hide");$("scan").classList.remove("busy")}
$("scanX").onclick=()=>{closeScan();if(linkP){try{linkP.destroy()}catch{}linkP=null}};
let scanGen=0;
async function openScan(){
  const gen=++scanGen;
  $("scan").classList.remove("hide","busy");scanMsg("Point the camera at the QR code in Settings on your computer.");
  try{scanStream=await backCam({width:{ideal:1280},height:{ideal:960}});if(gen!==scanGen||$("scan").classList.contains("hide")){stopCam();return}}
  catch{return scanMsg("Camera permission is needed to scan. You can also scan the code with your phone's camera app.",true)}
  const v=$("scanV");v.srcObject=scanStream;v.play().catch(()=>{});
  let det=null;if("BarcodeDetector"in window){try{det=new BarcodeDetector({formats:["qr_code"]})}catch{}}
  if(!det&&typeof jsQR==="undefined"){try{await loadScript(JSQR)}catch{return scanMsg("Couldn't load the scanner. Check the internet connection.",true)}}
  const cv=document.createElement("canvas"),g=cv.getContext("2d",{willReadFrequently:true});scanning=true;
  const tick=async()=>{
    if(!scanning)return;let t="";
    try{
      if(det)t=(await det.detect(v))[0]?.rawValue||"";
      else if(v.videoWidth){const k=Math.min(1,640/v.videoWidth);cv.width=v.videoWidth*k|0;cv.height=v.videoHeight*k|0;g.drawImage(v,0,0,cv.width,cv.height);t=jsQR(g.getImageData(0,0,cv.width,cv.height).data,cv.width,cv.height)?.data||""}
    }catch{}
    const code=parseLink(t);
    if(code){stopCam();linkFrom(code);return}
    if(t)scanMsg("That isn't a ZeroLog link code.",true);
    setTimeout(tick,220);
  };
  tick();
}
let linkP=null;
async function linkFrom({host,key,fp}){
  $("scan").classList.remove("hide");$("scan").classList.add("busy");scanMsg("Linking with your computer…");
  if(typeof Peer==="undefined")return scanMsg("PeerJS didn't load, so linking can't work on this network.",true);
  let opts;try{opts=await peerBase()}catch{return scanMsg("The calling service is not set up on the server yet.",true)}
  const lid="L"+rid(),n=rid()+rid(),p=linkP=new Peer(lid,opts);let done=false,hpk="",lanP=null,cert="",certExp=0,stage="server";
  const fail=t=>{if(done||linkP!==p)return;done=true;linkP=null;clearTimeout(to);try{p.destroy()}catch{}$("scan").classList.remove("busy");scanMsg(t,true)};
  const why={
    server:"Couldn't reach the ZeroLog server. Check the internet connection and try again.",
    dial:"Couldn't connect to your computer directly. Keep ZeroLog open there. If both are on the same Wi-Fi, the router may block devices from talking to each other (guest Wi-Fi or AP/client isolation). Turn that off, or connect the computer to this phone's hotspot.",
    open:"Your computer didn't answer. Show a new QR code on it and scan again.",
    data:"Linking stopped halfway. Scan the QR code again."
  };
  const to=setTimeout(()=>fail(why[stage]),45000);
  p.on("error",e=>fail(e.type==="peer-unavailable"?"Your computer isn't reachable. Keep ZeroLog open there and try again.":"Couldn't connect ("+e.type+")."));
  p.on("open",()=>{
    stage="dial";scanMsg("Connecting to your computer…");
    // Nothing secret in metadata: the QR key is proved by HMAC over the
    // encrypted data channel, after the computer proves its identity.
    const c=p.connect(host,{reliable:true,metadata:{lk:"pair"}});if(!c)return fail("Couldn't connect.");
    c.on("open",()=>{stage="open";scanMsg("Connected. Checking the network…");lanP=sameLan(c);
      try{c.send({t:"lk-hello",n,dpk:myPk,dn:devName()})}catch{}});
    const first=async d=>{
      if(done||!d||typeof d!=="object")return;
      if(d.t==="lk-hi"){
        if(typeof d.pk==="string"&&typeof d.s==="string"&&typeof d.chal==="string"&&await fpOf(d.pk)===fp&&await verifySig(d.pk,d.s,`chatly-link|${n}|${host}|${lid}`)){
          hpk=d.pk;stage="data";scanMsg("Waiting for approval on your computer…");
          const rts=Date.now();
          c.send({t:"lk-proof",
            hmac:await hmacStr(key,`chatly-pair|${d.chal}|${lid}|${myPk}`),
            sig:await signStr(`chatly-link-dev|${d.chal}|${host}|${lid}`),
            regTs:rts,regSig:await signStr(`chatly-reg|${myPk}|linked|${rts}`)});
        }
        else fail("This QR code doesn't match the computer that answered. Scan again.");
        return;
      }
      if(!hpk&&d.t!=="lk-no")return;
      if(d.t==="lk-no")fail(d.why==="net"?"Both devices must be on the same Wi-Fi network. Connect your phone to the computer's Wi-Fi and scan again.":"This QR code has expired, or linking was not approved on the computer. Show a new one and scan again.");
      else if(d.t==="lk-cert"){cert=String(d.cert||"").slice(0,200);certExp=+d.exp||0}
      else if(d.t==="lk-snap"&&cert&&d.me?.id===host){
        if(!lanP||!await lanP)return fail("Both devices must be on the same Wi-Fi network. Connect your phone to the computer's Wi-Fi and scan again.");
        if(done)return;done=true;linkP=null;clearTimeout(to);
        const m={id:host,name:String(d.me.name||"Me").slice(0,24),linked:{host,lid,hpk,cert,certExp}};
        if(okPhoto(d.me.photo))m.photo=d.me.photo;
        me=null;applySnap(d);
        peer=p;closeScan();start(m);wireHost(c);c._ok=true;c.off?.("data",first);lkStatus("");renderList();toast("Linked with your computer");
      }
    };
    let chain=Promise.resolve();
    c.on("data",d=>{chain=chain.then(()=>first(d)).catch(e=>console.warn(e))});
    c.on("close",()=>fail("Connection closed. Try again."));
  });
}
$("lkGo").onclick=openScan;


