"use strict";
/* ---------- Emoji picker ---------- */
$("epick").innerHTML=EMOJIS.map(e=>`<button type="button">${e}</button>`).join("");
$("emoB").onclick=()=>$("epick").classList.toggle("hide");
$("epick").onclick=e=>{
  const b=e.target.closest("button");if(!b)return;const em=b.textContent;
  const s=txt.selectionStart??txt.value.length,en=txt.selectionEnd??s;
  txt.value=txt.value.slice(0,s)+em+txt.value.slice(en);const p=s+em.length;
  try{txt.setSelectionRange(p,p)}catch{}
  txt.dispatchEvent(new Event("input"));if(isDesk())txt.focus();
};

