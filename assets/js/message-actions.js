"use strict";
/* ---------- Message interactions ---------- */
const M=$("msgs");let lpT,lpX=0,lpY=0,lpDone=false;
const isTouch=()=>matchMedia("(hover:none)").matches;
function selRow(r){M.querySelectorAll(".mr.sel").forEach(x=>{if(x!==r)x.classList.remove("sel")});if(r)r.classList.toggle("sel")}
// Remember whether the keyboard was open when a message was pressed; if the browser closes
// it anyway, open it again (the send button does the same).
let selKb=false,selKbUntil=0;
M.addEventListener("pointerdown",e=>{selKb=document.activeElement===$("txt");if(selKb&&e.target.closest(".mr"))selKbUntil=Date.now()+1500},true);
// If the browser still moves focus away because a message was pressed, put it straight back
// inside the blur event, before the keyboard has had time to hide.
$("txt").addEventListener("blur",e=>{if(Date.now()<selKbUntil&&!e.relatedTarget)$("txt").focus({preventScroll:true})});
function keepKb(){
  selKbUntil=Date.now()+800;
  if(!selKb&&!(typeof txtBlurAt!=="undefined"&&Date.now()-txtBlurAt<800))return;
  const t=$("txt"),f=()=>{if(document.activeElement!==t)t.focus({preventScroll:true})};
  requestAnimationFrame(f);setTimeout(f,150);setTimeout(f,450);
}
M.addEventListener("pointerdown",e=>{const r=e.target.closest(".mr[data-id]");if(!r||selIds.size||e.target.closest(".mact"))return;lpX=e.clientX;lpY=e.clientY;lpDone=false;clearTimeout(lpT);sw=e.pointerType==="mouse"?null:{r,x:e.clientX,y:e.clientY,dx:0,on:false};
  lpT=setTimeout(()=>{lpDone=true;sw=null;navigator.vibrate?.(12);longPress(r)},430)});
// Pressing a message must not take focus from the text box, otherwise the keyboard closes.
M.addEventListener("mousedown",e=>{if(document.activeElement===$("txt")&&e.target.closest(".mr"))e.preventDefault()});
M.addEventListener("pointermove",e=>{
  if(Math.hypot(e.clientX-lpX,e.clientY-lpY)>8)clearTimeout(lpT);
  if(sw)swipeMove(e);
});
["pointerup","pointercancel","scroll"].forEach(ev=>M.addEventListener(ev,e=>{clearTimeout(lpT);if(sw)swipeEnd(e.type==="pointerup")},{passive:true}));
// Long press selects the message: the header turns into a selection bar and one
// selected message gets the reaction bar. Tap more messages to select them too.
function longPress(r){if(r.dataset.id)toggleSel(r.dataset.id)}
// Swipe a message sideways (either way) to reply to it.
let sw=null,swiped=false;
const SW_AT=56;
function swipeMove(e){
  const dx=e.clientX-sw.x,dy=e.clientY-sw.y;
  if(!sw.on){
    if(Math.abs(dy)>12&&Math.abs(dy)>Math.abs(dx)){sw=null;return}
    if(Math.abs(dx)<12||Math.abs(dx)<Math.abs(dy)*1.5)return;
    const m=msgs.find(x=>x.id===sw.r.dataset.id);
    if(!m||m.deleted||m.type==="call"){sw=null;return}
    sw.on=true;clearTimeout(lpT);hideRpop();
    sw.ico=document.createElement("span");sw.ico.className="swico";sw.ico.innerHTML=ic("reply");sw.r.appendChild(sw.ico);
    sw.r.style.transition="none";
  }
  const x=Math.max(-90,Math.min(90,dx*.7)),p=Math.min(1,Math.abs(x)/(SW_AT*.7));
  sw.dx=x;sw.r.style.transform=`translateX(${x}px)`;
  sw.ico.style.cssText=(x>0?"left:-40px;":"right:-40px;")+`opacity:${p};transform:translateY(-50%) scale(${.6+.4*p})`;
}
function swipeEnd(up){
  const s=sw;sw=null;if(!s?.on)return;
  swiped=true;setTimeout(()=>swiped=false,50);
  const go=up&&Math.abs(s.dx)>=SW_AT*.7,id=s.r.dataset.id;
  s.r.style.transition="transform .18s ease-out";s.r.style.transform="";
  setTimeout(()=>{s.ico.remove();s.r.style.transition=""},200);
  if(go){navigator.vibrate?.(10);const m=msgs.find(x=>x.id===id);if(m)doAct("reply",m)}
}
M.addEventListener("contextmenu",e=>{const r=e.target.closest(".mr[data-id]");if(!r)return;e.preventDefault();clearTimeout(lpT);
  if(isTouch()){if(!lpDone){lpDone=true;longPress(r)}}else openSheet(r.dataset.id)});
