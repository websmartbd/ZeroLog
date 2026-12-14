"use strict";
/* ---------- Crypto: identity keys, app-lock encryption ---------- */
const TE=new TextEncoder(),TD=new TextDecoder();
const b64=u=>{const a=new Uint8Array(u);let x="";for(let i=0;i<a.length;i+=8192)x+=String.fromCharCode(...a.subarray(i,i+8192));return btoa(x)};
const ub64=x=>Uint8Array.from(atob(x),c=>c.charCodeAt(0));
const b64u=u=>b64(u).replace(/\+/g,"-").replace(/\//g,"_").replace(/=+$/,"");
let encKey=null,oldKey=null,myKey=null,myPk="";
async function aes(k,data){const iv=crypto.getRandomValues(new Uint8Array(12));return{iv,d:await crypto.subtle.encrypt({name:"AES-GCM",iv},k,data)}}
async function unaes(iv,d){for(const k of [encKey,oldKey])if(k)try{return await crypto.subtle.decrypt({name:"AES-GCM",iv},k,d)}catch{}throw new Error("locked")}
async function seal(v,k=encKey){if(v instanceof Blob){const x=await aes(k,await v.arrayBuffer());return{__e:1,iv:x.iv,d:x.d,ty:v.type,sz:v.size}}const x=await aes(k,TE.encode(JSON.stringify(v)));return{__e:1,j:1,iv:x.iv,d:x.d}}
async function unseal(v){if(!v||!v.__e)return v;const b=await unaes(v.iv,v.d);return v.j?JSON.parse(TD.decode(b)):new Blob([b],{type:v.ty||""})}
async function sealLS(v,k=encKey){const x=await aes(k,TE.encode(JSON.stringify(v)));return{__e:1,iv:b64(x.iv),d:b64(x.d)}}
async function openLS(v){return JSON.parse(TD.decode(await unaes(ub64(v.iv),ub64(v.d))))}
async function storeMe(){if(!me)return;try{localStorage.setItem(LS_ME,JSON.stringify(encKey?await sealLS(me):me))}catch{}}
async function signStr(str){return b64(await crypto.subtle.sign({name:"ECDSA",hash:"SHA-256"},myKey,TE.encode(str)))}
const keyCache=new Map();
async function verifySig(pk,sig,str){
  try{let k=keyCache.get(pk);if(!k){k=await crypto.subtle.importKey("raw",ub64(pk),{name:"ECDSA",namedCurve:"P-256"},false,["verify"]);keyCache.set(pk,k)}
    return await crypto.subtle.verify({name:"ECDSA",hash:"SHA-256"},k,ub64(sig),TE.encode(str))}catch{return false}
}
async function fpOf(pk){return b64u(await crypto.subtle.digest("SHA-256",ub64(pk))).slice(0,22)}
// this device's signing key: the private half never leaves the browser (non-extractable)
async function loadKeys(){
  let k=null;try{k=await idb.get("kv","sig")}catch{}
  if(!k?.priv||!k?.pub){
    const g=await crypto.subtle.generateKey({name:"ECDSA",namedCurve:"P-256"},false,["sign","verify"]);
    k={priv:g.privateKey,pub:b64(await crypto.subtle.exportKey("raw",g.publicKey))};
    try{await idb.put("kv","sig",k)}catch{}
  }
  myKey=k.priv;myPk=k.pub;
}

// HMAC proof for QR pairing: the one-time QR key itself never travels,
// neither in PeerJS metadata nor over the data channel.
async function hmacStr(key,str){
  const k=await crypto.subtle.importKey("raw",TE.encode(key),{name:"HMAC",hash:"SHA-256"},false,["sign"]);
  return b64(await crypto.subtle.sign("HMAC",k,TE.encode(str)));
}
const eqStr=(a,b)=>{if(typeof a!=="string"||typeof b!=="string"||a.length!==b.length)return false;let x=0;for(let i=0;i<a.length;i++)x|=a.charCodeAt(i)^b.charCodeAt(i);return x===0};
