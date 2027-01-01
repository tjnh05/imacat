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

/* Service Worker 注册追加在模块末尾，不增加 index.html 体积；
   location.search 透传 sharecode，满足国内节点子资源鉴权 */
const swRegister = `
if ('serviceWorker' in navigator) {
  const u = new URL('sw.js', location.href);
  const sc = new URLSearchParams(location.search).get('sharecode');
  if (sc) u.searchParams.set('sharecode', sc);
  navigator.serviceWorker.register(u.href).catch(() => {});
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
/* 每次构建生成新缓存代，确保 sw.js 更新时激活新缓存并清理旧缓存 */
const hash = crypto.createHash('sha256').update(gz).update(crypto.randomBytes(8)).digest('hex').slice(0, 8);
const sw = `const C='cat-backrooms-${hash}';
const THREE_URL='https://unpkg.com/three@0.160.0/build/three.module.min.js';
const key=u=>{const x=new URL(u,self.location.href);return x.origin+x.pathname;};
self.addEventListener('install',e=>e.waitUntil((async()=>{
  const cs=await self.clients.matchAll({type:'window'});
  const sc=cs.length?new URL(cs[0].url).searchParams.get('sharecode'):null;
  const q=sc?'?sharecode='+encodeURIComponent(sc):'';
  const c=await caches.open(C);
  await Promise.all(['./index.html'+q,'./game.min.js.gz'+q,'./game.min.js'+q,THREE_URL].map(async u=>{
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
    if(res.ok&&(res.type==='basic'||res.type==='cors'))c.put(k,res.clone());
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
const boot = `<script>(async()=>{var q=new URLSearchParams(location.search).get('sharecode'),s=q?'?sharecode='+encodeURIComponent(q):'';try{if(self.DecompressionStream){var r=await fetch('game.min.js.gz'+s);if(r.ok){var b=await new Response(r.body.pipeThrough(new DecompressionStream('gzip'))).arrayBuffer();await import(URL.createObjectURL(new Blob([b],{type:'text/javascript'})));return;}}}catch(e){}await import('game.min.js'+s);})();</script>`;
if (!html.includes('</body>')) throw new Error('未找到 </body>');
html = html.replace('</body>', boot + '</body>');

fs.writeFileSync(path.join(ROOT, 'index.html'), html, 'utf8');
console.log('index.html', Buffer.byteLength(html), 'B  |  game.min.js', Buffer.byteLength(res.code),
  'B  |  game.min.js.gz', gz.length, 'B  |  sw.js', Buffer.byteLength(sw), 'B (cache', hash + ')');
