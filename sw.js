const C='cat-backrooms-67a149d0';
const THREE_URL='https://unpkg.com/three@0.160.0/build/three.module.min.js';
const key=u=>{const x=new URL(u,self.location.href);return x.origin+x.pathname;};
self.addEventListener('install',e=>e.waitUntil((async()=>{
  const sc=new URL(self.location.href).searchParams.get('sharecode')
    || (await self.clients.matchAll({type:'window'})).map(c=>new URL(c.url).searchParams.get('sharecode')).find(Boolean);
  const q=sc?'?sharecode='+encodeURIComponent(sc):'';
  const c=await caches.open(C);
  const v=(q?'&':'?')+'v=67a149d0';
  await Promise.all(['./index.html'+q,'./game.min.js.gz'+q+v,'./game.min.js'+q+v,THREE_URL].map(async u=>{
    try{const r=await fetch(u,{cache:'reload'});if(r.ok)await c.put(key(u),r);}catch(_){}
  }));
  await self.skipWaiting();
})()));
self.addEventListener('activate',e=>e.waitUntil((async()=>{
  for(const n of await caches.keys())if(n!==C)await caches.delete(n);
  await self.clients.claim();
})()));
self.addEventListener('fetch',e=>{
  const r=e.request;
  if(r.method!=='GET')return;
  e.respondWith((async()=>{
    const c=await caches.open(C),k=key(r.url),hit=await c.match(k);
    if(hit)return hit;
    const res=await fetch(r);
    if(res.ok&&(res.type==='basic'||res.type==='cors')){
      await c.put(k,res.clone()).catch(()=>{});
      /* 导航 "/" 与 "/index.html"、明文与 ".gz" 互为别名，回填一次即补齐两套 key */
      if(k===self.location.origin+'/')await c.put(self.location.origin+'/index.html',res.clone()).catch(()=>{});
      if(k.endsWith('/game.min.js.gz'))await c.put(k.slice(0,-3),res.clone()).catch(()=>{});
    }
    return res;
  })());
});
