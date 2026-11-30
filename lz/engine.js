// lz.wulill.bond 的播放引擎：数据、播放、队列、歌词、喜欢、最近播放、搜索、封面取色、键盘与系统媒体控制。
// 从 prototypes/shared/engine.js 独立出来，路径改成站点根目录（/js/、/assets/）。
// 依赖页面先加载 /js/data.js（ALBUMS、PLACES、TIMELINE）和 /js/lrc.js（LizhiLRC）。
// 曲目清单、签名音频、歌词和搜索索引走同源 /api/、/lrc/、/search-index.json：线上由 nginx 接到签名服务和
// lizhi 站点目录（见 deploy/lz.wulill.bond.nginx.conf），本地用 scripts/preview-server.mjs 转发到线上。
// 界面只通过 Lizhi 对象和它发出的事件工作：track（换歌）、state（播放/暂停）、time、lyrics、line、queue、likes。
(function () {
  const esc = (s) => String(s ?? "").replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
  const fmtTime = (t) => (isFinite(t) && t >= 0 ? `${Math.floor(t / 60)}:${String(Math.floor(t % 60)).padStart(2, "0")}` : "–:––");
  const store = {
    get: (k, d) => { try { return JSON.parse(localStorage.getItem("lz." + k)) ?? d; } catch { return d; } },
    set: (k, v) => { try { localStorage.setItem("lz." + k, JSON.stringify(v)); } catch {} },
  };
  const bus = new EventTarget();
  const emit = (type, detail) => bus.dispatchEvent(new CustomEvent(type, { detail }));

  // ---------- 数据 ----------
  const albums = [];
  const byId = new Map();
  const trackKey = (t) => `${t.albumId}/${t.n}`;
  const tracksByKey = new Map();
  let firstLines = new Map();   // trackKey -> 第一句歌词（来自搜索索引）
  let lyricIndex = [];          // [{ key, text }]，全文歌词搜索用

  function pickAudio(audio) {
    if (typeof audio === "string") return audio;
    return audio.mp3 || audio.m4a || audio.aac || audio.flac || Object.values(audio)[0];
  }

  async function load() {
    const manifest = await (await fetch("/api/manifest")).json();
    for (const a of ALBUMS) {
      const m = manifest.albums[a.id];
      const album = {
        ...a,
        cover: `/assets/covers/400/${a.id}.webp`,
        coverLarge: `/assets/covers/800/${a.id}.webp`,
        tracks: [],
      };
      for (const t of (m && m.tracks) || []) {
        const track = {
          albumId: a.id, n: t.n, title: t.title, note: t.note || "",
          audio: pickAudio(t.audio),
          lyrics: t.lyrics ? new URL(t.lyrics, location.href).pathname : null,
        };
        track.key = trackKey(track);
        album.tracks.push(track);
        tracksByKey.set(track.key, track);
      }
      albums.push(album);
      byId.set(a.id, album);
    }
    // 搜索索引不急：后台加载，到了再发一次 likes 事件让列表补上第一句歌词
    fetch("/search-index.json").then((r) => r.json()).then((idx) => {
      for (const t of idx.tracks) {
        const key = `${t.a}/${t.n}`;
        const lines = (t.l || "").split("\n").map((s) => s.trim()).filter(Boolean);
        if (lines[0]) firstLines.set(key, lines[0]);
        lyricIndex.push({ key, lines });
      }
      emit("index");
    }).catch(() => {});
    restore();
    return { albums, places: PLACES, timeline: TIMELINE };
  }

  // ---------- 播放 ----------
  const audio = new Audio();
  audio.preload = "metadata";
  audio.volume = store.get("volume", 0.8);
  let queue = [];          // 播放顺序里的 trackKey
  let pos = -1;
  let shuffle = store.get("shuffle", false);
  let repeat = store.get("repeat", "off");   // off | all | one
  let lyrics = [];
  let line = -1;
  let pendingSeek = 0;
  const durations = store.get("durations", {});

  const current = () => tracksByKey.get(queue[pos]) || null;

  async function signed(key) {
    const r = await fetch("/api/sign?key=" + encodeURIComponent(key));
    if (!r.ok) throw new Error("签名失败 " + r.status);
    return (await r.text()).trim();
  }

  async function start(autoplay = true, at = 0) {
    const t = current();
    if (!t) return;
    lyrics = []; line = -1; pendingSeek = at;
    emit("track", t);
    emit("lyrics", null);
    addRecent(t.key);
    saveState();
    if (t.lyrics) {
      fetch(t.lyrics).then((r) => (r.ok ? r.text() : Promise.reject(r.status))).then((txt) => {
        if (current() !== t) return;
        lyrics = LizhiLRC.parseLRC(txt);
        emit("lyrics", lyrics);
      }).catch(() => { if (current() === t) emit("lyrics", []); });
    } else emit("lyrics", []);
    try {
      audio.src = await signed(t.audio);
      if (current() !== t) return;
      if (autoplay) await audio.play().catch(() => emit("state", false));
    } catch (e) {
      emit("error", "这首暂时放不了");
    }
    mediaSession(t);
  }

  function setQueue(keys, startAt = 0, at = 0) {
    if (!keys.length) return;
    if (shuffle) {
      const first = keys[startAt];
      const rest = keys.filter((_, i) => i !== startAt).sort(() => Math.random() - 0.5);
      queue = [first, ...rest]; pos = 0;
    } else { queue = keys.slice(); pos = startAt; }
    emit("queue", upNext());
    return start(true, at);
  }

  const api = {
    esc, fmtTime, bus, store,
    on: (type, fn) => bus.addEventListener(type, (e) => fn(e.detail)),
    load,
    album: (id) => byId.get(id),
    track: (key) => tracksByKey.get(key),
    get albums() { return albums; },
    allTracks: () => albums.flatMap((a) => a.tracks),
    firstLine: (key) => firstLines.get(key) || "",
    duration: (key) => durations[key],
    current,
    get playing() { return !audio.paused && !!audio.src; },
    get time() { return audio.currentTime || 0; },
    get length() { return audio.duration || durations[current()?.key] || 0; },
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
    playKeys(keys, i = 0, at = 0) { return setQueue(keys, i, at); },
    playTrack(key, at = 0) {
      const t = tracksByKey.get(key); if (!t) return;
      const a = byId.get(t.albumId);
      return setQueue(a.tracks.map((x) => x.key), a.tracks.indexOf(t), at);
    },
    shuffleAlbum(id) {
      const a = byId.get(id); if (!a) return;
      shuffle = true; store.set("shuffle", true); emit("modes");
      return setQueue(a.tracks.map((t) => t.key), Math.floor(Math.random() * a.tracks.length));
    },
    toggle() {
      if (!current()) { const a = albums.find((x) => x.tracks.length); return a && api.playAlbum(a.id); }
      if (!audio.src) return start(true, pendingSeek);
      audio.paused ? audio.play() : audio.pause();
    },
    next(auto) {
      if (!queue.length) return;
      if (auto && repeat === "one") { audio.currentTime = 0; return audio.play(); }
      if (pos < queue.length - 1) pos++;
      else if (repeat === "all" || !auto) pos = 0;
      else { audio.pause(); return; }
      emit("queue", upNext());
      return start(true);
    },
    prev() {
      if (audio.currentTime > 3 || pos <= 0) { audio.currentTime = 0; return; }
      pos--; emit("queue", upNext()); return start(true);
    },
    seek(t) {
      if (!audio.src) { pendingSeek = t; return start(true, t); }
      audio.currentTime = Math.max(0, Math.min(t, (audio.duration || t + 1) - 0.25));
    },
    seekLine(i) { const l = lyrics[i]; if (l) api.seek(l.t); },
    setVolume(v) { audio.volume = Math.max(0, Math.min(1, v)); store.set("volume", audio.volume); emit("volume", audio.volume); },
    toggleShuffle() {
      shuffle = !shuffle; store.set("shuffle", shuffle);
      if (queue.length) {
        const cur = queue[pos];
        const rest = queue.slice(pos + 1);
        queue = [...queue.slice(0, pos + 1), ...(shuffle ? rest.sort(() => Math.random() - 0.5) : rest)];
        pos = queue.indexOf(cur);
        emit("queue", upNext());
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
      if (lyrics.length) { emit("lyrics", lyrics); emit("line", line); }
      emit("state", api.playing);
      emit("time", { t: audio.currentTime || pendingSeek, d: audio.duration || durations[t.key] || 0 });
    },

    // ---------- 队列 ----------
    upNext: () => upNext(),
    playNext(key) {
      if (!current()) return api.playTrack(key);
      queue.splice(pos + 1, 0, key); emit("queue", upNext());
    },
    addToQueue(key) {
      if (!current()) return api.playTrack(key);
      queue.push(key); emit("queue", upNext());
    },
    removeFromQueue(offset) {   // offset：upNext() 里的下标
      queue.splice(pos + 1 + offset, 1); emit("queue", upNext());
    },
    jumpInQueue(offset) { pos = pos + 1 + offset; emit("queue", upNext()); return start(true); },
    clearQueue() { queue = queue.slice(0, pos + 1); emit("queue", upNext()); },

    // ---------- 喜欢、最近播放 ----------
    liked: (key) => likes.has(key),
    likedKeys: () => [...likes],
    toggleLike(key) {
      likes.has(key) ? likes.delete(key) : likes.add(key);
      store.set("likes", [...likes]); emit("likes", key);
    },
    recent: () => store.get("recent", []).filter((k) => tracksByKey.has(k)),
    recentAlbums() {
      const seen = new Set(); const out = [];
      for (const k of api.recent()) { const id = k.split("/")[0]; if (!seen.has(id)) { seen.add(id); out.push(byId.get(id)); } }
      return out;
    },

    // ---------- 搜索：专辑、歌名、歌词 ----------
    search(q, limit = 20) {
      q = q.trim().toLowerCase();
      if (!q) return { albums: [], tracks: [], lines: [] };
      const has = (s) => String(s || "").toLowerCase().includes(q);
      const res = {
        albums: albums.filter((a) => has(a.title) || has(a.en) || String(a.year) === q),
        tracks: api.allTracks().filter((t) => has(t.title)).slice(0, limit),
        lines: [],
      };
      // 同一首歌的现场版、精选版歌词相同：同歌名同一句只留第一个
      const seen = new Set();
      for (const { key, lines } of lyricIndex) {
        const l = lines.find(has);
        const id = l && tracksByKey.has(key) && `${tracksByKey.get(key).title}|${l}`;
        if (id && !seen.has(id)) { seen.add(id); res.lines.push({ key, line: l }); }
        if (res.lines.length >= limit) break;
      }
      return res;
    },
    // 播放一首歌，并从含有这句词的那一行开始（歌词到了才跳）
    playFromLine(key, text) {
      const t = tracksByKey.get(key); if (!t) return;
      api.playTrack(key);
      const handler = (e) => {
        const ls = e.detail; if (!ls || current() !== t) return;
        bus.removeEventListener("lyrics", handler);
        const i = ls.findIndex((l) => l.text && l.text.includes(text.trim()));
        if (i >= 0) api.seek(ls[i].t);
      };
      bus.addEventListener("lyrics", handler);
    },

    // ---------- 封面取色：返回 { r, g, b }，结果缓存 ----------
    color: (id) => coverColor(id),
    rgb: (c, a) => (a == null ? `rgb(${c.r} ${c.g} ${c.b})` : `rgb(${c.r} ${c.g} ${c.b} / ${a})`),
    // 调到指定的明度（0–1），保持色相；用来把封面色压成能放白字的底，或提成能放黑字的底
    shade(c, l, s) { const h = rgbToHsl(c); return hslToRgb(h.h, s == null ? h.s : s, l); },
    // 饱和平涂色：海报方案用，保持色相、拉高饱和
    poster(c) { const h = rgbToHsl(c); return hslToRgb(h.h, Math.max(0.55, Math.min(0.85, h.s * 1.6 + 0.2)), h.s < 0.08 ? 0.5 : Math.max(0.42, Math.min(0.56, h.l))); },
    luminance(c) { const f = (v) => { v /= 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; }; return 0.2126 * f(c.r) + 0.7152 * f(c.g) + 0.0722 * f(c.b); },
  };

  function upNext() { return queue.slice(pos + 1).map((k) => tracksByKey.get(k)).filter(Boolean); }

  const likes = new Set(store.get("likes", []));
  function addRecent(key) {
    const r = store.get("recent", []).filter((k) => k !== key);
    r.unshift(key); store.set("recent", r.slice(0, 40)); emit("recent");
  }

  function saveState() { store.set("state", { queue, pos, at: Math.floor(audio.currentTime || pendingSeek || 0) }); }
  function restore() {
    const s = store.get("state", null);
    if (!s || !s.queue || !s.queue.length) return;
    queue = s.queue.filter((k) => tracksByKey.has(k));
    pos = Math.min(Math.max(0, s.pos), queue.length - 1);
    pendingSeek = s.at || 0;
    // 恢复时不自动播放（浏览器也不允许），只显示上次那首；歌词先加载好
    const t = current();
    if (t) {
      setTimeout(() => {
        emit("track", t); emit("queue", upNext());
        if (t.lyrics) fetch(t.lyrics).then((r) => r.text()).then((txt) => {
          if (current() !== t) return;
          lyrics = LizhiLRC.parseLRC(txt); emit("lyrics", lyrics);
          line = LizhiLRC.lineAt(lyrics, pendingSeek); emit("line", line);
        }).catch(() => emit("lyrics", []));
        else emit("lyrics", []);
        emit("time", { t: pendingSeek, d: durations[t.key] || 0 });
      });
    }
  }

  audio.addEventListener("loadedmetadata", () => {
    const t = current();
    if (t && isFinite(audio.duration)) { durations[t.key] = Math.round(audio.duration); store.set("durations", durations); }
    if (pendingSeek) { audio.currentTime = Math.min(pendingSeek, audio.duration - 1); pendingSeek = 0; }
  });
  let lastSave = 0;
  audio.addEventListener("timeupdate", () => {
    emit("time", { t: audio.currentTime, d: audio.duration || 0 });
    const li = LizhiLRC.lineAt(lyrics, audio.currentTime);
    if (li !== line) { line = li; emit("line", line); }
    if (Date.now() - lastSave > 4000) {
      lastSave = Date.now(); saveState();
      // 锁屏、控制中心里的进度条
      if (navigator.mediaSession?.setPositionState && isFinite(audio.duration)) {
        try { navigator.mediaSession.setPositionState({ duration: audio.duration, position: Math.min(audio.currentTime, audio.duration), playbackRate: 1 }); } catch {}
      }
    }
  });
  audio.addEventListener("play", () => emit("state", true));
  audio.addEventListener("pause", () => emit("state", false));
  audio.addEventListener("waiting", () => emit("buffering", true));
  audio.addEventListener("playing", () => emit("buffering", false));
  audio.addEventListener("ended", () => api.next(true));
  audio.addEventListener("error", () => { if (audio.src) emit("error", "这首暂时放不了"); });

  function mediaSession(t) {
    if (!("mediaSession" in navigator)) return;
    const a = byId.get(t.albumId);
    navigator.mediaSession.metadata = new MediaMetadata({ title: t.title, artist: "李志", album: a.title, artwork: [{ src: new URL(a.coverLarge, location.href).href, sizes: "800x800", type: "image/webp" }] });
    const ms = navigator.mediaSession;
    ms.setActionHandler("play", () => audio.play());
    ms.setActionHandler("pause", () => audio.pause());
    ms.setActionHandler("previoustrack", () => api.prev());
    ms.setActionHandler("nexttrack", () => api.next());
    try { ms.setActionHandler("seekto", (d) => api.seek(d.seekTime)); } catch {}
  }

  // 键盘：空格播放/暂停，← → 快退快进 5 秒，Shift + ← → 上一首/下一首（输入框里不拦截）
  document.addEventListener("keydown", (e) => {
    if (e.target.closest("input, textarea, select, [contenteditable]") || e.metaKey || e.ctrlKey || e.altKey) return;
    if (e.code === "Space") { e.preventDefault(); api.toggle(); }
    else if (e.key === "ArrowRight") { e.preventDefault(); e.shiftKey ? api.next() : api.seek(audio.currentTime + 5); }
    else if (e.key === "ArrowLeft") { e.preventDefault(); e.shiftKey ? api.prev() : api.seek(audio.currentTime - 5); }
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
  function hslToRgb(h, s, l) {
    const f = (n) => { const k = (n + h * 12) % 12, a = s * Math.min(l, 1 - l); return Math.round(255 * (l - a * Math.max(-1, Math.min(k - 3, 9 - k, 1)))); };
    return { r: f(0), g: f(8), b: f(4) };
  }

  window.Lizhi = api;
})();
