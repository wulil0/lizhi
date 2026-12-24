// lz 播放引擎（lz/engine.js）的回归测试：node --test tests/
// 用假的 Audio 和可控延迟的 fetch 在 Node 里跑引擎，复现审计（docs/lz-audit/）里的时序问题：
// 快速切歌时旧签名晚到、“从这一句开始”、队列存盘、随机还原、空播放器加歌、失败重试、歌词索引状态。
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const path = require("path");
const vm = require("vm");
const LizhiLRC = require("../js/lrc.js");

const ENGINE = fs.readFileSync(path.join(__dirname, "../lz/engine.js"), "utf8");
// 引擎跑在独立的 vm 上下文里，它返回的数组要转成本上下文的普通数据再比较
const plain = (x) => JSON.parse(JSON.stringify(x));
const tick = (ms = 15) => new Promise((r) => setTimeout(r, ms));

class FakeAudio extends EventTarget {
  constructor() { super(); this.attrs = {}; this.paused = true; this.currentTime = 0; this.duration = NaN; this.readyState = 0; this.volume = 1; }
  getAttribute(n) { return this.attrs[n] ?? null; }
  removeAttribute(n) { delete this.attrs[n]; this.readyState = 0; this.duration = NaN; this.currentTime = 0; }
  get src() { return this.attrs.src || ""; }
  set src(v) {
    this.attrs.src = v; this.readyState = 0; this.currentTime = 0; this.duration = NaN;
    setTimeout(() => {
      if (this.attrs.src !== v) return;
      if (this.broken && this.broken(v)) { this.dispatchEvent(new Event("error")); return; }
      this.duration = 240; this.readyState = 1; this.dispatchEvent(new Event("loadedmetadata"));
    }, 3);
  }
  load() {}
  play() {
    if (!this.attrs.src) return Promise.reject(Object.assign(new Error("no src"), { name: "NotSupportedError" }));
    this.paused = false; this.dispatchEvent(new Event("play"));
    setTimeout(() => this.dispatchEvent(new Event("playing")), 1);
    return Promise.resolve();
  }
  pause() { if (!this.paused) { this.paused = true; this.dispatchEvent(new Event("pause")); } }
}

const ALBUMS = [
  { id: "A1", title: "被禁忌的游戏", type: "录音室专辑", year: 2004 },
  { id: "A2", title: "某场现场", type: "现场专辑", year: 2010 },
];
const MANIFEST = { albums: {
  A1: { tracks: [
    { n: 1, title: "黑色信封", audio: { mp3: "A1/1.mp3", flac: "A1/1.flac" }, lyrics: "/lrc/a1-1.lrc" },
    { n: 2, title: "阿兰", audio: { mp3: "A1/2.mp3" }, lyrics: "/lrc/a1-2.lrc" },
    { n: 3, title: "青春", audio: { mp3: "A1/3.mp3" } },
    { n: 4, title: "离婚", audio: { mp3: "A1/4.mp3" } },
  ] },
  A2: { tracks: [{ n: 1, title: "黑色信封", audio: "A2/1.mp3", lyrics: "/lrc/a2-1.lrc" }] },
} };
const LRC = {
  "/lrc/a1-1.lrc": "[00:20.00]一天晚上我的一个朋友悄悄的来看我\n[00:56.83]他抓起我桌上的那个苹果轻轻的咬了一口",
  "/lrc/a1-2.lrc": "[00:10.00]阿兰你在哪啊",
  "/lrc/a2-1.lrc": "[00:22.00]一天晚上我的一个朋友悄悄的来看我\n[00:58.00]他抓起我桌上的那个苹果轻轻的咬了一口",
};
const INDEX = { tracks: [
  { a: "A1", n: 1, l: "一天晚上我的一个朋友悄悄的来看我\n他抓起我桌上的那个苹果轻轻的咬了一口" },
  { a: "A2", n: 1, l: "一天晚上我的一个朋友悄悄的来看我\n他抓起我桌上的那个苹果轻轻的咬了一口" },
  { a: "A1", n: 2, l: "阿兰你在哪啊" },
] };

