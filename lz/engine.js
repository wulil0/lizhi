// lizhi.wulill.cyou 的播放引擎：数据、播放、队列、歌词、喜欢、最近播放、搜索、封面取色、键盘与系统媒体控制。
// 从 prototypes/shared/engine.js 独立出来，路径改成站点根目录（/js/、/assets/）。
// 依赖页面先加载 /js/data.js（ALBUMS、PLACES、TIMELINE）和 /js/lrc.js（LizhiLRC）。
// 曲目清单、签名音频、歌词和搜索索引走同源 /api/、/lrc/、/search-index.json：线上由 nginx 接到签名服务和
// lizhi 站点目录（见 deploy/lizhi.wulill.cyou.nginx.conf），本地用 scripts/preview-server.mjs 转发到线上。
// 界面只通过 Lizhi 对象和它发出的事件工作：track（换歌）、state（播放/暂停）、loading（签名中）、failed、time、
// lyrics（null 加载中 / false 加载失败 / [] 没有歌词 / 数组）、line、queue、likes、index（歌词索引状态）。
//
// 播放正确性：每次播放意图分配一个序号（seq）。签名、歌词、媒体事件、出错重试都带着序号回来，
// 序号不是当前的就丢弃，所以快速切歌时旧请求晚到也改不了新曲目。换曲时先把旧音源拿掉，
// 拖进度、从某句开始都只记在新曲目上，等它的元数据到了再跳。
(function () {
  const esc = (s) => String(s ?? "").replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
  const fmtTime = (t) => (isFinite(t) && t >= 0 ? `${Math.floor(t / 60)}:${String(Math.floor(t % 60)).padStart(2, "0")}` : "–:––");
  const store = {
    get: (k, d) => { try { return JSON.parse(localStorage.getItem("lz." + k)) ?? d; } catch { return d; } },
    set: (k, v) => { try { localStorage.setItem("lz." + k, JSON.stringify(v)); } catch {} },
  };
  const storedList = (k) => { const v = store.get(k, []); return Array.isArray(v) ? v : []; };
  const bus = new EventTarget();
  const emit = (type, detail) => bus.dispatchEvent(new CustomEvent(type, { detail }));
  const idle = (fn) => (window.requestIdleCallback ? requestIdleCallback(fn, { timeout: 2500 }) : setTimeout(fn, 1200));

  // ---------- 数据 ----------
  // 专辑本身（名字、年份、封面）来自静态的 data.js，马上就有，页面可以先画出来；
  // 曲目来自 /api/manifest，到了才能播放。
  const albums = [];
  const byId = new Map();
  const trackKey = (t) => `${t.albumId}/${t.n}`;
  const tracksByKey = new Map();
  const TYPE_RANK = { 录音室专辑: 0, 精选集: 1, 现场专辑: 2, 电影配乐单曲: 3 };
  let firstLines = new Map();   // trackKey -> 第一句歌词（来自搜索索引）
  let lyricIndex = [];          // [{ key, lines }]，全文歌词搜索用
  let ready = false;

  for (const a of ALBUMS) {
    const album = { ...a, cover: `/assets/covers/400/${a.id}.webp`, coverLarge: `/assets/covers/800/${a.id}.webp`, tracks: [] };
    albums.push(album);
    byId.set(a.id, album);
  }

  // 一首歌的几种音源，按浏览器最稳的顺序排：MP3 → M4A/AAC → FLAC → 其他
  function audioList(audio) {
    if (typeof audio === "string") return [audio];
    if (!audio || typeof audio !== "object") return [];
    const order = ["mp3", "m4a", "aac", "flac"];
    const keys = Object.keys(audio).sort((a, b) => (order.indexOf(a) + 1 || 9) - (order.indexOf(b) + 1 || 9));
    return keys.map((k) => audio[k]).filter((v) => typeof v === "string" && v);
  }

  async function load() {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 12000);
    let manifest;
    try {
      const r = await fetch("/api/manifest", { signal: ctrl.signal });
      if (!r.ok) throw new Error("曲目清单 HTTP " + r.status);
      manifest = await r.json();
    } finally { clearTimeout(timer); }
    apply(manifest);
    store.set("manifest", manifest);   // 下次打开先用这份，页面一开始就是完整的
    idle(loadIndex);   // 全文索引不急：空闲时或者进搜索页时再拉
    return { albums, places: PLACES, timeline: TIMELINE };
  }
  // 用上次存下的曲目清单先把曲目摆好（同步，不等网络）；网络上的新清单到了再由 load() 覆盖
  function loadCached() {
    const m = store.get("manifest", null);
    if (!m) return false;
    try { apply(m); return true; } catch { return false; }
  }
  let restored = false;
  function apply(manifest) {
    if (!manifest || typeof manifest.albums !== "object" || !manifest.albums) throw new Error("曲目清单格式不对");
    const cur = current();
    tracksByKey.clear();
    for (const album of albums) {
      album.tracks = [];
      const m = manifest.albums[album.id];
      for (const t of (m && Array.isArray(m.tracks) && m.tracks) || []) {
        const sources = t && t.title && t.n != null ? audioList(t.audio) : [];
        if (!sources.length) continue;   // 缺字段的条目跳过，不拖垮整张唱片
        const track = {
          albumId: album.id, n: t.n, title: String(t.title), note: t.note || "",
          sources, audio: sources[0],
          lyrics: t.lyrics ? new URL(t.lyrics, location.href).pathname : null,
        };
        track.key = trackKey(track);
        album.tracks.push(track);
        tracksByKey.set(track.key, track);
      }
    }
    if (cur && !tracksByKey.has(cur.key)) tracksByKey.set(cur.key, cur);   // 正在放的歌从新清单下架了：放完为止
    const has = (k) => tracksByKey.has(k);
    if (!queue.every(has)) { pos = queue.slice(0, pos).filter(has).length; queue = queue.filter(has); base = base.filter(has); emit("queue", upNext()); }
    ready = true;
    if (!restored) { restored = true; restore(); }   // 只恢复一次：网络清单晚到时不要打断已经在放的歌
  }

  // 搜索索引：idle → loading → ready / failed。到了或失败都发 index 事件，界面据此刷新
  let indexState = "idle", indexP = null;
  function loadIndex() {
    if (indexP || indexState === "ready") return indexP;
    indexState = "loading"; emit("index", indexState);
    indexP = fetch("/search-index.json", { signal: AbortSignal.timeout(15000) })
      .then((r) => { if (!r.ok) throw new Error(r.status); return r.json(); })
      .then((idx) => {
        firstLines = new Map(); lyricIndex = [];
        for (const t of idx.tracks || []) {
          const key = `${t.a}/${t.n}`;
          const lines = (t.l || "").split("\n").map((s) => s.trim()).filter(Boolean);
          if (lines[0]) firstLines.set(key, lines[0]);
          lyricIndex.push({ key, lines });
        }
        indexState = "ready"; emit("index", indexState);
      })
      .catch(() => { indexState = "failed"; emit("index", indexState); })
      .finally(() => { indexP = null; });
    return indexP;
  }

  // 歌词按曲目缓存；失败不缓存，下次再试
  const lrcCache = new Map();
  function getLyrics(t) {
    if (!t.lyrics) return Promise.resolve([]);
    if (!lrcCache.has(t.key)) {
      // 8 秒超时：手机切后台、网络卡住时请求可能一直没有结果，页面就永远停在“歌词加载中”
      const ctrl = new AbortController(), timer = setTimeout(() => ctrl.abort(), 8000);
      const p = fetch(t.lyrics, { signal: ctrl.signal }).then((r) => (r.ok ? r.text() : Promise.reject(new Error("歌词 HTTP " + r.status)))).then((txt) => LizhiLRC.parseLRC(txt)).finally(() => clearTimeout(timer));
      p.catch(() => lrcCache.delete(t.key));
      lrcCache.set(t.key, p);
    }
    return lrcCache.get(t.key);
  }

  // ---------- 播放 ----------
  const audio = new Audio();
  audio.preload = "metadata";
  const vol0 = store.get("volume", 0.8);
  audio.volume = vol0 >= 0 && vol0 <= 1 ? vol0 : 0.8;
  let queue = [];          // 播放顺序里的 trackKey
  let base = [];           // 打乱之前的顺序：关掉随机时按它还原
  let pos = -1;
  let shuffle = store.get("shuffle", false);
  let repeat = store.get("repeat", "off");   // off | all | one
  if (!["all", "one"].includes(repeat)) repeat = "off";
  let lyrics = [];
  let line = -1;
  let pendingSeek = 0;     // 只属于当前曲目：元数据到了再跳
  let seq = 0;             // 播放意图序号
  let intent = 0;          // 点击序号：“从这一句开始”要先等歌词，期间又点了别的就作废
  let attempt = 0;         // 同一首歌的第几次取音源（重签、换格式）
  let srcI = 0, tries = 0, loading = false, failed = false, signedAt = 0, playedSeq = -1;
  let switching = false;   // 正在播放时切到下一首：换音源中途不对外报“暂停”，界面不闪、封面不跳
  const SIGN_FRESH = 50 * 60e3;   // 签名链接有效 2 小时，服务端会复用 1 小时内签过的：暂停超过 50 分钟就重签
  const durations = store.get("durations", {});

  const current = () => tracksByKey.get(queue[pos]) || null;
  const hasSrc = () => !!audio.getAttribute("src");

  // 8 秒没回应就算失败，交给 fail() 重试：没有超时的话网络卡住会一直转圈
  async function signed(key) {
    const r = await fetch("/api/sign?key=" + encodeURIComponent(key), { signal: AbortSignal.timeout(8000) });
    if (!r.ok) throw new Error("签名失败 " + r.status);
    const url = (await r.text()).trim();
    if (!/^https?:\/\//.test(url)) throw new Error("签名返回的不是地址");
    return url;
  }
  // 提前签好下一首（只留一条），切歌时省掉一次签名往返。只用 10 分钟内的（放着的时候过期会再签）：
  // 服务端给的可能已经是 1 小时前签的，2 小时到期，留够放完一首的时间
  let ahead = null;   // { key, at, url: Promise, failed }
  const aheadFresh = () => ahead && Date.now() - ahead.at < 10 * 60e3;
  function signAhead() {
    const i = pos < queue.length - 1 ? pos + 1 : repeat === "all" ? 0 : -1;
    const key = repeat === "one" ? null : tracksByKey.get(queue[i])?.sources[0];
    if (!key || (aheadFresh() && ahead.key === key)) return;
    const a = ahead = { key, at: Date.now(), url: signed(key), failed: false };
    a.url.catch(() => { a.failed = true; });   // 失败了就等真正切过去时再签
  }
  function takeSigned(key) {
    const a = ahead;
    if (!aheadFresh() || a.key !== key || a.failed) return { at: Date.now(), url: signed(key) };
    ahead = null;   // 只用一次：放不出来时重试要拿新的
    return a;
  }

  function stopAudio() {
    if (!hasSrc()) return;
    audio.pause();
    audio.removeAttribute("src");
    audio.load();
  }

  // 换到当前曲目。autoplay=false 时只摆好（恢复上次、空播放器里加歌），等用户按播放再签名
  function start(autoplay = true, at = 0) {
    const t = current();
    if (!t) return;
    const my = ++seq;
    lyrics = []; line = -1; pendingSeek = at; failed = false; tries = 0;
    const wasPlaying = api.playing || switching;
    switching = autoplay && wasPlaying;
    stopAudio();
    if (wasPlaying && !switching) emit("state", false);
    emit("track", t);
    emit("failed", false);
    emit("lyrics", null);
    emit("time", { t: at, d: durations[t.key] || 0 });
    saveState();
    mediaSession(t);
    loadLyrics(t, my);
    if (autoplay) return attach(t, my, 0);
  }
  let lyricsWaiting = false;   // 当前这首的歌词还没到
  function loadLyrics(t, my, retry = 0) {
    lyricsWaiting = true;
    getLyrics(t).then((ls) => {
      if (my !== seq) return;
      lyricsWaiting = false;
      lyrics = ls;
      line = LizhiLRC.lineAt(ls, hasSrc() ? audio.currentTime : pendingSeek);
      emit("lyrics", ls); emit("line", line);
    }).catch(() => {
      if (my !== seq || !lyricsWaiting) return;   // 另一次请求已经拿到了
      if (retry < 2) return void setTimeout(() => { if (my === seq) loadLyrics(t, my, retry + 1); }, 1500 * (retry + 1));   // 自动再试两次
      lyricsWaiting = false;
      emit("lyrics", false);
    });
  }
  // 从后台切回来时歌词还没到：不等超时，马上重新拉
  document.addEventListener("visibilitychange", () => {
    const t = current();
    if (document.hidden || !lyricsWaiting || !t) return;
    lrcCache.delete(t.key);
    loadLyrics(t, seq);
  });

  // 签名并播放第 i 个音源
  async function attach(t, my, i) {
    const a = ++attempt;
    if (i !== srcI) tries = 0;
    srcI = i;
    loading = true; emit("loading", true);
    try {
      const sign = takeSigned(t.sources[i]);
      const url = await sign.url;
      if (my !== seq || a !== attempt) return;
      signedAt = sign.at;
      audio.src = url;
      await audio.play();
    } catch (e) {
      if (my !== seq || a !== attempt) return;
      if (e && e.name === "AbortError") return;                    // 被新的加载或暂停打断，不算失败
      if (e && e.name === "NotAllowedError") { emit("state", false); return; }   // 浏览器要求再点一下
      fail(t, my, a);
    } finally {
      if (my === seq && a === attempt) {
        loading = false; emit("loading", false);
        if (switching) { switching = false; if (audio.paused) emit("state", false); }
      }
    }
  }
  // 出错：先重签同一个音源一次（链接可能过期），再换下一种格式，都不行就停在这首、等用户点重试
  function fail(t, my, a) {
    if (my !== seq || a !== attempt) return;
    const at = hasSrc() && audio.currentTime > 0 ? audio.currentTime : pendingSeek;
    pendingSeek = at;
    if (tries < 1) { tries++; return attach(t, my, srcI); }
    if (srcI + 1 < t.sources.length) return attach(t, my, srcI + 1);
    switching = false;
    stopAudio();
    loading = false; failed = true;
    emit("state", false);
    emit("loading", false);
    emit("failed", true);
    emit("error", "播放失败，点击重试");
  }
  // 加载中点了播放键：取消这次加载，停在原位置
  function cancelLoad() {
    attempt++;
    if (hasSrc() && audio.currentTime > 0) pendingSeek = audio.currentTime;
    switching = false; loading = false;
    if (audio.error || audio.readyState < 1) stopAudio(); else audio.pause();
    emit("loading", false); emit("state", false);
  }
  function retry() {
    const t = current(); if (!t) return;
    const wasFailed = failed;
    failed = false; tries = 0; emit("failed", false);
    if (hasSrc() && audio.currentTime > 0) pendingSeek = audio.currentTime;
    return attach(t, seq, wasFailed ? 0 : srcI);   // 彻底失败过就从第一种格式重来
  }

  function shuffled(a) {
    a = a.slice();
    for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; }
    return a;
  }
  function queueChanged() { emit("queue", upNext()); saveState(); }

  function setQueue(keys, startAt = 0, at = 0) {
    if (!keys.length) return;
    intent++;
    base = keys.slice();
    if (shuffle) {
      const first = keys[startAt];
      queue = [first, ...shuffled(keys.filter((_, i) => i !== startAt))]; pos = 0;
    } else { queue = keys.slice(); pos = startAt; }
    emit("queue", upNext());
    return start(true, at);
  }

  const api = {
    esc, fmtTime, bus, store,
    on: (type, fn) => bus.addEventListener(type, (e) => fn(e.detail)),
    load, loadCached, loadIndex,
    album: (id) => byId.get(id),
    track: (key) => tracksByKey.get(key),
    get albums() { return albums; },
    get ready() { return ready; },
    get indexState() { return indexState; },
    allTracks: () => albums.flatMap((a) => a.tracks),
    firstLine: (key) => firstLines.get(key) || "",
    duration: (key) => durations[key],
    current,
    get playing() { return !audio.paused && hasSrc(); },
    get loading() { return loading; },
    get failed() { return failed; },
    get time() { return hasSrc() && audio.readyState > 0 ? audio.currentTime : pendingSeek; },
    get length() { return (hasSrc() && isFinite(audio.duration) && audio.duration) || durations[current()?.key] || 0; },
    get lyrics() { return lyrics; },
    get line() { return line; },
    get shuffle() { return shuffle; },
    get repeat() { return repeat; },
    get volume() { return audio.volume; },

    // 播放一张专辑（n 缺省从第一首）、一组曲目，或一首歌并从某个时间开始
    playAlbum(id, n) {
      const a = byId.get(id); if (!a || !a.tracks.length) return;
      const i = n == null ? 0 : Math.max(0, a.tracks.findIndex((t) => t.n === n));
      return setQueue(a.tracks.map((t) => t.key), i);
    },
    playKeys(keys, i = 0, at = 0) {
      const has = (k) => tracksByKey.has(k), ok = keys.filter(has), j = keys.slice(0, i).filter(has).length;   // 去掉下架的歌，下标跟着换算
      return setQueue(ok, j < ok.length ? j : 0, at);
    },
    playTrack(key, at = 0) {
      const t = tracksByKey.get(key); if (!t) return;
      const a = byId.get(t.albumId);
      return setQueue(a.tracks.map((x) => x.key), a.tracks.indexOf(t), at);
    },
    shuffleAlbum(id) {
      const a = byId.get(id); if (!a || !a.tracks.length) return;
      shuffle = true; store.set("shuffle", true); emit("modes");
      return setQueue(a.tracks.map((t) => t.key), Math.floor(Math.random() * a.tracks.length));
    },
    toggle() {
      const t = current();
      if (!t) { const a = albums.find((x) => x.tracks.length); return a && api.playAlbum(a.id); }
      if (loading) return cancelLoad();
      if (failed || !hasSrc()) return retry();
      if (audio.paused) {
        // 停了很久，签名链接快过期：重签后从原位置继续
        if (Date.now() - signedAt > SIGN_FRESH) { pendingSeek = audio.currentTime; tries = 0; return attach(t, seq, srcI); }
        audio.play().catch((e) => { if (e.name !== "AbortError") emit("state", false); });
      } else audio.pause();
    },
    retry,
    retryLyrics() { const t = current(); if (t) { emit("lyrics", null); loadLyrics(t, seq); } },
    next(auto) {
      if (!queue.length) return;
      if (!auto) intent++;
      if (auto && repeat === "one") { audio.currentTime = 0; return audio.play(); }
      if (pos < queue.length - 1) pos++;
      else if (repeat === "all" || !auto) pos = 0;
      else { audio.pause(); return; }
      queueChanged();
      return start(true);
    },
    prev() {
      intent++;
      if (api.time > 3 || pos <= 0) return api.seek(0);
      pos--; queueChanged(); return start(true);
    },
    seek(t) {
      if (!current()) return;
      t = Math.max(0, t);
      if (!hasSrc() || audio.readyState < 1) {
        // 新音源还没到（或者是刷新后还没按播放）：只记下位置，留给这首歌
        pendingSeek = t;
        emit("time", { t, d: api.length });
        line = LizhiLRC.lineAt(lyrics, t); emit("line", line);
        saveState();
        return;
      }
      audio.currentTime = Math.min(t, (audio.duration || t + 1) - 0.25);
    },
    seekLine(i) { const l = lyrics[i]; if (l) api.seek(l.t); },
    setVolume(v) { audio.volume = Math.max(0, Math.min(1, v)); store.set("volume", audio.volume); emit("volume", audio.volume); },
    toggleShuffle() {
      shuffle = !shuffle; store.set("shuffle", shuffle);
      if (queue.length) {
        const rest = queue.slice(pos + 1);
        let next;
        if (shuffle) next = shuffled(rest);
        else {
          // 还原：剩下的歌按原来的顺序排；后来手动加的（不在原顺序里）保持在最前面
          const rank = new Map(base.map((k, i) => [k, i]));
          next = rest.slice().sort((a, b) => (rank.has(a) ? rank.get(a) : -1) - (rank.has(b) ? rank.get(b) : -1));
        }
        queue = [...queue.slice(0, pos + 1), ...next];
        queueChanged();
      }
      emit("modes");
    },
    cycleRepeat() {
      repeat = { off: "all", all: "one", one: "off" }[repeat]; store.set("repeat", repeat); emit("modes");
    },

    // 界面挂好监听后调用一次：把当前曲目、队列、歌词、进度、模式重新发一遍
    sync() {
      emit("modes");
      const t = current(); if (!t) return;
      emit("track", t); emit("queue", upNext());
      emit("lyrics", lyrics); emit("line", line);
      emit("state", api.playing);
      emit("time", { t: api.time, d: api.length });
    },

    // ---------- 队列 ----------
    // 播放器空着时，“下一首播放”“加到队列末尾”只把这一首摆进播放器，不自动开始；返回 "ready" 让界面提示
    upNext: () => upNext(),
    playNext(key) {
      if (!tracksByKey.has(key)) return;
      if (!current()) return readyOne(key);
      queue.splice(pos + 1, 0, key); queueChanged();
    },
    addToQueue(key) {
      if (!tracksByKey.has(key)) return;
      if (!current()) return readyOne(key);
      queue.push(key); queueChanged();
    },
    removeFromQueue(offset) {   // offset：upNext() 里的下标
      queue.splice(pos + 1 + offset, 1); queueChanged();
    },
    jumpInQueue(offset) { intent++; pos = pos + 1 + offset; queueChanged(); return start(true); },
    clearQueue() { queue = queue.slice(0, pos + 1); queueChanged(); },

    // ---------- 喜欢、最近播放 ----------
    liked: (key) => likes.has(key),
    likedKeys: () => [...likes],
    toggleLike(key) {
      const on = !likes.has(key);
      readLikes();   // 先并入其他标签页刚存的，免得覆盖掉
      on ? likes.add(key) : likes.delete(key);
      store.set("likes", [...likes]); emit("likes", key);
    },
    recent: () => storedList("recent").filter((k) => tracksByKey.has(k)),
    recentAlbums() {
      const seen = new Set(); const out = [];
      for (const k of api.recent()) { const id = k.split("/")[0]; if (!seen.has(id)) { seen.add(id); out.push(byId.get(id)); } }
      return out;
    },

    // ---------- 搜索：专辑、歌名、歌词 ----------
    // 返回各类的前 limit 条和真实总数；歌词同歌名同一句的多个版本合成一条，versions 里按录音室、精选、现场排
    search(q, limit = 20) {
      q = q.trim().toLowerCase();
      const empty = { albums: [], tracks: [], tracksTotal: 0, lines: [], linesTotal: 0, indexState };
      if (!q) return empty;
      const has = (s) => String(s || "").toLowerCase().includes(q);
      const tracks = api.allTracks().filter((t) => has(t.title));
      const groups = new Map();
      for (const { key, lines } of lyricIndex) {
        const l = lines.find(has);
        const t = l && tracksByKey.get(key);
        if (!t) continue;
        const id = `${t.title}|${l}`;
        if (groups.has(id)) groups.get(id).versions.push(key);
        else groups.set(id, { line: l, versions: [key] });
      }
      const rank = (k) => { const a = byId.get(k.split("/")[0]); return (TYPE_RANK[a.type] ?? 9) * 10000 + (+a.year || 0); };
      const lines = [...groups.values()].map((g) => { g.versions.sort((a, b) => rank(a) - rank(b)); g.key = g.versions[0]; return g; });
      return {
        albums: albums.filter((a) => has(a.title) || has(a.en) || String(a.year) === q),
        tracks: tracks.slice(0, limit), tracksTotal: tracks.length,
        lines: lines.slice(0, limit), linesTotal: lines.length,
        indexState,
      };
    },
    // 播放一首歌，从含有这句词的那一行开始：先拿到歌词算出时间，再连同时间一起换曲，
    // 所以上一首的进度不会被动，新歌第一声就从那一句开始
    async playFromLine(key, text) {
      const t = tracksByKey.get(key); if (!t) return;
      const my = ++intent;
      let at = 0;
      try {
        const ls = await getLyrics(t);
        const i = ls.findIndex((l) => l.text && l.text.includes(text.trim()));
        if (i >= 0) at = ls[i].t;
      } catch {}
      if (my !== intent) return;
      return api.playTrack(key, at);
    },

    // ---------- 封面取色：返回 { r, g, b }，结果缓存 ----------
    color: (id) => coverColor(id),
    rgb: (c, a) => (a == null ? `rgb(${c.r} ${c.g} ${c.b})` : `rgb(${c.r} ${c.g} ${c.b} / ${a})`),
  };

  function readyOne(key) {
    intent++;
    base = [key]; queue = [key]; pos = 0;
    emit("queue", upNext());
    start(false);
    return "ready";
  }
  function upNext() { return queue.slice(pos + 1).map((k) => tracksByKey.get(k)).filter(Boolean); }

  const likes = new Set(storedList("likes"));
  function readLikes() {
    const saved = store.get("likes", null);   // 存储不可用时是 null：保留内存里的
    if (Array.isArray(saved)) { likes.clear(); saved.forEach((k) => likes.add(k)); }
  }
  addEventListener("storage", (e) => { if (e.key === "lz.likes") { readLikes(); emit("likes"); } });
  function addRecent(key) {
    const r = storedList("recent").filter((k) => k !== key);
    r.unshift(key); store.set("recent", r.slice(0, 40)); emit("recent");
  }

  function saveState() {
    if (!ready) return;
    store.set("state", { queue, base, pos, at: Math.floor(api.time || 0) });
  }
  function restore() {
    const s = store.get("state", null);
    if (!s || !Array.isArray(s.queue) || !s.queue.length) return;
    const kept = s.queue.map((k, i) => ({ k, i })).filter(({ k }) => tracksByKey.has(k));   // 记住原下标：同一首可能排了两次
    queue = kept.map(({ k }) => k);
    base = Array.isArray(s.base) ? s.base.filter((k) => tracksByKey.has(k)) : queue.slice();
    if (!queue.length) return;
    pos = Math.max(0, kept.findIndex(({ i }) => i >= s.pos));   // 原来那首下架了就用它后面的一首
    emit("queue", upNext());
    // 恢复时不自动播放（浏览器也不允许），只显示上次那首和位置
    start(false, kept[pos].i === s.pos ? s.at || 0 : 0);
  }

  audio.addEventListener("loadedmetadata", () => {
    const t = current();
    if (t && isFinite(audio.duration)) { durations[t.key] = Math.round(audio.duration); store.set("durations", durations); }
    if (pendingSeek) { audio.currentTime = Math.min(pendingSeek, audio.duration - 1); pendingSeek = 0; }
  });
  let lastSave = 0;
  audio.addEventListener("timeupdate", () => {
    if (!hasSrc()) return;
    emit("time", { t: audio.currentTime, d: audio.duration || 0 });
    const li = LizhiLRC.lineAt(lyrics, audio.currentTime);
    if (li !== line) { line = li; emit("line", line); }
    if (Date.now() - lastSave > 4000) {
      lastSave = Date.now(); saveState(); signAhead();
      // 锁屏、控制中心里的进度条
      if (navigator.mediaSession?.setPositionState && isFinite(audio.duration)) {
        try { navigator.mediaSession.setPositionState({ duration: audio.duration, position: Math.min(audio.currentTime, audio.duration), playbackRate: 1 }); } catch {}
      }
    }
  });
  audio.addEventListener("play", () => emit("state", true));
  audio.addEventListener("pause", () => { if (!switching) emit("state", false); saveState(); });
  audio.addEventListener("seeked", saveState);
  audio.addEventListener("waiting", () => emit("buffering", true));
  audio.addEventListener("playing", () => {
    emit("buffering", false);
    // 真的响了才算“最近播放”
    if (playedSeq !== seq && current()) { playedSeq = seq; addRecent(current().key); }
    signAhead();
  });
  audio.addEventListener("ended", () => api.next(true));
  audio.addEventListener("error", () => { const t = current(); if (hasSrc() && t) fail(t, seq, attempt); });
  document.addEventListener("visibilitychange", () => { if (document.hidden) saveState(); });
  addEventListener("pagehide", saveState);

  // 系统媒体控制：处理函数只设一次，元数据每次换曲时更新
  if ("mediaSession" in navigator) {
    const ms = navigator.mediaSession;
    try {
      ms.setActionHandler("play", () => { if (!loading && !api.playing) api.toggle(); });
      ms.setActionHandler("pause", () => { if (loading || api.playing) api.toggle(); });
      ms.setActionHandler("previoustrack", () => api.prev());
      ms.setActionHandler("nexttrack", () => api.next());
      ms.setActionHandler("seekto", (d) => api.seek(d.seekTime));
    } catch {}
  }
  function mediaSession(t) {
    if (!("mediaSession" in navigator) || typeof MediaMetadata === "undefined") return;
    const a = byId.get(t.albumId);
    navigator.mediaSession.metadata = new MediaMetadata({ title: t.title, artist: "李志", album: a.title, artwork: [{ src: new URL(a.coverLarge, location.href).href, sizes: "800x800", type: "image/webp" }] });
  }

  // 键盘：空格播放/暂停，← → 快退快进 5 秒，Shift + ← → 上一首/下一首。
  // 只在焦点不在可操作元素上时处理：按钮、链接、输入框、滑块、标签、菜单、可滚动的歌词和队列都保留自己的按键行为。
  document.addEventListener("keydown", (e) => {
    if (e.defaultPrevented || e.metaKey || e.ctrlKey || e.altKey) return;
    if (e.target.closest && e.target.closest("input, textarea, select, button, a, summary, [contenteditable], [role=tab], [role=tablist], [role=menu], [role=menuitem], [role=slider], [role=button], .lyr, .full-lyr, .que")) return;
    if (e.code === "Space") { e.preventDefault(); api.toggle(); }
    else if (e.key === "ArrowRight") { e.preventDefault(); e.shiftKey ? api.next() : api.seek(api.time + 5); }
    else if (e.key === "ArrowLeft") { e.preventDefault(); e.shiftKey ? api.prev() : api.seek(api.time - 5); }
  });

  // ---------- 取色 ----------
  const colorCache = new Map();
  function coverColor(id) {
    if (colorCache.has(id)) return colorCache.get(id);
    const p = new Promise((resolve) => {
      const img = new Image();
      img.onload = () => {
        const c = document.createElement("canvas"); c.width = c.height = 24;
        const x = c.getContext("2d", { willReadFrequently: true }); x.drawImage(img, 0, 0, 24, 24);
        const d = x.getImageData(0, 0, 24, 24).data;
        // 按色相分 12 桶，挑“像素多 × 饱和度高”的那桶取平均；全灰的封面退回整体平均
        const buckets = Array.from({ length: 12 }, () => ({ w: 0, r: 0, g: 0, b: 0 }));
        let all = { r: 0, g: 0, b: 0, n: 0 };
        for (let i = 0; i < d.length; i += 4) {
          const c0 = { r: d[i], g: d[i + 1], b: d[i + 2] };
          all.r += c0.r; all.g += c0.g; all.b += c0.b; all.n++;
          const h = rgbToHsl(c0);
          if (h.s < 0.15 || h.l < 0.08 || h.l > 0.92) continue;
          const bk = buckets[Math.floor(h.h * 12) % 12]; const w = h.s;
          bk.w += w; bk.r += c0.r * w; bk.g += c0.g * w; bk.b += c0.b * w;
        }
        const best = buckets.reduce((a, b) => (b.w > a.w ? b : a));
        resolve(best.w > 24 ? { r: Math.round(best.r / best.w), g: Math.round(best.g / best.w), b: Math.round(best.b / best.w) }
          : { r: Math.round(all.r / all.n), g: Math.round(all.g / all.n), b: Math.round(all.b / all.n) });
      };
      img.onerror = () => resolve({ r: 60, g: 60, b: 60 });
      img.src = byId.get(id).cover;
    });
    colorCache.set(id, p);
    return p;
  }
  function rgbToHsl({ r, g, b }) {
    r /= 255; g /= 255; b /= 255;
    const max = Math.max(r, g, b), min = Math.min(r, g, b), l = (max + min) / 2;
    if (max === min) return { h: 0, s: 0, l };
    const d = max - min, s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
    const h = max === r ? (g - b) / d + (g < b ? 6 : 0) : max === g ? (b - r) / d + 2 : (r - g) / d + 4;
    return { h: h / 6, s, l };
  }

  window.Lizhi = api;
})();
