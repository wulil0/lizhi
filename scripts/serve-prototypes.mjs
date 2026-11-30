// 本地预览改版原型（prototypes/）：静态文件从仓库读，/api/、/lrc/、/search-index.json 转发到线上站点，
// 这样原型能用真实曲目清单、签名音频和歌词，而仓库里不存任何歌词或音频。
// 用法：node scripts/serve-prototypes.mjs [端口，默认 8767]，然后打开 http://localhost:8767/prototypes/
import { createServer } from "node:http";
import { readFile, stat } from "node:fs/promises";
import { join, dirname, extname, normalize } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const port = +process.argv[2] || 8767;
const UPSTREAM = "https://lizhi.wulill.bond";
const PROXY = [/^\/api\//, /^\/lrc\//, /^\/search-index\.json$/];
const TYPES = { ".html": "text/html; charset=utf-8", ".css": "text/css; charset=utf-8", ".js": "text/javascript; charset=utf-8", ".mjs": "text/javascript; charset=utf-8", ".json": "application/json", ".webp": "image/webp", ".avif": "image/avif", ".jpg": "image/jpeg", ".png": "image/png", ".svg": "image/svg+xml", ".woff2": "font/woff2" };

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
}).listen(port, () => console.log(`原型预览：http://localhost:${port}/prototypes/`));
