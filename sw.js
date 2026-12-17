// ZeroLog service worker: offline-first app shell + notifications.
// Bump VERSION on each deploy if you want every user to drop the old cache immediately.
const VERSION="v4-e55d3361";
const STATIC=`zl-static-${VERSION}`;

// Everything the app needs to start. Downloaded once on first visit, then served from disk.
const CORE=[
  "app",
  // app-assets:start
  "assets/dist/app.a43b61d2ad.css",
  "assets/vendor/peerjs.min.js",
  "assets/js/api.js",
  "assets/dist/app.ad87967449.js",
  "assets/fonts/inter/inter-latin-wght-normal.woff2",
  "assets/fonts/noto-sans-bengali/noto-sans-bengali-bengali-wght-normal.woff2",
  "assets/icon.svg",
  "assets/icon-192.png",
  "assets/icon-512.png",
  "assets/manifest.webmanifest",
// app-assets:end
];
// Heavier / rarely needed files: cached in the background so they never delay the first load.
const LAZY=[
  "assets/sounds/ringtone.mp3",
  "assets/fonts/inter/inter-latin-ext-wght-normal.woff2",
  "assets/vendor/jsQR.js",
  "assets/vendor/qrcode.js"
];

self.addEventListener("install",e=>{
  e.waitUntil((async()=>{
    const c=await caches.open(STATIC);
    const got=await Promise.all(CORE.map(u=>c.add(new Request(u,{cache:"reload"})).then(()=>true).catch(()=>false)));
    // Only take over when the shell actually cached; a flaky deploy
    // must not delete the previous working offline shell.
    if(got[0]&&got[1]&&got[4])self.skipWaiting(); // index + CSS + JS bundle must be cached
    LAZY.forEach(u=>c.add(new Request(u,{cache:"reload"})).catch(()=>{}));
  })());
});

self.addEventListener("activate",e=>e.waitUntil((async()=>{
  for(const k of await caches.keys())if(k.startsWith("zl-static-")&&k!==STATIC)await caches.delete(k);
  await self.clients.claim();
})()));

const isFont=p=>/\.(woff2?|ttf|otf)$/.test(p);
const isVendor=p=>p.includes("/assets/vendor/");

self.addEventListener("fetch",e=>{
  const req=e.request,url=new URL(req.url);
  if(req.method!=="GET"||url.origin!==location.origin)return;     // never touch API / POST / 3rd party
  if(url.pathname.startsWith("/api/"))return;
  if(url.pathname.endsWith("/sw.js"))return;

  // Fonts and vendor libraries never change in place: cache first, zero network after first load.
  if(isFont(url.pathname)||isVendor(url.pathname)){
    // stale-while-revalidate: instant from cache, updates land next open
    e.respondWith((async()=>{
      const c=await caches.open(STATIC),hit=await c.match(req);
      const net=fetch(req).then(r=>{if(r.ok)c.put(req,r.clone());return r}).catch(()=>null);
      if(hit){e.waitUntil(net);return hit}
      return (await net)||Response.error();
    })());
    return;
  }

  // Pages, CSS and JS: show the cached copy instantly, refresh it in the background
  // (the next open gets the newest version).
  const isPage=req.mode==="navigate";
  const isAsset=/\.(css|js|svg|png|jpg|jpeg|webp|ico|json|webmanifest)$/.test(url.pathname);
  if(!isPage&&!isAsset)return;
  e.respondWith((async()=>{
    const c=await caches.open(STATIC);
    const key=isPage&&url.pathname==="/app"&&!url.search?new Request("./app"):req;
    const hit=await c.match(key,{ignoreSearch:isPage});
    const net=fetch(req).then(r=>{if(r.ok&&(!isPage||r.type==="basic"))c.put(key,r.clone());return r}).catch(()=>null);
    if(hit){e.waitUntil(net);return hit}
    return (await net)||(isPage?await c.match("./app"):Response.error());
  })());
});

self.addEventListener("notificationclick",e=>{
  e.notification.close();
  const tag=e.notification.data?.tag||"";
  e.waitUntil((async()=>{
    const wins=await self.clients.matchAll({type:"window",includeUncontrolled:true});
    if(wins.length){const w=wins[0];await w.focus();if(tag)w.postMessage({open:tag});return}
    await self.clients.openWindow("./app"+(tag.includes("_")?"#"+tag:""));
  })());
});