M.addEventListener("click",e=>{
  if(lpDone){lpDone=false;return}
  if(e.target.closest(".rsb")){restoreChat(cur);return}
  if(swiped)return;
  if(selIds.size){const r=e.target.closest(".mr[data-id]");if(r)toggleSel(r.dataset.id);return}
  const a=e.target.closest(".mact");if(a){const id=a.closest(".mr").dataset.id;return a.dataset.a==="rx"?openRpop(id,a):openSheet(id)}
  const r=e.target.closest(".rx");if(r)return openSheet(r.closest(".mr").dataset.id,true);
  const vt=e.target.closest(".vthumb");if(vt){const u=urls[vt.dataset.vid];if(u)openVideo(u);return}
  const p=e.target.closest("img.pic");if(p){const L=$("lbi");L.classList.add("sk");L.onload=L.onerror=()=>L.classList.remove("sk");L.src=p.src;$("lb").classList.remove("hide");return}
  const cb=e.target.closest(".callb.cb");if(cb){startCall(cb.dataset.v==="1");return}
  if(isTouch()){const r=e.target.closest(".mr[data-id]");selRow(r&&e.target.closest(".bw")?r:null)}
});
M.addEventListener("dblclick",e=>{const r=e.target.closest(".mr[data-id]");if(!r)return;const m=msgs.find(x=>x.id===r.dataset.id);if(m&&!m.deleted&&m.type!=="call"){getSelection()?.removeAllRanges();react(m,"love")}});

