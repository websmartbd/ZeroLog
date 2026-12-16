"use strict";
/* Delete my account: password is verified on the server, then the users
   row is deleted and sessions/accounts/connections/devices cascade. */
(()=>{
const close=()=>{$("delm").classList.add("hide");$("delPw").value="";$("delE").textContent=""};
$("delAcc").onclick=()=>{
  if(LINKED())return toast("Delete the account from your main device.");
  $("delm").classList.remove("hide");$("delPw").focus();
};
$("delX").onclick=close;
$("delFm").onsubmit=async e=>{
  e.preventDefault();
  if(!me){$("delE").textContent="Still connecting. Try again in a moment.";return}
  $("delOk").disabled=$("delX").disabled=true;$("delE").textContent="";
  try{
    beatNow=()=>{};
    await api.deleteAccount($("delPw").value);
    Object.values(lkConns).forEach(c=>{try{c.send({t:"lk-bye"})}catch{}});
    clearTimeout(saveT);me=null;
    try{localStorage.removeItem(LK_KEY);localStorage.removeItem(LS_ME)}catch{}
    try{peer?.destroy()}catch{}
    await signOut().catch(()=>{});
    await sleep(200);await idb.wipe();location.reload();
  }catch(er){
    console.warn(er);
    $("delE").textContent=er?.code==="wrong-password"?"Wrong password.":"Couldn't delete the account. Check the connection.";
    $("delOk").disabled=$("delX").disabled=false;
  }
};
})();
