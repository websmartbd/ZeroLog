/* Same setup as the old version: the public PeerJS cloud (0.peerjs.com)
   with the library's default ICE config. No options are passed on purpose. */
async function peerBase(){return{}}
async function peerOpts(){return{}}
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
