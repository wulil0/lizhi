"""签名服务（deploy/signer/lizhi-signer.py）的单元测试：python3 -m unittest tests/test_signer.py

不连 OBS：签名用 AWS 文档里公开的示例密钥和结果核对；清单拉取用替身函数。
"""
import datetime
import importlib.util
import json
import os
import threading
import time
import unittest
import urllib.error
import urllib.parse
import urllib.request

HERE = os.path.dirname(os.path.abspath(__file__))
spec = importlib.util.spec_from_file_location("signer", os.path.join(HERE, "..", "deploy", "signer", "lizhi-signer.py"))
S = importlib.util.module_from_spec(spec)
spec.loader.exec_module(S)

CREDS = {"ak": "AKIAIOSFODNN7EXAMPLE", "sk": "wJalrXUtnFEMI/K7MDENG/bPxRfiCYEXAMPLEKEY", "host": "wulill26.obs.example.com"}


class Presign(unittest.TestCase):
    def test_aws_documented_example(self):
        # AWS S3 文档“使用查询参数认证”的示例：GET examplebucket/test.txt，2013-05-24，有效 86400 秒
        url = S.presign(CREDS, "test.txt", expires=86400, now=datetime.datetime(2013, 5, 24, tzinfo=datetime.timezone.utc), host="examplebucket.s3.amazonaws.com")
        q = dict(urllib.parse.parse_qsl(urllib.parse.urlsplit(url).query))
        self.assertEqual(q["X-Amz-Signature"], "aeeed9bbccd4d02ee5c0109b86d86835f995330da4c265957d157751f604d404")
        self.assertTrue(url.startswith("https://examplebucket.s3.amazonaws.com/test.txt?"))

    def test_chinese_and_spaces_are_encoded_like_rclone(self):
        url = S.presign(CREDS, "李志/被禁忌的游戏/01 黑色信封 (live).flac", extra={"x-id": "GetObject"})
        u = urllib.parse.urlsplit(url)
        self.assertEqual(u.netloc, "wulill26.obs.example.com")
        self.assertIn("%E6%9D%8E%E5%BF%97/", u.path)
        self.assertIn("/01%20%E9%BB%91", u.path)
        self.assertIn("%28live%29", u.path)
        q = dict(urllib.parse.parse_qsl(u.query))
        self.assertEqual(q["X-Amz-Expires"], "7200")
        self.assertEqual(q["x-id"], "GetObject")
        self.assertTrue(q["X-Amz-Credential"].endswith("/us-east-1/s3/aws4_request"))


class Allowed(unittest.TestCase):
    def test_rules(self):
        self.assertEqual(S.allowed("manifest.json"), S.MANIFEST_KEY)
        self.assertEqual(S.allowed("李志/a/b.mp3"), "李志/a/b.mp3")
        self.assertEqual(S.allowed("lizhi-mp3/a.mp3"), "lizhi-mp3/a.mp3")
        for bad in ["", "other/a.mp3", "李志/../secret", "lizhi-mp3//a.mp3", "lizhi-site/manifest.json", "李志/a\x00b", "李志/a\nb", "李志/a\x7fb", "李志/" + "x" * 600]:
            self.assertIsNone(S.allowed(bad), bad)


class Cache(unittest.TestCase):
    def test_reuse_and_cap(self):
        c = S.SignCache(CREDS)
        u1, hit1 = c.get("李志/a.mp3")
        u2, hit2 = c.get("李志/a.mp3")
        self.assertEqual((u1, hit1, hit2), (u2, False, True))
        old = S.CACHE_MAX
        S.CACHE_MAX = 3
        try:
            for i in range(10):
                c.get(f"李志/{i}.mp3")
            self.assertEqual(c.size(), 3)
        finally:
            S.CACHE_MAX = old


