"use strict";
/* Password-protected backup of text messages (photos and files are not included). */
(()=>{
const enc=new TextEncoder(),dec=new TextDecoder();
const b64=b=>{let s="";new Uint8Array(b).forEach(x=>s+=String.fromCharCode(x));return btoa(s)};
const un64=s=>Uint8Array.from(atob(s),c=>c.charCodeAt(0));
const keyFor=async(pw,salt)=>crypto.subtle.deriveKey({name:"PBKDF2",salt,iterations:310000,hash:"SHA-256"},
  await crypto.subtle.importKey("raw",enc.encode(pw),"PBKDF2",false,["deriveKey"]),{name:"AES-GCM",length:256},false,["encrypt","decrypt"]);

$("bkSave").onclick=async()=>{
  if(LINKED())return toast("Make backups on your main device.");
  const pw=prompt("Set a backup password (8+ characters). It cannot be recovered.");
  if(pw===null)return;
  if(pw.length<8)return toast("Password needs at least 8 characters");
  const list=Object.entries(store).map(([cid,ms])=>({cid,names:chats[cid]?.names||{},
    msgs:ms.filter(m=>m.text&&!m.file).map(m=>({id:m.id,from:m.from,text:m.text,at:m.at}))})).filter(c=>c.msgs.length);
  const salt=crypto.getRandomValues(new Uint8Array(16)),iv=crypto.getRandomValues(new Uint8Array(12));
  const payload=JSON.stringify({uid:me.id,list});
  const sig=await signStr("chatly-backup|"+payload).catch(()=>"");
  const data=await crypto.subtle.encrypt({name:"AES-GCM",iv},await keyFor(pw,salt),enc.encode(JSON.stringify({uid:me.id,list,sig,pk:myPk})));
  const a=document.createElement("a");
  a.href=URL.createObjectURL(new Blob([JSON.stringify({v:1,salt:b64(salt),iv:b64(iv),data:b64(data)})]));
  a.download="zerolog-"+new Date().toISOString().slice(0,10)+".zlbak";a.click();
  setTimeout(()=>URL.revokeObjectURL(a.href),5000);
};

$("bkLoad").onclick=()=>LINKED()?toast("Restore on your main device."):$("bkFile").click();
$("bkFile").onchange=async e=>{
  const file=e.target.files[0];e.target.value="";if(!file)return;
  if(file.size>50*1048576)return toast("Backup file is too large");
  const pw=prompt("Backup password");if(!pw)return;
  let b;
  try{
    const f=JSON.parse(await file.text());
    b=JSON.parse(dec.decode(await crypto.subtle.decrypt({name:"AES-GCM",iv:un64(f.iv)},await keyFor(pw,un64(f.salt)),un64(f.data))));
  }catch{return toast("Wrong password or damaged file")}
  if(!b||b.uid!==me.id)return toast("This backup belongs to another account");
  if(!Array.isArray(b.list))return toast("Damaged backup file");
  if(b.list.reduce((a,c)=>a+(Array.isArray(c.msgs)?c.msgs.length:0),0)>100000)return toast("Backup has too many messages");
  if(b.sig&&b.pk===myPk){
    const ok=await verifySig(myPk,b.sig,"chatly-backup|"+JSON.stringify({uid:b.uid,list:b.list}));
    if(!ok)return toast("This backup was tampered with. Restore cancelled.");
  }else if(!await ask("Unverified backup?","This backup has no signature from your device, so its messages could be forged. Restore anyway?","Restore"))return;
  let n=0;
  for(const c of b.list){
    const ids=String(c.cid).split("_"),oid=ids.find(x=>x!==me.id);
    if(ids.length!==2||!ids.includes(me.id)||!safeId(oid))continue;
    const ch=chats[c.cid]=chats[c.cid]||{lastText:"",lastFrom:"",lastAt:0,unread:{},typing:{},seen:{},delivered:{},names:{},ctl:[]};
    ch.names[oid]=ch.names[oid]||String(c.names?.[oid]||"").slice(0,24);
    const list=store[c.cid]=store[c.cid]||[],have=new Set(list.map(m=>m.id));
    if(!Array.isArray(c.msgs))continue;
    for(const m of c.msgs){
      if(!safeId(m.id)||have.has(m.id)||!ids.includes(m.from))continue;
      list.push({id:m.id,from:m.from,text:String(m.text).slice(0,4000),at:+m.at||0});have.add(m.id);n++;
    }
    list.sort((x,y)=>x.at-y.at);
    const last=list[list.length-1];
    if(last&&last.at>=ch.lastAt)Object.assign(ch,{lastText:preview(last),lastFrom:last.from,lastAt:last.at});
  }
  await saveNow();
  toast(n?n+" messages restored":"Nothing new to restore");
  if(n)setTimeout(()=>location.reload(),1200);
};
})();
