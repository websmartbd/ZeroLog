"use strict";
/* ---------- Composer ---------- */
const txt=$("txt");
const grow=()=>{txt.style.height="auto";txt.style.height=Math.min(txt.scrollHeight+2,140)+"px";txt.style.overflowY=txt.scrollHeight+2>140?"auto":"hidden"};
// the Send button slides in only when there is something to send (like WhatsApp / Messenger)
const setSend=on=>{$("send").disabled=!on;$("send").classList.toggle("on",!!on)};
// unsent text is kept per chat, so switching chats never moves your draft into someone else's chat
const drafts={};
const saveDraft=()=>{if(curCid){if(txt.value.trim())drafts[curCid]=txt.value;else delete drafts[curCid]}};
const loadDraft=()=>{txt.value=drafts[curCid]||"";grow();setSend(!!txt.value.trim()||apItems.length>0)};
txt.addEventListener("input",()=>{grow();setSend(!!txt.value.trim()||apItems.length>0);if(txt.value.trim())typing();else stopTyping()});
txt.addEventListener("keydown",e=>{if(e.key==="Enter"&&!e.shiftKey&&!e.isComposing&&isDesk()){e.preventDefault();$("f").requestSubmit()}});
let typOn=false,typT;
const setTyp=v=>{if(LINKED()){if(cur)lkSend({t:"lk-typ",to:cur.id,v:!!v});return}const c=cur&&conns[cur.id];if(c?.open&&c.auth)try{c.send({t:"typ",v})}catch{}};
let typLast=0;
function typing(){if(!cur)return;typLast=Date.now();if(!typOn){typOn=true;setTyp(true)}clearTimeout(typT);typT=setTimeout(()=>{if(typOn&&Date.now()-typLast<3000){setTyp(true);typT=setTimeout(stopTyping,3000)}else stopTyping()},2500)}
function stopTyping(){clearTimeout(typT);if(typOn){typOn=false;setTyp(false)}}
addEventListener("pagehide",stopTyping);