// 一套独立的引擎实例。gate(path) 让某个请求挂起，直到手动放行；fail 里的签名 key 返回 502
function setup({ saved, manifest = MANIFEST } = {}) {
  const gates = new Map();
  const fail = new Set();
  const ls = new Map();
  if (saved) for (const [k, v] of Object.entries(saved)) ls.set("lz." + k, JSON.stringify(v));
  const res = (body, status = 200) => ({ ok: status < 300, status, text: async () => body, json: async () => JSON.parse(body) });
  const count = {};   // 每个请求发了几次；once 里的请求只失败一次
  const once = new Set();
  const fetch = async (url, { signal } = {}) => {
    const u = new URL(url, "https://lz.test/");
    const id = u.pathname === "/api/sign" ? "sign:" + u.searchParams.get("key") : u.pathname;
    count[id] = (count[id] || 0) + 1;
    if (gates.has(id)) await Promise.race([gates.get(id).p, new Promise((_, no) => signal?.addEventListener("abort", () => no(signal.reason)))]);
    if (once.delete(id)) return res("bad gateway", 502);
    if (u.pathname === "/api/manifest") return res(JSON.stringify(manifest));
    if (u.pathname === "/api/sign") { const k = u.searchParams.get("key"); return fail.has(k) ? res("bad gateway", 502) : res("https://obs.test/" + k); }
    if (u.pathname === "/search-index.json") return res(JSON.stringify(INDEX));
    if (LRC[u.pathname]) return res(LRC[u.pathname]);
    return res("", 404);
  };
  const doc = new EventTarget(); doc.hidden = false;
  const win = new EventTarget();
  const ctx = {
    console, setTimeout, clearTimeout, queueMicrotask, URL, AbortController, EventTarget, Event, CustomEvent, Promise, JSON, Map, Set, Math, Date, Object, Array, String, Number,
    fetch, Audio: FakeAudio, document: doc, navigator: {}, location: { href: "https://lz.test/" },
    localStorage: { getItem: (k) => ls.get(k) ?? null, setItem: (k, v) => ls.set(k, String(v)) },
    AbortSignal: { timeout: (ms) => AbortSignal.timeout(ms / 100) },   // 超时缩短到百分之一，测试不用真等 8 秒
    addEventListener: (type, fn) => win.addEventListener(type, fn), requestIdleCallback: (fn) => setTimeout(fn, 0),
    ALBUMS, PLACES: [], TIMELINE: [], LizhiLRC,
  };
  ctx.window = ctx;
  vm.createContext(ctx);
  vm.runInContext(ENGINE, ctx);
  const L = ctx.Lizhi;
  const events = [];
  for (const type of ["error", "failed", "track", "state"]) L.on(type, (d) => events.push([type, d]));
  return {
    L, events, fail, ls, count, once, win,
    gate(id) { let release; const p = new Promise((r) => (release = r)); gates.set(id, { p }); return () => { gates.delete(id); release(); }; },
    state: () => JSON.parse(ls.get("lz.state") || "null"),
  };
}
// 所有用例共用的 Audio 抓取：记住最近一次被 play() 的实例
let lastAudio = null;
const origPlay = FakeAudio.prototype.play;
FakeAudio.prototype.play = function () { lastAudio = this; return origPlay.call(this); };
const origRemove = FakeAudio.prototype.removeAttribute;
FakeAudio.prototype.removeAttribute = function (n) { lastAudio = this; return origRemove.call(this, n); };

test("播放中切歌：换音源期间不报“暂停”，界面不闪、封面不跳回原位", async () => {
  const e = setup(); await e.L.load();
  e.L.playTrack("A1/1"); await tick(30);
  assert.equal(e.L.playing, true);
  e.events.length = 0;
  const release = e.gate("sign:A1/2.mp3");
  e.L.playTrack("A1/2"); await tick(20);
  assert.deepEqual(e.events.filter(([t, d]) => t === "state" && d === false), [], "签名期间没有 state=false");
  release(); await tick(30);
  assert.equal(e.L.playing, true);
});

test("快速切歌：旧曲目的签名晚到，不会覆盖新曲目的音源（PL-01）", async () => {
  const e = setup(); await e.L.load();
  const release = e.gate("sign:A1/1.mp3");
  e.L.playTrack("A1/1");
  await tick();
  e.L.playTrack("A1/2");
  await tick(30);
  assert.equal(e.L.current().key, "A1/2");
  assert.match(lastAudio.src, /A1\/2\.mp3$/);
  release();
  await tick(30);
  assert.equal(e.L.current().key, "A1/2");
  assert.match(lastAudio.src, /A1\/2\.mp3$/);
  assert.equal(lastAudio.paused, false);
});

