/* Peer + ICE configuration comes from the API (same-origin /peerjs, TURN_*
   env on the server), never from a static file. There is deliberately NO
   public PeerJS cloud fallback: if the server has no peer host configured,
   peer creation fails closed with an on-screen error instead of silently
   using a third-party signalling server. */
let peerCfg=null,peerCfgAt=0;
async function loadPeerCfg(force){
  if(peerCfg&&!force&&Date.now()-peerCfgAt<10*60000)return peerCfg;
  try{
    const c=await api.config();
    peerCfg=c;peerCfgAt=Date.now();
    return c;
  }catch(e){
    if(peerCfg)return peerCfg; // server/DB down: keep last known config
    // Same-origin fallback: signalling lives on this server, so the
    // config can be derived locally and messaging still works.
    return{peer:{host:location.hostname,port:location.port||(location.protocol==="https:"?443:80),
      path:"/peerjs",secure:location.protocol==="https:",key:"zerolog"},
      iceServers:[{urls:"stun:stun.l.google.com:19302"}]};
  }
}
let peerTok="",peerTokExp=0;
const peerBaseFrom=c=>c?.peer?{host:c.peer.host,port:c.peer.port,path:c.peer.path,secure:c.peer.secure,key:c.peer.key,config:{iceServers:c.iceServers}}:null;
// linked-device ids carry no account token; they prove themselves with
// their device key over the data channel (see device-linking.js)
async function peerBase(){
  const c=await loadPeerCfg().catch(()=>null);
  const o=peerBaseFrom(c);
  if(!o)throw{code:"peer-config"};
  return o;
}
// logged-in user: adds the short-lived signed pass the PeerServer checks
async function peerOpts(){
  const c=await loadPeerCfg(); // cached 10 min: every rebuild used to hit /api/app config (rate limited per IP)
  const o=peerBaseFrom(c);
  if(!o)throw{code:"peer-config"};
  if(peerTok&&Date.now()<peerTokExp-60000)o.token=peerTok;
  else{
    try{o.token=await api.peerToken()}catch(e){o.token=peerTok}
    if(o.token){peerTok=o.token;peerTokExp=(+o.token.split(".")[1]||0)}
  }
  if(!o.token)throw{code:"peer-config"};
  return o;
}
/* Keep a peer connected: retry the signalling socket with growing delays.
   The token lives 15 minutes (PEER_TOKEN_TTL_MS); if reconnects keep failing (expired token),
   onGiveUp lets the caller rebuild the peer with a fresh token. */
function keepPeer(pr,onGiveUp){
  let n=0,tm=0;
  const go=()=>{
    if(pr.destroyed||!pr.disconnected)return;
    // the signed pass is only valid for a few minutes: once it is stale a reconnect can never work, so rebuild with a fresh one now instead of retrying ~80s first
    if(onGiveUp&&peerTokExp&&Date.now()>peerTokExp-5000){onGiveUp();return}
    if(n>=6){if(onGiveUp)onGiveUp();return}
    try{pr.reconnect()}catch{}
    tm=setTimeout(go,Math.min(30000,1500*2**Math.min(n++,5))+Math.random()*1000);
  };
  pr.on("disconnected",()=>{clearTimeout(tm);tm=setTimeout(go,800+Math.random()*1500)});
  pr.on("open",()=>{clearTimeout(tm);n=0});
}
