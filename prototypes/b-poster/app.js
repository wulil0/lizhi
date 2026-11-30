// 方案 B · 街头海报：路由、各页面、唱片架、正在播放栏、底部播放条。
(async function () {
  const L = window.Lizhi, I = window.Icon, esc = L.esc;
  const $ = (s, r = document) => r.querySelector(s);
  const $$ = (s, r = document) => [...r.querySelectorAll(s)];
  const view = $("#view");
  const HOME_ICON = `<svg viewBox="0 0 24 24" width="1em" height="1em" aria-hidden="true"><path fill="currentColor" d="M12 3l9 8h-3v9h-5v-6h-2v6H6v-9H3z"/></svg>`;

  $$("[data-icon]").forEach((e) => (e.innerHTML = e.dataset.icon === "home" ? HOME_ICON : I[e.dataset.icon]));
  const icons = { shuffle: I.shuffle, prev: I.prev, next: I.next, toggle: I.play, repeat: I.repeat, lyrics: I.lyrics, queue: I.queue };
  $$("[data-act]").forEach((b) => (b.innerHTML = icons[b.dataset.act] || ""));
  $(".bar-like").innerHTML = I.heart(false);

  view.innerHTML = `<div class="pad"><p>正在把海报贴上墙……</p></div>`;
  const data = await L.load();

  // 每张专辑一块平涂色：从封面取色后拉高饱和；按亮度决定上面用黑字还是白字（0.179 是黑白两种字对比度相等的点）。
  // 先用中性灰把页面画出来，颜色全部取好后再重画一次
  const colors = {};
  for (const a of data.albums) colors[a.id] = { bg: "#2a2a2a", fg: "#fff", light: false };
  const painted = Promise.all(data.albums.map(async (a) => {
    const c = L.poster(await L.color(a.id));
    const light = L.luminance(c) > 0.179;
    colors[a.id] = { bg: L.rgb(c), fg: light ? "#000" : "#fff", light };
  }));
  const paint = (id) => `--c:${colors[id].bg};--fg:${colors[id].fg}`;
  const playable = data.albums.filter((a) => a.tracks.length);

  // ---------- 组件 ----------
  // 卡片标题按字数定字号，最多两行
  const cardSize = (s) => (s.length > 12 ? 20 : s.length > 7 ? 24 : 30);
  const card = (a) => `<a class="card" href="#album/${a.id}" style="${paint(a.id)}"><b style="font-size:${cardSize(a.title)}px">${esc(a.title)}</b><span>${a.year}</span><img src="${a.cover}" alt="" loading="lazy"><button class="bigplay pb" data-play-album="${a.id}" aria-label="播放《${esc(a.title)}》">${I.play}</button></a>`;
  function tr(t, i, opts = {}) {
    const a = L.album(t.albumId), d = L.duration(t.key), lk = L.liked(t.key);
    return `<div class="tr${L.current()?.key === t.key ? " now" : ""}" data-key="${t.key}" data-i="${i}" role="button" tabindex="0" aria-label="播放 ${esc(t.title)}">
      ${opts.cover ? `<img class="cv" src="${a.cover}" alt="">` : `<span class="n"><span class="num">${i + 1}</span><span class="pl">${I.play}</span></span>`}
      <span><span class="tt">${esc(t.title)}</span><span class="fl">${esc(opts.cover ? `《${a.title}》 · ${L.firstLine(t.key)}` : L.firstLine(t.key))}</span></span>
      <button class="ib${lk ? " liked" : ""}" data-like="${t.key}" aria-label="${lk ? "取消喜欢" : "喜欢"}" aria-pressed="${lk}">${I.heart(lk)}</button>
      <span class="du">${d ? L.fmtTime(d) : ""}</span>
      <button class="ib" data-more="${t.key}" aria-label="更多">${I.more}</button>
    </div>`;
  }
  const table = (list, opts = {}) => `<div class="tbl" data-list="${list.map((t) => t.key).join(",")}">
    ${opts.head === false ? "" : `<div class="th"><span style="text-align:right">#</span><span>标题与第一句</span><span></span><span style="text-align:right">时长</span><span></span></div>`}
    ${list.map((t, i) => tr(t, i, opts)).join("")}</div>`;
  const hl = (s, q) => esc(s).replace(new RegExp(q.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "gi"), (m) => `<mark>${m}</mark>`);

  // ---------- 页面 ----------
  const pages = {
    home() {
      const cur = L.current();
      const hero = cur ? L.album(cur.albumId) : L.album("2009-nanjing");
      const studio = data.albums.filter((a) => a.type === "录音室专辑");
      const live = data.albums.filter((a) => a.type === "现场专辑");
      const other = data.albums.filter((a) => a.type !== "录音室专辑" && a.type !== "现场专辑");
      const recent = L.recentAlbums().slice(0, 8);
      const cityColor = (p, i) => colors[(p.items.map((it) => data.albums.find((a) => it.includes(a.title))).find(Boolean) || data.albums[(i * 5) % data.albums.length]).id];
      return `
        <section class="poster${colors[hero.id].light ? " light" : ""}" style="${paint(hero.id)}">
          <img class="cut" src="${hero.coverLarge}" alt="《${esc(hero.title)}》封面">
          <h1 class="heavy">${esc(hero.title)}</h1>
          <p>${cur ? `正在放《${esc(cur.title)}》。` : ""}李志 ${hero.year} 年的${esc(hero.type)}，${hero.tracks.length} 首。${esc(hero.note)}</p>
          <div class="acts"><button class="bigplay" data-play-album="${hero.id}" aria-label="播放《${esc(hero.title)}》">${I.play}</button><a class="ghost" href="#album/${hero.id}" style="display:inline-grid;place-items:center">看曲目</a></div>
        </section>
        <div class="pad">
          ${recent.length ? `<h2 class="sec">最近放过</h2><div class="strip">${recent.map(card).join("")}</div>` : ""}
          <h2 class="sec">录音室专辑 · ${studio.length} 张 <a href="#search">全部浏览</a></h2><div class="strip">${studio.map(card).join("")}</div>
          <h2 class="sec">现场 · ${live.length} 场</h2><div class="strip">${live.map(card).join("")}</div>
          <h2 class="sec">精选与配乐</h2><div class="strip">${other.map(card).join("")}</div>
          <h2 class="sec">歌里的地方</h2>
          <div class="cities">${data.places.map((p, i) => { const c = cityColor(p, i); const k = firstPlayable(p);
            return `<div class="city" style="--c:${c.bg};--fg:${c.fg}"><b>${esc(p.city)}</b><p>${esc(p.text)}</p>${k ? `<button data-play-key="${k.key}">▶ ${esc(k.title)}</button>` : `<p>${esc(p.items[0])}</p>`}</div>`; }).join("")}</div>
        </div>`;
    },
    album(id) {
      const a = L.album(id); if (!a) return `<div class="pad"><h1>没有这张唱片</h1></div>`;
      return `
        <header class="ahead" style="${paint(a.id)}">
          <img src="${a.coverLarge}" alt="《${esc(a.title)}》封面">
          <div><small>${esc(a.type)}</small><h1 class="heavy">${esc(a.title)}</h1><p>李志 · ${a.year} · ${a.tracks.length} 首${a.note ? ` · ${esc(a.note)}` : ""}</p></div>
        </header>
        <div class="actrow">
          <button class="bigplay" data-play-album="${a.id}" aria-label="播放">${I.play}</button>
          <button class="ib" data-shuffle-album="${a.id}" aria-label="随机播放这张">${I.shuffle}</button>
          <span style="color:var(--ink-2);font-weight:600">${esc(a.en)}</span>
        </div>
        ${a.tracks.length ? table(a.tracks) : `<p class="pad">这张还没有音源。</p>`}
        <div class="pad" style="padding-top:0"><h2 class="sec">同类的唱片</h2><div class="strip">${data.albums.filter((x) => x.type === a.type && x.id !== a.id).map(card).join("")}</div></div>`;
    },
    lyrics() {
      const t = L.current();
      if (!t) return `<div class="pad"><h1 class="heavy" style="font-size:48px">还没有在放</h1><p style="margin-top:12px">先放一首，歌词会在这里一行一行走。</p></div>`;
      const c = colors[t.albumId];
      return `<section class="lyrv${c.light ? "" : " dark"}" style="${paint(t.albumId)}"><h1>${esc(t.title)} ·《${esc(L.album(t.albumId).title)}》</h1><ol class="lyr">${lyricItems(L.lyrics)}</ol></section>`;
    },
    queue() {
      const cur = L.current(), up = L.upNext();
      return `<div class="pad"><h1 class="heavy" style="font-size:56px">接下来</h1>
        ${cur ? `<h2 class="sec">正在播放</h2>${table([cur], { cover: true, head: false })}` : ""}
        <h2 class="sec">队列 · ${up.length} 首 ${up.length ? `<a href="#queue" data-qclear>清空</a>` : ""}</h2>
        ${up.length ? `<div class="tbl">${up.map((t, i) => `<div class="tr" style="grid-template-columns:40px minmax(0,1fr) 40px"><img class="cv" src="${L.album(t.albumId).cover}" alt=""><button data-qi="${i}" style="text-align:left;min-width:0"><span class="tt">${esc(t.title)}</span><span class="fl">《${esc(L.album(t.albumId).title)}》</span></button><button class="ib" style="opacity:1" data-qx="${i}" aria-label="移出队列">${I.close}</button></div>`).join("")}</div>`
          : `<p style="color:var(--ink-2)">队列空了。曲目右边的“更多”可以把歌加进来。</p>`}</div>`;
    },
    liked() {
      const list = L.likedKeys().map(L.track).filter(Boolean);
      return `<header class="ahead" style="--c:#4b2fd0;--fg:#fff;grid-template-columns:1fr"><div><small>歌单</small><h1 class="heavy">喜欢的歌</h1><p>${list.length} 首</p></div></header>
        <div class="actrow">${list.length ? `<button class="bigplay" data-play-liked aria-label="播放全部">${I.play}</button>` : `<span style="color:var(--ink-2)">在曲目上点心，它就会出现在这里。</span>`}</div>${list.length ? table(list, { cover: true }) : ""}`;
    },
    shelf() { return pages.search(""); },
    search(q = "") {
      q = decodeURIComponent(q || "");
      return `<div class="pad"><h1 class="heavy" style="font-size:56px;margin-bottom:20px">搜索</h1><label class="sbox">${I.search}<input id="q" type="search" value="${esc(q)}" placeholder="想听什么？专辑、歌名或一句歌词" autocomplete="off"></label><div id="sres">${results(q)}</div></div>`;
    },
    _results(q) {
      if (!q) {
        const years = [...new Set(data.albums.map((a) => a.year))].sort();
        return `
          <h2 class="sec">按年份</h2><div class="tiles">${years.map((y) => { const a = data.albums.find((x) => x.year === y); return `<a class="tile" href="#year/${y}" style="${paint(a.id)}"><b>${y}</b><img src="${a.cover}" alt=""></a>`; }).join("")}</div>
          <h2 class="sec">全部 ${data.albums.length} 张</h2><div class="tiles">${data.albums.map((a) => `<a class="tile" href="#album/${a.id}" style="${paint(a.id)}"><b style="font-size:${Math.min(26, cardSize(a.title))}px">${esc(a.title)}</b><img src="${a.cover}" alt=""></a>`).join("")}</div>`;
      }
      const r = L.search(q);
      const best = r.albums[0] ? { kind: "album", a: r.albums[0] } : r.tracks[0] ? { kind: "track", t: r.tracks[0] } : null;
      return `
        ${!best && !r.lines.length ? `<h2 class="sec">没有找到“${esc(q)}”</h2><p style="color:var(--ink-2)">换个词，或者少打几个字。</p>` : ""}
        ${best ? `<div class="best"><div><h2 class="sec">最佳结果</h2>${best.kind === "album"
          ? `<a class="best-card" href="#album/${best.a.id}" style="display:block"><img src="${best.a.cover}" alt=""><b>${esc(best.a.title)}</b><span>专辑 · ${best.a.year}</span><button class="bigplay" data-play-album="${best.a.id}" aria-label="播放">${I.play}</button></a>`
          : `<div class="best-card"><img src="${L.album(best.t.albumId).cover}" alt=""><b>${esc(best.t.title)}</b><span>歌曲 ·《${esc(L.album(best.t.albumId).title)}》</span><button class="bigplay" data-play-key="${best.t.key}" aria-label="播放">${I.play}</button></div>`}</div>
          <div><h2 class="sec">歌曲</h2>${r.tracks.length ? table(r.tracks.slice(0, 5), { cover: true, head: false }) : `<p style="color:var(--ink-2)">歌名里没有这几个字。</p>`}</div></div>` : ""}
        ${r.lines.length ? `<h2 class="sec">歌词里唱到 · ${r.lines.length} 处</h2><div class="lhits">${r.lines.map((h) => { const t = L.track(h.key); const c = colors[t.albumId];
          return `<button class="lhit${c.light ? "" : " light"}" style="${paint(t.albumId)}" data-line-key="${h.key}" data-line="${esc(h.line)}"><q>${hl(h.line, q)}</q><span>▶ 从这句开始 · ${esc(t.title)}</span></button>`; }).join("")}</div>` : ""}
        ${r.albums.length > 1 ? `<h2 class="sec">专辑</h2><div class="strip">${r.albums.map(card).join("")}</div>` : ""}`;
    },
    year(y) {
      const as = data.albums.filter((a) => String(a.year) === y);
      const tl = data.timeline.filter((x) => x.year === y);
      return `<header class="ahead" style="${paint(as[0].id)};grid-template-columns:1fr"><div><small>年份</small><h1 class="heavy">${y}</h1><p>${tl.map((x) => esc(x.text)).join(" ") || `${as.length} 张唱片`}</p></div></header>
        <div class="pad"><div class="strip">${as.map(card).join("")}</div></div>`;
    },
  };
  // 搜索结果单独渲染：输入框不重建，中文输入法不会被打断
  const results = (q) => pages._results(q);
  function firstPlayable(p) {
    for (const it of p.items) {
      const name = it.split(" ·")[0].replace(/[《》]/g, "");
      const t = L.allTracks().find((x) => x.title === name);
      if (t) return t;
    }
    return null;
  }

  let page = "home";
  function route() {
    const [name, arg] = (location.hash.slice(1) || "home").split("/");
    page = pages[name] ? name : "home";
    view.innerHTML = pages[page](arg);
    view.scrollTop = 0;
    $$("[data-nav]").forEach((a) => a.classList.toggle("on", a.dataset.nav === page));
    $('[data-act="lyrics"]').setAttribute("aria-pressed", page === "lyrics");
    $('[data-act="queue"]').setAttribute("aria-pressed", page === "queue");
    const q = $("#q", view);
    if (q) {
      q.focus(); q.setSelectionRange(q.value.length, q.value.length);
      q.addEventListener("input", (e) => {
        if (e.isComposing) return;
        clearTimeout(st);
        st = setTimeout(() => { const v = q.value.trim(); history.replaceState(null, "", v ? `#search/${encodeURIComponent(v)}` : "#search"); $("#sres").innerHTML = results(v); }, 160);
      });
    }
    if (page === "lyrics") { markLine(); centerLine(true); }
    shelf();
    document.title = `${$("h1", view)?.textContent || "街头海报"} · 李志 · 街头海报（方案 B）`;
  }
  let st;
  addEventListener("hashchange", route);

  // ---------- 唱片架 ----------
  let filter = "all";
  function shelf() {
    const curId = L.current()?.albumId;
    let list;
    if (filter === "liked") {
      list = L.likedKeys().length ? `<li><a href="#liked" class="${page === "liked" ? "on" : ""}"><span style="width:48px;height:48px;border-radius:4px;background:#4b2fd0;display:grid;place-items:center;font-size:22px">${I.heart(true)}</span><div><b>喜欢的歌</b><span>歌单 · ${L.likedKeys().length} 首</span></div></a></li>` : `<li style="color:var(--ink-2);padding:12px">还没有喜欢的歌。</li>`;
    } else {
      const as = data.albums.filter((a) => filter === "all" || a.type === filter);
      list = as.map((a) => `<li><a href="#album/${a.id}" title="《${esc(a.title)}》" class="${location.hash === `#album/${a.id}` ? "on" : ""}${a.id === curId ? " now" : ""}"><img src="${a.cover}" alt=""><div><b>${esc(a.title)}</b><span>${esc(a.type.replace("专辑", ""))} · ${a.year}</span></div></a></li>`).join("");
    }
    $(".shelf-list").innerHTML = list;
  }
  $(".chips").addEventListener("click", (e) => {
    const b = e.target.closest("[data-f]"); if (!b) return;
    filter = b.dataset.f;
    $$(".chips button").forEach((x) => x.classList.toggle("on", x === b));
    shelf();
  });

  route();

  // ---------- 点击 ----------
  document.addEventListener("click", (e) => {
    const t = e.target.closest("button, [data-key], [data-li], [data-qclear]");
    if (!t) { hideMenu(); return; }
    if (t.closest(".menu")) return;
    if (t.dataset.like) { e.stopPropagation(); e.preventDefault(); L.toggleLike(t.dataset.like); return; }
    if (t.dataset.more) { e.stopPropagation(); showMenu(t, t.dataset.more); return; }
    hideMenu();
    if (t.dataset.playAlbum) { e.preventDefault(); return L.playAlbum(t.dataset.playAlbum); }
    if (t.dataset.act) return act(t.dataset.act);
    if (t.dataset.shuffleAlbum) return L.shuffleAlbum(t.dataset.shuffleAlbum);
    if (t.dataset.playKey) return L.playTrack(t.dataset.playKey);
    if ("playLiked" in t.dataset) return L.playKeys(L.likedKeys());
    if (t.dataset.lineKey) { L.playFromLine(t.dataset.lineKey, t.dataset.line); toast("从这一句开始"); location.hash = "lyrics"; return; }
    if (t.dataset.qi != null) return L.jumpInQueue(+t.dataset.qi);
    if (t.dataset.qx != null) return L.removeFromQueue(+t.dataset.qx);
    if ("qclear" in t.dataset) { e.preventDefault(); return L.clearQueue(); }
    if (t.dataset.li != null) return L.seekLine(+t.dataset.li);
    if (t.classList.contains("bar-like")) { const c = L.current(); if (c) L.toggleLike(c.key); return; }
    if (t.dataset.key) { const list = t.closest("[data-list]").dataset.list.split(","); return L.playKeys(list, +t.dataset.i); }
    if (t.closest(".np-lyr")) location.hash = "lyrics";
  });
  document.addEventListener("keydown", (e) => {
    if (e.key === "Enter" && e.target.matches(".tr")) e.target.click();
    if (e.key === "Escape") hideMenu();
  });
  function act(a) {
    if (a === "toggle") L.toggle();
    else if (a === "prev") L.prev();
    else if (a === "next") L.next();
    else if (a === "shuffle") { L.toggleShuffle(); toast(L.shuffle ? "随机播放已打开" : "随机播放已关闭"); }
    else if (a === "repeat") { L.cycleRepeat(); toast({ off: "不循环", all: "列表循环", one: "单曲循环" }[L.repeat]); }
    else if (a === "lyrics" || a === "queue") location.hash = page === a ? "home" : a;
  }

  // 菜单与提示
  const menu = $(".menu");
  function showMenu(btn, key) {
    const t = L.track(key);
    menu.innerHTML = `<button data-m="next">下一首播放</button><button data-m="queue">加入队列</button><button data-m="like">${L.liked(key) ? "从喜欢的歌里移除" : "加到喜欢的歌"}</button><button data-m="album">去专辑《${esc(L.album(t.albumId).title)}》</button>`;
    menu.hidden = false;
    const r = btn.getBoundingClientRect();
    menu.style.left = Math.min(r.right - 200, innerWidth - 216) + "px";
    menu.style.top = Math.min(r.bottom + 4, innerHeight - menu.offsetHeight - 8) + "px";
    menu.onclick = (e) => {
      const m = e.target.closest("[data-m]")?.dataset.m; if (!m) return;
      if (m === "next") { L.playNext(key); toast(`下一首放《${t.title}》`); }
      if (m === "queue") { L.addToQueue(key); toast("已加入队列"); }
      if (m === "like") L.toggleLike(key);
      if (m === "album") location.hash = `album/${t.albumId}`;
      hideMenu();
    };
  }
  function hideMenu() { menu.hidden = true; }
  let tt;
  function toast(msg) { const el = $(".toast"); el.textContent = msg; el.classList.add("show"); clearTimeout(tt); tt = setTimeout(() => el.classList.remove("show"), 1800); }

  // ---------- 播放状态 → 界面 ----------
  L.on("track", (t) => {
    const a = L.album(t.albumId);
    $(".bar-cover").src = a.cover;
    $(".bar-title").textContent = t.title;
    $(".bar-title").href = `#album/${a.id}`;
    $(".bar-sub").textContent = `李志 ·《${a.title}》`;
    document.documentElement.style.setProperty("--bar-c", colors[a.id].bg);
    $$(".tr").forEach((r) => r.classList.toggle("now", r.dataset.key === t.key));
    syncLike(); np(); shelf();
    if (page === "lyrics") route();
  });
  function syncLike() { const c = L.current(); const on = !!c && L.liked(c.key); const b = $(".bar-like"); b.innerHTML = I.heart(on); b.classList.toggle("on", on); b.setAttribute("aria-pressed", on); }
  L.on("state", (on) => { const b = $('[data-act="toggle"]'); b.innerHTML = on ? I.pause : I.play; b.setAttribute("aria-label", on ? "暂停" : "播放"); });
  L.on("modes", syncModes);
  function syncModes() {
    $('[data-act="shuffle"]').classList.toggle("on", L.shuffle);
    const r = $('[data-act="repeat"]'); r.classList.toggle("on", L.repeat !== "off"); r.innerHTML = L.repeat === "one" ? I.repeatOne : I.repeat;
  }
  syncModes();
  const seek = $(".seek"); let dragging = false;
  seek.addEventListener("input", () => { dragging = true; seek.style.setProperty("--p", seek.value / 10 + "%"); });
  seek.addEventListener("change", () => { dragging = false; L.seek((seek.value / 1000) * L.length); });
  L.on("time", ({ t, d }) => {
    d = d || L.length;
    if (!dragging) { seek.value = d ? (t / d) * 1000 : 0; seek.style.setProperty("--p", (d ? (t / d) * 100 : 0) + "%"); }
    $(".t0").textContent = L.fmtTime(t); $(".t1").textContent = d ? L.fmtTime(d) : "–:––";
    const first = L.lyrics[0];
    $$(".intro").forEach((x) => { x.hidden = L.line >= 0; if (first && L.line < 0) x.textContent = `前奏 · ${L.fmtTime(first.t - t)} 后开唱`; });
  });
  const vol = $(".vol input"); vol.value = L.volume * 100; vol.style.setProperty("--p", vol.value + "%");
  vol.addEventListener("input", () => { L.setVolume(vol.value / 100); vol.style.setProperty("--p", vol.value + "%"); });
  L.on("error", toast);
  L.on("likes", () => { syncLike(); shelf(); if (page === "liked") route(); else $$("[data-like]").forEach((b) => { const on = L.liked(b.dataset.like); b.classList.toggle("liked", on); b.innerHTML = I.heart(on); b.setAttribute("aria-pressed", on); }); });
  L.on("queue", () => { np(); if (page === "queue") route(); });
  L.on("index", () => { if (page === "album" || page === "liked") route(); });

  // 歌词
  function lyricItems(ls) {
    if (ls === null) return `<li class="intro">歌词加载中……</li>`;
    if (!ls || !ls.length) return `<li class="intro">这首没有歌词。</li>`;
    const intro = ls[0].t > 8 ? `<li class="intro"></li>` : "";
    return intro + ls.map((l, i) => `<li data-li="${i}" class="${l.text ? "" : "gap"}">${l.text ? esc(l.text) : "· · ·"}</li>`).join("");
  }
  L.on("lyrics", (ls) => { if (page === "lyrics") { $(".lyr").innerHTML = lyricItems(ls); markLine(); } np(); });
  function markLine() { $$(".lyr [data-li]").forEach((li, j) => { li.classList.toggle("on", j === L.line); li.classList.toggle("past", j < L.line); }); }
  function centerLine(instant) {
    const el = $$(".lyr [data-li]")[L.line]; if (!el) return;
    view.scrollTo({ top: el.offsetTop - view.clientHeight * 0.35, behavior: instant ? "auto" : "smooth" });
  }
  L.on("line", () => { if (page === "lyrics") { markLine(); centerLine(); } npLyr(); });

  // ---------- 右栏：正在播放 ----------
  function np() {
    const t = L.current(), box = $(".np-scroll");
    if (!t) { box.innerHTML = `<h2>正在播放</h2><p class="np-empty">还没有在放。点任何一张唱片上的黄色按钮。</p>`; return; }
    const a = L.album(t.albumId), up = L.upNext().slice(0, 5);
    box.innerHTML = `<h2>${esc(a.title)}</h2>
      <img class="np-cover" src="${a.coverLarge}" alt="《${esc(a.title)}》封面">
      <div class="np-title"><div><b>${esc(t.title)}</b><br><a href="#album/${a.id}">李志 ·《${esc(a.title)}》</a></div></div>
      <section class="np-card np-lyr" style="${paint(a.id)}" aria-label="歌词"><h3>歌词 <span style="font-size:13px">点开全部</span></h3><div class="np-lines"></div></section>
      <section class="np-card"><h3>接下来 <button data-act-q>打开队列</button></h3>${up.length ? up.map((x, i) => `<button class="np-q" data-qi="${i}"><img src="${L.album(x.albumId).cover}" alt=""><span><b>${esc(x.title)}</b><span>《${esc(L.album(x.albumId).title)}》</span></span></button>`).join("") : `<p style="color:var(--ink-2)">放完这首就停。</p>`}</section>
      <section class="np-card"><h3>关于这张</h3><p style="color:var(--ink-2)">${esc(a.type)}，${a.year} 年，${a.tracks.length} 首。${esc(a.note)}</p></section>`;
    $("[data-act-q]", box).onclick = () => (location.hash = "queue");
    npLyr();
  }
  function npLyr() {
    const el = $(".np-lines"); if (!el) return;
    const ls = L.lyrics;
    if (!ls || !ls.length) { el.innerHTML = `<p class="dim">${ls ? "这首没有歌词。" : "歌词加载中……"}</p>`; return; }
    const i = Math.max(0, L.line);
    el.innerHTML = ls.slice(i, i + 3).map((l, j) => `<p class="${j || L.line < 0 ? "dim" : ""}">${esc(l.text || "· · ·")}</p>`).join("");
  }
  np();
  L.sync();
  painted.then(() => { route(); np(); const c = L.current(); if (c) document.documentElement.style.setProperty("--bar-c", colors[c.albumId].bg); });
})();
