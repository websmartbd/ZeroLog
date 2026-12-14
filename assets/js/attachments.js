"use strict";
/* ---------- Attach photos, videos and files ---------- */
$("imgB").onclick=()=>$("file").click();
/* Picking files shows them in an inline tray inside the chat, right
   above the message box — no popup. The message box becomes the
   caption field; nothing is sent until you press Send. */
let apItems=[],apSel=0,apTo=null;
const AP_MAX=10;
$("file").onchange=()=>{
  const files=[...$("file").files];$("file").value="";if(!files.length||!cur)return;
  if(!apTo)apTo={u:cur,cid:curCid};
  for(const f of files){
    if(apItems.length>=AP_MAX){toast(`You can send up to ${AP_MAX} files at once`);break}
    if(f.size>MAXF){toast(`${f.name} is too big. The limit is 100 MB.`);continue}
    if(!f.size){toast(`${f.name} is empty`);continue}
    const type=f.type||"application/octet-stream";
    apItems.push({f,type,kind:kindOf(type),url:URL.createObjectURL(f)});
  }
  if(!apItems.length){apTo=null;return}
  apSel=Math.min(apSel,apItems.length-1);
  if($("ap").classList.contains("hide")){
    $("ap").classList.remove("hide");
    txt.placeholder="Add a caption…";
    if(isDesk())txt.focus({preventScroll:true});
  }
  paintAp();
};
function paintAp(){
  if(!apItems.length)return closeAp();
  const n=apItems.length;
  $("apT").textContent=n===1?(apItems[0].kind==="img"?"Photo":apItems[0].kind==="vid"?"Video":"File"):`${n} files`;
  $("apS").textContent=n===1?fsize(apItems[0].f.size):fsize(apItems.reduce((a,x)=>a+x.f.size,0))+" total";
  // small thumbnails only — click one to see it large
  $("apStrip").innerHTML=apItems.map((x,i)=>{
    const rm=`<button type="button" class="rm" data-rm="${i}" title="Remove" aria-label="Remove">${ic("x")}</button>`;
    if(x.kind==="img")return `<div class="th" data-i="${i}" title="View photo"><img src="${x.url}" alt="">${rm}</div>`;
    if(x.kind==="vid")return `<div class="th" data-i="${i}" title="Play video"><video muted playsinline preload="metadata" src="${x.url}"></video><span class="play">${ic("play")}</span>${rm}</div>`;
    return `<div class="th file" data-i="${i}"><span class="ap-chip"><span class="fic">${ic("file")}</span><div><b>${esc(x.f.name)}</b><small>${fsize(x.f.size)}</small></div></span>${rm}</div>`;
  }).join("")+(n<AP_MAX?`<button type="button" class="th add" id="apAdd" title="Add more" aria-label="Add more">+</button>`:"");
  setSend(true);
  const box=$("msgs");if(box.dataset.pin)box.scrollTop=box.scrollHeight;
}
function closeAp(){
  if($("ap").classList.contains("hide"))return;
  $("apStrip").innerHTML="";
  apItems.forEach(x=>URL.revokeObjectURL(x.url));apItems=[];apSel=0;apTo=null;
  $("ap").classList.add("hide");
  txt.placeholder="Message";
  setSend(!!txt.value.trim());
}
$("apX").onclick=()=>closeAp();
$("apStrip").onclick=e=>{
  if(e.target.closest("#apAdd"))return $("file").click();
  const rm=e.target.closest("[data-rm]");
  if(rm){const i=+rm.dataset.rm;URL.revokeObjectURL(apItems[i].url);apItems.splice(i,1);if(apSel>=apItems.length)apSel=Math.max(0,apItems.length-1);return paintAp()}
  const t=e.target.closest("[data-i]");
  if(t){
    const it=apItems[+t.dataset.i];if(!it)return;
    if(it.kind==="img"){const L=$("lbi");L.classList.remove("sk");L.src=it.url;$("lb").classList.remove("hide")}
    else if(it.kind==="vid")openVideo(it.url);
  }
};
addEventListener("keydown",e=>{if(e.key==="Escape"&&!$("ap").classList.contains("hide")&&$("lb").classList.contains("hide")&&$("vv").classList.contains("hide")&&$("sheet").classList.contains("hide")&&$("dlg").classList.contains("hide")&&$("note").classList.contains("hide")&&$("epick").classList.contains("hide")&&!replyTo)closeAp()},true);
async function sendAttachments(cap,rp){
  if(!apItems.length||!apTo)return;
  const {u,cid:id}=apTo,items=apItems;
  apItems=[];apTo=null;       // take ownership so closing does not revoke what we are about to use
  $("apStrip").innerHTML="";$("ap").classList.add("hide");
  txt.placeholder="Message";
  let first=true;
  for(const it of items){
    const f=it.f,blob=f,type=it.type,mid=rid();
    // the original file is sent as-is: no resizing or compression
    try{await idb.put("media",mid,blob)}catch{toast("Not enough storage on this device");URL.revokeObjectURL(it.url);continue}
    urls[mid]=it.url;forceBottom=true;
    addMine(id,u,{id:mid,from:me.id,text:first?cap:"",at:Date.now(),pending:true,have:true,reply:first?rp:undefined,
      file:{name:(f.name||"file").slice(0,120),type,size:blob.size,kind:kindOf(type),n:Math.max(1,Math.ceil(blob.size/CH))}});
    first=false;flush(u.id);
  }
}

function addMine(id,u,m){const c=chat(id,u.id,u.name);(store[id]=store[id]||[]).push(m);c.lastText=preview(m);c.lastFrom=me.id;c.lastAt=m.at;changed(id)}
// tapping Send must not take focus away from the text box, or the phone keyboard closes
let txtBlurAt=0;txt.addEventListener("blur",()=>{txtBlurAt=Date.now()});
let kbWas=false;
// remember if the keyboard was open; only mousedown is cancelled (keeps focus in the text box) - cancelling touchstart/pointerdown would also cancel the click, so Send would do nothing on phones
$("send").addEventListener("pointerdown",()=>{kbWas=document.activeElement===txt});
$("send").addEventListener("mousedown",e=>e.preventDefault());
$("f").onsubmit=async e=>{
  e.preventDefault();if(!cur)return;
  if(blockedList.some(r=>r.id===cur.id))return toast("You blocked this user. Tap their name to unblock.");
  const t=txt.value.trim();
  if(!t&&!apItems.length)return;
  const keep=kbWas||document.activeElement===txt||Date.now()-txtBlurAt<800;kbWas=false;
  if(keep)txt.focus({preventScroll:true});
  const u=cur,id=curCid,rp=replyTo;
  txt.value="";grow();setSend(false);delete drafts[id];clearReply();stopTyping();forceBottom=true;
  if(apItems.length){
    // the typed text is the caption on the first attachment
    await sendAttachments(t.slice(0,1000),rp);
  }else{
    const m={id:rid(),from:me.id,text:t.slice(0,4000),at:Date.now(),pending:true};if(rp)m.reply=rp;
    addMine(id,u,m);send(u.id,{t:"msg",n:me.name,m:pack(m)});
  }
  if(keep)requestAnimationFrame(()=>{if(document.activeElement!==txt)txt.focus({preventScroll:true})});
};
