"use strict";
/* ---------- Peer-to-peer messages ----------
   Messages and files go straight from one device to the other.
   If the other person is offline, they wait on the sender's device (one tick)
   and are delivered automatically when both are online (two ticks). */
const conns={},devConns={},CH=64*1024,MAXF=100*1024*1024;
const findMsg=(cid,id)=>(store[cid]||[]).find(m=>m.id===id);
const kindOf=t=>/^image\/(jpeg|png|gif|webp|bmp|avif)$/.test(t)?"img":/^video\/(mp4|webm|ogg|quicktime)$/.test(t)?"vid":"file";
const fsize=b=>b<1024?b+" B":b<1048576?Math.round(b/1024)+" KB":(b/1048576).toFixed(1)+" MB";
const preview=m=>m.type==="call"?cap(`${m.missed?"missed ":""}${m.video?"video":"voice"} call`)+(m.missed||!m.dur?"":" · "+talkTxt(m.dur)):m.file?(m.file.kind==="img"?"📷 Photo":m.file.kind==="vid"?"🎥 Video":"📎 "+m.file.name):m.img||m.imgLost?"📷 Photo":(m.text||"").slice(0,120);
const pack=m=>({id:m.id,text:m.text,img:m.img,at:m.at,reply:m.reply,type:m.type,video:m.video,missed:m.missed,dur:m.dur,file:m.file,reactions:m.reactions});
function chat(cid,oid,oname){const c=chats[cid]=chats[cid]||{lastText:"",lastFrom:"",lastAt:0,unread:{},typing:{},seen:{},delivered:{},names:{},ctl:[]};if(oname)c.names[oid]=oname;return c}
function changed(cid){save();renderList();if(cid===curCid){renderHead();renderMsgs()}updTitle()}
function refreshLast(cid){const l=store[cid]||[],m=l[l.length-1],c=chats[cid];if(c){c.lastText=m?preview(m):"";c.lastFrom=m?m.from:"";c.lastAt=m?m.at:0}}
const isOn=id=>online(users.find(u=>u.id===id));
const sleep=t=>new Promise(r=>setTimeout(r,t));

/* Every connection proves who it is before anything else is accepted:
   each side sends a random challenge, the other signs it with its private key,
   and the signature is checked against the public key in that person's profile
   (pinned on first contact). Someone who grabs another person's id while they
   are offline can't sign, so they get nothing and can send nothing. */
