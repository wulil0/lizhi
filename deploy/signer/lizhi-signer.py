#!/usr/bin/env python3
"""lizhi-signer：给 lizhi.wulill.bond 和 lizhi.wulill.cyou 的播放器签发华为云 OBS 的临时音频地址。

服务器上的位置：/usr/local/bin/lizhi-signer.py，由 systemd 单元 lizhi-signer.service 运行（见同目录）。
监听 127.0.0.1:8893，两个站点的 nginx 把 /api/ 转到这里。只用 Python 标准库。

接口（和旧版保持一致，前端不用改）：
  GET /api/manifest        曲目清单（OBS 上的 lizhi-site/manifest.json），JSON
  GET /api/sign?key=<路径>  返回一条 2 小时有效的签名地址（纯文本）；只允许 李志/、lizhi-mp3/ 开头和 manifest.json
  GET /api/health          {"ok": true, "manifest_age_s": 12, "stale": false}；加 ?deep=1 时再去 OBS 读 1 字节验证
                           清单不可用时返回 503

和旧版的区别：
- 签名在进程内用 AWS SigV4 直接算（OBS 兼容 S3），不再每次启动 rclone 进程：没有外部进程、几乎不占时间和内存；
- 签名结果按 key 缓存 1 小时（地址 2 小时有效，所以拿到的地址至少还能用 1 小时），缓存有上限，过期的会淘汰；
- 清单缓存 60 秒；过期后先返回 24 小时内的旧清单，再由后台刷新，失败后冷却重试；
- 同时处理的请求有上限，超出直接回 503，不会拖垮进程；
- 每个请求记一行日志到 journal（不记签名地址）；返回给访客的错误不带内部细节。

密钥：读 rclone 配置里 [obs] 一节的 access_key_id / secret_access_key / endpoint。
systemd 用 LoadCredential 把 /root/.config/rclone/rclone.conf 只读地交给服务（$CREDENTIALS_DIRECTORY），服务本身不以 root 运行。
"""
import configparser
import datetime
import hashlib
import hmac
import json
import os
import re
import sys
import threading
import time
import urllib.error
import urllib.parse
import urllib.request
from collections import OrderedDict
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

PORT = int(os.environ.get("LIZHI_SIGNER_PORT", "8893"))
REMOTE = os.environ.get("LIZHI_SIGNER_REMOTE", "obs")
BUCKET = os.environ.get("LIZHI_SIGNER_BUCKET", "wulill26")
REGION = "us-east-1"            # 和 rclone 一致：OBS 的 S3 兼容接口按这个区域验签
PREFIXES = ("李志/", "lizhi-mp3/")
MANIFEST_KEY = "lizhi-site/manifest.json"
URL_TTL = 7200                  # 签名地址有效期
CACHE_TTL = 3600                # 同一个 key 复用同一条地址的时间（浏览器缓存因此命中）
CACHE_MAX = 4096
MANIFEST_TTL = 60
MANIFEST_STALE = 24 * 3600      # 拉不到新清单时，旧清单最多再用这么久
MANIFEST_RETRY = 15             # 刷新失败后隔这么久再试，期间直接用旧清单
DEEP_TTL = 30
MAX_INFLIGHT = 32


def log(msg):
    print(msg, file=sys.stderr, flush=True)


# ---------- 密钥 ----------
def load_creds():
    path = os.environ.get("LIZHI_SIGNER_RCLONE_CONF")
    if not path:
        cd = os.environ.get("CREDENTIALS_DIRECTORY")
        path = os.path.join(cd, "rclone.conf") if cd else "/root/.config/rclone/rclone.conf"
    cp = configparser.ConfigParser(interpolation=None)
    with open(path, encoding="utf-8") as f:
        cp.read_file(f)
    s = cp[REMOTE]
    host = urllib.parse.urlsplit(s["endpoint"]).netloc or s["endpoint"]
    return {"ak": s["access_key_id"].strip(), "sk": s["secret_access_key"].strip(), "host": f"{BUCKET}.{host}"}


# ---------- SigV4 预签名（查询串签名，只签 host 头） ----------
def _enc(s, safe=""):
    return urllib.parse.quote(s, safe="-_.~" + safe)


