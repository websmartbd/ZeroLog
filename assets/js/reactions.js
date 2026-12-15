"use strict";
/* ---------- Quick reaction bar (separate from the full menu) ---------- */
function openRpop(id,btn){
  const m=msgs.find(x=>x.id===id);if(!m)return;const my=m.reactions?.[me.id],p=$("rpop");
  p.innerHTML=REACTS.map(k=>`<button data-k="${k}" class="${my===k?"on":""}" title="${cap(k)}">${EMO[k]}</button>`).join("");
  p.dataset.id=id;p.classList.remove("hide");rpAnchor=btn;placeRpop();
}
// The bar follows its message: the keyboard opening or closing moves the chat under it.
let rpAnchor=null;
function placeRpop(){
  const p=$("rpop");if(p.classList.contains("hide")||!rpAnchor?.isConnected)return;
  const r=rpAnchor.getBoundingClientRect(),w=p.offsetWidth,h=p.offsetHeight;
  const x=Math.max(8,Math.min(r.left+r.width/2-w/2,innerWidth-w-8));let y=r.top-h-8;if(y<8)y=r.bottom+8;
  p.style.left=x+"px";p.style.top=y+"px";
}
function hideRpop(){$("rpop").classList.add("hide");rpAnchor=null}
addEventListener("resize",placeRpop);
window.visualViewport?.addEventListener("resize",()=>{placeRpop();setTimeout(placeRpop,250)});
$("rpop").onclick=e=>{const k=e.target.closest("[data-k]"),m=msgs.find(x=>x.id===$("rpop").dataset.id);if(k&&m)react(m,k.dataset.k);hideRpop();clearSel()};
M.addEventListener("scroll",()=>{hideRpop();M.dataset.pin=M.scrollHeight-M.scrollTop-M.clientHeight<160?"1":""},{passive:true});
document.addEventListener("pointerdown",e=>{
  if(!e.target.closest("#rpop,.mact"))hideRpop();
},true);
$("lb").onclick=e=>{if(e.target.id!=="lbi")$("lb").classList.add("hide")};
["load","loadedmetadata"].forEach(ev=>M.addEventListener(ev,e=>{if(/^(IMG|VIDEO)$/.test(e.target.tagName)&&M.dataset.pin)M.scrollTop=M.scrollHeight},true));

function react(m,k){
  if(!cur||!curCid)return;
  const v=m.reactions?.[me.id]===k?null:k;m.reactions=m.reactions||{};
  if(v)m.reactions[me.id]=v;else delete m.reactions[me.id];
  if(LINKED())lkSend({t:"lk-rx",cid:curCid,id:m.id,k:v});
  send(cur.id,{t:"rx",id:m.id,k:v});changed(curCid);
}
function doAct(a,m){
  const id=curCid;
  if(a==="reply"){replyTo={id:m.id,text:(m.text||(m.file||m.img||m.imgLost?preview(m):"")).slice(0,140),from:m.from};$("replyWho").textContent=m.from===me.id?"yourself":nameOf(m.from);$("replyTxt").textContent=replyTo.text;$("replyBar").classList.remove("hide");$("txt").focus()}
  else if(a==="copy")navigator.clipboard?.writeText(m.text||"").then(()=>toast("Copied"));
  else if(a==="send"){if(LINKED()){if(hostIds.has(m.id))lkSend({t:"lk-retry",cid:id,id:m.id});else lkSent.delete(m.id)}m.failed=false;m.pending=true;changed(id);flush(cur.id)}
  else if(a==="x"||a==="trash"){if(LINKED())lkSend({t:"lk-del",cid:id,id:m.id,all:a==="trash"});tombstone(id,m.id);store[id]=(store[id]||[]).filter(x=>x!==m);if(m.file)dropMedia(m.id);if(a==="trash")send(cur.id,{t:"del",id:m.id});if(replyTo?.id===m.id)clearReply();refreshLast(id);changed(id)}
}
function clearReply(){replyTo=null;$("replyBar").classList.add("hide")}
$("replyX").onclick=clearReply;

