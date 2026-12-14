"use strict";
/* ---------- Calls (WebRTC via PeerJS) ---------- */
let dropIncoming=null;
// send a call signal right now; opens a data connection first if there isn't one yet
const ctlNow=(id,d)=>{
  let c=conns[id]||devConns[id];
  if(!c){if(!peer?.open)return;c=peer.connect(id,{reliable:true});if(!c)return;wire(c)}
  if(c.auth){try{c.send(d)}catch{}}else(c._q=c._q||[]).push(d);
};
let peerTry=0;addEventListener("pagehide",()=>{try{peer?.destroy()}catch{}});
let peer,call=null,stream=null,incoming=null,cm=null,tmr=null,noAns=null;
let facing="user";
// Phones: ask for 4:3, the sensor's full view. 16:9 makes the phone crop the picture, which looks zoomed in.
const MOBILE=/Android|iPhone|iPad|iPod/i.test(navigator.userAgent);
const camSize=()=>({width:{ideal:1280},height:{ideal:720},frameRate:{ideal:30,max:30}});
const camOpts=f=>({facingMode:f,...camSize()});
// widest view: some cameras start slightly zoomed
function unzoom(s){const t=s?.getVideoTracks()[0],c=t?.getCapabilities?.();if(c?.zoom)t.applyConstraints({advanced:[{zoom:c.zoom.min}]}).catch(()=>{});return s}
// Phones with several back lenses also have mono (black & white), depth, macro or tele sensors,
// and the browser sometimes picks one of those. Choose the main back camera by its label.
let backId=null;
async function mainBackCam(){
  if(backId)return backId;
  try{
    const back=(await navigator.mediaDevices.enumerateDevices()).filter(d=>d.kind==="videoinput"&&/back|rear|environment/i.test(d.label));
    if(!back.length)return null;
    const score=d=>(/mono|depth|tof|infrared|\bir\b|macro|tele|ultra|wide|dual|triple/i.test(d.label)?100:0)+(+(/camera\d*\s+(\d+)/i.exec(d.label)||/(\d+)(?!.*\d)/.exec(d.label)||[0,50])[1]);
    back.sort((a,b)=>score(a)-score(b));
    return backId=back[0].deviceId||null;
  }catch{return null}
}
async function backCam(extra={}){
  const gum=v=>navigator.mediaDevices.getUserMedia({video:v,audio:false});
  let s=await gum({...extra,facingMode:{ideal:"environment"}});
  const id=await mainBackCam(),now=s.getVideoTracks()[0]?.getSettings?.().deviceId;
  if(id&&now&&id!==now){
    s.getTracks().forEach(t=>t.stop());
    try{s=await gum({...extra,deviceId:{exact:id}})}catch{s=await gum({...extra,facingMode:"environment"})}
  }
  return unzoom(s);
}
// show the other person's whole picture when their video and this screen point different ways
const fitRv=()=>{const v=$("rv");if(!v.videoWidth)return;v.classList.toggle("fit",(v.videoWidth>v.videoHeight)!==(innerWidth>innerHeight))};
$("rv").addEventListener("resize",fitRv);$("rv").addEventListener("loadedmetadata",fitRv);addEventListener("resize",fitRv);
const media=v=>{facing="user";$("lv").classList.remove("back");return navigator.mediaDevices.getUserMedia({audio:{echoCancellation:true,noiseSuppression:true,autoGainControl:true,channelCount:1,sampleRate:{ideal:48000}},video:v?camOpts("user"):false}).then(s=>{
  // hints help the browser choose between sharpness and smoothness
  s.getAudioTracks().forEach(t=>{try{t.contentHint="speech"}catch{}});s.getVideoTracks().forEach(t=>{try{t.contentHint="motion"}catch{}});
  return unzoom(s)})};

