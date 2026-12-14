"use strict";
/* ---------- Message interactions ---------- */
const M=$("msgs");let lpT,lpX=0,lpY=0,lpDone=false;
const isTouch=()=>matchMedia("(hover:none)").matches;
function selRow(r){M.querySelectorAll(".mr.sel").forEach(x=>{if(x!==r)x.classList.remove("sel")});if(r)r.classList.toggle("sel")}
M.addEventListener("pointerdown",e=>{const r=e.target.closest(".mr[data-id]");if(!r||e.target.closest(".mact"))return;lpX=e.clientX;lpY=e.clientY;lpDone=false;clearTimeout(lpT);lpT=setTimeout(()=>{lpDone=true;navigator.vibrate?.(12);openSheet(r.dataset.id)},430)});
M.addEventListener("pointermove",e=>{if(Math.hypot(e.clientX-lpX,e.clientY-lpY)>8)clearTimeout(lpT)});
["pointerup","pointercancel","scroll"].forEach(ev=>M.addEventListener(ev,()=>clearTimeout(lpT),{passive:true}));
M.addEventListener("contextmenu",e=>{const r=e.target.closest(".mr[data-id]");if(r){e.preventDefault();clearTimeout(lpT);openSheet(r.dataset.id)}});
M.addEventListener("click",e=>{
  if(lpDone){lpDone=false;return}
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
  $("rrow").innerHTML=m.type==="call"||m.deleted?"":REACTS.map(k=>`<button data-k="${k}" class="${my===k?"on":""}" title="${cap(k)}">${EMO[k]}</button>`).join("");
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
  if(a?.dataset.act==="delchat"){hideSheet();return delChat()}
  if(a?.dataset.act==="removecontact"||a?.dataset.act==="blockuser"||a?.dataset.act==="unblockuser"){hideSheet();return contactAction(a.dataset.act)}
  if(sheetCid!==curCid){hideSheet();return}
  if(k&&m){react(m,k.dataset.k);return closeSheet()}
  if(a&&m){doAct(a.dataset.act,m);return closeSheet()}
  if(!e.target.closest(".sheet-card")&&Date.now()-sheetAt>350)closeSheet();
};
addEventListener("keydown",e=>{if(e.key==="Escape"){if(!$("vv").classList.contains("hide"))closeVideo();else if(!$("lb").classList.contains("hide"))$("lb").classList.add("hide");else if(!$("rpop").classList.contains("hide"))hideRpop();else if(!$("epick").classList.contains("hide"))$("epick").classList.add("hide");else if(!$("sheet").classList.contains("hide"))closeSheet();else if(replyTo)clearReply()}});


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
