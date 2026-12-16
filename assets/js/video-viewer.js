"use strict";
/* ---------- Video viewer (own controls, not the browser's) ---------- */
const VV=$("vv"),VE=$("vvv");let vvIdle;
function vvUi(){
  const pl=!VE.paused;VV.classList.toggle("playing",pl);
  $("vvp").innerHTML=ic(pl?"pause":"play");$("vvp").title=pl?"Pause":"Play";
  const v=VE.muted?0:Math.round(VE.volume*100);
  $("vvm").innerHTML=ic(v?"vol":"volOff");$("vvol").value=v;$("vvol").style.setProperty("--p",v+"%");
}
function vvWake(){VV.classList.remove("idle");clearTimeout(vvIdle);if(!VE.paused)vvIdle=setTimeout(()=>VV.classList.add("idle"),2500)}
function openVideo(u){
  VV.classList.add("wait");VE.src=u;VE.currentTime=0;VV.classList.remove("hide");vvUi();vvWake();
  VE.play().catch(()=>{});
  if(!history.state?.vid)history.pushState({...(history.state||{}),vid:1},"");
}
function closeVideo(fromPop){
  if(VV.classList.contains("hide"))return;
  VE.pause();VE.removeAttribute("src");VE.load();VV.classList.add("hide");clearTimeout(vvIdle);
  if(document.fullscreenElement)document.exitFullscreen().catch(()=>{});
  if(!fromPop&&history.state?.vid)history.back();
}
const vvToggle=()=>{VE.paused?VE.play().catch(()=>{}):VE.pause()};
VE.onclick=vvToggle;$("vvbig").onclick=vvToggle;$("vvp").onclick=vvToggle;
$("vvx").onclick=()=>closeVideo();
$("vvm").onclick=()=>{if(VE.muted||!VE.volume){VE.muted=false;if(!VE.volume)VE.volume=1}else VE.muted=true;vvUi()};
$("vvol").addEventListener("input",e=>{const v=e.target.value/100;VE.volume=v;VE.muted=v===0;vvUi();vvWake()});
// iPhone/iPad don't let pages change video volume (only the side buttons can), so hide the slider there
{const t=document.createElement("video");t.volume=.5;if(t.volume!==.5)$("vvol").classList.add("hide")}
$("vvf").onclick=()=>{document.fullscreenElement?document.exitFullscreen():VV.requestFullscreen?.().catch(()=>{})};
["loadeddata","playing","error"].forEach(ev=>VE.addEventListener(ev,()=>VV.classList.remove("wait")));
["play","pause","ended","volumechange"].forEach(ev=>VE.addEventListener(ev,()=>{vvUi();vvWake()}));
VE.addEventListener("loadedmetadata",()=>{$("vvd").textContent=fmtDur(Math.round(VE.duration)||0)});
VE.addEventListener("timeupdate",()=>{
  const p=VE.duration?VE.currentTime/VE.duration:0;
  $("vvt").textContent=fmtDur(Math.floor(VE.currentTime));
  if(!$("vvr")._drag){$("vvr").value=Math.round(p*1000);$("vvr").style.setProperty("--p",p*100+"%")}
});
$("vvr").addEventListener("input",e=>{const r=e.target;r._drag=true;r.style.setProperty("--p",r.value/10+"%");if(VE.duration)VE.currentTime=r.value/1000*VE.duration});
$("vvr").addEventListener("change",e=>{e.target._drag=false});
VV.addEventListener("pointermove",vvWake);VV.addEventListener("pointerdown",vvWake);
addEventListener("popstate",()=>{if(!history.state?.vid)closeVideo(true)});
addEventListener("keydown",e=>{if(VV.classList.contains("hide"))return;
  if(e.key===" "||e.key==="k"){e.preventDefault();vvToggle()}
  else if(e.key==="ArrowRight")VE.currentTime=Math.min(VE.duration||0,VE.currentTime+5);
  else if(e.key==="ArrowLeft")VE.currentTime=Math.max(0,VE.currentTime-5);
  else if(e.key==="m"){VE.muted=!VE.muted;vvUi()}
  else if(e.key==="ArrowUp"){e.preventDefault();VE.muted=false;VE.volume=Math.min(1,VE.volume+.1);vvUi()}
  else if(e.key==="ArrowDown"){e.preventDefault();VE.volume=Math.max(0,VE.volume-.1);vvUi()}
  vvWake();
});

