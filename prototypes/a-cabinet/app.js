// 方案 A · 唱片柜：路由、各页面、播放条、歌词与队列面板、全屏正在播放。
(async function () {
  const L = window.Lizhi, I = window.Icon, esc = L.esc;
  const $ = (s, r = document) => r.querySelector(s);
  const $$ = (s, r = document) => [...r.querySelectorAll(s)];
  const view = $("#view");
  const TYPES = ["录音室专辑", "现场专辑", "精选集", "电影配乐单曲"];

  // 图标
  $$('[data-act="shuffle"]').forEach((b) => (b.innerHTML = I.shuffle));
  $$('[data-act="prev"]').forEach((b) => (b.innerHTML = I.prev));
  $$('[data-act="next"]').forEach((b) => (b.innerHTML = I.next));
  $$('[data-act="toggle"]').forEach((b) => (b.innerHTML = I.play));
  $$('[data-act="repeat"]').forEach((b) => (b.innerHTML = I.repeat));
  $('[data-act="lyrics"]').innerHTML = I.lyrics;
  $('[data-act="queue"]').innerHTML = I.queue;
  $(".full-close").innerHTML = I.down;
  $(".find .ico").innerHTML = I.search;
  $(".vol .ico").innerHTML = I.volume;

  view.innerHTML = `<p class="lede">正在打开唱片柜……</p>`;
  const data = await L.load();
  const playable = data.albums.filter((a) => a.tracks.length);

  // ---------- 小部件 ----------
  const frame = (a) => `<a class="frame${L.current()?.albumId === a.id ? " now" : ""}" href="#album/${a.id}"><img src="${a.cover}" alt="《${esc(a.title)}》封面" loading="lazy"><b>${esc(a.title)}</b><span>${a.year} · ${esc(a.type.replace("专辑", ""))}</span></a>`;
  function row(t, i, opts = {}) {
    const a = L.album(t.albumId);
    const now = L.current()?.key === t.key;
    const d = L.duration(t.key);
    return `<div class="row${now ? " now" : ""}" data-key="${t.key}" data-i="${i}" role="button" tabindex="0" aria-label="播放 ${esc(t.title)}">
      ${opts.cover ? `<img class="cv" src="${a.cover}" alt="">` : `<span class="n"><span class="num">${opts.num ?? t.n}</span><span class="pl">${I.play}</span></span>`}
      <span><span class="tt">${esc(t.title)}</span><span class="fl">${esc(opts.sub ?? (L.firstLine(t.key) || (opts.cover ? `《${a.title}》` : "")))}</span></span>
      <button class="ib${L.liked(t.key) ? " liked" : ""}" data-like="${t.key}" aria-label="${L.liked(t.key) ? "取消喜欢" : "喜欢"}" aria-pressed="${L.liked(t.key)}">${I.heart(L.liked(t.key))}</button>
      <span class="du">${d ? L.fmtTime(d) : ""}</span>
      <button class="ib" data-more="${t.key}" aria-label="更多">${I.more}</button>
    </div>`;
  }
  const rows = (list, opts) => `<div class="rows" data-list="${list.map((t) => t.key).join(",")}">${list.map((t, i) => row(t, i, opts)).join("")}</div>`;
  const hl = (s, q) => esc(s).replace(new RegExp(q.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "gi"), (m) => `<mark>${m}</mark>`);

  // ---------- 页面 ----------
  const pages = {
    home() {
      const recent = L.recentAlbums().slice(0, 6);
      const all = L.allTracks().filter((t) => t.lyrics);
      // “今天这首”：按日期挑一首，同一天打开都是同一首
      const day = Math.floor(Date.now() / 864e5);
      const pick = all[(day * 7919) % all.length];
      const pa = L.album(pick.albumId);
      return `
        <h1>李志，二十一张唱片</h1>
        <p class="lede">从 2004 年的《被禁忌的游戏》到 2019 年的精选集，${L.allTracks().length} 首歌都能在这里直接听，${L.allTracks().filter((t) => t.lyrics).length} 首带逐行歌词。</p>
        <div class="btns"><button class="btn" data-play-album="${(recent[0] || playable[0]).id}">${I.play}${recent.length ? `接着听《${esc(recent[0].title)}》` : "从第一张听起"}</button><button class="btn alt" data-shuffle-all>${I.shuffle}全部随机</button></div>
        <section class="today" aria-labelledby="todayH">
          <img src="${pa.coverLarge}" alt="《${esc(pa.title)}》封面">
          <div>
            <h2 id="todayH" style="margin:0 0 14px;font-size:18px">今天这首 · ${esc(pick.title)}</h2>
            <q>${esc(L.firstLine(pick.key) || pick.title)}</q>
            <p>《${esc(pa.title)}》，${pa.year}。每天换一首。</p>
            <div class="btns"><button class="btn" data-play-key="${pick.key}">${I.play}播放这首</button></div>
          </div>
        </section>
        ${recent.length ? `<h2>最近听过</h2><div class="sheet">${recent.map(frame).join("")}</div>` : ""}
        ${TYPES.map((ty) => { const as = data.albums.filter((a) => a.type === ty); return as.length ? `<h2>${ty} · ${as.length} 张</h2><div class="sheet">${as.map(frame).join("")}</div>` : ""; }).join("")}`;
    },
    albums() {
      return `<h1>全部唱片</h1><p class="lede">按发行年份排列，${data.albums.length} 张。</p>
        <div class="sheet" style="margin-top:32px">${[...data.albums].sort((a, b) => a.year - b.year).map(frame).join("")}</div>`;
    },
    album(id) {
      const a = L.album(id);
      if (!a) return `<h1>没有这张唱片</h1>`;
      const sameYear = data.albums.filter((x) => x.year === a.year && x.id !== a.id);
      const more = sameYear.length ? sameYear : data.albums.filter((x) => x.type === a.type && x.id !== a.id).slice(0, 6);
      return `
        <header class="album-head">
          <img src="${a.coverLarge}" alt="《${esc(a.title)}》封面">
          <div>
            <h1>${esc(a.title)}</h1>
            <p class="en">${esc(a.en)}</p>
            <p class="meta">${esc(a.type)} · ${a.year} · ${a.tracks.length} 首${a.note ? ` · ${esc(a.note)}` : ""}</p>
            <div class="btns"><button class="btn" data-play-album="${a.id}">${I.play}播放</button><button class="btn alt" data-shuffle-album="${a.id}">${I.shuffle}随机播放</button></div>
          </div>
        </header>
        ${a.tracks.length ? rows(a.tracks) : `<p class="lede">这张还没有音源。</p>`}
        <h2>${sameYear.length ? `同在 ${a.year} 年` : `其他${a.type}`}</h2><div class="sheet">${more.map(frame).join("")}</div>`;
    },
    liked() {
      const list = L.likedKeys().map(L.track).filter(Boolean);
      return `<h1>喜欢的歌</h1><p class="lede">${list.length ? `${list.length} 首。点曲目右边的心就能加进来。` : "还没有。在任何曲目右边点一下心，就会出现在这里。"}</p>
        ${list.length ? `<div class="btns"><button class="btn" data-play-list>${I.play}播放全部</button></div>${rows(list, { cover: true })}` : ""}`;
    },
    recent() {
      const list = L.recent().map(L.track).filter(Boolean);
      return `<h1>最近播放</h1><p class="lede">${list.length ? `最近 ${list.length} 首，新的在上面。` : "还没听过任何一首。"}</p>${list.length ? rows(list, { cover: true }) : ""}`;
    },
    places() {
      const titles = new Map(L.allTracks().map((t) => [t.title, t.key]));
      return `<h1>歌里的地方</h1><p class="lede">以南京为原点。歌名能直接点开播放。</p>
        <div class="places">${data.places.map((p) => `<section class="place"><h3>${esc(p.city)}</h3><p>${esc(p.text)}</p>
          ${p.items.map((it) => { const name = it.split(" ·")[0].replace(/[《》]/g, ""); const k = titles.get(name); const al = data.albums.find((a) => a.title === name);
            return k ? `<button data-play-key="${k}">♪ ${esc(it)}</button>` : al ? `<a href="#album/${al.id}" style="display:block;padding:4px 0;color:var(--red)">${esc(it)}</a>` : `<span>${esc(it)}</span>`; }).join("")}</section>`).join("")}</div>`;
    },
    timeline() {
      return `<h1>年表</h1><p class="lede">1978 年至今。当年发行的唱片排在右边。</p>
        <div class="years">${data.timeline.map((y) => { const as = data.albums.filter((a) => String(a.year) === String(y.year));
          return `<div class="year"><b>${esc(y.year)}</b><span>${esc(y.text)}</span><span class="covers">${as.map((a) => `<a href="#album/${a.id}" title="《${esc(a.title)}》"><img src="${a.cover}" alt="《${esc(a.title)}》"></a>`).join("")}</span></div>`; }).join("")}</div>`;
    },
    search(q = "") {
      q = decodeURIComponent(q);
      if (!q) return `<h1>搜索</h1><p class="lede">在左上角输入专辑名、歌名，或者记得的一句歌词。</p>
        <label class="find" style="max-width:520px;margin-top:20px"><span class="ico">${I.search}</span><input id="q2" type="search" placeholder="比如：天空没有方向" autofocus></label>`;
      const r = L.search(q);
      const none = !r.albums.length && !r.tracks.length && !r.lines.length;
      return `<h1>“${esc(q)}”</h1>
        ${none ? `<p class="lede">没有找到。换个说法，或者少打几个字试试。</p>` : ""}
        ${r.lines.length ? `<h2>歌词里有这句 · ${r.lines.length}</h2><p class="lede" style="margin-top:-6px">点一下，从这一句开始放。</p><div class="lines">${r.lines.map((h) => { const t = L.track(h.key); return `<button class="line-hit hit" data-line-key="${h.key}" data-line="${esc(h.line)}"><q>${hl(h.line, q)}</q><span>${esc(t.title)} ·《${esc(L.album(t.albumId).title)}》</span></button>`; }).join("")}</div>` : ""}
        ${r.tracks.length ? `<h2>歌曲 · ${r.tracks.length}</h2>${rows(r.tracks, { cover: true })}` : ""}
        ${r.albums.length ? `<h2>唱片 · ${r.albums.length}</h2><div class="sheet">${r.albums.map(frame).join("")}</div>` : ""}`;
    },
  };

  function route() {
    const [name, arg] = (location.hash.slice(1) || "home").split("/");
    const page = pages[name] ? name : "home";
    view.innerHTML = pages[page](arg);
    view.scrollTop = 0;
    $$("[data-nav]").forEach((a) => a.classList.toggle("on", a.dataset.nav === page || (page === "album" && a.dataset.nav === "albums")));
    if (page !== "search") $("#q").value = "";
    $("#likeCount").textContent = L.likedKeys().length || "";
    // 搜索页里的大输入框：开始打字就把焦点交给侧栏那个（侧栏不随页面重建，输入法不会被打断）
    const q2 = $("#q2"); if (q2) q2.addEventListener("input", (e) => { if (e.isComposing) return; const q = $("#q"); q.value = q2.value; q.focus(); go(q.value); });
    document.title = `${$("h1", view)?.textContent || "唱片柜"} · 李志 · 唱片柜（方案 A）`;
  }
  let searchTimer;
  function go(q) { clearTimeout(searchTimer); searchTimer = setTimeout(() => { location.hash = q.trim() ? `search/${encodeURIComponent(q.trim())}` : "search"; }, 160); }
  $("#q").addEventListener("input", (e) => { if (!e.isComposing) go(e.target.value); });
  addEventListener("hashchange", route);
  route();

  // ---------- 点击 ----------
  document.addEventListener("click", (e) => {
    const t = e.target.closest("button, [data-key], [data-act]");
    if (!t) { hideMenu(); return; }
    if (t.dataset.like) { e.stopPropagation(); L.toggleLike(t.dataset.like); return; }
    if (t.dataset.more) { e.stopPropagation(); showMenu(t, t.dataset.more); return; }
    if (t.closest(".menu")) return;
    hideMenu();
    if (t.dataset.act) return act(t.dataset.act);
    if (t.dataset.playAlbum) return L.playAlbum(t.dataset.playAlbum);
    if (t.dataset.shuffleAlbum) return L.shuffleAlbum(t.dataset.shuffleAlbum);
    if (t.dataset.playKey) return L.playTrack(t.dataset.playKey);
    if (t.dataset.lineKey) { L.playFromLine(t.dataset.lineKey, t.dataset.line); return toast("从这一句开始"); }
    if ("shuffleAll" in t.dataset) { if (!L.shuffle) L.toggleShuffle(); return L.playKeys(L.allTracks().map((x) => x.key), Math.floor(Math.random() * L.allTracks().length)); }
    if ("playList" in t.dataset) return L.playKeys(L.likedKeys());
    if (t.dataset.tab) return showTab(t.dataset.tab);
    if (t.dataset.qi != null) return L.jumpInQueue(+t.dataset.qi);
    if (t.dataset.qx != null) return L.removeFromQueue(+t.dataset.qx);
    if ("qclear" in t.dataset) return L.clearQueue();
    if (t.dataset.li != null) return L.seekLine(+t.dataset.li);
    if (t.dataset.key) {
      const list = t.closest("[data-list]").dataset.list.split(",");
      return L.playKeys(list, +t.dataset.i);
    }
  });
  document.addEventListener("keydown", (e) => {
    if (e.key === "Enter" && e.target.matches(".row")) e.target.click();
    if (e.key === "Escape") { hideMenu(); if (!$(".full").hidden) act("full"); }
  });

  function act(a) {
    if (a === "toggle") L.toggle();
    else if (a === "prev") L.prev();
    else if (a === "next") L.next();
    else if (a === "shuffle") { L.toggleShuffle(); toast(L.shuffle ? "随机播放已打开" : "随机播放已关闭"); }
    else if (a === "repeat") { L.cycleRepeat(); toast({ off: "不循环", all: "列表循环", one: "单曲循环" }[L.repeat]); }
    else if (a === "lyrics" || a === "queue") {
      const panel = $(".panel");
      const same = !panel.hidden && panel.dataset.tab === a;
      panel.hidden = same;
      if (!same) showTab(a);
      syncPanelBtns();
    } else if (a === "full") {
      const f = $(".full");
      if (!L.current()) return toast("先放一首歌");
      f.hidden = !f.hidden;
      if (!f.hidden) { renderLyrics(); centerLine(true); }
    }
  }
  function showTab(tab) {
    const panel = $(".panel");
    panel.dataset.tab = tab;
    $$(".tabs button").forEach((b) => b.classList.toggle("on", b.dataset.tab === tab));
    $(".lyr").hidden = tab !== "lyrics";
    $(".que").hidden = tab !== "queue";
    if (tab === "lyrics") centerLine(true);
    syncPanelBtns();
  }
  function syncPanelBtns() {
    const p = $(".panel");
    $('[data-act="lyrics"]').setAttribute("aria-pressed", !p.hidden && p.dataset.tab === "lyrics");
    $('[data-act="queue"]').setAttribute("aria-pressed", !p.hidden && p.dataset.tab === "queue");
  }

  // ---------- 更多菜单 ----------
  const menu = $(".menu");
  function showMenu(btn, key) {
    const t = L.track(key);
    menu.innerHTML = `<button data-m="next">下一首播放</button><button data-m="queue">加到队列末尾</button><button data-m="like">${L.liked(key) ? "取消喜欢" : "喜欢"}</button><button data-m="album">去《${esc(L.album(t.albumId).title)}》</button>`;
    menu.hidden = false;
    const r = btn.getBoundingClientRect();
    menu.style.left = Math.min(r.right - 180, innerWidth - 196) + "px";
    menu.style.top = Math.min(r.bottom + 4, innerHeight - menu.offsetHeight - 8) + "px";
    menu.onclick = (e) => {
      const m = e.target.closest("[data-m]")?.dataset.m; if (!m) return;
      if (m === "next") { L.playNext(key); toast(`下一首放《${t.title}》`); }
      if (m === "queue") { L.addToQueue(key); toast(`已加到队列：${t.title}`); }
      if (m === "like") L.toggleLike(key);
      if (m === "album") location.hash = `album/${t.albumId}`;
      hideMenu();
    };
  }
  function hideMenu() { menu.hidden = true; }

  let toastTimer;
  function toast(msg) { const el = $(".toast"); el.textContent = msg; el.classList.add("show"); clearTimeout(toastTimer); toastTimer = setTimeout(() => el.classList.remove("show"), 1800); }

  // ---------- 播放状态 → 界面 ----------
  L.on("track", async (t) => {
    const a = L.album(t.albumId);
    $(".lcd-cover img").src = a.cover;
    $(".lcd-title").textContent = t.title;
    $(".lcd-sub").textContent = `李志 —《${a.title}》`;
    $(".full-cover").src = a.coverLarge;
    $(".full-title").textContent = t.title;
    $(".full-sub").textContent = `李志 —《${a.title}》· ${a.year}`;
    $$(".row").forEach((r) => r.classList.toggle("now", r.dataset.key === t.key));
    $$(".frame").forEach((f) => f.classList.toggle("now", f.getAttribute("href") === `#album/${a.id}`));
    const c = await L.color(a.id);
    $(".full").style.setProperty("--full", L.rgb(L.shade(c, 0.22)));
  });
  L.on("state", (on) => {
    $$('[data-act="toggle"]').forEach((b) => { b.innerHTML = on ? I.pause : I.play; b.setAttribute("aria-label", on ? "暂停" : "播放"); });
  });
  L.on("modes", syncModes);
  function syncModes() {
    $$('[data-act="shuffle"]').forEach((b) => b.classList.toggle("on", L.shuffle));
    $$('[data-act="repeat"]').forEach((b) => { b.classList.toggle("on", L.repeat !== "off"); b.innerHTML = L.repeat === "one" ? I.repeatOne : I.repeat; });
  }
  syncModes();
  let dragging = false;
  $$(".seek").forEach((s) => {
    s.addEventListener("input", () => { dragging = true; s.style.setProperty("--p", s.value / 10 + "%"); });
    s.addEventListener("change", () => { dragging = false; L.seek((s.value / 1000) * L.length); });
  });
  L.on("time", ({ t, d }) => {
    d = d || L.length;
    if (!dragging) $$(".seek").forEach((s) => { s.value = d ? (t / d) * 1000 : 0; s.style.setProperty("--p", (d ? (t / d) * 100 : 0) + "%"); });
    $$(".t0").forEach((x) => (x.textContent = L.fmtTime(t)));
    $$(".t1").forEach((x) => (x.textContent = d ? "-" + L.fmtTime(d - t) : "–:––"));
    const first = L.lyrics[0];
    $$(".intro").forEach((x) => { x.hidden = L.line >= 0; if (first && L.line < 0) x.textContent = `前奏 · ${L.fmtTime(first.t - t)} 后开唱`; });
  });
  const vol = $(".vol input");
  vol.value = L.volume * 100; vol.style.setProperty("--p", vol.value + "%");
  vol.addEventListener("input", () => { L.setVolume(vol.value / 100); vol.style.setProperty("--p", vol.value + "%"); });
  L.on("error", toast);
  L.on("likes", () => { $("#likeCount").textContent = L.likedKeys().length || ""; if (/^#liked/.test(location.hash)) route(); else $$("[data-like]").forEach((b) => { const on = L.liked(b.dataset.like); b.classList.toggle("liked", on); b.innerHTML = I.heart(on); b.setAttribute("aria-pressed", on); }); });
  L.on("index", () => { if (!/^#(search|places|timeline)/.test(location.hash)) route(); });

  // 歌词
  function lyricItems(ls) {
    if (ls === null) return `<li class="empty">歌词加载中……</li>`;
    if (!ls.length) return `<li class="empty">这首没有歌词。</li>`;
    // 第一句前有较长前奏时，最上面一行倒数“几分几秒后开唱”
    const intro = ls[0].t > 8 ? `<li class="intro"></li>` : "";
    return intro + ls.map((l, i) => `<li data-li="${i}" class="${l.text ? "" : "gap"}">${l.text ? esc(l.text) : "· · ·"}</li>`).join("");
  }
  let lastLyrics = null;
  function renderLyrics() { $(".lyr").innerHTML = lyricItems(lastLyrics); $(".full-lyr").innerHTML = lyricItems(lastLyrics); markLine(); }
  L.on("lyrics", (ls) => { lastLyrics = ls; renderLyrics(); });
  function markLine() {
    const i = L.line;
    for (const list of [$(".lyr"), $(".full-lyr")]) {
      list.querySelectorAll("[data-li]").forEach((li, j) => { li.classList.toggle("on", j === i); li.classList.toggle("past", j < i); });
    }
  }
  function centerLine(instant) {
    for (const list of [$(".lyr"), $(".full-lyr")]) {
      const el = list.querySelectorAll("[data-li]")[L.line] || list.querySelector(".intro"); if (!el || !list.offsetParent) continue;
      list.scrollTo({ top: el.offsetTop - list.clientHeight * 0.38, behavior: instant ? "auto" : "smooth" });
    }
  }
  L.on("line", () => { markLine(); centerLine(); });
  document.addEventListener("click", (e) => { const li = e.target.closest(".lyr li[data-li], .full-lyr li[data-li]"); if (li) L.seekLine(+li.dataset.li); });

  // 队列
  L.on("queue", renderQueue);
  L.on("track", renderQueue);
  function renderQueue() {
    const cur = L.current(), up = L.upNext();
    $(".que").innerHTML = `${cur ? `<h3>正在播放</h3><div class="rows" data-list="${cur.key}">${row(cur, 0, { cover: true })}</div>` : ""}
      <h3 style="margin-top:20px;display:flex;justify-content:space-between">接下来 · ${up.length} 首${up.length ? `<button data-qclear style="font-weight:400;color:var(--red)">清空</button>` : ""}</h3>
      ${up.length ? up.map((t, i) => `<div class="row" style="grid-template-columns:40px 1fr 32px"><img class="cv" src="${L.album(t.albumId).cover}" alt=""><button data-qi="${i}" style="text-align:left;min-width:0"><span class="tt" style="display:block">${esc(t.title)}</span><span class="fl" style="display:block">《${esc(L.album(t.albumId).title)}》</span></button><button class="ib" data-qx="${i}" aria-label="从队列移除">${I.close}</button></div>`).join("")
        : `<p class="empty">队列空了。曲目右边的“更多”里可以加歌。</p>`}`;
  }
  L.sync();
})();