test("快速切歌：旧曲目的签名晚到且失败，不提示错误也不标记失败（PL-01）", async () => {
  const e = setup(); await e.L.load();
  e.fail.add("A1/1.mp3"); e.fail.add("A1/1.flac");
  const release = e.gate("sign:A1/1.mp3");
  e.L.playTrack("A1/1");
  await tick();
  e.L.playTrack("A1/2");
  await tick(30);
  release();
  await tick(40);
  assert.equal(e.L.failed, false);
  assert.equal(e.events.filter(([t]) => t === "error").length, 0);
  assert.match(lastAudio.src, /A1\/2\.mp3$/);
});

test("A→B→A：最后一次点击生效（PL-01）", async () => {
  const e = setup(); await e.L.load();
  const r1 = e.gate("sign:A1/1.mp3");
  e.L.playTrack("A1/1"); await tick();
  e.L.playTrack("A1/2"); await tick(30);
  e.L.playTrack("A1/1"); await tick();
  r1(); await tick(40);
  assert.equal(e.L.current().key, "A1/1");
  assert.match(lastAudio.src, /A1\/1\.mp3$/);
});

test("从这一句开始：上一首进度不动，新歌从那一句开始（PL-02）", async () => {
  const e = setup(); await e.L.load();
  e.L.playTrack("A1/2"); await tick(30);
  const prev = lastAudio;
  prev.currentTime = 0.36;
  const releaseSign = e.gate("sign:A1/1.mp3");
  const releaseLrc = e.gate("/lrc/a1-1.lrc");
  const p = e.L.playFromLine("A1/1", "他抓起我桌上的那个苹果");
  await tick(20);
  assert.equal(e.L.current().key, "A1/2", "歌词没到之前还在放上一首");
  assert.equal(prev.currentTime, 0.36, "上一首的进度没有被改");
  releaseLrc(); await tick(20);
  assert.equal(e.L.current().key, "A1/1");
  assert.equal(Math.round(e.L.time * 100) / 100, 56.83, "时间记在新曲目上");
  releaseSign(); await p; await tick(30);
  assert.match(lastAudio.src, /A1\/1\.mp3$/);
  assert.equal(lastAudio.currentTime, 56.83, "元数据到了从那一句开始");
});

test("清空、加入、移除队列立刻存盘（PL-03）", async () => {
  const e = setup(); await e.L.load();
  e.L.playTrack("A1/1"); await tick(30);
  lastAudio.pause();
  assert.equal(e.state().queue.length, 4);
  e.L.clearQueue();
  assert.equal(e.state().queue.length, 1);
  e.L.addToQueue("A2/1");
  assert.deepEqual(e.state().queue, ["A1/1", "A2/1"]);
  e.L.removeFromQueue(0);
  assert.deepEqual(e.state().queue, ["A1/1"]);
});

test("暂停时保存进度，刷新后回到那里（PL-04）", async () => {
  const e = setup(); await e.L.load();
  e.L.playTrack("A1/1"); await tick(30);
  lastAudio.currentTime = 93.4;
  lastAudio.pause();
  assert.equal(e.state().at, 93);
  const e2 = setup({ saved: { state: e.state() } }); await e2.L.load(); await tick();
  assert.equal(e2.L.current().key, "A1/1");
  assert.equal(e2.L.time, 93);
  assert.equal(e2.L.playing, false);
});

test("关掉随机后，剩下的歌回到原来的顺序（PL-04）", async () => {
  const e = setup(); await e.L.load();
  e.L.playTrack("A1/1"); await tick(30);
  for (let i = 0; i < 5; i++) { e.L.toggleShuffle(); e.L.toggleShuffle(); }
  assert.deepEqual(plain(e.L.upNext().map((t) => t.key)), ["A1/2", "A1/3", "A1/4"]);
  e.L.toggleShuffle();
  assert.equal(e.L.upNext().length, 3);
  e.L.playNext("A2/1");
  e.L.toggleShuffle();
  assert.deepEqual(plain(e.L.upNext().map((t) => t.key)), ["A2/1", "A1/2", "A1/3", "A1/4"], "手动插入的保持在最前");
});

