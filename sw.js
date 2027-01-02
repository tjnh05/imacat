const C='cat-backrooms-c184c17a';
const THREE_URL='https://unpkg.com/three@0.160.0/build/three.module.min.js';
const key=u=>{const x=new URL(u,self.location.href);return x.origin+x.pathname;};
self.addEventListener('install',e=>e.waitUntil((async()=>{
  const sc=new URL(self.location.href).searchParams.get('sharecode')
    || (await self.clients.matchAll({type:'window'})).map(c=>new URL(c.url).searchParams.get('sharecode')).find(Boolean);
  const q=sc?'?sharecode='+encodeURIComponent(sc):'';
  const c=await caches.open(C);
  await Promise.all(['./index.html'+q,'./game-c184c17a.min.js.gz'+q,'./game.min.js'+q,THREE_URL].map(async u=>{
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
    const c=await caches.open(C),k=key(r.url);
    /* 导航网络优先：避免旧 index.html 被 SW 锁死，新版本一旦在 CDN 生效即可自动追上；
       离线时回退缓存，仍可玩。其余带代际哈希的资源继续缓存优先、零网络。 */
    if(r.mode==='navigate'){
      try{
        const res=await fetch(r);
        if(res.ok){
          await c.put(k,res.clone()).catch(()=>{});
          await c.put(self.location.origin+'/index.html',res.clone()).catch(()=>{});
        }
        return res;
      }catch(err){
        const hit=await c.match(k)||await c.match(self.location.origin+'/index.html');
        if(hit)return hit;
        throw err;
      }
    }
    const hit=await c.match(k);
    if(hit)return hit;
    const res=await fetch(r);
    if(res.ok&&(res.type==='basic'||res.type==='cors'))await c.put(k,res.clone()).catch(()=>{});
    return res;
  })());
});
