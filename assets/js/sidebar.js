"use strict";
/* ---------- Sidebar ---------- */
$("q").oninput=renderList;
let listLoading=false;
const SK_ROWS=Array.from({length:7},(_,i)=>`<div class="sk-row" aria-hidden="true"><div class="sk-av"></div><div class="sk-mid"><div class="sk-ln ${["w1","w4","w3"][i%3]}"></div><div class="sk-ln ${["w2","w3","w2"][i%3]}"></div></div></div>`).join("");
function renderList(){
  if(!me)return;
  const q=$("q").value.trim().toLowerCase();
  const rows=people().filter(u=>!q||u.name.toLowerCase().includes(q)).map(u=>{let c=chats[cidOf(me.id,u.id)];if(c&&ms(c.lastAt)<=ms(c.cleared?.[me.id]))c=undefined;return{u,c}})
    .sort((a,b)=>(ms(b.c?.lastAt)-ms(a.c?.lastAt))||(online(b.u)-online(a.u))||a.u.name.localeCompare(b.u.name));
  if(!rows.length&&listLoading&&!q){$("list").innerHTML=SK_ROWS;return}
  $("list").innerHTML=rows.length?rows.map(({u,c})=>{
    const unread=c?.unread?.[me.id]||0,mine=c?.lastFrom===me.id,typ=c?.typing?.[u.id],o=online(u);
    const blocked=typeof blockedList!=="undefined"&&blockedList.some(r=>r.id===u.id);
    const pv=blocked?"Blocked User":typ?`<i class="typ">typing…</i>`:c?.lastText?(mine?listTick(c,u.id)+"You: ":"")+esc(c.lastText):o?"Active now":u.seen?"Active "+ago(u.seen):"Say hi to "+esc(u.name.split(" ")[0]);
    return `<button class="row${cur?.id===u.id?" on":""}${unread?" unread":""}" data-u="${esc(u.id)}">${av(u.name,52,o,u.id)}<div class="mid"><div class="top"><b>${esc(u.name)}</b>${c?.lastAt&&c?.lastText?`<time>${listTime(ms(c.lastAt))}</time>`:""}</div><div class="pv"><span>${pv}</span>${unread&&!blocked?`<em class="badge">${unread>99?"99+":unread}</em>`:""}</div></div></button>`;
  }).join(""):`<div class="none">${ic("users")}<p>${q?"No results":"No one here yet"}</p><small>${q?"Try a different name":"Share the link with your friends"}</small></div>`;
}
const pick=e=>{const r=e.target.closest("[data-u]");if(r){const u=people().find(x=>x.id===r.dataset.u);if(u)openChat(u)}};
$("list").onclick=pick;