test("播放器空着时加歌：只摆好这一首，不自动播放整张（PL-06）", async () => {
  const e = setup(); await e.L.load();
  assert.equal(e.L.addToQueue("A1/2"), "ready");
  await tick(20);
  assert.equal(e.L.current().key, "A1/2");
  assert.equal(e.L.upNext().length, 0);
  assert.equal(e.L.playing, false);
  e.L.toggle(); await tick(30);
  assert.equal(e.L.playing, true);
});

test("签名失败：重签、换格式，都不行就停在这首等重试；成功前不写最近播放（PL-05）", async () => {
  const e = setup(); await e.L.load();
  e.fail.add("A1/1.mp3"); e.fail.add("A1/1.flac");
  e.L.playTrack("A1/1"); await tick(60);
  assert.equal(e.L.failed, true);
  assert.equal(e.L.current().key, "A1/1");
  assert.equal(e.events.filter(([t]) => t === "error").length, 1);
  assert.deepEqual(plain(e.L.recent()), []);
  e.fail.delete("A1/1.flac");
  e.L.toggle(); await tick(60);
  assert.equal(e.L.failed, false);
  assert.match(lastAudio.src, /A1\/1\.flac$/, "MP3 不行退到 FLAC");
  assert.equal(e.L.playing, true);
  assert.deepEqual(plain(e.L.recent()), ["A1/1"]);
});

test("歌词索引：区分加载中和无结果，到了以后能搜到，多个版本合成一条（SR-02、SR-04）", async () => {
  const e = setup(); await e.L.load();
  const release = e.gate("/search-index.json");
  await tick();
  const r0 = e.L.search("他抓起我桌上的那个苹果");
  assert.equal(r0.indexState, "loading");
  assert.equal(r0.lines.length, 0);
  release(); await tick(20);
  const r1 = e.L.search("他抓起我桌上的那个苹果");
  assert.equal(r1.indexState, "ready");
  assert.equal(r1.linesTotal, 1);
  assert.deepEqual(plain(r1.lines[0].versions), ["A1/1", "A2/1"], "录音室版排在现场版前面");
  assert.equal(e.L.search("黑色").tracksTotal, 2);
});

test("曲目清单格式不对时报错，静态唱片数据仍可浏览（BE-06）", async () => {
  const e = setup({ manifest: { oops: true } });
  assert.equal(e.L.albums.length, 2, "静态唱片数据马上可用");
  await assert.rejects(e.L.load(), /格式不对/);
  assert.equal(e.L.ready, false);
  assert.equal(e.L.allTracks().length, 0);
});

test("签名请求一直没回应：超时后重试、最后提示失败，不会永远转圈", async () => {
  const e = setup(); await e.L.load();
  e.gate("sign:A1/2.mp3");
  e.L.playTrack("A1/2"); await tick(400);
  assert.equal(e.L.loading, false);
  assert.equal(e.L.failed, true);
});

test("加载中再点播放键：取消这次播放；再点一次从头取音源", async () => {
  const e = setup(); await e.L.load();
  const release = e.gate("sign:A1/2.mp3");
  e.L.playTrack("A1/2"); await tick();
  assert.equal(e.L.loading, true);
  e.L.toggle();
  assert.equal(e.L.loading, false);
  release(); await tick(30);
  assert.equal(e.L.playing, false, "签名晚到也不开始播放");
  assert.equal(e.L.failed, false);
  e.L.toggle(); await tick(30);
  assert.equal(e.L.playing, true);
});

test("歌词索引一直没回应：超时后算失败，可以重试", async () => {
  const e = setup();
  const release = e.gate("/search-index.json");
  await e.L.load(); await tick(250);
  assert.equal(e.L.indexState, "failed");
  release(); await e.L.loadIndex();
  assert.equal(e.L.indexState, "ready");
});

test("上一首重试过，下一首照样有一次重签机会", async () => {
  const e = setup(); await e.L.load();
  e.once.add("sign:A1/1.mp3");
  await e.L.playTrack("A1/1"); await tick(30);
  assert.equal(e.L.playing, true);
  // 点另一首（不是队列里的下一首），不经过提前签名
  e.once.add("sign:A1/3.mp3");
  await e.L.playTrack("A1/3"); await tick(30);
  assert.equal(e.L.failed, false);
  assert.equal(e.L.playing, true);
});

