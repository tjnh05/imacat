/* 构建发布版：src/index.dev.html -> index.html (<30KB) + game.min.js
 * 用法：npm i -D terser && node build.mjs
 * 说明：开发时只改 src/index.dev.html，改完跑一次本脚本即可。
 */
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { minify } from 'terser';

const ROOT = path.dirname(fileURLToPath(import.meta.url));
const raw = fs.readFileSync(path.join(ROOT, 'src', 'index.dev.html'), 'utf8');
const jsTag = raw.match(/<script(?![^>]*src=)(?![^>]*importmap)[^>]*>([\s\S]*?)<\/script>/);
if (!jsTag) throw new Error('未找到内联 module 脚本');

/* 每次构建生成新代际：注册 URL 带 v=<gen> 强制绕过 sw.js 的 HTTP 缓存，
   updateViaCache:'none' 让后续更新检查也不吃浏览器旧脚本 */
const gen = crypto.randomBytes(4).toString('hex');
/* Service Worker 注册追加在模块末尾，不增加 index.html 体积；
   location.search 透传 sharecode，满足国内节点子资源鉴权 */
const swRegister = `
if ('serviceWorker' in navigator) {
  const u = new URL('sw.js', location.href);
  const sc = new URLSearchParams(location.search).get('sharecode');
  if (sc) u.searchParams.set('sharecode', sc);
  u.searchParams.set('v', '${gen}');
  navigator.serviceWorker.register(u.href, { updateViaCache: 'none' }).catch(() => {});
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
fs.writeFileSync(path.join(ROOT, 'game.min.js.gz'), gz);

/* Service Worker：缓存名绑定构建哈希，发新版自动失效并清理旧缓存。
   缓存 key 忽略查询串（sharecode/v 等），同源请求缓存优先；
   install 时从已打开的页面 URL 取 sharecode 预缓存首页、脚本与 Three.js。 */
/* 缓存名绑定代际，确保 sw.js 更新时激活新缓存并清理旧缓存 */
const sw = `const C='cat-backrooms-${gen}';
const THREE_URL='https://unpkg.com/three@0.160.0/build/three.module.min.js';
const key=u=>{const x=new URL(u,self.location.href);return x.origin+x.pathname;};
self.addEventListener('install',e=>e.waitUntil((async()=>{
  const sc=new URL(self.location.href).searchParams.get('sharecode')
    || (await self.clients.matchAll({type:'window'})).map(c=>new URL(c.url).searchParams.get('sharecode')).find(Boolean);
  const q=sc?'?sharecode='+encodeURIComponent(sc):'';
  const c=await caches.open(C);
  const v=(q?'&':'?')+'v=${gen}';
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
`;
fs.writeFileSync(path.join(ROOT, 'sw.js'), sw, 'utf8');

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

/* 动态加载模块：优先 gzip 预压缩版（浏览器解压后 Blob import，走 importmap），
   不支持时回退明文；国内节点子资源需带 sharecode，GitHub Pages / 本地则无需 */
const boot = `<script>(async()=>{var q=new URLSearchParams(location.search).get('sharecode'),s=q?'?sharecode='+encodeURIComponent(q):'',v=(s?'&':'?')+'v=${gen}';try{if(self.DecompressionStream){var r=await fetch('game.min.js.gz'+s+v);if(r.ok){var b=await new Response(r.body.pipeThrough(new DecompressionStream('gzip'))).arrayBuffer();await import(URL.createObjectURL(new Blob([b],{type:'text/javascript'})));return;}}}catch(e){}await import('game.min.js'+s+v);})();</script>`;
new Function(boot.slice('<script>'.length, -'</script>'.length)); // 引导脚本语法门
if (!html.includes('</body>')) throw new Error('未找到 </body>');
html = html.replace('</body>', boot + '</body>');

fs.writeFileSync(path.join(ROOT, 'index.html'), html, 'utf8');
console.log('index.html', Buffer.byteLength(html), 'B  |  game.min.js', Buffer.byteLength(res.code),
  'B  |  game.min.js.gz', gz.length, 'B  |  sw.js', Buffer.byteLength(sw), 'B (cache', gen + ')');
