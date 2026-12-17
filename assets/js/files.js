"use strict";
/* ---------- Files: stored on this device, sent in pieces with progress ---------- */
const urls={},mels={},prog={},recv={};
function setProg(id,v){if(prog[id]!=null&&Math.round(prog[id]*100)===Math.round(v*100)){prog[id]=v;return}prog[id]=v;const e=document.querySelector(`[data-prog="${CSS.escape(String(id))}"]`);if(e)e.textContent=Math.round(v*100)+"%"}
async function mediaBlob(id){let b=null;try{b=await idb.get("media",id)}catch{}return b||(LINKED()?lkFetch(id):null)}
function dropMedia(id){idb.del("media",id).catch(()=>{});if(urls[id])URL.revokeObjectURL(urls[id]);delete urls[id];delete mels[id];delete prog[id];delete recv[id]}
async function sendFile(c,cid,m,force){
  const blob=await mediaBlob(m.id);
  if(!blob){if(force){try{c.send({t:"fnone",id:m.id})}catch{}return}m.pending=false;m.failed=true;changed(cid);return}
  const n=Math.max(1,Math.ceil(blob.size/CH)),alive=()=>c.open&&(m.pending||force)&&!c._busy?.has(m.id)&&(store[cid]||[]).includes(m);
  if(!alive()){c._sent?.delete(m.id);return}
  try{c.send({t:"msg",n:me.name,m:pack({...m,file:{...m.file,n}})})}catch{c._sent?.delete(m.id);return}
  if(!force){setProg(m.id,0);if(cid===curCid)renderMsgs()}
  for(let i=0;i<n;i++){
    if(!alive())break;
    const b=await blob.slice(i*CH,(i+1)*CH).arrayBuffer();
    const bpT=Date.now();while(c.open&&((c.dataChannel?.bufferedAmount||0)>2*1048576||(c.bufferSize||0)>4)){if(Date.now()-bpT>60000){c._sent?.delete(m.id);return}await sleep(20)}
    if(!alive())break;
    try{c.send({t:"fc",id:m.id,i,b})}catch{break}
  }
  if(!c.open&&!force){c._sent?.delete(m.id);delete prog[m.id];if(cid===curCid)renderMsgs()}
}
// at most 3 files at once from one person, 6 in total, 400 MB in memory
const recvSlot=(from,size)=>{const v=Object.values(recv);return v.filter(r=>r.from===from).length<3&&v.length<6&&v.reduce((a,r)=>a+r.size,0)+size<=400*1048576};
const busy=(from,id)=>{const x=conns[from];if(x?.auth)try{x.send({t:"busy",id})}catch{}};
const rl={};
function rateOk(from,isMsg){const now=Date.now(),r=rl[from]=rl[from]&&now-rl[from].t<10000?rl[from]:{t:now,m:0,c:0,b:0};return isMsg?++r.m<=40:++r.c<=300}
// file chunks: at most ~128 MB per sender per 10s window
function chunkRateOk(from,bytes){const now=Date.now(),r=rl[from]=rl[from]&&now-rl[from].t<10000?rl[from]:{t:now,m:0,c:0,b:0};r.b=(r.b||0)+bytes;return r.b<=128*1048576}
function startRecv(m,from){
  if(!recv[m.id]){
    recv[m.id]={parts:new Array(m.file.n),got:0,bytes:0,from,size:m.file.size,at:Date.now()};
    armRecv(m.id);
  }
  setProg(m.id,recv[m.id].got/m.file.n);
}
function armRecv(id){const r=recv[id];if(!r)return;clearTimeout(r.timer);
  const absLeft=r.at+Math.max(120000,r.size/51200*1000)-Date.now();
  if(absLeft<=0){delete recv[id];delete prog[id];return}
  // idle timeout: a slow but progressing transfer is fine, a stalled
  // one frees its slot and asks the sender to retry
  r.timer=setTimeout(()=>{if(recv[id]){delete recv[id];delete prog[id];const x=conns[r.from];if(x?.auth)try{x.send({t:"nack",id})}catch{}if(curCid)renderMsgs()}},Math.min(90000,absLeft))}
