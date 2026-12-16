"use strict";
/* ---------- Sound + notifications ---------- */
let actx;
addEventListener("pointerdown",()=>{if(!actx)try{actx=new AudioContext()}catch{}},{once:true});
function tone(f,d,v=.07){try{actx=actx||new AudioContext();actx.resume();const o=actx.createOscillator(),g=actx.createGain(),t=actx.currentTime;o.type="sine";o.frequency.value=f;g.gain.setValueAtTime(v,t);g.gain.exponentialRampToValueAtTime(.0001,t+d);o.connect(g);g.connect(actx.destination);o.start(t);o.stop(t+d)}catch{}}
const ding=()=>{tone(880,.12);setTimeout(()=>tone(1320,.2),110)};
let ringT;
function ring(on,back=false){clearInterval(ringT);if(!on)return;const r=back?()=>tone(440,.9,.04):()=>{tone(523,.4,.09);setTimeout(()=>tone(659,.5,.09),420)};r();ringT=setInterval(r,back?3000:2000)}
function updBell(){$("bell").classList.toggle("hide",!("Notification"in window)||Notification.permission!=="default")}
async function askNotif(){if("Notification"in window&&Notification.permission==="default"){await Notification.requestPermission();updBell()}}
$("bell").onclick=async()=>{await askNotif();if(Notification.permission==="granted")toast("Notifications enabled")};
async function sysNotify(title,body,tag,cb){
  if(!("Notification"in window)||Notification.permission!=="granted")return;
  try{const r=await navigator.serviceWorker?.getRegistration();if(r)return r.showNotification(title,{body,tag,renotify:true,data:{tag}})}catch{}
  try{const n=new Notification(title,{body,tag});n.onclick=()=>{window.focus();cb?.();n.close()}}catch{}
}
let toastT;
function toast(msg,cb,isHtml){const t=$("toast");t.innerHTML=isHtml?msg:`<span>${esc(msg)}</span>`;t.onclick=()=>{t.classList.remove("show");cb?.()};t.classList.add("show");clearTimeout(toastT);toastT=setTimeout(()=>t.classList.remove("show"),3800)}
function updTitle(){const n=Object.values(chats).reduce((a,c)=>a+(c.unread?.[me.id]||0),0);document.title=n?`(${n}) ZeroLog`:"ZeroLog"}