let sheetMsg=null,sheetAt=0,sheetCid=null;
function openSheet(id,rxOnly){hideRpop();
  const m=msgs.find(x=>x.id===id);if(!m)return;sheetMsg=m;sheetCid=curCid;sheetAt=Date.now();
  const my=m.reactions?.[me.id],mine=m.from===me.id;
  $("rrow").innerHTML="";
  $("rlist").innerHTML=Object.entries(m.reactions||{}).map(([uid,k])=>`<div class="rl">${av(uid===me.id?me.name:nameOf(uid),28,false,uid)}<span>${uid===me.id?"You":esc(nameOf(uid))}</span><em>${EMO[k]||""}</em></div>`).join("");
  const acts=[];
  if(m.type!=="call"&&!m.deleted){acts.push(["reply","Reply"]);if(m.text)acts.push(["copy","Copy text"])}
  if(m.failed)acts.push(["send","Try again"]);
  acts.push(["x","Delete for me"]);if(rxOnly)acts.length=0;
  if(mine&&!m.deleted&&!rxOnly)acts.push(["trash","Unsend for everyone","danger"]);
  $("acts").innerHTML=acts.map(([i,l,c])=>`<button data-act="${i}" class="${c||""}">${ic(i)}${l}</button>`).join("");
  $("sheet").classList.remove("hide");
  if(!history.state?.sheet)history.pushState({...(history.state||{}),sheet:1},"");
}
function hideSheet(){$("sheet").classList.add("hide");sheetMsg=null;sheetCid=null}
$("cav").onclick=()=>openChatMenu();$("who").onclick=()=>openChatMenu();
function openChatMenu(){
  if(!cur)return;sheetMsg=null;sheetAt=Date.now();
  $("rrow").innerHTML="";$("rlist").innerHTML="";
  const blocked=!LINKED()&&blockedList.some(r=>r.id===cur.id);
  $("acts").innerHTML=`<button data-act="delchat" class="danger">${ic("trash")}Delete chat</button>`
    +(LINKED()?"":blocked?`<button data-act="unblockuser">${ic("ban")}Unblock user</button>`
      :`<button data-act="removecontact">${ic("x")}Remove contact</button><button data-act="blockuser" class="danger">${ic("ban")}Block user</button>`);
  $("sheet").classList.remove("hide");
  if(!history.state?.sheet)history.pushState({...(history.state||{}),sheet:1},"");
}
async function delChat(){
  const id=curCid;if(!id)return;
  if(!await ask("Delete this chat?","Messages will be removed for you only.","Delete")||curCid!==id)return;
  if(LINKED())lkSend({t:"lk-delchat",cid:id});
  (store[id]||[]).forEach(m=>{if(m.file)dropMedia(m.id);tombstone(id,m.id)});
  const gone=chats[id]?.gone||[];delete store[id];chats[id]={lastText:"",lastFrom:"",lastAt:0,unread:{},typing:{},seen:{},delivered:{},names:chats[id]?.names||{},ctl:[],gone,pk:chats[id]?.pk};save();msgs=[];$("msgs").innerHTML="";
  if(history.state?.sheet||history.state?.chat)history.go(history.state?.sheet&&history.state?.chat?-2:-1);else closeChat();
}
function closeSheet(){if(history.state?.sheet)history.back();else hideSheet()}
$("sheet").onclick=e=>{
  const k=e.target.closest("[data-k]"),a=e.target.closest("[data-act]"),m=sheetMsg;
  if(a&&/^seldel/.test(a.dataset.act)&&sheetCid===curCid)return selDelete(a.dataset.act==="seldelall");
  if(a?.dataset.act==="delchat"){hideSheet();return delChat()}
  if(a?.dataset.act==="removecontact"||a?.dataset.act==="blockuser"||a?.dataset.act==="unblockuser"){hideSheet();return contactAction(a.dataset.act)}
  if(sheetCid!==curCid){hideSheet();return}
  if(k&&m){react(m,k.dataset.k);return closeSheet()}
  if(a&&m){doAct(a.dataset.act,m);return closeSheet()}
  if(!e.target.closest(".sheet-card")&&Date.now()-sheetAt>350)closeSheet();
};
addEventListener("keydown",e=>{if(e.key==="Escape"){if(!$("vv").classList.contains("hide"))closeVideo();else if(!$("lb").classList.contains("hide"))$("lb").classList.add("hide");else if(!$("rpop").classList.contains("hide"))hideRpop();else if(!$("sheet").classList.contains("hide"))closeSheet();else if(replyTo)clearReply()}});


async function contactAction(act){
  if(!cur||LINKED())return;
  const u=cur,block=act==="blockuser",unblock=act==="unblockuser";
  if(!await ask(unblock?"Unblock "+u.name+"?":block?"Block "+u.name+"?":"Remove "+u.name+"?",
    unblock?"You will be contacts again and can message each other."
    :block?"They will not be able to message or call you, and will not be told. Tap their name here anytime to unblock."
         :"You will no longer be contacts. Either of you can send a new request later.",
    unblock?"Unblock":block?"Block":"Remove"))return;
  try{
    const r=await api.connection(unblock?"unblock":block?"block":"remove",u.id);
    if(unblock){
      blockedList=blockedList.filter(x=>x.id!==u.id);
      if(r?.status==="accepted"){contacts.set(u.id,u);if(!users.some(x=>x.id===u.id))users.push(u);connectTo(u.id);flush(u.id)}
      renderList();paintReqs();refreshSoon();toast("User unblocked");return;
    }
    contacts.delete(u.id);users=users.filter(x=>x.id!==u.id);
    for(const c of [...allConns])if(c.peer===u.id)try{c.close()}catch{}
    if(block){blockedList.push(u);renderList()}else closeChat();
    refreshSoon();
    toast(block?"User blocked":"Contact removed");
  }catch(e){console.warn(e);toast("Couldn't do that. Try again.")}
}