async function gotChunk(from,cid,d){
  const m=findMsg(cid,String(d.id)),r=recv[d.id];if(!m||!r||m.have||r.from!==from)return;
  const i=d.i|0;let b=d.b;
  if(ArrayBuffer.isView(b))b=b.buffer.slice(b.byteOffset,b.byteOffset+b.byteLength);
  // each chunk must be exactly one piece: never larger than CH, and the
  // total may not exceed the declared file size by more than one piece
  const want=Math.min(CH,r.size-i*CH);
  if(!(b instanceof ArrayBuffer)||b.byteLength!==want||i<0||i>=r.parts.length||r.parts[i])return;
  if(!chunkRateOk(from,b.byteLength))return;
  armRecv(d.id);
  r.parts[i]=b;r.got++;r.bytes+=b.byteLength;
  if(r.bytes>r.size){clearTimeout(r.timer);delete recv[d.id];delete prog[d.id];return}
  setProg(m.id,r.got/r.parts.length);
  const step=Math.floor(r.got/r.parts.length*20);
  if(step>(r.step||0)){r.step=step;const x=conns[from];if(x?.auth)try{x.send({t:"fp",id:m.id,p:r.got/r.parts.length})}catch{}}
  if(r.got<r.parts.length)return;
  clearTimeout(r.timer);delete recv[d.id];
  // unknown file types are saved as plain downloads so they can never run as a web page
  const blob=new Blob(r.parts,{type:m.file.kind==="file"?"application/octet-stream":m.file.type});
  let stored=true;
  try{await idb.put("media",m.id,blob)}catch{stored=false;toast("Not enough storage on this device to keep "+m.file.name)}
  if(!findMsg(cid,m.id)){if(stored)idb.del("media",m.id).catch(()=>{});return}
  urls[m.id]=URL.createObjectURL(blob);m.have=stored;if(!stored)m.lost=true;delete prog[m.id];
  changed(cid);await saveNow();
  // only confirm delivery when the file is actually kept on this device
  if(stored){sendCtl(from,{t:"dlv",id:m.id,at:m.at});if(curCid===cid)markSeen()}
  else sendCtl(from,{t:"full",id:m.id});
}
function mediaEl(m){
  let e=mels[m.id];if(e)return e;
  const k=m.file.kind;
  if(k==="img"){e=document.createElement("img");e.className="pic sk";e.alt="Photo";const ok=()=>e.classList.remove("sk");e.addEventListener("load",ok);e.addEventListener("error",ok)}
  else if(k==="vid"){
    e=document.createElement("div");e.className="vthumb sk";e.dataset.vid=m.id;
    e.innerHTML=`<video muted playsinline preload="metadata"></video><span class="vplay">${ic("play")}</span><span class="vdur">${ic("video")}<b></b></span>`;
    const v=e.firstChild;const vok=()=>e.classList.remove("sk");v.addEventListener("loadeddata",vok);v.addEventListener("error",vok);
    v.addEventListener("loadedmetadata",()=>{e.querySelector(".vdur b").textContent=fmtDur(Math.round(v.duration)||0);try{v.currentTime=Math.min(.1,v.duration/2)}catch{}});
  }
  else{e=document.createElement("a");e.className="fchip sk";e.download=m.file.name.replace(/\.(html?|exe|scr|bat|cmd|ps1|sh|jar|msi|apk|com|vbs|js)$/i,"");e.title="Download";e.innerHTML=`<span class="fic">${ic("file")}</span><span class="fx"><b>${esc(m.file.name)}</b><small>${fsize(m.file.size)} · Download</small></span>`}
  mels[m.id]=e;
  const set=u=>{if(k==="file"){e.href=u;e.classList.remove("sk")}else if(k==="vid")e.firstChild.src=u;else e.src=u};
  if(urls[m.id])set(urls[m.id]);
  else mediaBlob(m.id).then(b=>{if(b){urls[m.id]=URL.createObjectURL(b);set(urls[m.id])}else if(LINKED())delete mels[m.id];else{m.lost=true;delete mels[m.id];save();if(curCid)renderMsgs()}});
  return e;
}

