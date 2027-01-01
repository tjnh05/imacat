/* 构建发布版：src/index.dev.html -> index.html (<30KB) + game.min.js
 * 用法：npm i -D terser && node build.mjs
 * 说明：开发时只改 src/index.dev.html，改完跑一次本脚本即可。
 */
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { fileURLToPath } from 'node:url';
import { minify } from 'terser';

const ROOT = path.dirname(fileURLToPath(import.meta.url));
const raw = fs.readFileSync(path.join(ROOT, 'src', 'index.dev.html'), 'utf8');
const jsTag = raw.match(/<script(?![^>]*src=)(?![^>]*importmap)[^>]*>([\s\S]*?)<\/script>/);
if (!jsTag) throw new Error('未找到内联 module 脚本');

const res = await minify(jsTag[1], {
  module: true,
  compress: { passes: 2, dead_code: true, unused: true },
  mangle: true,
  format: { comments: false }
});
if (res.error) throw res.error;
fs.writeFileSync(path.join(ROOT, 'game.min.js'), res.code, 'utf8');
/* 预压缩版：国内节点对 .js 不启用 gzip，浏览器端解压后 import，两边都只传 ~275KB */
fs.writeFileSync(path.join(ROOT, 'game.min.js.gz'), zlib.gzipSync(res.code, { level: 9 }));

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
  'B  |  game.min.js.gz', zlib.gzipSync(res.code, { level: 9 }).length, 'B');
