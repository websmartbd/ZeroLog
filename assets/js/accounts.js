"use strict";
/* ---------- Accounts (username + password) and message requests ----------
   Accounts are Better Auth (username plugin); requests/contacts/blocks are
   rows in the single connections table, managed through /api/app. */
let mode="login",contacts=new Map(),reqs=[],found=null,asked=new Set(),blockedList=[];
const uname=v=>v.trim().toLowerCase(),UN=/^[a-z0-9_]{3,20}$/;
const FIELDS={login:["un","pw"],register:["nm","un","pw"],email:["em"],forgot:["em"]};
const TEXT={login:["Log in","Log in","Create an account"],register:["Create your account","Next","I already have an account"],email:["Add a recovery email","Create account","Back"],forgot:["Reset your password","Send reset link","Back to log in"]};
function setMode(m){
  mode=m;$("pw").type="password";$("pwEye").innerHTML=ic("eye");$("pwEye").title=$("pwEye").ariaLabel="Show password";$("fpM").classList.add("hide");["nm","un","pw","em"].forEach(id=>($(id).closest(".pwrap")||$(id)).classList.toggle("hide",!FIELDS[m].includes(id)));
  $("lfT").textContent=TEXT[m][0];$("go").textContent=TEXT[m][1];$("sw").textContent=TEXT[m][2];
  $("fp").classList.toggle("hide",m!=="login");
  document.querySelector(".lrow").classList.toggle("one",m!=="login");
  ["lkOr","lkGo"].forEach(id=>$(id).classList.toggle("hide",m!=="login"));
  $("em").placeholder=m==="forgot"?"Your recovery email":"Email (to reset your password)";
  $("un").placeholder=m==="login"?"Username":"Username (a-z, 0-9, _)";
}
$("pwEye").onclick=()=>{
  const show=$("pw").type==="password";$("pw").type=show?"text":"password";
  $("pwEye").innerHTML=ic(show?"eyeOff":"eye");$("pwEye").title=$("pwEye").ariaLabel=show?"Hide password":"Show password";$("pw").focus();
};
$("sw").onclick=()=>setMode(mode==="login"?"register":"login");
const authMsg=er=>{
  const c=String(er?.code||"");
  if(/USERNAME.*TAKEN|username.*exist/i.test(c)||c==="taken")return"That username is taken";
  if(/EMAIL.*EXIST|USER_ALREADY/i.test(c))return"That email is already used";
  if(/INVALID_EMAIL/i.test(c))return"Enter a valid email";
  if(/PASSWORD.*(SHORT|WEAK)|WEAK/i.test(c))return"Choose a stronger password";
  if(/BANNED/i.test(c))return"This account has been blocked by the admin";
  if(/TOO_MANY|too-many/i.test(c))return"Too many tries. Wait a little.";
  if(/INVALID|CREDENTIAL/i.test(c))return"Wrong username or password";
  return"Couldn't continue. Check the connection and try again.";
};
async function enter(user){
  if(!user?.id)throw{code:"no-profile"};
  if(user.banned)throw{code:"BANNED"};
  const owner=await idb.get("kv","owner");
  if(owner===user.id){const st=await idb.get("kv","state");chats=st?.chats||{};store=st?.store||{}}
  else if(owner)await idb.wipe();
  await idb.put("kv","owner",user.id);
  await loadKeys();
  // Register this device's identity key (revokes any previous main device).
  await api.registerDevice("main",myPk,devName()).catch(e=>console.warn("device register",e));
  start({id:user.id,name:user.name,username:user.username});
}
$("lf").onsubmit=async e=>{
  e.preventDefault();askNotif();
  const n=$("nm").value.trim(),u=uname($("un").value),pw=$("pw").value;
  $("go").disabled=true;$("go").classList.add("loading");["nm","un","pw","em"].forEach(id=>$(id).readOnly=true);
  try{
    if(mode==="login")await enter(await signInUsername(u,pw));
    else if(mode==="forgot"){
      const em=$("em").value.trim();
      if(!/^\S+@\S+\.\S+$/.test(em))toast("Enter a valid email");
      else{
        // Same answer whether or not the email exists.
        await requestPasswordReset(em).catch(er=>{if(er?.code==="unavailable")throw er});
        $("fpM").innerHTML="If an account uses <b>"+esc(em)+"</b>, we've sent a link to reset your password. Check your inbox and spam folder.";
        $("fpM").classList.remove("hide");$("go").textContent="Resend link";
      }
    }else if(mode==="register"){
      if(!n)toast("Enter your name");else if(!UN.test(u))toast("Username: 3 to 20 letters, numbers or _");else if(pw.length<8)toast("Password needs at least 8 characters");
      else setMode("email");
    }else{
      const em=$("em").value.trim();
      if(!/^\S+@\S+\.\S+$/.test(em))toast("Enter a valid email");
      else{
        const user=await signUp({name:n,username:u,email:em,password:pw});
        await idb.wipe();await idb.put("kv","owner",user.id);
        await loadKeys();
        await api.registerDevice("main",myPk,devName()).catch(e=>console.warn("device register",e));
        start({id:user.id,name:n,username:u});
      }
    }
  }catch(er){console.warn(er);toast(authMsg(er))}
  $("go").disabled=false;$("go").classList.remove("loading");["nm","un","pw","em"].forEach(id=>$(id).readOnly=false);
};
$("fp").onclick=()=>{$("em").value="";setMode("forgot");$("em").focus()};
setMode("login");

