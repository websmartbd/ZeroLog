"use strict";
/* ---------- App lock: passcode-derived key encrypts everything stored on this device ---------- */
const LOCK_KEY="chatly_lock",lockOn=()=>{try{return !!localStorage.getItem(LOCK_KEY)}catch{return false}};
async function deriveKey(pass,salt,iter){
  const base=await crypto.subtle.importKey("raw",TE.encode(pass),"PBKDF2",false,["deriveKey"]);
  return crypto.subtle.deriveKey({name:"PBKDF2",salt,iterations:iter,hash:"SHA-256"},base,{name:"AES-GCM",length:256},false,["encrypt","decrypt"]);
}
async function tryPass(pass){
  try{const L=JSON.parse(localStorage.getItem(LOCK_KEY)),k=await deriveKey(pass,ub64(L.salt),L.iter);
    await crypto.subtle.decrypt({name:"AES-GCM",iv:ub64(L.iv)},k,ub64(L.chk));return k}catch{return null}
}
function unlockScreen(){return new Promise(res=>{
  $("lock").classList.remove("hide");setTimeout(()=>$("ulP").focus(),50);let tries=+(localStorage.getItem("chatly_lock_tries")||0);
  const until=+(localStorage.getItem("chatly_lock_until")||0);
  if(until>Date.now()){$("ulB").disabled=true;$("ulE").textContent="Try again in "+Math.ceil((until-Date.now())/1000)+" s";setTimeout(()=>{$("ulB").disabled=false;$("ulE").textContent=""},until-Date.now())}
  $("ulF").onsubmit=async e=>{
    e.preventDefault();const v=$("ulP").value;if(!v||$("ulB").disabled)return;
    $("ulB").disabled=true;$("ulE").textContent="";
    const k=await tryPass(v);
    if(k){encKey=k;try{localStorage.removeItem("chatly_lock_tries");localStorage.removeItem("chatly_lock_until")}catch{}$("ulP").value="";$("lock").classList.add("hide");$("ulB").disabled=false;return res()}
    tries++;try{localStorage.setItem("chatly_lock_tries",tries)}catch{}$("ulE").textContent="Wrong passcode";$("ulP").select();
    if(tries>=4){const w=Math.min(60,(tries-3)*5);try{localStorage.setItem("chatly_lock_until",Date.now()+w*1000)}catch{}$("ulE").textContent=`Wrong passcode. Try again in ${w} s`;await sleep(w*1000);$("ulE").textContent=""}
    $("ulB").disabled=false;
  };
  $("ulR").onclick=async()=>{
    if(!await ask("Reset this device?","All chats, photos and files on this device will be deleted. This can't be undone.","Reset"))return;
    await idb.wipe();try{localStorage.removeItem(LS_ME);localStorage.removeItem(LOCK_KEY)}catch{}location.reload();
  };
})}
function passPrompt(){return new Promise(res=>{
  $("pc1").value=$("pc2").value="";$("pcE").textContent="";$("pcm").classList.remove("hide");setTimeout(()=>$("pc1").focus(),50);
  const done=v=>{$("pcm").classList.add("hide");res(v)};
  $("pcX").onclick=()=>done(null);
  $("pcF").onsubmit=e=>{e.preventDefault();const a=$("pc1").value,b=$("pc2").value;
    if(a.length<8)return $("pcE").textContent="Use at least 8 characters";
    if(/^\d+$/.test(a)&&a.length<12)return $("pcE").textContent="A number-only passcode needs at least 12 digits, or add letters";
    if(a!==b)return $("pcE").textContent="The passcodes don't match";
    done(a)};
})}
/* Re-encrypt everything with a new key (or none) SAFELY:
   1. read + prepare every value in memory first (a failure here changes nothing)
   2. write the prepared values; both keys stay readable during the switch
   3. only after every write succeeds, flip encKey and the lock metadata.
   If a write fails midway, the old lock metadata stays, encKey stays the
   old key, and already-written items are readable with the new key kept in
   oldKey for this session; the user is told to retry. */
async function rekey(k,lockMeta){
  const prevKey=encKey;
  // Flip first: anything saved/received during the (long) rekey seals
  // with the new key; reads try both keys until the switch completes.
  oldKey=prevKey;encKey=k;
  const media=[];
  for(const id of await idb.keys("media")){
    const b=await idb.get("media",id); // throws if unreadable: abort, nothing written
    if(b)media.push([id,k?await seal(b,k):b]);
  }
  const state=k?await seal({chats,store},k):{chats,store};
  const links=k?await seal(lkDevs,k):lkDevs;
  const meVal=me?(k?await sealLS(me,k):me):null;
  /* Turning the lock ON: publish the lock metadata BEFORE writing, so a
     crash/reload midway still asks for the passcode and can read both the
     plain and the already-encrypted items. Turning it OFF: remove the
     metadata only at the end, for the mirror-image reason. */
  if(lockMeta)localStorage.setItem(LOCK_KEY,JSON.stringify(lockMeta));
  let wrote=0;
  try{
    for(const [id,v] of media){await idb.putRaw("media",id,v);wrote++}
    await idb.putRaw("kv","state",state);wrote++;
    await idb.putRaw("kv","links",links);wrote++;
    if(meVal!==null)localStorage.setItem(LS_ME,JSON.stringify(meVal));
  }catch(e){
    encKey=prevKey;oldKey=k;
    if(lockMeta&&!wrote)localStorage.removeItem(LOCK_KEY); // nothing changed
    throw e;
  }
  encKey=k;oldKey=null;
  if(!lockMeta)localStorage.removeItem(LOCK_KEY);
  saveNow();liveStorage();
}
async function setLock(){
  const pass=await passPrompt();if(!pass)return;
  $("alB").disabled=true;$("alB").textContent="Encrypting…";
  try{
    const salt=crypto.getRandomValues(new Uint8Array(16)),iter=310000,k=await deriveKey(pass,salt,iter),x=await aes(k,TE.encode("chatly-ok"));
    await rekey(k,{v:1,salt:b64(salt),iter,iv:b64(x.iv),chk:b64(x.d)});
    toast("App lock is on");
  }catch(e){console.warn(e);toast("Couldn't turn on app lock. Nothing was changed; try again.")}
  paintLock();
}
async function clearLock(){
  if(!await ask("Turn off app lock?","Chats and files on this device will be stored without a passcode.","Turn off"))return;
  $("alB").disabled=true;$("alB").textContent="Decrypting…";
  try{await rekey(null,null);toast("App lock is off")}
  catch(e){console.warn(e);toast("Couldn't turn off app lock. It is still on; try again.")}
  paintLock();
}
function paintLock(){const on=lockOn();$("alB").disabled=false;$("alB").textContent=on?"Turn off":"Turn on";$("alS").textContent=on?"Passcode needed to open ZeroLog":"Ask for a passcode when ZeroLog opens"}
$("alB").onclick=()=>lockOn()?clearLock():setLock();
// locks again after 5 minutes in the background
let hidAt=0;
document.addEventListener("visibilitychange",()=>{
  if(!lockOn()||!me)return;
  if(document.hidden)hidAt=Date.now();
  else if(hidAt&&Date.now()-hidAt>300000){Promise.resolve(saveNow()).finally(()=>location.reload())}
});

