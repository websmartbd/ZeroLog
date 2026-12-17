"use strict";
/* ---------- Conversation ---------- */
function openByCid(id){
  if(!me||!id||!id.includes("_"))return;
  const oid=id.split("_").find(x=>x!==me.id);if(!oid)return;
  openChat(users.find(x=>x.id===oid)||{id:oid,name:chats[id]?.names?.[oid]||"User"});
}
function openChat(u){
  hideSheet();hideRpop();clearSel(true);$("lb").classList.add("hide");
  connectTo(u.id); // pre-connect so the first message/unsend goes instantly
  if(cur?.id===u.id){$("chat").classList.add("open");renderMsgs(true);return}
  // selected attachments belong to the chat they were picked in
  if(apItems.length&&apTo&&apTo.cid!==cidOf(me.id,u.id))closeAp();
  stopTyping();unsubMsgs?.();
  saveDraft();cur=u;curCid=cidOf(me.id,u.id);msgs=[];clearReply();
  $("empty").classList.add("hide");$("conv").classList.remove("hide");$("chat").classList.add("open");loadDraft();
  if(!history.state?.chat)history.pushState({chat:1},"");
  renderHead();$("msgs").innerHTML="";
  renderMsgs(true);markSeen();
  renderList();
  if(isDesk())$("txt").focus();
}
function closeChat(){
  hideSheet();hideRpop();clearSel(true);$("lb").classList.add("hide");
  saveDraft();stopTyping();closeAp();unsubMsgs?.();unsubMsgs=null;cur=null;curCid=null;hideSheet();
  $("chat").classList.remove("open");renderList();
  setTimeout(()=>{if(!cur){$("conv").classList.add("hide");$("empty").classList.remove("hide")}},300);
}
$("back").onclick=()=>history.state?.chat?history.back():closeChat();
addEventListener("popstate",()=>{if(!$("sheet").classList.contains("hide"))return hideSheet();if(selIds.size)return clearSel(true);if(cur&&!history.state?.chat)closeChat()});

function renderHead(){
  if(!cur)return;const u=users.find(x=>x.id===cur.id)||cur;
  $("cav").innerHTML=av(u.name,40,online(u),u.id);$("cn").textContent=u.name;
  $("cs").textContent=chats[curCid]?.typing?.[u.id]?"typing…":online(u)?"Active now":u.seen?"Active "+ago(u.seen):"Offline";
}

