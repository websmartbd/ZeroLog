"use strict";
/* ---------- Connection problems are shown on screen, not hidden in the console ---------- */
const netBad={};
function netShow(){
  const k=Object.keys(netBad),el=$("net");
  el.classList.toggle("hide",!k.length);
  el.innerHTML=k.map(x=>netBad[x]).join("<hr style='border:0;height:8px'>");
}
function netOk(where){if(netBad[where]){delete netBad[where];netShow()}}
function netOffline(){
  if(navigator.onLine===false)netBad.offline="<b>No internet access</b>You're offline. Messages will send automatically when your connection is back.";
  else delete netBad.offline;
  netShow();
}
addEventListener("offline",netOffline);
addEventListener("online",()=>{netOffline();beatNow()});
netOffline();
function netErr(e,where){
  console.warn(where,e);
  const code=String(e?.code||""),file=location.protocol==="file:";
  let t,b;
  if(code==="unauthorized"){t="Session ended";b="Please log in again.";}
  else if(code==="banned"){t="Access removed";b="The admin has blocked this account.";}
  else if(code==="peer-not-configured"||code==="peer-config"){t="Calling service is not set up";b="The calling service is not configured on the server, so messages and calls cannot connect.";}
  else if(code==="timeout"||code==="unavailable"){t="Can't reach ZeroLog";b=file?"You opened the file directly. Open the https link instead.":"Check the internet connection, and turn off ad-blockers / Brave Shields for this site.";}
  else if(code==="peerjs"){t="PeerJS didn't load";b="the PeerJS script couldn't be loaded, so messages and calls can't work.";}
  else{t="Something went wrong ("+esc(code||"error")+")";b=esc(e?.message||"");}
  netBad[where]=`<b>${t}</b>${b}`;netShow();
}
