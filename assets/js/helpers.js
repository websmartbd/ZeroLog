"use strict";
/* ---------- Helpers ---------- */
const $=id=>document.getElementById(id);
const esc=s=>String(s??"").replace(/[&<>"']/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));
const ini=n=>esc(((n||"?").trim().charAt(0)||"?").toUpperCase());
const photoOf=id=>!id||!me?"":id===me.id?me.photo||"":chats[cidOf(me.id,id)]?.photo||"";
const okPhoto=p=>typeof p==="string"&&/^data:image\/jpeg;base64,[A-Za-z0-9+/=]+$/.test(p)&&p.length<=30000;
const av=(n,s=44,dot=false,id)=>{const ph=photoOf(id);return `<div class="av" style="--s:${s}px">${okPhoto(ph)?`<img src="${ph}" alt="" decoding="async">`:ini(n)}${dot?'<span class="dot"></span>':""}</div>`};
const cidOf=(a,b)=>[a,b].sort().join("_");
const ms=t=>!t?0:typeof t.toMillis==="function"?t.toMillis():+t;
const online=u=>!!u&&Date.now()-(u.seen||0)<150000,STALE=30*864e5;
const nameOf=id=>(users.find(u=>u.id===id)||{}).name||(me&&chats[cidOf(me.id,id)]?.names?.[id])||"Someone";
const cap=s=>s.charAt(0).toUpperCase()+s.slice(1);
const hm=t=>new Date(t).toLocaleTimeString([],{hour:"numeric",minute:"2-digit"});
const fmtDur=s=>{s=s||0;return `${Math.floor(s/60)}:${String(s%60).padStart(2,"0")}`};
const talkTxt=s=>{s=Math.max(0,Math.round(s||0));const m=Math.floor(s/60),r=s%60;return m?`${m} min${r?` ${r} sec`:""}`:`${r} sec`};
const isDesk=()=>matchMedia("(hover:hover)").matches;
function ago(t){const s=(Date.now()-t)/1000;if(s<60)return"just now";if(s<3600)return Math.floor(s/60)+"m ago";if(s<86400)return Math.floor(s/3600)+"h ago";return Math.floor(s/86400)+"d ago"}
function listTime(t){const d=new Date(t),n=new Date();if(d.toDateString()===n.toDateString())return hm(t);if(n-d<6*864e5)return d.toLocaleDateString([],{weekday:"short"});return d.toLocaleDateString([],{day:"numeric",month:"short"})}
function dayLabel(t){const d=new Date(t),n=new Date(),y=new Date(Date.now()-864e5);if(d.toDateString()===n.toDateString())return"Today";if(d.toDateString()===y.toDateString())return"Yesterday";return d.toLocaleDateString([],{weekday:"long",day:"numeric",month:"short",...(d.getFullYear()!==n.getFullYear()?{year:"numeric"}:{})})}
const tick=s=>`<span class="tk ${s}">${ic(s==="failed"?"x":s==="sending"?"clock":s==="sent"?"check":"checks")}</span>`;