class ManifestCache(unittest.TestCase):
    def make(self, fetch):
        m = S.Manifest(S.SignCache(CREDS))
        m._fetch = fetch
        return m

    def settle(self, m):   # 等后台刷新结束
        self.assertTrue(m.lock.acquire(timeout=2)); m.lock.release()

    def test_coalesce_concurrent_refresh(self):
        calls = []
        def fetch():
            calls.append(1); time.sleep(0.2); return b'{"albums": {}}'
        m = self.make(fetch)
        ts = [threading.Thread(target=m.get) for _ in range(8)]
        [t.start() for t in ts]; [t.join() for t in ts]
        self.assertEqual(len(calls), 1)

    def test_stale_on_error_then_give_up(self):
        state = {"fail": False}
        def fetch():
            if state["fail"]: raise OSError("obs down")
            return b'{"albums": {}}'
        m = self.make(fetch)
        self.assertEqual(m.get(), (b'{"albums": {}}', False))
        state["fail"] = True
        m.fetched -= S.MANIFEST_TTL + 1
        self.assertEqual(m.get(), (b'{"albums": {}}', False))
        self.settle(m)
        self.assertEqual(m.get(), (b'{"albums": {}}', True))
        m.fetched -= S.MANIFEST_STALE
        m.failed_at -= S.MANIFEST_RETRY
        with self.assertRaises(OSError):
            m.get()

    def test_bad_json_keeps_old(self):
        m = S.Manifest(S.SignCache(CREDS))
        m.data, m.fetched = b'{"ok": 1}', time.time() - 999
        def fetch():
            import json as j; j.loads(b"<html>"); return b"<html>"
        m._fetch = fetch
        self.assertEqual(m.get(), (b'{"ok": 1}', False))
        self.settle(m)
        self.assertEqual(m.get(), (b'{"ok": 1}', True))

    def test_stale_refresh_is_async_and_single(self):
        calls = []
        def fetch():
            calls.append(1); time.sleep(0.05); return b'{"new": 1}'
        m = self.make(fetch)
        m.data, m.fetched = b'{"old": 1}', time.time() - S.MANIFEST_TTL - 1
        self.assertEqual(m.get(), (b'{"old": 1}', False))
        self.assertEqual(m.get(), (b'{"old": 1}', False))
        self.settle(m)
        self.assertEqual(calls, [1])
        self.assertEqual(m.get(), (b'{"new": 1}', False))

    def test_refresh_failure_cools_down_then_recovers(self):
        state = {"fail": True}; calls = []
        def fetch():
            calls.append(1)
            if state["fail"]: raise OSError("obs down")
            return b'{"ok": 2}'
        m = self.make(fetch)
        m.data, m.fetched = b'{"ok": 1}', time.time() - S.MANIFEST_TTL - 1
        self.assertEqual(m.get(), (b'{"ok": 1}', False))
        self.settle(m)
        self.assertEqual([m.get() for _ in range(5)], [(b'{"ok": 1}', True)] * 5)
        self.assertEqual(len(calls), 1, "冷却期内不再回源")
        state["fail"] = False; m.failed_at -= S.MANIFEST_RETRY
        self.assertEqual(m.get(), (b'{"ok": 1}', True))
        self.settle(m)
        self.assertEqual(m.get(), (b'{"ok": 2}', False))
        self.assertEqual(len(calls), 2)


class Http(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.srv = S.Server(("127.0.0.1", 0), CREDS)
        cls.srv.manifest._fetch = lambda: b'{"albums": {"x": 1}}'
        cls.base = f"http://127.0.0.1:{cls.srv.server_address[1]}"
        threading.Thread(target=cls.srv.serve_forever, daemon=True).start()

    @classmethod
    def tearDownClass(cls):
        cls.srv.shutdown(); cls.srv.server_close()

    def get(self, path):
        try:
            with urllib.request.urlopen(self.base + path, timeout=5) as r:
                return r.status, r.headers, r.read()
        except urllib.error.HTTPError as e:
            return e.code, e.headers, e.read()

    def test_endpoints(self):
        code, h, body = self.get("/api/sign?key=" + urllib.parse.quote("李志/被禁忌的游戏/黑色信封.flac"))
        self.assertEqual(code, 200)
        self.assertTrue(body.startswith(b"https://wulill26.obs.example.com/"))
        self.assertEqual(h["Cache-Control"], "no-store")
        self.assertEqual(self.get("/api/sign?key=../etc/passwd")[0], 403)
        self.assertEqual(self.get("/api/nope")[0], 404)
        code, h, body = self.get("/api/manifest")
        self.assertEqual((code, json.loads(body)), (200, {"albums": {"x": 1}}))
        code, h, body = self.get("/api/health")
        self.assertEqual(code, 200)
        self.assertEqual(json.loads(body)["ok"], True)

    def test_manifest_failure_hides_details(self):
        srv = S.Server(("127.0.0.1", 0), CREDS)
        def boom(): raise RuntimeError("secret detail /root/.config")
        srv.manifest._fetch = boom
        threading.Thread(target=srv.serve_forever, daemon=True).start()
        try:
            base = f"http://127.0.0.1:{srv.server_address[1]}"
            for path, want in (("/api/manifest", 502), ("/api/health", 503)):
                try:
                    urllib.request.urlopen(base + path, timeout=5)
                    self.fail("应当失败")
                except urllib.error.HTTPError as e:
                    self.assertEqual(e.code, want)
                    self.assertNotIn(b"secret", e.read())
        finally:
            srv.shutdown(); srv.server_close()

    def test_busy_when_too_many_inflight(self):
        srv = S.Server(("127.0.0.1", 0), CREDS)
        srv.slots = threading.BoundedSemaphore(1)
        srv.slots.acquire()   # 占满
        threading.Thread(target=srv.serve_forever, daemon=True).start()
        try:
            with self.assertRaises(urllib.error.HTTPError) as cm:
                urllib.request.urlopen(f"http://127.0.0.1:{srv.server_address[1]}/api/health", timeout=5)
            self.assertEqual(cm.exception.code, 503)
        finally:
            srv.slots.release()
            srv.shutdown(); srv.server_close()


if __name__ == "__main__":
    unittest.main()