function tombstone(cid,id){const c=chat(cid,from0(cid));c.gone=c.gone||[];if(!c.gone.includes(id)){c.gone.push(id);if(c.gone.length>300)c.gone=c.gone.slice(-300)}}
function from0(cid){return cid.split("_").find(x=>x!==me.id)||""}
async function onData(from,d){
  if(!d||typeof d!=="object"||!me||!safeId(from))return;
  // caller hung up before we answered -> stop ringing
  if(d.t==="cc"){if(incoming&&incoming.peer===from&&dropIncoming)dropIncoming();return}
  // callee declined -> stop "Calling…"
  if(d.t==="cd"){if(cm&&cm.caller&&!cm.start&&(cm.user?.id===from||cm.peerId===from)){endCall(true);toast("Call declined")}return}
  // the person we're calling answered on their linked phone: call that phone instead
  if(d.t==="fwd"){if(cm&&cm.caller&&!cm.start&&cm.user?.id===from&&safeId(d.to))callFwd(from,d.to);return}
  if(!LINKED()&&contacts.size&&!contacts.has(from))return;
  const cid=cidOf(me.id,from),c=chat(cid,from,typeof d.n==="string"?d.n.slice(0,24):"");
  const list=store[cid]=store[cid]||[];
  if(d.t==="fc")return gotChunk(from,cid,d);
  if(!rateOk(from,d.t==="msg"))return;
  if(d.t==="hist"){
    const n=Math.min(1e6,Math.max(0,Math.floor(+d.n)||0));
    const h=histInfo[cid]=histInfo[cid]||{fresh:!(store[cid]||[]).length};h.n=n;
    if(cid===curCid)renderMsgs();return
  }
  if(d.t==="sync"){if(d.q)sendSync(from);else if(d.r)gotSync(from,cid,c,d);return}
  if(d.t==="fget"){serveFile(from,cid,String(d.id));return}
  if(d.t==="fnone"){const m=findMsg(cid,String(d.id));if(m&&m.file&&!m.have){clearTimeout(recv[m.id]?.timer);delete recv[m.id];delete prog[m.id];m.lost=true;changed(cid)}return}
  if(d.t==="fp"){const m=findMsg(cid,String(d.id));if(m&&m.from===me.id&&m.pending&&m.file){const x=conns[from];if(x?._sentAt)x._sentAt[m.id]=Date.now();setProg(m.id,Math.min(1,Math.max(0,+d.p||0)))}return}
  if(d.t==="nack"){const x=conns[from];x?._sent?.delete(String(d.id));setTimeout(()=>flush(from),1000);return}
  if(d.t==="busy"){const x=conns[from],id=String(d.id);if(x){(x._busy=x._busy||new Set).add(id);x._sent?.delete(id)}setTimeout(()=>{conns[from]?._busy?.delete(id);flush(from)},20000);return}
  if(d.t==="msg"&&d.m?.id){
    if(!safeId(d.m.id))return;
    const x=d.m;
    if((c.gone||[]).includes(String(x.id))){sendCtl(from,{t:"dlv",id:String(x.id),at:+x.at||Date.now()});return}
    const ex=findMsg(cid,String(x.id));
    // already have it: just confirm again (or keep receiving the file)
    if(ex){if(ex.file&&(!ex.have||ex.lost)){ex.lost=false;if(recv[ex.id]||recvSlot(from,ex.file.size))startRecv(ex,from);else busy(from,ex.id)}else sendCtl(from,{t:"dlv",id:ex.id,at:ex.at});return}
    const m={id:String(x.id),from,text:String(x.text||"").slice(0,4000),at:Math.min(+x.at||Date.now(),Date.now()+300000)};
    if(x.reply&&safeId(x.reply.id)&&safeId(x.reply.from))m.reply={id:x.reply.id,from:x.reply.from,text:String(x.reply.text||"").slice(0,140)};
    if(x.reactions&&typeof x.reactions==="object"){m.reactions={};for(const[uid,k]of Object.entries(x.reactions))if(safeId(uid)&&REACTS.includes(k))m.reactions[uid]=k}
    if(x.type==="call")Object.assign(m,{type:"call",video:!!x.video,missed:!!x.missed,dur:+x.dur||0});
    if(typeof x.img==="string"&&/^data:image\/(jpeg|png|webp|gif);base64,[A-Za-z0-9+/=]+$/.test(x.img)&&x.img.length<524288)m.img=x.img;
    const f=x.file;
    if(f&&typeof f==="object"){
      const size=+f.size||0,n=f.n|0,type=String(f.type||"").slice(0,100);
      if(!(size>0&&size<=MAXF&&n===Math.ceil(size/CH)))return;
      m.file={name:String(f.name||"file").slice(0,120),type,size,kind:kindOf(type),n};m.have=false;
      if(!recvSlot(from,size))return busy(from,m.id);
      if(navigator.storage?.estimate){const est=await navigator.storage.estimate().catch(()=>null);
        if(est?.quota&&est.usage+size>est.quota*0.9)return busy(from,m.id)}
    }
    list.push(m);c.lastText=preview(m);c.lastFrom=from;c.lastAt=m.at;c.typing[from]=false;
    const viewing=curCid===cid&&!document.hidden;
    if(!viewing)c.unread[me.id]=(c.unread[me.id]||0)+1;
    changed(cid);
    if(m.file)startRecv(m,from);else saveNow().then(()=>sendCtl(from,{t:"dlv",id:m.id,at:m.at}));
    if(viewing)markSeen();else alertMsg(cid,c);
    return;
  }
  if(d.t==="full"){const m=findMsg(cid,String(d.id));if(m&&m.from===me.id){m.pending=false;m.failed=true;delete prog[m.id]}}
  else if(d.t==="dlv"){
    const m=d.id&&findMsg(cid,String(d.id));
    if(m&&m.from===me.id){m.pending=false;m.dlv=true;delete prog[m.id]}
    c.delivered[from]=Math.max(c.delivered[from]||0,+d.at||0);
  }
  else if(d.t==="seen"){c.seen[from]=Math.max(c.seen[from]||0,+d.at||0);c.delivered[from]=Math.max(c.delivered[from]||0,c.seen[from]);for(const m of list)if(m.from===me.id&&m.at<=c.seen[from]&&!m.file)m.pending=false}
  else if(d.t==="typ"){c.typing[from]=!!d.v;clearTimeout(c._typT);if(d.v)c._typT=setTimeout(()=>{c.typing[from]=false;changed(cid)},5000)}
  else if(d.t==="prof"){const ph=okPhoto(d.p)?d.p:"";if((c.photo||"")===ph)return;if(ph)c.photo=ph;else delete c.photo}
  else if(d.t==="rx"){const m=findMsg(cid,d.id);if(m){m.reactions=m.reactions||{};if(REACTS.includes(d.k))m.reactions[from]=d.k;else delete m.reactions[from]}}
  else if(d.t==="del"){if(safeId(d.id))tombstone(cid,String(d.id));const m=findMsg(cid,d.id);if(m&&m.from===from){store[cid]=list.filter(x=>x!==m);if(m.file)dropMedia(m.id);refreshLast(cid);if(replyTo?.id===m.id)clearReply()}}
  else return;
  changed(cid);
}
function alertMsg(id,d){
  const who=d.names?.[d.lastFrom]||nameOf(d.lastFrom),body=d.lastText||"New message",open=()=>openByCid(id);
  ding();
  if(document.hidden)sysNotify(who,body,id,open);
  else toast(`${av(who,34,false,d.lastFrom)}<div><b>${esc(who)}</b><small>${esc(body)}</small></div>`,open,true);
}
function markSeen(){
  if(!cur||!curCid||document.hidden)return;const c=chats[curCid];if(!c)return;
  const at=Math.max(0,...(store[curCid]||[]).filter(m=>m.from===cur.id&&!(m.file&&!m.have&&!m.lost)).map(m=>m.at));
  if(LINKED()&&(c.unread[me.id]||at>(c.seenSent||0)))lkSend({t:"lk-seen",cid:curCid,at});
  if(c.unread[me.id]){c.unread[me.id]=0;changed(curCid)}
  if(at>(c.seenSent||0)){c.seenSent=at;send(cur.id,{t:"seen",at})}
}
// clock = file is uploading · one tick = waiting on this device · two ticks = on their device · blue = seen
function st(m,c=chats[curCid],oid=cur?.id){
  if(m.failed)return"failed";
  if(m.file&&m.pending)return"sending"; // until the other device has stored the whole file
  if((c?.seen?.[oid]||0)>=m.at)return"seen";
  if(m.pending)return"sent";
  return"delivered";
}
function listTick(c,oid){const l=store[cidOf(me.id,oid)]||[],m=l[l.length-1];return m&&m.from===me.id?tick(st(m,c,oid)):""}
function people(){
  const ids=new Set(users.map(u=>u.id));
  const extra=Object.entries(chats).map(([cid,c])=>{const id=cid.split("_").find(x=>x!==me.id);return{id,name:c.names?.[id]||"User"}})
    .filter(u=>u.id&&!ids.has(u.id)&&(store[cidOf(me.id,u.id)]||[]).length);
  const seen=new Set([...ids,...extra.map(u=>u.id)]);
  // blocked people stay in the list even with no messages, so their
  // chat can be opened and unblocked from the same menu that blocked them
  const blocked=(typeof blockedList!=="undefined"?blockedList:[]).filter(u=>u.id&&!seen.has(u.id));
  return[...users,...extra,...blocked];
}