def presign(creds, key, expires=URL_TTL, now=None, extra=None, host=None):
    """返回 GET 这个对象的预签名地址。now 是 UTC datetime（测试用）。"""
    now = now or datetime.datetime.now(datetime.timezone.utc)
    amz_date = now.strftime("%Y%m%dT%H%M%SZ")
    day = now.strftime("%Y%m%d")
    host = host or creds["host"]
    scope = f"{day}/{REGION}/s3/aws4_request"
    q = {
        "X-Amz-Algorithm": "AWS4-HMAC-SHA256",
        "X-Amz-Credential": f"{creds['ak']}/{scope}",
        "X-Amz-Date": amz_date,
        "X-Amz-Expires": str(expires),
        "X-Amz-SignedHeaders": "host",
    }
    if extra:
        q.update(extra)
    path = "/" + _enc(key, safe="/")
    query = "&".join(f"{_enc(k)}={_enc(v)}" for k, v in sorted(q.items()))
    canonical = "\n".join(["GET", path, query, f"host:{host}", "", "host", "UNSIGNED-PAYLOAD"])
    to_sign = "\n".join(["AWS4-HMAC-SHA256", amz_date, scope, hashlib.sha256(canonical.encode()).hexdigest()])
    k = ("AWS4" + creds["sk"]).encode()
    for part in (day, REGION, "s3", "aws4_request"):
        k = hmac.new(k, part.encode(), hashlib.sha256).digest()
    sig = hmac.new(k, to_sign.encode(), hashlib.sha256).hexdigest()
    return f"https://{host}{path}?{query}&X-Amz-Signature={sig}"


# ---------- 签名缓存：LRU + 过期淘汰 ----------
class SignCache:
    def __init__(self, creds):
        self.creds = creds
        self.lock = threading.Lock()
        self.items = OrderedDict()   # key -> (url, 到期时间)

    def get(self, key):
        now = time.time()
        with self.lock:
            hit = self.items.get(key)
            if hit and hit[1] > now:
                self.items.move_to_end(key)
                return hit[0], True
            url = presign(self.creds, key, extra={"x-id": "GetObject"})
            self.items[key] = (url, now + CACHE_TTL)
            self.items.move_to_end(key)
            while len(self.items) > CACHE_MAX:
                self.items.popitem(last=False)
            return url, False

    def size(self):
        with self.lock:
            return len(self.items)


# ---------- 清单：60 秒缓存、同时只拉一次、失败时用旧的 ----------
class Manifest:
    def __init__(self, signer):
        self.signer = signer
        self.lock = threading.Lock()      # 拿着它的线程才能去 OBS 拉，同时只有一个
        self.data = None
        self.fetched = 0.0
        self.failed_at = 0.0              # 上次刷新失败的时刻，成功后清零
        self.deep_ok, self.deep_at = None, 0.0

    def _fetch(self):
        url, _ = self.signer.get(MANIFEST_KEY)
        with urllib.request.urlopen(url, timeout=10) as r:
            body = r.read()
        json.loads(body)                  # 坏的 JSON 不替换旧清单
        return body

    # 拉一次并更新缓存；调用时要拿着 self.lock
    def _refresh(self):
        t0 = time.time()
        try:
            data = self._fetch()
        except Exception as e:  # noqa: BLE001
            self.failed_at = time.time()
            log(f"manifest refresh failed after {(time.time() - t0) * 1000:.0f}ms: {e!r}")
            raise
        self.data, self.fetched, self.failed_at = data, time.time(), 0.0
        log(f"manifest refreshed {len(data)} bytes in {(time.time() - t0) * 1000:.0f}ms")

    def _refresh_in_background(self):
        try:
            self._refresh()
        except Exception:  # noqa: BLE001 —— 已经记了日志，继续用旧清单
            pass
        finally:
            self.lock.release()

    def _cooling(self):
        return time.time() - self.failed_at < MANIFEST_RETRY

    # 返回 (清单, 是不是因为拉不到新的才用旧的)
    def get(self):
        age, data, failed = time.time() - self.fetched, self.data, self.failed_at > 0
        if data is not None and age < MANIFEST_STALE:
            # 过期了也马上返回旧的，不让访客等 OBS；没人在拉、也不在冷却期时，起一个线程去拉
            if age >= MANIFEST_TTL and not self._cooling() and self.lock.acquire(blocking=False):
                try:
                    threading.Thread(target=self._refresh_in_background, daemon=True).start()
                except RuntimeError as e:   # 线程数到上限
                    self.lock.release()
                    log(f"manifest refresh not started: {e!r}")
            return data, failed
        with self.lock:                   # 没有能用的清单：只能等，同时到的请求只拉一次
            if self.data is None or time.time() - self.fetched >= MANIFEST_TTL:
                if self._cooling():
                    raise RuntimeError("manifest refresh cooling down")
                self._refresh()
            return self.data, False

    def age(self):
        return None if self.data is None else int(time.time() - self.fetched)

    # 深度检查：用签名地址去 OBS 读 1 字节，结果缓存 30 秒
    def deep(self):
        now = time.time()
        if now - self.deep_at < DEEP_TTL and self.deep_ok is not None:
            return self.deep_ok
        try:
            url, _ = self.signer.get(MANIFEST_KEY)
            req = urllib.request.Request(url, headers={"Range": "bytes=0-0"})
            with urllib.request.urlopen(req, timeout=8) as r:
                ok = r.status in (200, 206) and len(r.read()) >= 1
        except Exception as e:  # noqa: BLE001
            log(f"deep health failed: {e!r}")
            ok = False
        self.deep_ok, self.deep_at = ok, now
        return ok


