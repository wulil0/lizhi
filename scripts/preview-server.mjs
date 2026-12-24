// 本地预览服务（只有本机能访问）：静态文件从仓库（或指定目录）读，/api/、/lrc/、/search-index.json 转发到线上站点，
// 这样原型和 lz 前端能用真实曲目清单、签名音频和歌词，而仓库里不存任何歌词或音频。
// 用法：
//   node scripts/preview-server.mjs                 → 仓库根目录，http://localhost:8767/prototypes/
//   node scripts/preview-server.mjs 8768 dist-lz    → lz 前端的构建结果，http://localhost:8768/
import { createServer } from "node:http";
import { readFile, stat } from "node:fs/promises";
import { join, dirname, extname, normalize, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const repo = join(dirname(fileURLToPath(import.meta.url)), "..");
const port = +process.argv[2] || 8767;
const root = resolve(repo, process.argv[3] || ".");
const UPSTREAM = "https://lizhi.wulill.bond";
const PROXY = [/^\/api\//, /^\/lrc\//, /^\/search-index\.json$/];
const TYPES = { ".html": "text/html; charset=utf-8", ".css": "text/css; charset=utf-8", ".js": "text/javascript; charset=utf-8", ".mjs": "text/javascript; charset=utf-8", ".json": "application/json", ".webp": "image/webp", ".avif": "image/avif", ".jpg": "image/jpeg", ".png": "image/png", ".svg": "image/svg+xml", ".woff2": "font/woff2", ".webmanifest": "application/manifest+json" };

// 曲目清单、搜索索引和歌词在内存里缓存 10 分钟，翻页时不用每次等线上；签名地址会过期，不缓存
const cache = new Map();
const CACHE_MS = 10 * 60 * 1000;

createServer(async (req, res) => {
  const url = new URL(req.url, "http://x");
  try {
    if (PROXY.some((re) => re.test(url.pathname))) {
      const key = url.pathname + url.search;
      let hit = cache.get(key);
      if (!hit || Date.now() - hit.at > CACHE_MS) {
        const r = await fetch(UPSTREAM + key);
        hit = { at: Date.now(), status: r.status, type: r.headers.get("content-type") || "text/plain; charset=utf-8", body: Buffer.from(await r.arrayBuffer()) };
        if (r.ok && !key.startsWith("/api/sign")) cache.set(key, hit);
      }
      res.writeHead(hit.status, { "content-type": hit.type });
      return res.end(hit.body);
    }
    let file = join(root, normalize(decodeURIComponent(url.pathname)).replace(/^(\.\.[/\\])+/, ""));
    if ((await stat(file)).isDirectory()) file = join(file, "index.html");
    res.writeHead(200, { "content-type": TYPES[extname(file)] || "application/octet-stream", "cache-control": "no-cache" });
    res.end(await readFile(file));
  } catch {
    res.writeHead(404, { "content-type": "text/plain; charset=utf-8" });
    res.end("没有这个文件");
  }
}).listen(port, "127.0.0.1", () => console.log(`预览：http://localhost:${port}/${root === repo ? "prototypes/" : ""}`));
