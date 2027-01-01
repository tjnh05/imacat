/* 构建发布版：src/index.dev.html -> index.html (<30KB) + 带代际哈希的脚本/SW
 * 用法：npm i -D terser && node build.mjs
 * 说明：开发时只改 src/index.dev.html，改完跑一次本脚本即可。
 */
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';
import { minify } from 'terser';

const ROOT = path.dirname(fileURLToPath(import.meta.url));
const raw = fs.readFileSync(path.join(ROOT, 'src', 'index.dev.html'), 'utf8');
const jsTag = raw.match(/<script(?![^>]*src=)(?![^>]*importmap)[^>]*>([\s\S]*?)<\/script>/);
if (!jsTag) throw new Error('未找到内联 module 脚本');

/* 每次构建生成 8 位代际并写进文件名：GitHub Pages 固定 max-age=600 且忽略查询串，
   只有路径变化才能立即穿透边缘缓存；updateViaCache:'none' + 主动 update 让 SW 自动追上 */
const gen = crypto.randomBytes(4).toString('hex');
const swName = `sw-${gen}.js`;
const gzName = `game-${gen}.min.js.gz`;

/* Service Worker 注册追加在模块末尾，不增加 index.html 体积；
   location.search 透传 sharecode，满足国内节点子资源鉴权 */
const swRegister = `
if ('serviceWorker' in navigator) {
  const u = new URL('${swName}', location.href);
  const sc = new URLSearchParams(location.search).get('sharecode');
  if (sc) u.searchParams.set('sharecode', sc);
  navigator.serviceWorker.register(u.href, { updateViaCache: 'none' })
    .then(r => r.update()).catch(() => {});
  document.addEventListener('visibilitychange', () => {
    if (!document.hidden) navigator.serviceWorker.getRegistration().then(r => r && r.update()).catch(() => {});
  });
}
`;
const res = await minify(jsTag[1] + swRegister, {
  module: true,
  compress: { passes: 2, dead_code: true, unused: true },
  mangle: true,
  format: { comments: false }
});
if (res.error) throw res.error;
fs.writeFileSync(path.join(ROOT, 'game.min.js'), res.code, 'utf8');
/* 预压缩版：国内节点对 .js 不启用 gzip，浏览器端解压后 import，两边都只传 ~275KB */
const gz = zlib.gzipSync(res.code, { level: 9 });
fs.writeFileSync(path.join(ROOT, gzName), gz);

/* Service Worker：缓存名绑定构建代际，发新版自动失效并清理旧缓存。
   缓存 key 忽略查询串（sharecode 等），同源请求缓存优先；
   install 优先从注册 URL 取 sharecode 预缓存首页、脚本与 Three.js。 */
const sw = `const C='cat-backrooms-${gen}';
const THREE_URL='https://unpkg.com/three@0.160.0/build/three.module.min.js';
const key=u=>{const x=new URL(u,self.location.href);return x.origin+x.pathname;};
self.addEventListener('install',e=>e.waitUntil((async()=>{
  const sc=new URL(self.location.href).searchParams.get('sharecode')
    || (await self.clients.matchAll({type:'window'})).map(c=>new URL(c.url).searchParams.get('sharecode')).find(Boolean);
  const q=sc?'?sharecode='+encodeURIComponent(sc):'';
  const c=await caches.open(C);
  await Promise.all(['./index.html'+q,'./${gzName}'+q,'./game.min.js'+q,THREE_URL].map(async u=>{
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
`;
fs.writeFileSync(path.join(ROOT, swName), sw, 'utf8');
fs.writeFileSync(path.join(ROOT, 'sw.js'), sw, 'utf8'); // 兼容直接访问固定路径

/* 清理上一代带哈希产物，避免仓库与托管目录累积旧文件 */
for (const f of fs.readdirSync(ROOT)) {
  if (f !== gzName && /^game-[0-9a-f]{8}\.min\.js\.gz$/.test(f)) fs.unlinkSync(path.join(ROOT, f));
  if (f !== swName && /^sw-[0-9a-f]{8}\.js$/.test(f)) fs.unlinkSync(path.join(ROOT, f));
}
if (fs.existsSync(path.join(ROOT, 'game.min.js.gz'))) fs.unlinkSync(path.join(ROOT, 'game.min.js.gz'));

/* 自动启用仓库内 Git 钩子：提交前补删旧代、推送前校验单一代际，换机 clone 后跑一次构建即生效 */
if (fs.existsSync(path.join(ROOT, '.githooks'))) {
  spawnSync('git', ['config', 'core.hooksPath', '.githooks'], { cwd: ROOT, stdio: 'ignore' });
}

let html = raw.replace(jsTag[0], '');
/* 安全压缩 CSS：只去注释、行首缩进与多余连续空格，不动字符串内容 */
html = html.replace(/<style([^>]*)>([\s\S]*?)<\/style>/, (_, attrs, css) =>
  '<style' + attrs + '>' +
  css.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\n[ \t]*/g, '')
    .replace(/\s*([{}:;,>])\s*/g, '$1').trim() +
  '</style>'
);
/* 清理 HTML 注释与行首缩进 */
html = html.replace(/<!--[\s\S]*?-->/g, '').replace(/\n[ \t]+/g, '\n').replace(/\n{2,}/g, '\n');

/* 动态加载模块：优先代际哈希的 gzip 预压缩版（浏览器解压后 Blob import，走 importmap），
   不支持时回退明文；国内节点子资源需带 sharecode，GitHub Pages / 本地则无需 */
const boot = `<script>(async()=>{var q=new URLSearchParams(location.search).get('sharecode'),s=q?'?sharecode='+encodeURIComponent(q):'';try{if(self.DecompressionStream){var r=await fetch('${gzName}'+s);if(r.ok){var b=await new Response(r.body.pipeThrough(new DecompressionStream('gzip'))).arrayBuffer();await import(URL.createObjectURL(new Blob([b],{type:'text/javascript'})));return;}}}catch(e){}await import('game.min.js'+s);})();</script>`;
new Function(boot.slice('<script>'.length, -'</script>'.length)); // 引导脚本语法门
if (!html.includes('</body>')) throw new Error('未找到 </body>');
html = html.replace('</body>', boot + '</body>');

fs.writeFileSync(path.join(ROOT, 'index.html'), html, 'utf8');
console.log('index.html', Buffer.byteLength(html), 'B  |  game.min.js', Buffer.byteLength(res.code),
  'B  |', gzName, gz.length, 'B  |', swName, Buffer.byteLength(sw), 'B (gen', gen + ')');