/* ---------- Restore chat history from the other person ----------
   After you log out, this device forgets your chats. When you log in again and open a
   connection with someone whose chat is empty here, ask them for it. They send what they still
   have: messages first, then the photos and files one by one. Nothing goes through a server. */
const syncAsked={},syncDone={},syncWait={},syncBusy={},SYNC_MAX=3000;
// Restoring is started by the person (button inside an empty chat). Two connections can exist
// between the same pair of devices and the answer may arrive on the other one, so request state is
// kept per person here, not on a connection.
const restoreUi={}; // cid -> "busy" | "fail" | "none"
// What the other person says they hold for this chat: {n: messages, fresh: this device started empty}.
// The "Restore old conversation" card only appears when they really have something for us.
const histInfo={};
function sendHist(id){
  if(LINKED()||!contacts.has(id))return;
  const cid=cidOf(me.id,id),n=(store[cid]||[]).filter(m=>!m.failed&&(m.from===me.id||m.from===id)).length;
  if(n)try{conns[id]?.send({t:"hist",n})}catch{}
}
async function restoreChat(u){
  if(!u||LINKED()||!contacts.has(u.id))return;
  const cid=cidOf(me.id,u.id);if(restoreUi[cid]==="busy")return;
  restoreUi[cid]="busy";if(curCid===cid)renderMsgs();
  try{
    if(!await ensureAuth(u.id,15000))throw 0;
    syncDone[cid]=0;const w=syncWait[u.id]={until:Date.now()+600000,n:0,got:0};
    // ask; if nothing comes back in 10s ask once more (the first request may have used a connection that was replaced)
    for(let k=0;k<2&&!w.n;k++){
      const x=conns[u.id];if(!x?.auth)throw 0;
      x.send({t:"sync",q:1});
      for(const t=Date.now();Date.now()-t<10000&&!w.n&&!syncDone[cid];)await sleep(200);
    }
    // wait for the last batch; give up if nothing new arrives for 20s
    let last=-1,lt=Date.now();
    while(!syncDone[cid]){
      if(w.n!==last){last=w.n;lt=Date.now()}else if(Date.now()-lt>20000)throw 0;
      await sleep(300);
    }
    if(histInfo[cid])histInfo[cid].fresh=false;
    if((store[cid]||[]).length)delete restoreUi[cid];else restoreUi[cid]="none";
  }catch{restoreUi[cid]="fail";delete syncWait[u.id]}
  if(curCid===cid)renderMsgs();
}
async function sendSync(from){
  const x=conns[from];if(!x?.auth||(syncBusy[from]&&Date.now()-syncBusy[from]<60000))return;syncBusy[from]=Date.now();
  const cid=cidOf(me.id,from),c=chat(cid,from);
  try{
    const all=(store[cid]||[]).filter(m=>!m.failed&&safeId(m.id)&&(m.from===me.id||m.from===from)).sort((a,b)=>a.at-b.at).slice(-SYNC_MAX);
    let batch=[],size=0;
    const out=async last=>{
      const y=conns[from];if(!y?.auth||!y.open)throw 0;
      while(y.open&&((y.dataChannel?.bufferedAmount||0)>1048576||(y.bufferSize||0)>4))await sleep(30);
      y.send({t:"sync",r:1,ms:batch,last,seen:c.seenSent||0});batch=[];size=0;
    };
    for(const m of all){
      const o={...pack(m),from:m.from};
      if(o.file)o.file={...o.file,n:Math.max(1,Math.ceil((+o.file.size||0)/CH))};
      const n=JSON.stringify(o).length;
      if(batch.length&&(batch.length>=40||size+n>250000))await out(false);
      batch.push(o);size+=n;
    }
    await out(true);
  }catch{}finally{syncBusy[from]=0}
}
function gotSync(from,cid,c,d){
  const w=syncWait[from];
  if(!w||Date.now()>w.until||!Array.isArray(d.ms)||d.ms.length>60||++w.n>120)return;
  const list=store[cid]=store[cid]||[],have=new Set(list.map(m=>m.id)),now=Date.now();let n=0;
  for(const y of d.ms){
    if(!y||typeof y!=="object"||!safeId(y.id)||have.has(String(y.id))||(c.gone||[]).includes(String(y.id)))continue;
    if(y.from!==me.id&&y.from!==from)continue;
    const at=+y.at;if(!Number.isFinite(at)||at<=0)continue;
    const m={id:String(y.id),from:y.from,text:String(y.text||"").slice(0,4000),at:Math.min(at,now+300000)};
    if(y.from===me.id){m.dlv=true;m.pending=false}
    if(y.reply&&safeId(y.reply.id)&&safeId(y.reply.from))m.reply={id:y.reply.id,from:y.reply.from,text:String(y.reply.text||"").slice(0,140)};
    if(y.reactions&&typeof y.reactions==="object"){m.reactions={};for(const[u,k]of Object.entries(y.reactions))if((u===me.id||u===from)&&REACTS.includes(k))m.reactions[u]=k}
    if(y.type==="call")Object.assign(m,{type:"call",video:!!y.video,missed:!!y.missed,dur:+y.dur||0});
    if(typeof y.img==="string"&&/^data:image\/(jpeg|png|webp|gif);base64,[A-Za-z0-9+/=]+$/.test(y.img)&&y.img.length<524288)m.img=y.img;
    const f=y.file;
    if(f&&typeof f==="object"){
      const size=+f.size||0,type=String(f.type||"").slice(0,100);
      if(!(size>0&&size<=MAXF))continue;
      m.file={name:String(f.name||"file").slice(0,120),type,size,kind:kindOf(type),n:Math.ceil(size/CH)};m.have=false;
    }
    list.push(m);have.add(m.id);n++;
  }
  if(n)list.sort((a,b)=>a.at-b.at);
  w.got+=n;
  if(!d.last){changed(cid);return}
  delete syncWait[from];syncDone[cid]=Date.now();
  const sn=Math.max(0,+d.seen||0);if(sn){c.seen[from]=Math.max(c.seen[from]||0,sn);c.delivered[from]=Math.max(c.delivered[from]||0,c.seen[from])}
  refreshLast(cid);c.unread[me.id]=0;changed(cid);saveNow();
  if(w.got){toast(`Chat history restored (${w.got} messages)`);pullFiles(from,cid)}
}
// ask for the files of restored messages, newest first, one at a time
async function pullFiles(from,cid){
  for(const m of [...(store[cid]||[])].reverse()){
    if(!m.file||m.have||m.lost||recv[m.id])continue;
    const x=conns[from];if(!x?.auth)return;
    try{x.send({t:"fget",id:m.id})}catch{return}
    const t0=Date.now(),limit=Math.max(60000,m.file.size/51200*1000)+15000;
    while(!m.have&&!m.lost&&findMsg(cid,m.id)&&Date.now()-t0<limit&&conns[from]?.auth)await sleep(500);
  }
}
// the other person wants a file back: send it (one at a time per connection)
function serveFile(from,cid,id){
  const m=findMsg(cid,id),x=conns[from];
  if(!m?.file||!x?.auth||!safeId(id)||!(m.from===me.id||m.from===from))return;
  if((x._fqN||0)>=50)return;x._fqN=(x._fqN||0)+1;
  x._fq=(x._fq||Promise.resolve()).then(async()=>{
    if(!x.open)return;
    (x._up=x._up||new Set).add(m.id);
    try{await sendFile(x,cid,m,true)}finally{x._up.delete(m.id);x._fqN--}
  }).catch(()=>{x._fqN=Math.max(0,(x._fqN||1)-1)});
}