const allConns=new Set();
function wire(c){
  if(!safeId(c.peer)){try{c.close()}catch{}return}
  if([...allConns].filter(x=>!x.auth).length>=10){try{c.close()}catch{}return}
  allConns.add(c);
  if(!conns[c.peer])conns[c.peer]=c;
  c.auth=false;c._n=rid()+rid();c._in=[];c._born=Date.now();
  c.on("open",()=>{try{c.send({t:"hi",n:c._n})}catch{}setTimeout(()=>{if(!c.auth)try{c.close()}catch{}},8000);
    const pc=c.peerConnection;
    if(pc)pc.oniceconnectionstatechange=pc.onconnectionstatechange=()=>{
      if(["failed","closed"].includes(pc.iceConnectionState)||pc.connectionState==="failed"){
        if(conns[c.peer]===c)delete conns[c.peer];
        try{c.close()}catch{}
        setTimeout(()=>flush(c.peer),1000);
      }
    };});
  c.on("data",d=>{if(c.auth)return c.dev||LINKED()?callCtl(c,d):onData(c.peer,d);if(d?.t==="hi"||d?.t==="hs")return handshake(c,d);
    // Pre-auth queue: small JSON only. Binary payloads (file chunks)
    // are dropped, and total queued bytes are capped, so an
    // unauthenticated peer cannot exhaust memory before handshake.
    const hasBin=v=>v instanceof ArrayBuffer||ArrayBuffer.isView(v)||(v&&typeof v==="object"&&Object.values(v).some(hasBin));
    if(hasBin(d))return;
    const sz=JSON.stringify(d||"").length;
    c._inBytes=(c._inBytes||0)+sz;
    if(c._in.length<50&&sz<200000&&c._inBytes<262144)c._in.push(d)});
  c.on("close",()=>{allConns.delete(c);if(devConns[c.peer]===c)delete devConns[c.peer];if(![...allConns].some(x=>x.peer===c.peer&&x.auth))for(const k in recv)if(recv[k].from===c.peer){clearTimeout(recv[k].timer);delete recv[k]}if(conns[c.peer]===c)delete conns[c.peer];const id=cidOf(me.id,c.peer);if(chats[id]?.typing?.[c.peer]){chats[id].typing[c.peer]=false;changed(id)}});
  c.on("error",()=>{});
}
// profile photo goes straight to the people you talk to; it is never uploaded anywhere
function sendProf(c){try{c.send({t:"prof",n:me.name,p:okPhoto(me.photo)?me.photo:""})}catch{}}
const keyWarned=new Set();
async function handshake(c,d){
  if(!me)return;
  if(d.t==="hi"){
    if(c._hi||typeof d.n!=="string"||d.n.length>80)return;c._hi=1;
    if(!LINKED()&&contacts.size&&!contacts.has(c.peer)&&!devConns[c.peer]){try{c.close()}catch{}return}
    const hs={t:"hs",s:await signStr(`chatly1|${d.n}|${me.id}|${c.peer}`)};
    // a linked phone speaks for its computer's account and shows the computer's certificate
    if(LINKED()&&me.linked.cert)Object.assign(hs,{as:me.id,cert:me.linked.cert,certExp:me.linked.certExp||0,dpk:myPk});
    try{c.send(hs)}catch{}return;
  }
  if(c._hs||typeof d.s!=="string"||d.s.length>200)return;c._hs=1;
  const dev=d.as!==undefined&&d.as!==c.peer;
  if(dev&&(!safeId(d.as)||d.as===me.id||typeof d.cert!=="string"||d.cert.length>200||typeof d.dpk!=="string"||d.dpk.length>120)){try{c.close()}catch{}return}
  const who=dev?d.as:c.peer,myPid=LINKED()?me.linked.lid:me.id;
  // only accepted connections may talk to us
  if(!LINKED()){for(let i=0;!contacts.has(who)&&i<100;i++)await sleep(50);if(!contacts.has(who)){console.warn("handshake: not a contact",who);try{c.close()}catch{}return}}
  const cid=cidOf(me.id,who);let live=users.find(u=>u.id===who)?.pk;
  for(let i=0;!live&&!chats[cid]?.pk&&i<100;i++){await sleep(50);live=users.find(u=>u.id===who)?.pk}
  const pin=chats[cid]?.pk;
  // Key changed (logout/login or new device): update the pin silently.
  // No popup, notice or text for the user; the peer must still prove
  // the new server-registered key by signature below.
  if(pin&&live&&pin!==live){chats[cid].pk=live;save()}
  const pk=live||pin;
  if(!pk){try{c.close()}catch{}return}
  // device: certificate must be unexpired, signed by the account key, and
  // still registered (not revoked) on the server; then the device key
  // itself must sign the challenge.
  if(dev){
    const exp=+d.certExp||0;
    if(!(exp>Date.now())||!await verifySig(pk,d.cert,`chatly-dev|${who}|${c.peer}|${d.dpk}|${exp}`)){try{c.close()}catch{}return}
    if(!LINKED()){
      const v=await api.verifyDevice(who,d.dpk).catch(()=>null);
      if(!v?.valid){try{c.close()}catch{}return}
    }
  }
  if(!await verifySig(dev?d.dpk:pk,d.s,`chatly1|${c._n}|${who}|${myPid}`)){console.warn("handshake: bad signature",who);try{c.close()}catch{}return}
  if(pin!==pk){chat(cid,who).pk=pk;save()}
  c.auth=true;c.who=who;
  if(dev){c.dev=true;if(conns[c.peer]===c)delete conns[c.peer];devConns[c.peer]=c}
  else{const o=conns[c.peer];if(!o||!o.open||!o.auth||o===c)conns[c.peer]=c}
  const plain=!dev&&!LINKED();
  if(plain)sendProf(c);
  const q=c._in;c._in=[];q.forEach(x=>plain?onData(c.peer,x):callCtl(c,x));
  const w=c._q||[];c._q=[];w.forEach(x=>{try{c.send(x)}catch{}});
  if(plain){flush(c.peer);askSync(c.peer)}
}
// connections with linked devices (and a phone's own connections) carry call signals only
function callCtl(c,d){if(d&&(d.t==="cc"||d.t==="cd"))onData(c.peer,d)}
// waits until there is a verified connection with this person (used before calls)
async function ensureAuth(id,ms=7000){
  const ok=()=>conns[id]?.auth||devConns[id]?.auth;
  if(ok())return true;if(!conns[id]&&!devConns[id])connectTo(id);
  for(const t=Date.now();Date.now()-t<ms;){await sleep(150);if(ok())return true;if(!conns[id]&&!devConns[id])connectTo(id)}
  return false;
}
// Is signalling usable? peer.open can stay false forever after a reconnect (the PeerJS server
// re-attaches the socket without sending OPEN again), so look at the socket itself.
const peerUp=()=>!!peer&&!peer.destroyed&&!peer.disconnected&&(peer.open||!!peer.socket?._wsOpen?.());
async function waitPeer(ms=8000){
  for(const t=Date.now();;){
    if(peerUp())return true;
    if(Date.now()-t>ms)return false;
    if(peer?.disconnected&&!peer.destroyed){try{peer.reconnect()}catch{}}
    else if((!peer||peer.destroyed)&&!LINKED())initPeer();
    await sleep(300);
  }
}
// A dial that has not finished in 8s is dropped and tried again right away (up to 3 more
// times): on mobile data a fresh attempt often succeeds where a long wait does not.
function connectTo(id,n=0){
  if(conns[id]||!peerUp())return;
  const c=peer.connect(id,{reliable:true});if(!c)return;wire(c);
  setTimeout(()=>{
    if(c.open&&c.auth)return;
    if(conns[id]===c)delete conns[id];
    try{c.close()}catch{}
    if(n<3&&me&&(contacts.has(id)||LINKED()))setTimeout(()=>connectTo(id,n+1),300);else flush(id);
  },8000);
}
// small events (seen, reactions, unsend, delivery receipts) also wait in a queue until delivered
function sendCtl(to,d){
  if(LINKED())return; // the computer sends these; actions are relayed to it instead
  const ch=chat(cidOf(me.id,to),to);
  ch.ctl=(ch.ctl||[]).filter(x=>!(d.t==="seen"&&x.t==="seen"));
  ch.ctl.push({...d,n:me.name,_at:0,_n:0});save();flush(to);
}
function send(to,d){if(d.t==="msg")flush(to);else sendCtl(to,d)}
function flush(uid){
  if(!me||!uid)return;if(LINKED())return lkFlush(uid);
  const cid=cidOf(me.id,uid),ch=chats[cid];
  let c=conns[uid];
  if(!c?.auth){const a=[...allConns].find(x=>x.peer===uid&&x.open&&x.auth&&!x.dev);if(a){c=a;conns[uid]=a}}
  const pend=(store[cid]||[]).filter(m=>m.from===me.id&&m.pending&&!m.deleted);
  if(!pend.length&&!ch?.ctl?.length)return;
  if(c?.open&&c.auth){
    const sent=c._sent=c._sent||new Set(),sentAt=c._sentAt=c._sentAt||{};
    for(const m of pend){
      // ack watchdog: no delivery receipt in 15s -> send again
      // (receiver dedupes by id, duplicate chunks are ignored)
      if(sent.has(m.id)&&!c._up?.has(m.id)&&Date.now()-(sentAt[m.id]||0)>(m.file?30000:15000)){sent.delete(m.id);delete sentAt[m.id]}
      if(sent.has(m.id))continue;sent.add(m.id);sentAt[m.id]=Date.now();
      if(m.file){(c._up=c._up||new Set).add(m.id);sendFile(c,cid,m).finally(()=>{c._up.delete(m.id);sentAt[m.id]=Date.now()})}else try{c.send({t:"msg",n:me.name,m:pack(m)})}catch{sent.delete(m.id)}
    }
    // control events (unsend/reaction/seen) are idempotent: resend a
    // few times over ~1 minute instead of fire-and-forget
    if(ch?.ctl?.length){
      const now=Date.now();let dirty=false;
      for(const d of ch.ctl){if(now-(d._at||0)>20000&&(d._n||0)<3){try{c.send(d);d._at=now;d._n=(d._n||0)+1;dirty=true}catch{}}}
      const keep=ch.ctl.filter(d=>(d._n||0)<3);
      if(keep.length!==ch.ctl.length){ch.ctl=keep;dirty=true}
      if(dirty)save();
    }
  }else if(!c)connectTo(uid); // something is waiting: dial now, don't wait for the presence poll
  else if(!c.auth&&Date.now()-(c._born||0)>8000){
    if(conns[uid]===c)delete conns[uid];
    try{c.close()}catch{}
    connectTo(uid);
  }
}
let peerWatchAt=0;
function flushAll(){
  if(!me)return;
  if(!LINKED()&&Date.now()-peerWatchAt>10000){
    peerWatchAt=Date.now();
    if(!peer||peer.destroyed)initPeer();
    else if(peer.disconnected){try{peer.reconnect()}catch{}}
  }
  let dialed=0;
  Object.keys(chats).forEach(cid=>{
    const id=cid.split("_").find(x=>x!==me.id);if(!id)return;
    // connect ahead of time, so the first message or call does not wait for it
    if(!LINKED()&&dialed<3&&contacts.has(id)&&isOn(id)&&!conns[id]&&!devConns[id]&&peerUp()){connectTo(id);dialed++}
    flush(id);
  });
  // After logging in again this device has no chats, so nothing above would dial anyone.
  // Reach out to online contacts with an empty chat so they can send the history back.
  if(!LINKED()&&peerUp())for(const id of contacts.keys()){
    const cid=cidOf(me.id,id);
    if((store[cid]||[]).length||!isOn(id)||Date.now()-(syncDone[cid]||0)<600000)continue;
    if(conns[id]?.auth)askSync(id);
    else if(dialed<3&&!conns[id]&&!devConns[id]){connectTo(id);dialed++}
  }
}
window.zlDebug=()=>({me:me?.id,sync:typeof syncAsked!=="undefined"?{asked:syncAsked,done:syncDone,wait:syncWait}:null,peerOpen:!!peer?.open,peerUp:peerUp(),peerDisc:!!peer?.disconnected,peerDestroyed:!!peer?.destroyed,
  contacts:[...contacts.keys()],
  conns:[...allConns].map(c=>({peer:c.peer,open:c.open,auth:c.auth,ice:c.peerConnection?.iceConnectionState}))});