/* Only accepted connections appear in the contact list. Incoming pending
   rows are message requests; outgoing pending shows as "Request sent";
   people I blocked can be unblocked from the request area. */
let prevReqIds=null,prevAsked=new Set();
function watchContacts(){
  pollConnections(list=>{
    if(!me)return;
    netOk("read");listLoading=false;
    const was=new Map(contacts);
    contacts=new Map();reqs=[];blockedList=[];asked=new Set();
    for(const c of list){
      if(c.status==="accepted"){contacts.set(c.user.id,c.user);chat(cidOf(me.id,c.user.id),c.user.id,c.user.name);
        if(!online(was.get(c.user.id))&&online(c.user))flush(c.user.id);}
      else if(c.status==="pending"&&c.direction==="incoming")reqs.push(c.user);
      else if(c.status==="pending"&&c.direction==="outgoing")asked.add(c.user.id);
      else if(c.status==="blocked"&&c.blockedByMe)blockedList.push(c.user);
    }
    users=[...contacts.values()];
    // New message request: sound + toast (+ system notification when hidden)
    if(prevReqIds){
      for(const r of reqs)if(!prevReqIds.has(r.id)){
        ding();
        if(document.hidden)sysNotify(r.name,"@"+r.username+" wants to chat","req-"+r.id);
        else toast(`${av(r.name,34,false,r.id)}<div><b>${esc(r.name)}</b><small>@${esc(r.username)} wants to chat</small></div>`,null,true);
      }
      for(const id of prevAsked)if(contacts.has(id)){
        const u=contacts.get(id);ding();
        toast(`${av(u.name,34,false,u.id)}<div><b>${esc(u.name)}</b><small>accepted your request</small></div>`,()=>openChat(u),true);
      }
    }
    prevReqIds=new Set(reqs.map(r=>r.id));prevAsked=new Set(asked);
    renderList();paintReqs();
    if(cur){cur=users.find(u=>u.id===cur.id)||cur;renderHead()}
    if(pendingOpen){const o=pendingOpen;pendingOpen="";history.replaceState(null,"",location.pathname+location.search);
      const oid=o.split("_").find(x=>x!==me.id);
      if(contacts.has(oid)||(store[o]||[]).length)openByCid(o)}
  },e=>{listLoading=false;renderList();netErr(e,"read")});
}
function paintReqs(){
  const row=(title,sub,btns)=>`<div class="req"><div><b>${esc(title)}</b><small>${esc(sub)}</small></div>${btns}</div>`;
  let h=reqs.map(r=>row(r.name,"@"+r.username+" wants to chat",`<button data-ok="${esc(r.id)}">Accept</button><button class="no" data-no="${esc(r.id)}">Decline</button>`)).join("");
  if(found&&!contacts.has(found.id)){
    if(reqs.some(r=>r.id===found.id))h+=row(found.name,"@"+found.username,"<small>Accept their request above</small>");
    else if(blockedList.some(r=>r.id===found.id))h+=row(found.name,"@"+found.username,`<button data-unblock="${esc(found.id)}">Unblock</button>`);
    else h+=row(found.name,"@"+found.username,asked.has(found.id)?"<small>Request sent</small>":'<button data-add="1">Send request</button>');
  }

  $("reqs").innerHTML=h;
}
let findT;
$("q").addEventListener("input",()=>{
  clearTimeout(findT);found=null;paintReqs();const n=uname($("q").value.replace(/^@/,""));
  if(!UN.test(n)||LINKED())return;
  findT=setTimeout(async()=>{try{
    const r=await api.search(n);
    if(r.user&&uname($("q").value.replace(/^@/,""))===n){found=r.user;paintReqs()}
  }catch(e){console.warn(e)}},450);
});
$("reqs").onclick=async e=>{
  const d=e.target.closest("button")?.dataset;if(!d)return;
  try{
    if(d.add){await api.connection("request",found.id);asked.add(found.id);paintReqs()}
    else if(d.ok)await api.connection("accept",d.ok);
    else if(d.no)await api.connection("decline",d.no);
    else if(d.unblock){await api.connection("unblock",d.unblock);blockedList=blockedList.filter(r=>r.id!==d.unblock);paintReqs();toast("User unblocked")}
    refreshSoon();
  }catch(er){
    console.warn(er);
    toast(er?.code==="request-cooldown"?"You can ask again a week after a declined request":"Couldn't do that. Try again.");
  }
};
