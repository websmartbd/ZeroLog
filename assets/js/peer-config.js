/* Signalling runs on this site's own PeerJS server (/peerjs) and the ICE list
   (STUN + TURN) comes from /api/app, so nothing depends on the public PeerJS cloud.
   Until TURN_* is set on the server, PeerJS's free shared relay stays as a fallback. */
const PJ_TURN={urls:["turn:eu-0.turn.peerjs.com:3478","turn:us-0.turn.peerjs.com:3478"],username:"peerjs",credential:"peerjsp"};
async function peerBase(){
  const c=await api.config();
  if(!c||!c.peer)throw{code:"peer-config"};
  const ice=(c.iceServers||[]).slice();
  if(!c.turn)ice.push(PJ_TURN);
  return{...c.peer,config:{iceServers:ice,sdpSemantics:"unified-plan"}};
}
/* a signed-in account also needs the short-lived token that /peerjs checks */
async function peerOpts(){
  const o=await peerBase();
  o.token=await api.peerToken();
  return o;
}
/* Keep a peer connected: retry the signalling socket with growing delays.
   The token lasts 15 minutes, so a fresh one is fetched before each retry.
   If reconnects keep failing, onGiveUp lets the caller rebuild the peer. */
function keepPeer(pr,onGiveUp){
  let n=0,tm=0;
  const go=async()=>{
    if(pr.destroyed||!pr.disconnected)return;
    if(n>=6){if(onGiveUp)onGiveUp();return}
    if(pr.options?.token){
      try{pr.options.token=await api.peerToken()}catch{}
      if(pr.destroyed||!pr.disconnected)return;
    }
    try{pr.reconnect()}catch{}
    tm=setTimeout(go,Math.min(30000,1500*2**Math.min(n++,5))+Math.random()*1000);
  };
  pr.on("disconnected",()=>{clearTimeout(tm);tm=setTimeout(go,800+Math.random()*1500)});
  pr.on("open",()=>{clearTimeout(tm);n=0});
}