// A photo/video row grows once its media loads, after the first scroll
// to the bottom — watch row sizes and re-pin while the user is at the end.
const rowRO="ResizeObserver" in window?new ResizeObserver(()=>{const b=$("msgs");if(b.dataset.pin)b.scrollTop=b.scrollHeight}):null;
function renderMsgs(force){
  if(!cur)return;
  msgs=(store[curCid]||[]).slice(-300);
  const box=$("msgs"),near=force||forceBottom||box.scrollHeight-box.scrollTop-box.clientHeight<160;forceBottom=false;
  let lastDay="";const items=[];
  msgs.forEach((m,i)=>{
    const t=ms(m.at)||Date.now(),day=new Date(t).toDateString();
    if(day!==lastDay){items.push({k:"d"+day+"-"+i,h:`<div class="day">${dayLabel(t)}</div>`});lastDay=day}
    const p=msgs[i-1],n=msgs[i+1],mine=m.from===me.id;
    const sameP=p&&p.from===m.from&&new Date(ms(p.at)||Date.now()).toDateString()===day&&t-ms(p.at)<180000;
    const sameN=n&&n.from===m.from&&(ms(n.at)||Date.now())-t<180000;
    const rx=m.reactions?Object.values(m.reactions):[];
    const meta=`<span class="meta"><time>${hm(t)}</time>${mine?tick(st(m)):""}</span>`;
    let inner;
    if(m.type==="sys")return;
    if(m.deleted)inner=`<div class="b del">${mine?"You unsent a message":"Message unsent"}</div>`;
    else if(m.type==="call"){
      const cb=m.missed&&!mine;
      inner=`<div class="b callb${cb?" cb":""}${m.missed?" ms":""}" data-v="${m.video?1:0}"><span class="cic">${ic(m.missed?"phoneX":m.video?"video":"phone")}</span><div><b>${m.missed?"Missed ":""}${m.video?"video":"voice"} call</b><small>${m.missed?(mine?"No answer":"Tap to call back"):talkTxt(m.dur)}</small></div>${meta}</div>`;
    }else if(m.file){
      const k=m.file.kind,pv=prog[m.id],busy=!m.have||(m.pending&&pv!=null);
      const label=k==="img"?"Photo":k==="vid"?"Video":"File";
      const pr=busy?`<span class="prog"><i class="spin"></i>${m.have?"Sending":"Receiving"} <span data-prog="${esc(m.id)}">${Math.round((pv||0)*100)}%</span></span>`:"";
      if(m.lost)inner=`<div class="b filb"><div class="lost">${label} no longer available</div>${meta}</div>`;
      else if(!m.have)inner=`<div class="b filb"><div class="ph"><span>${ic(k==="img"?"image":k==="vid"?"video":"file")}</span><span class="fx"><b>${esc(m.file.name)}</b><small>${fsize(m.file.size)}</small></span></div>${pr}${meta}</div>`;
      else if(k==="file")inner=`<div class="b filb"><div class="media" data-media="${esc(m.id)}"></div>${m.text?`<div class="fcap">${esc(m.text)}</div>`:""}${pr}${meta}</div>`;
      else if(m.text||m.reply)inner=`<div class="b imgb"><div class="media" data-media="${esc(m.id)}"></div>${pr}<div class="cap">${m.reply?`<div class="q"><b>${m.reply.from===me.id?"You":esc(nameOf(m.reply.from))}</b>${esc(m.reply.text)}</div>`:""}${esc(m.text)}${meta}</div></div>`;
      else inner=`<div class="b imgb only"><div class="media" data-media="${esc(m.id)}"></div>${pr?pr.replace('class="prog"','class="prog ov"'):""}${meta.replace('class="meta"','class="meta ov"')}</div>`;
    }
    else if(m.img&&!m.text)inner=`<div class="b imgb only"><img class="pic sk" loading="lazy" decoding="async" src="${esc(m.img)}" alt="Photo">${meta.replace('class="meta"','class="meta ov"')}</div>`;
    else if(m.img||m.imgLost)inner=`<div class="b imgb">${m.img?`<img class="pic sk" loading="lazy" decoding="async" src="${esc(m.img)}" alt="Photo">`:`<div class="lost">Photo no longer available</div>`}<div class="cap">${m.text?esc(m.text):""}${meta}</div></div>`;
    else inner=`<div class="b">${m.reply?`<div class="q"><b>${m.reply.from===me.id?"You":esc(nameOf(m.reply.from))}</b>${esc(m.reply.text)}</div>`:""}${esc(m.text)}${meta}</div>`;
    const rxh=rx.length&&!m.deleted?`<button class="rx">${[...new Set(rx)].slice(0,3).map(k=>`<span class="e">${EMO[k]||""}</span>`).join("")}${rx.length>1?`<span>${rx.length}</span>`:""}</button>`:"";
    items.push({k:"m"+m.id,h:`<div class="mr${mine?" me":""}${sameP?" g":""}${sameN?" gn":""}${rxh?" hasrx":""}${selIds.has(m.id)?" picked":""}" data-id="${esc(m.id)}">${mine?"":`<div class="mav">${sameN?"":av(cur.name,28,false,cur.id)}</div>`}<div class="bw">${inner}${rxh}</div><div class="macts">${m.deleted||m.type==="call"?"":`<button class="mact" data-a="rx" title="React" aria-label="React">${ic("smile")}</button>`}<button class="mact" data-a="more" title="More options" aria-label="More options">${ic("dots")}</button></div></div>`});
  });
  // an empty chat with a contact: offer to bring the old conversation back from their device
  const hi=histInfo[curCid],st0=restoreUi[curCid];
  if(!LINKED()&&contacts.has(cur.id)&&(st0||(hi?.fresh&&hi.n>msgs.length))){
    const st=st0,nm=esc(cur.name);
    const body=st==="busy"?`<i class="spin"></i><b>Restoring…</b><small>Keep this screen open while ${nm}'s device sends your messages.</small>`
      :`<b>Restore old conversation</b><small>${st==="fail"?`Couldn't reach ${nm}. Ask them to open ZeroLog, then try again.`:st==="none"?`${nm} has no earlier messages with you.`:`${nm} still has your earlier messages. Bring them back to this device.`}</small><button type="button" class="btn rsb">${st==="fail"||st==="none"?"Try again":"Restore"}</button>`;
    items.unshift({k:"rs",h:`<div class="rs${msgs.length?" top":""}">${body}</div>`});
  }
  if(chats[curCid]?.typing?.[cur.id])items.push({k:"typ",h:`<div class="mr"><div class="mav">${av(cur.name,28,false,cur.id)}</div><div class="b typ-b"><i></i><i></i><i></i></div></div>`});
  // only rows that changed are rebuilt; photos and videos are moved, never reloaded
  const old=new Map();for(const e of box.children)if(e.dataset.k)old.set(e.dataset.k,e);
  const keep=new Set();
  items.forEach(({k,h},i)=>{
    let e=old.get(k);
    if(!e||e._h!==h){const t=document.createElement("template");t.innerHTML=h;e=t.content.firstElementChild;e.dataset.k=k;e._h=h}
    keep.add(e);const at=box.children[i];if(at!==e)box.insertBefore(e,at||null);
  });
  keep.forEach(r=>r.querySelectorAll("[data-media]").forEach(ph=>{if(!ph.firstChild){const m=msgs.find(x=>x.id===ph.dataset.media);if(m)ph.appendChild(mediaEl(m))}}));
  box.querySelectorAll("img.pic.sk").forEach(im=>{const done=()=>im.classList.remove("sk");if(im.complete)done();else{im.addEventListener("load",done,{once:true});im.addEventListener("error",done,{once:true})}});
  [...box.children].forEach(e=>{if(!keep.has(e)){rowRO?.unobserve(e);e.remove()}});
  keep.forEach(e=>rowRO?.observe(e));
  box.dataset.pin=near?"1":"";
  if(near){
    box.scrollTop=box.scrollHeight;
    // layout/media can still settle a frame later; pin again then
    requestAnimationFrame(()=>{if(box.dataset.pin)box.scrollTop=box.scrollHeight});
    setTimeout(()=>{if(box.dataset.pin)box.scrollTop=box.scrollHeight},120);
  }
}


/* Mobile keyboard: follow the visible viewport, otherwise the browser pushes the
   whole page up and the chat header goes off screen. */
if(window.visualViewport){
  const vv=window.visualViewport,root=document.documentElement.style;
  const fit=()=>{
    if(vv.scale>1.01)return; // pinch zoom: leave the layout alone
    const box=$("msgs"),end=box.scrollHeight-box.scrollTop-box.clientHeight<120;
    root.setProperty("--vvh",vv.height+"px");root.setProperty("--vvt",vv.offsetTop+"px");
    if(end)box.scrollTop=box.scrollHeight;
  };
  vv.addEventListener("resize",fit);vv.addEventListener("scroll",fit);fit();
}
