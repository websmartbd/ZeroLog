"use strict";
/* ---------- Storage: everything lives on this device (IndexedDB). Nothing is stored on a server. ---------- */
const rid=()=>{const a=crypto.getRandomValues(new Uint32Array(2));return a[0].toString(36)+a[1].toString(36)+Date.now().toString(36)};
// ids that come from other devices must look like ours: letters, digits and "-" only (no quotes, tags or "_", which separates chat ids)
const safeId=v=>typeof v==="string"&&/^[A-Za-z0-9-]{1,64}$/.test(v);