/* ---------- Selection mode ---------- */
const selIds=new Set();
const selbar=document.createElement("div");selbar.className="selbar hide";
selbar.innerHTML=`<button class="ib" data-s="x" title="Cancel">${ic("back")}</button><b id="selN">1</b><span class="sp"></span><button class="ib" data-s="reply" title="Reply">${ic("reply")}</button><button class="ib" data-s="copy" title="Copy text">${ic("copy")}</button><button class="ib" data-s="del" title="Delete">${ic("trash")}</button>`;
document.querySelector(".chat-h").appendChild(selbar);
const selMsgs=()=>msgs.filter(m=>selIds.has(m.id));
const canAct=m=>!!m&&!m.deleted&&m.type!=="call";
function toggleSel(id){
  keepKb();
  if(selIds.has(id))selIds.delete(id);else selIds.add(id);
  if(!selIds.size)return clearSel();
  if(!history.state?.sel)history.pushState({...(history.state||{}),sel:1},"");
  refreshSel();
}
function refreshSel(){
  const n=selIds.size;M.classList.toggle("selmode",n>0);selbar.classList.toggle("hide",!n);
  $("selN").textContent=n;
  M.querySelectorAll(".mr.picked").forEach(r=>{if(!selIds.has(r.dataset.id))r.classList.remove("picked")});
  const ms=selMsgs(),one=ms.length===1?ms[0]:null;
  ms.forEach(m=>M.querySelector(`.mr[data-id="${CSS.escape(m.id)}"]`)?.classList.add("picked"));
  selbar.querySelector('[data-s="reply"]').classList.toggle("hide",!canAct(one));
  selbar.querySelector('[data-s="copy"]').classList.toggle("hide",!ms.some(m=>m.text&&!m.deleted));
  const row=one&&M.querySelector(`.mr[data-id="${CSS.escape(one.id)}"]`);
  if(row&&canAct(one)){navigator.vibrate?.(8);openRpop(one.id,row.querySelector(".b,.bw")||row)}else hideRpop();
}
function clearSel(popped){
  selIds.clear();M.classList.remove("selmode");selbar.classList.add("hide");hideRpop();
  M.querySelectorAll(".mr.picked").forEach(r=>r.classList.remove("picked"));
  if(!popped&&history.state?.sel)history.go(history.state.sheet?-2:-1);
}
selbar.onclick=e=>{
  const b=e.target.closest("[data-s]");if(!b)return;
  const ms=selMsgs(),k=b.dataset.s;
  if(k==="x")return clearSel();
  if(k==="reply"){const m=ms[0];clearSel();if(canAct(m))doAct("reply",m);return}
  if(k==="copy"){const t=ms.filter(m=>m.text&&!m.deleted).map(m=>m.text).join("\n");clearSel();if(t)navigator.clipboard?.writeText(t).then(()=>toast("Copied"));return}
  if(k==="del")openDelSheet();
};
function openDelSheet(){
  const ms=selMsgs();if(!ms.length)return;
  const mineAll=ms.every(m=>m.from===me.id&&canAct(m));
  sheetMsg=null;sheetCid=curCid;sheetAt=Date.now();$("rrow").innerHTML="";$("rlist").innerHTML="";
  $("acts").innerHTML=`<button data-act="seldelme">${ic("x")}Delete for me</button>`+(mineAll?`<button data-act="seldelall" class="danger">${ic("trash")}Unsend for everyone</button>`:"");
  $("sheet").classList.remove("hide");
  if(!history.state?.sheet)history.pushState({...(history.state||{}),sheet:1},"");
}
function selDelete(all){
  const ids=[...selIds];hideSheet();clearSel();
  ids.forEach(id=>{const m=msgs.find(x=>x.id===id);if(m)doAct(all?"trash":"x",m)});
}
