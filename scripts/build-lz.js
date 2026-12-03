// 构建 lizhi.wulill.cyou（液态玻璃版唱片柜，原 lz.wulill.bond）到 dist-lz/。只用 Node 自带模块。
// 内容：lz/ 下的页面和脚本、js/data.js（专辑数据）、js/lrc.js（歌词解析）、assets/covers 的 400 / 800 WebP、404.html。
// CSS / JS 用带内容指纹的文件名（style.3f2a1b4c.css），服务器让它们缓存一年；index.html 引用这些文件名。
// 部署时保留上一版的指纹文件（见 deploy/deploy-lz.sh），旧页面在发布过程中也拿得到和自己配套的脚本。
// 歌词（/lrc/）、搜索索引和 /api/ 不在这里：线上由 nginx 直接读 lizhi 站点目录、转给签名服务。
const fs = require("fs");
const path = require("path");
const crypto = require("crypto");

const ROOT = path.join(__dirname, "..");
const OUT = path.join(ROOT, "dist-lz");
fs.rmSync(OUT, { recursive: true, force: true });

const write = (to, buf) => { fs.mkdirSync(path.dirname(path.join(OUT, to)), { recursive: true }); fs.writeFileSync(path.join(OUT, to), buf); };
const copy = (from, to) => write(to, fs.readFileSync(path.join(ROOT, from)));

// 带指纹的资源：源文件 → 站点路径（不含指纹）
const ASSETS = { "lz/style.css": "style.css", "lz/app.js": "app.js", "lz/engine.js": "engine.js", "lz/icons.js": "icons.js", "lz/boot.js": "boot.js", "js/data.js": "js/data.js", "js/lrc.js": "js/lrc.js" };
const renamed = {};
for (const [from, to] of Object.entries(ASSETS)) {
  const buf = fs.readFileSync(path.join(ROOT, from));
  const h = crypto.createHash("sha1").update(buf).digest("hex").slice(0, 8);
  const name = to.replace(/\.(css|js)$/, `.${h}.$1`);
  write(name, buf);
  renamed[to] = name;
}
for (const size of ["400", "800"]) {
  for (const f of fs.readdirSync(path.join(ROOT, "assets/covers", size)).filter((f) => f.endsWith(".webp"))) copy(`assets/covers/${size}/${f}`, `assets/covers/${size}/${f}`);
}

let html = fs.readFileSync(path.join(ROOT, "lz/index.html"), "utf8");
html = html.replace(/(href|src)="\/((?:js\/)?[\w-]+\.(?:css|js))"/g, (m, attr, file) => {
  if (!renamed[file]) throw new Error(`index.html 引用了没有构建的文件：${file}`);
  return `${attr}="/${renamed[file]}"`;
});
write("index.html", html);
write("404.html", `<!doctype html>
<html lang="zh-CN"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>找不到页面 · 李志 · 唱片柜</title>
<meta name="robots" content="noindex"><link rel="stylesheet" href="/${renamed["style.css"]}"></head>
<body><main style="padding:12vh 24px;max-width:560px;margin:0 auto"><h1>找不到页面</h1><p class="lede">页面不存在或已移除</p><p class="btns"><a class="btn" href="/">回到唱片柜</a></p></main></body></html>
`);
write("robots.txt", "User-agent: *\nAllow: /\n");

const size = (dir) => fs.readdirSync(dir, { withFileTypes: true }).reduce((s, e) => s + (e.isDirectory() ? size(path.join(dir, e.name)) : fs.statSync(path.join(dir, e.name)).size), 0);
console.log(`✓ 已生成 dist-lz/（${(size(OUT) / 1048576).toFixed(1)} MB）：${Object.values(renamed).join("、")}`);
