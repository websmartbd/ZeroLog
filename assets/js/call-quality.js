"use strict";
/* ---------- Call quality: tuned Opus audio + HD video whose bitrate follows the network ---------- */
// Opus: mono voice, packet-loss protection (FEC), silence saving (DTX), up to 40 kbps
function tuneSdp(sdp){
  try{
    const m=/a=rtpmap:(\d+) opus\/48000(?:\/\d+)?/i.exec(sdp);if(!m)return sdp;
    const add="stereo=0;sprop-stereo=0;useinbandfec=1;usedtx=1;maxaveragebitrate=40000;maxplaybackrate=48000;minptime=10";
    const keys=add.split(";").map(x=>x.split("=")[0]),re=new RegExp("a=fmtp:"+m[1]+" ([^\\r\\n]*)");
    if(re.test(sdp))return sdp.replace(re,(_,q)=>"a=fmtp:"+m[1]+" "+q.split(";").filter(x=>x&&!keys.includes(x.split("=")[0])).concat(add).join(";"));
    return sdp.replace(m[0],m[0]+"\r\na=fmtp:"+m[1]+" "+add);
  }catch{return sdp}
}
// quality levels, best first: video bitrate, resolution divider, frame rate, audio bitrate
const TIERS=[{v:2000000,s:1,f:30,a:40000},{v:1200000,s:1,f:30,a:36000},{v:700000,s:1.5,f:24,a:32000},{v:350000,s:2,f:15,a:28000},{v:160000,s:3,f:12,a:24000}];
let qosT=null,qosLvl=0;
function stopQos(){clearInterval(qosT);qosT=null}
function applyTier(pc,lvl){
  const T=TIERS[lvl];
  pc.getSenders().forEach(snd=>{
    if(!snd.track)return;
    try{
      const q=snd.getParameters();if(!q.encodings||!q.encodings.length)q.encodings=[{}];const e=q.encodings[0];
      if(snd.track.kind==="video"){e.maxBitrate=T.v;e.scaleResolutionDownBy=T.s;e.maxFramerate=T.f;q.degradationPreference="balanced"}
      else{e.maxBitrate=T.a;e.priority="high";e.networkPriority="high"}
      snd.setParameters(q).catch(()=>{});
    }catch{}
  });
}
// every 2 s: look at packet loss and delay; step quality down fast, back up slowly
function startQos(c){
  stopQos();qosLvl=0;
  const pc=c.peerConnection;if(!pc?.getStats)return;
  let good=0,prev=null,warned=false;applyTier(pc,0);
  qosT=setInterval(async()=>{
    if(pc.connectionState==="closed"){stopQos();return}
    let rep;try{rep=await pc.getStats()}catch{return}
    let lost=0,sent=0,rtt=0;
    rep.forEach(r=>{
      if(r.type==="remote-inbound-rtp"){lost+=r.packetsLost||0;if(typeof r.roundTripTime==="number")rtt=Math.max(rtt,r.roundTripTime*1000)}
      else if(r.type==="outbound-rtp")sent+=r.packetsSent||0;
    });
    const dl=prev?Math.max(0,lost-prev.lost):0,ds=prev?Math.max(1,sent-prev.sent):1;prev={lost,sent};
    const loss=prev&&dl/ds,old=qosLvl;
    if(loss>0.08||rtt>700){good=0;qosLvl=Math.min(TIERS.length-1,qosLvl+(loss>0.2?2:1))}
    else if(loss>0.03||rtt>400)good=0;
    else if(++good>=4&&qosLvl>0){qosLvl--;good=0}
    if(qosLvl!==old)applyTier(pc,qosLvl);
    if(qosLvl>=3&&!warned){warned=true;toast("Weak connection. Lowering call quality")}
  },2000);
}
async function flipCam(){
  if(!stream||!call||flipCam.busy)return;flipCam.busy=true;const myStream=stream,myCall=call;
  const next=facing==="user"?"environment":"user",old=stream.getVideoTracks()[0],was=old?old.enabled:true;
  const get=f=>f==="environment"?backCam(camSize()):navigator.mediaDevices.getUserMedia({video:{...camOpts(f),facingMode:{exact:f}}}).catch(()=>navigator.mediaDevices.getUserMedia({video:camOpts(f)})).then(unzoom);
  // most phones can't open two cameras at once, so release the current one first
  old?.stop();
  let ns,ok=true;
  try{ns=await get(next)}catch{ok=false;try{ns=await get(facing)}catch{}}
  flipCam.busy=false;
  if(!ns||stream!==myStream||call!==myCall){ns?.getTracks().forEach(t=>t.stop());if(!ok&&stream===myStream)toast("Couldn't switch camera");return}
  const nt=ns.getVideoTracks()[0];nt.enabled=was;
  const snd=call?.peerConnection?.getSenders().find(x=>x.track?.kind==="video");
  try{await snd?.replaceTrack(nt)}catch{}
  if(old)stream.removeTrack(old);stream.addTrack(nt);$("lv").srcObject=stream;
  if(ok){facing=next;$("lv").classList.toggle("back",facing!=="user")}else toast("Couldn't switch camera");
}
let peerInitBusy=false;
function initPeer(){
  if(peerInitBusy)return;peerInitBusy=true;
  peerOpts().then(o=>{peerInitBusy=false;startPeer(o)},
    e=>{peerInitBusy=false;console.warn(e);netErr({code:"peer-config"},"peer")});
}
function startPeer(o){
  if(!me)return;
  const pr=peer=new Peer(me.id,o);
  keepPeer(pr,()=>{if(peer===pr&&me&&!call){try{pr.destroy()}catch{}peer=null;initPeer()}});
  peer.on("open",()=>{peerTry=0;flushAll()});
  peer.on("connection",c=>c.metadata?.lk?wireLink(c):wire(c));
  peer.on("error",e=>{
    const pid=String(e.message||"").split(" ").pop();
    if(e.type==="peer-unavailable"){const c=conns[pid];if(c&&!c.open){delete conns[pid];try{c.close()}catch{}}if(cm&&!cm.start&&cm.user?.id===pid){endCall();toast("User is offline right now")}}
    else if(e.type==="unavailable-id"){if(peer!==pr)return;try{pr.destroy()}catch{}if(peerTry===8)toast("ZeroLog is open in another tab. This tab will connect when that one closes.");setTimeout(initPeer,Math.min(30000,1500*2**Math.min(peerTry++,5)))}
    else if(cm&&!cm.start&&["invalid-id","invalid-key","ssl-unavailable","browser-incompatible"].includes(e.type)){endCall();toast("Call failed: "+e.type)}
  });
  peer.on("call",async c=>{
    if(call||incoming||cm||!safeId(c.peer)){c.close();return}
    if(!await ensureAuth(c.peer)||call||incoming||cm){try{c.close()}catch{}return}
    const dv=devConns[c.peer]?.auth?devConns[c.peer]:null,who=dv?dv.who:c.peer;
    incoming=c;c._dev=!!dv;const v=!!c.metadata?.video,n=nameOf(who),label=`Incoming ${v?"video":"audio"} call`;
    showCall(n,label,who);ring(true);
    if(document.hidden)sysNotify(n,label,"call");
    if(!dv)lkAll({t:"lk-ring",from:who,v,n});
    const dismiss=()=>{ring(false);clearTimeout(noAns);incoming=null;dropIncoming=null;hideCall();lkAll({t:"lk-stop"})};dropIncoming=()=>{try{c.close()}catch{}dismiss()};
    c.on("close",()=>{if(incoming===c)dismiss()});
    noAns=setTimeout(()=>{if(incoming===c){c.close();dismiss()}},45000);
    ctrl([
      ["end","end","Decline",()=>{ctlNow(c.peer,{t:"cd"});c.close();dismiss()}],
      [v?"video":"phone","ok","Accept",async()=>{
        if(c._answered)return;c._answered=true;
        ring(false);clearTimeout(noAns);
        let st;try{st=await media(v)}catch{c.close();dismiss();return toast("Microphone or camera permission needed")}
        if(incoming!==c){st.getTracks().forEach(t=>t.stop());return}
        stream=st;c.answer(stream,{sdpTransform:tuneSdp});incoming=null;lkAll({t:"lk-stop"});cm={caller:false,video:v,start:0};bind(c,v);
      }]
    ]);
  });
}
async function startCall(v){
  if(!cur||call||incoming||cm)return;
  if(!await waitPeer())return toast("Call service is still connecting. Try again in a moment.");
  if(!cur||call||incoming||cm)return;
  if(LINKED()&&!me.linked.cert)return toast("Open ZeroLog on your computer once so this phone can make calls.");
  const u=cur;cm={caller:true,video:v,cid:curCid,user:u,start:0,peerId:u.id,setup:true};
  if(!await ensureAuth(u.id)){cm=null;return toast(`Couldn't reach ${u.name} securely. Try again when they're online.`)}
  if(incoming||call){cm=null;return}
  try{stream=await media(v)}catch{cm=null;return toast("Microphone or camera permission needed")}
  if(incoming||call){stream.getTracks().forEach(t=>t.stop());stream=null;cm=null;return}
  delete cm.setup;
  showCall(u.name,"Calling…",u.id);
  const c=peer.call(u.id,stream,{metadata:{video:v},sdpTransform:tuneSdp});
  if(!c){endCall();return toast("Call failed")}
  noAns=setTimeout(()=>{if(cm&&!cm.start)endCall()},45000);
  bind(c,v);
}
function bind(c,v){
  call=c;$("ks").textContent=cm.caller?"Calling…":"Connecting…";$("call").classList.toggle("vid",v);
  if(v){$("lv").srcObject=stream;$("lv").classList.remove("hide")}
  if(cm.caller)ring(true,true);
  c.on("stream",s=>{
    ring(false);clearTimeout(noAns);$("rv").srcObject=s;$("call").classList.remove("ringing");
    if(cm&&!cm.start){cm.start=Date.now();clearInterval(tmr);tmr=setInterval(callTick,1000);callTick();startQos(c)}
    if(v){$("cinfo").classList.add("hide");$("ctop").classList.remove("hide")}
  });
  c.on("close",()=>{if(call===c)endCall()});c.on("error",()=>{if(call===c)endCall()});
  const toggle=(kind,onI,offI)=>function(){const t=kind==="a"?stream?.getAudioTracks()[0]:stream?.getVideoTracks()[0];if(!t)return;t.enabled=!t.enabled;this.classList.toggle("off",!t.enabled);this.innerHTML=ic(t.enabled?onI:offI)};
  const build=flip=>{
    const b=[["mic","","Mute",toggle("a","mic","micOff")]];
    if(v)b.push(["video","","Camera",toggle("v","video","videoOff")]);
    if(v&&flip)b.push(["flip","","Switch camera",flipCam]);
    b.push(["end","end","End call",()=>endCall()]);
    ctrl(b);
    // keep mute / camera-off look if the buttons are redrawn
    const [a,w]=[stream?.getAudioTracks()[0],stream?.getVideoTracks()[0]],btn=$("ctrl").children;
    if(a&&!a.enabled){btn[0].classList.add("off");btn[0].innerHTML=ic("micOff")}
    if(v&&w&&!w.enabled){btn[1].classList.add("off");btn[1].innerHTML=ic("videoOff")}
  };
  build(false);
  // show "switch camera" only when the device has more than one camera
  if(v)navigator.mediaDevices.enumerateDevices?.().then(d=>{if(call===c&&d.filter(x=>x.kind==="videoinput").length>1)build(true)}).catch(()=>{});
}
function callTick(){if(!cm)return;const t=fmtDur(Math.floor((Date.now()-cm.start)/1000));$("ks").textContent=t;$("ctt").textContent=t}
async function callFwd(acct,to){
  const m=cm;if(!await ensureAuth(to)||cm!==m||m.start||devConns[to]?.who!==acct)return;
  const old=call;call=null;try{old?.close()}catch{}
  const c=peer.call(to,stream,{metadata:{video:m.video},sdpTransform:tuneSdp});if(!c)return endCall();
  m.peerId=to;bind(c,m.video);
}
function endCall(remote){
  const meta=cm;cm=null;
  if(!remote&&meta?.caller&&!meta.start)ctlNow(meta.peerId||meta.user.id,{t:"cc"});ring(false);clearInterval(tmr);clearTimeout(noAns);stopQos();
  const c=call;call=null;try{c?.close()}catch{}
  stream?.getTracks().forEach(t=>t.stop());stream=null;hideCall();
  if(meta?.caller&&!meta.setup)logCall(meta);
  if(me&&peer?.disconnected){try{peer.destroy()}catch{}peer=null;initPeer()}
}
function logCall(m){
  const missed=!m.start,x={id:rid(),from:me.id,type:"call",video:m.video,missed,dur:missed?0:Math.round((Date.now()-m.start)/1000),text:"",at:Date.now(),pending:true};
  addMine(m.cid,m.user,x);send(m.user.id,{t:"msg",n:me.name,m:pack(x)});
}
function showCall(n,s,id){
  $("kav").innerHTML=av(n,104,false,id);$("kn").textContent=n;$("ctn").textContent=n;$("ks").textContent=s;$("ctt").textContent="";
  $("cinfo").classList.remove("hide");$("ctop").classList.add("hide");
  $("call").classList.add("ringing");$("call").classList.remove("hide","vid");
}
function hideCall(){
  $("call").classList.add("hide");$("call").classList.remove("vid","ringing");
  $("rv").srcObject=null;$("lv").srcObject=null;$("lv").classList.add("hide");
}
function ctrl(list){const c=$("ctrl");c.innerHTML="";list.forEach(([i,cl,label,fn])=>{const b=document.createElement("button");b.innerHTML=ic(i);b.className=cl;b.title=label;b.setAttribute("aria-label",label);b.onclick=fn;c.appendChild(b)})}
$("ac").onclick=()=>startCall(false);
$("vc").onclick=()=>startCall(true);