test("两个标签页各点喜欢：都保留，另一页跟着更新", async () => {
  const a = setup(); await a.L.load();
  const b = setup(); await b.L.load();
  a.L.toggleLike("A1/1");
  b.ls.set("lz.likes", a.ls.get("lz.likes"));
  b.L.toggleLike("A1/2");
  assert.deepEqual(JSON.parse(b.ls.get("lz.likes")), ["A1/1", "A1/2"]);
  a.ls.set("lz.likes", b.ls.get("lz.likes"));
  a.win.dispatchEvent(Object.assign(new Event("storage"), { key: "lz.likes" }));
  assert.deepEqual(plain(a.L.likedKeys()), ["A1/1", "A1/2"]);
});

test("从这一句开始：等歌词时按了下一首，就不再跳回去", async () => {
  const e = setup(); await e.L.load();
  await e.L.playTrack("A1/2"); await tick(20);
  const release = e.gate("/lrc/a2-1.lrc");
  const p = e.L.playFromLine("A2/1", "他抓起我桌上的那个苹果");
  await tick(); await e.L.next();
  release(); await p; await tick(20);
  assert.equal(e.L.current().key, "A1/3");
});

test("队列里有重复的歌：刷新后还在原来那一条", async () => {
  const queue = ["A1/1", "A1/2", "A1/1", "A1/3"];
  const e = setup({ saved: { state: { queue, base: queue, pos: 2, at: 5 } } }); await e.L.load();
  assert.deepEqual(plain(e.L.upNext().map((t) => t.key)), ["A1/3"]);
  assert.equal(e.L.time, 5);
});

test("当前歌从新清单下架：仍停在这首，队列里别的下架歌去掉", async () => {
  const net = JSON.parse(JSON.stringify(MANIFEST));
  net.albums.A1.tracks = net.albums.A1.tracks.filter((t) => t.n !== 2 && t.n !== 3);
  const queue = ["A1/2", "A1/3", "A1/4"];
  const e = setup({ manifest: net, saved: { manifest: MANIFEST, state: { queue, base: queue, pos: 0, at: 9 } } });
  e.L.loadCached(); await e.L.load();
  assert.equal(e.L.current().key, "A1/2");
  await e.L.next(); await tick(20);
  assert.equal(e.L.current().key, "A1/4");
  assert.equal(e.L.playing, true);
});

test("一组歌里有已下架的：起始下标按剩下的歌换算，总能播放", async () => {
  const e = setup(); await e.L.load();
  await e.L.playKeys(["没有/1", "A1/2", "A1/3"], 2); await tick(20);
  assert.equal(e.L.current().key, "A1/3");
  await e.L.playKeys(["A1/2", "没有/1"], 1); await tick(20);
  assert.equal(e.L.current().key, "A1/2");
});

test("本地数据损坏：按默认值启动", async () => {
  const e = setup({ saved: { likes: { a: 1 }, recent: {}, volume: "x", repeat: "zz" } }); await e.L.load();
  assert.deepEqual(plain(e.L.likedKeys()), []);
  assert.deepEqual(plain(e.L.recent()), []);
  assert.equal(e.L.volume, 0.8);
  assert.equal(e.L.repeat, "off");
});

test("播放时提前签好下一首：切过去不再等签名；提前签失败不影响正常播放", async () => {
  const e = setup(); await e.L.load();
  await e.L.playTrack("A1/1"); await tick(20);
  assert.equal(e.count["sign:A1/2.mp3"], 1, "第一首响了就去签第二首");
  e.gate("sign:A1/2.mp3");
  await e.L.next(); await tick(20);
  assert.match(lastAudio.src, /A1\/2\.mp3$/);
  assert.equal(e.L.playing, true);
  assert.equal(e.count["sign:A1/2.mp3"], 1);

  const f = setup(); await f.L.load();
  f.once.add("sign:A1/2.mp3");
  await f.L.playTrack("A1/1"); await tick(20);
  await f.L.next(); await tick(20);
  assert.equal(f.L.playing, true);
  assert.equal(f.count["sign:A1/2.mp3"], 2);
});
