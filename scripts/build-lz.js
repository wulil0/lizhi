// 构建 lz.wulill.bond（液态玻璃版唱片柜）到 dist-lz/。只用 Node 自带模块。
// 内容：lz/ 下的页面和脚本、js/data.js（专辑数据）、js/lrc.js（歌词解析）、assets/covers 的 400 / 800 WebP。
// CSS / JS 地址加 ?v=<内容哈希>，服务器让它们缓存一年。
// 歌词（/lrc/）、搜索索引和 /api/ 不在这里：线上由 nginx 直接读 lizhi 站点目录、转给签名服务。
const fs = require("fs");
const path = require("path");
const crypto = require("crypto");

const ROOT = path.join(__dirname, "..");
const OUT = path.join(ROOT, "dist-lz");
fs.rmSync(OUT, { recursive: true, force: true });

const copy = (from, to) => { fs.mkdirSync(path.dirname(path.join(OUT, to)), { recursive: true }); fs.copyFileSync(path.join(ROOT, from), path.join(OUT, to)); };
const hash = (file) => crypto.createHash("sha1").update(fs.readFileSync(path.join(OUT, file))).digest("hex").slice(0, 8);

for (const f of ["style.css", "app.js", "engine.js", "icons.js"]) copy(`lz/${f}`, f);
copy("js/data.js", "js/data.js");
copy("js/lrc.js", "js/lrc.js");
for (const size of ["400", "800"]) {
  for (const f of fs.readdirSync(path.join(ROOT, "assets/covers", size)).filter((f) => f.endsWith(".webp"))) copy(`assets/covers/${size}/${f}`, `assets/covers/${size}/${f}`);
}

let html = fs.readFileSync(path.join(ROOT, "lz/index.html"), "utf8");
html = html.replace(/(href|src)="\/((?:js\/)?[\w-]+\.(?:css|js))"/g, (m, attr, file) => `${attr}="/${file}?v=${hash(file)}"`);
fs.writeFileSync(path.join(OUT, "index.html"), html);
fs.writeFileSync(path.join(OUT, "robots.txt"), "User-agent: *\nAllow: /\n");

const size = (dir) => fs.readdirSync(dir, { withFileTypes: true }).reduce((s, e) => s + (e.isDirectory() ? size(path.join(dir, e.name)) : fs.statSync(path.join(dir, e.name)).size), 0);
console.log(`✓ 已生成 dist-lz/（${(size(OUT) / 1048576).toFixed(1)} MB）`);
