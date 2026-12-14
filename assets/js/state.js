"use strict";
/* ---------- State ---------- */
let pendingOpen=location.hash.slice(1),me=null,users=[],chats={},store={},cur=null,curCid=null,unsubMsgs=null,msgs=[],replyTo=null,forceBottom=false;

