/* Signalling is the public PeerJS cloud (0.peerjs.com). Several public STUN servers
   give each device more chances to find a usable address on mobile networks.
   There is no TURN relay, so some strict networks still cannot connect. */
const ICE_SERVERS=[
  {urls:["stun:stun.l.google.com:19302","stun:stun1.l.google.com:19302","stun:stun2.l.google.com:19302","stun:stun3.l.google.com:19302","stun:stun4.l.google.com:19302"]},
  {urls:"stun:stun.cloudflare.com:3478"},
  {urls:"stun:global.stun.twilio.com:3478"},
];
async function peerBase(){return{config:{iceServers:ICE_SERVERS,iceCandidatePoolSize:2}}}
async function peerOpts(){return peerBase()}
/* Keep a peer connected: retry the signalling socket with growing delays.
   If reconnects keep failing, onGiveUp lets the caller rebuild the peer. */
function keepPeer(pr,onGiveUp){
  let n=0,tm=0;
  const go=()=>{
    if(pr.destroyed||!pr.disconnected)return;
    if(n>=6){if(onGiveUp)onGiveUp();return}
    try{pr.reconnect()}catch{}
    tm=setTimeout(go,Math.min(30000,1500*2**Math.min(n++,5))+Math.random()*1000);
  };
  pr.on("disconnected",()=>{clearTimeout(tm);tm=setTimeout(go,800+Math.random()*1500)});
  pr.on("open",()=>{clearTimeout(tm);n=0});
}