CONTROL = re.compile(r"[\x00-\x1f\x7f]")   # 控制字符：对象名里不会有，写进日志还能伪造出新的一行


def allowed(key):
    if key == "manifest.json":
        return MANIFEST_KEY
    if not key.startswith(PREFIXES):
        return None
    parts = key.split("/")
    if ".." in parts or "" in parts[:-1] or CONTROL.search(key) or len(key) > 512:
        return None
    return key


class Handler(BaseHTTPRequestHandler):
    server_version = "lizhi-signer"
    sys_version = ""
    timeout = 15

    def log_message(self, *a):   # 自己记日志，不用默认的（默认会记完整查询串）
        pass

    def do_GET(self):
        t0 = time.time()
        u = urllib.parse.urlsplit(self.path)
        note = ""
        try:
            if u.path == "/api/health":
                code, body, ctype, note = self.health(u)
            elif u.path == "/api/manifest":
                try:
                    data, stale = self.server.manifest.get()
                    code, body, ctype, note = 200, data, "application/json; charset=utf-8", "stale" if stale else ""
                except Exception:  # noqa: BLE001
                    code, body, ctype = 502, b"manifest unavailable", "text/plain; charset=utf-8"
            elif u.path == "/api/sign":
                key = (urllib.parse.parse_qs(u.query).get("key") or [""])[0]
                full = allowed(key)
                note = f"key={CONTROL.sub('?', key[:160])}"
                if not full:
                    code, body, ctype = 403, b"forbidden", "text/plain; charset=utf-8"
                else:
                    url, hit = self.server.signer.get(full)
                    code, body, ctype = 200, url.encode(), "text/plain; charset=utf-8"
                    note += " hit" if hit else " new"
            else:
                code, body, ctype = 404, b"not found", "text/plain; charset=utf-8"
        except Exception as e:  # noqa: BLE001 —— 细节只进日志
            log(f"error {u.path}: {e!r}")
            code, body, ctype = 500, b"internal error", "text/plain; charset=utf-8"
        self.reply(code, body, ctype)
        log(f"{code} {u.path} {note} {(time.time() - t0) * 1000:.1f}ms".replace("  ", " "))

    def health(self, u):
        m = self.server.manifest
        try:
            _, stale = m.get()
            ok = True
        except Exception:  # noqa: BLE001
            ok, stale = False, None
        out = {"ok": ok, "manifest_age_s": m.age(), "stale": stale, "sign_cache": self.server.signer.size()}
        if "deep=1" in u.query:
            out["obs"] = m.deep()
            out["ok"] = ok and out["obs"]
        return (200 if out["ok"] else 503), json.dumps(out).encode(), "application/json; charset=utf-8", ""

    def reply(self, code, body, ctype):
        self.send_response(code)
        self.send_header("Content-Type", ctype)
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Cache-Control", "no-store")
        self.end_headers()
        self.wfile.write(body)


class Server(ThreadingHTTPServer):
    daemon_threads = True
    request_queue_size = 128   # 默认 5：几十个并发连接时多出来的要等内核重试（约 1 秒）

    def __init__(self, addr, creds):
        super().__init__(addr, Handler)
        self.signer = SignCache(creds)
        self.manifest = Manifest(self.signer)
        self.slots = threading.BoundedSemaphore(MAX_INFLIGHT)

    # 同时处理的请求有上限：满了直接回 503
    def process_request(self, request, client_address):
        if not self.slots.acquire(blocking=False):
            try:
                request.sendall(b"HTTP/1.1 503 Service Unavailable\r\nContent-Type: text/plain\r\nContent-Length: 4\r\nCache-Control: no-store\r\nConnection: close\r\n\r\nbusy")
            finally:
                self.shutdown_request(request)
            log("503 busy")
            return
        super().process_request(request, client_address)

    def process_request_thread(self, request, client_address):
        try:
            super().process_request_thread(request, client_address)
        finally:
            self.slots.release()


def main():
    creds = load_creds()
    srv = Server(("127.0.0.1", PORT), creds)
    log(f"lizhi-signer listening on 127.0.0.1:{PORT}, bucket {BUCKET}")
    srv.serve_forever()


if __name__ == "__main__":
    main()
