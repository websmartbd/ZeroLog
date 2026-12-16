"use strict";
/* ---------- Sound + notifications ---------- */
let actx;
/* Browsers keep audio locked until a real tap. On phones a "pointerdown" does not count (only
   touchend / pointerup / click do), so unlock on those, and keep trying until it is running. */
function unlockAudio(){
  try{
    actx=actx||new(window.AudioContext||window.webkitAudioContext)();
    if(actx.state!=="running")actx.resume().catch(()=>{});
    const s=actx.createBufferSource();s.buffer=actx.createBuffer(1,1,22050);s.connect(actx.destination);s.start(0);
  }catch{}
}
["pointerup","touchend","click","keydown"].forEach(ev=>addEventListener(ev,()=>{if(!actx||actx.state!=="running")unlockAudio()},{capture:true,passive:true}));
document.addEventListener("visibilitychange",()=>{if(!document.hidden&&actx&&actx.state!=="running")actx.resume().catch(()=>{})});
// one note: f Hz for d seconds, starting `at` seconds from now
function tone(f,d,v=.25,type="triangle",at=0){
  try{
    if(!actx)return;
    if(actx.state!=="running")actx.resume().catch(()=>{});
    const o=actx.createOscillator(),g=actx.createGain(),t=actx.currentTime+at;
    o.type=type;o.frequency.value=f;
    g.gain.setValueAtTime(.0001,t);g.gain.exponentialRampToValueAtTime(v,t+.015);g.gain.exponentialRampToValueAtTime(.0001,t+d);
    o.connect(g);g.connect(actx.destination);o.start(t);o.stop(t+d+.02);
  }catch{}
}
// new message: two quick rising notes
const ding=()=>{tone(880,.16,.3);tone(1320,.26,.3,"triangle",.12);try{navigator.vibrate?.(60)}catch{}};
let ringT;
// ring(true): incoming call melody, repeats until ring(false).  ring(true,true): the caller's soft ring-back tone.
function ring(on,back=false){
  clearInterval(ringT);try{navigator.vibrate?.(0)}catch{}
  if(!on)return;
  const r=back
    ?()=>{tone(440,.9,.12,"sine");tone(480,.9,.12,"sine")}
    :()=>{[[784,0],[659,.2],[784,.4],[659,.6],[880,.9]].forEach(([f,t])=>tone(f,.2,.35,"triangle",t));try{navigator.vibrate?.([350,150,350])}catch{}};
  r();ringT=setInterval(r,back?3000:2200);
}
function updBell(){$("bell").classList.toggle("hide",!("Notification"in window)||Notification.permission!=="default")}
async function askNotif(){if("Notification"in window&&Notification.permission==="default"){await Notification.requestPermission();updBell()}}
$("bell").onclick=async()=>{await askNotif();if(Notification.permission==="granted")toast("Notifications enabled")};
async function sysNotify(title,body,tag,cb){
  if(!("Notification"in window)||Notification.permission!=="granted")return;
  const call=tag==="call",opt={body,tag,renotify:true,silent:false,icon:"assets/icon-192.png",badge:"assets/icon-192.png",
    vibrate:call?[400,200,400,200,400]:[120,60,120],requireInteraction:call,data:{tag}};
  try{const r=await navigator.serviceWorker?.getRegistration();if(r)return r.showNotification(title,opt)}catch{}
  try{const n=new Notification(title,{body,tag});n.onclick=()=>{window.focus();cb?.();n.close()}}catch{}
}
let toastT;
function toast(msg,cb,isHtml){const t=$("toast");t.innerHTML=isHtml?msg:`<span>${esc(msg)}</span>`;t.onclick=()=>{t.classList.remove("show");cb?.()};t.classList.add("show");clearTimeout(toastT);toastT=setTimeout(()=>t.classList.remove("show"),3800)}
function updTitle(){const n=Object.values(chats).reduce((a,c)=>a+(c.unread?.[me.id]||0),0);document.title=n?`(${n}) ZeroLog`:"ZeroLog"}

