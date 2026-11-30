// lz.wulill.bond · 唱片柜：路由、各页面、播放条、歌词与队列面板、全屏正在播放、底层氛围色。
(async function () {
  const L = window.Lizhi, I = window.Icon, esc = L.esc;
  const $ = (s, r = document) => r.querySelector(s);
  const $$ = (s, r = document) => [...r.querySelectorAll(s)];
  const view = $("#view");
  const body = document.body;
  const TYPES = ["录音室专辑", "现场专辑", "精选集", "电影配乐单曲"];
  const EQ = `<span class="eq" aria-label="正在播放"><i></i><i></i><i></i></span>`;

  // ---------- 图标 ----------
  $$("[data-icon]").forEach((e) => (e.innerHTML = e.dataset.icon === "heart" ? I.heart(true) : I[e.dataset.icon]));
  const ACT_ICON = { shuffle: I.shuffle, prev: I.prev, next: I.next, toggle: I.play, repeat: I.repeat, lyrics: I.lyrics, queue: I.queue, mute: I.volume, like: I.heart(false), mode: I.lyrics, fullqueue: I.queue };
  $$("[data-act]").forEach((b) => { if (ACT_ICON[b.dataset.act]) b.innerHTML = ACT_ICON[b.dataset.act]; });

  // ---------- 侧栏收起成顶栏 ----------
  // 顺序：里面的内容淡出 → 外框变形（位置、尺寸、圆角，0.56 秒）→ 快到终点时内容按新布局淡入
  const side = $(".side"), tog = $(".side-toggle");
  const reduced = matchMedia("(prefers-reduced-motion: reduce)");
  function setCollapsed(on, animate) {
    const apply = () => {
      body.classList.toggle("collapsed", on);
      tog.innerHTML = I.sidebar;
      tog.setAttribute("aria-expanded", !on);
      tog.setAttribute("aria-label", on ? "展开侧栏" : "收起侧栏");
      tog.title = on ? "展开侧栏（\\）" : "收起侧栏（\\）";
      try { localStorage.setItem("lz.collapsed", on ? "1" : ""); } catch {}
    };
    if (!animate || reduced.matches) return apply();
    side.classList.add("morph");
    setTimeout(apply, 170);
    setTimeout(() => side.classList.remove("morph"), 170 + 380);
  }
  setCollapsed(localStorage.getItem("lz.collapsed") === "1", false);
  tog.addEventListener("click", () => setCollapsed(!body.classList.contains("collapsed"), true));

  // 加载中：先画出封面墙的占位
  view.innerHTML = `<h1>李志，二十一张唱片</h1><p class="lede">正在打开唱片柜……</p><div class="sheet" style="margin-top:40px">${'<div><div class="ph" style="aspect-ratio:1"></div><div class="ph" style="height:14px;margin-top:10px;width:70%"></div></div>'.repeat(12)}</div>`;
  let data;
  try { data = await L.load(); }
  catch (e) { view.innerHTML = `<h1>唱片柜暂时打不开</h1><p class="lede">曲目清单没有取到，刷新一下试试；也可以先去 <a href="https://lizhi.wulill.bond/" style="color:var(--accent)">经典版</a>。</p>`; return; }

  // ---------- 小部件 ----------
  const nowAlbum = () => L.current()?.albumId;
  const frame = (a) => `<div class="frame${nowAlbum() === a.id ? " now" : ""}" data-album="${a.id}">
      <a class="art" href="#album/${a.id}"><img src="${a.cover}" alt="《${esc(a.title)}》封面" loading="lazy"></a>
      ${a.tracks.length ? `<button class="pp glass" data-play-album="${a.id}" aria-label="播放《${esc(a.title)}》">${I.play}</button>` : ""}
      <a href="#album/${a.id}"><b>${esc(a.title)}</b></a><span class="sub">${a.year} · ${esc(a.type.replace("专辑", ""))}</span></div>`;
  function row(t, i, opts = {}) {
    const a = L.album(t.albumId);
    const now = L.current()?.key === t.key;
    const d = L.duration(t.key), lk = L.liked(t.key);
    return `<div class="row${now ? " now" : ""}" data-key="${t.key}" data-i="${i}" role="button" tabindex="0" aria-label="播放 ${esc(t.title)}">
      ${opts.cover ? `<img class="cv" src="${a.cover}" alt="">` : `<span class="n">${now ? EQ : `<span class="num">${opts.num ?? i + 1}</span>`}<span class="pl">${I.play}</span></span>`}
      <span><span class="tt">${esc(t.title)}</span><span class="fl">${esc(opts.sub ?? (opts.cover ? `《${a.title}》${L.firstLine(t.key) ? " · " + L.firstLine(t.key) : ""}` : L.firstLine(t.key)))}</span></span>
      <button class="ib${lk ? " liked" : ""}" data-like="${t.key}" aria-label="${lk ? "取消喜欢" : "喜欢"}" aria-pressed="${lk}">${I.heart(lk)}</button>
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
      const day = Math.floor((Date.now() + 8 * 3600e3) / 864e5);   // 按北京时间换日
      const pick = all[(day * 7919) % all.length];
      const pa = L.album(pick.albumId);
      return `
        <h1 class="sr">李志 · 唱片柜</h1>
        <section class="today glass" style="margin-top:0" aria-labelledby="todayH" data-tint="${pa.id}">
          <span class="today-tint"></span>
          <a class="art" href="#album/${pa.id}"><img src="${pa.coverLarge}" alt="《${esc(pa.title)}》封面"></a>
          <div>
            <h2 id="todayH">今天这首 · ${esc(pick.title)}</h2>
            <q>${esc(L.firstLine(pick.key) || pick.title)}</q>
            <p>《${esc(pa.title)}》，${pa.year}。每天换一首。</p>
            <div class="btns"><button class="btn" data-play-key="${pick.key}">${I.play}播放这首</button><button class="btn alt" data-next-key="${pick.key}">${I.queue}下一首放</button></div>
          </div>
        </section>
        ${recent.length ? `<h2>最近听过 <a href="#recent">全部</a></h2><div class="sheet">${recent.map(frame).join("")}</div>` : ""}
        ${TYPES.map((ty) => { const as = data.albums.filter((a) => a.type === ty); return as.length ? `<h2>${ty} · ${as.length} 张</h2><div class="sheet">${as.map(frame).join("")}</div>` : ""; }).join("")}`;
    },
    albums() {
      return `<h1>全部唱片</h1><p class="lede">按发行年份排列，${data.albums.length} 张。</p>
        <div class="sheet" style="margin-top:28px">${[...data.albums].sort((a, b) => a.year - b.year).map(frame).join("")}</div>`;
    },
    album(id) {
      const a = L.album(id);
      if (!a) return `<h1>没有这张唱片</h1><p class="lede"><a href="#albums" style="color:var(--accent)">回到全部唱片</a></p>`;
      const sameYear = data.albums.filter((x) => x.year === a.year && x.id !== a.id);
      const more = sameYear.length ? sameYear : data.albums.filter((x) => x.type === a.type && x.id !== a.id).slice(0, 6);
      return `
        <header class="album-head glass" data-tint="${a.id}">
          <span class="today-tint"></span>
          <span class="art"><img src="${a.coverLarge}" alt="《${esc(a.title)}》封面"></span>
          <div>
            <p class="type">${esc(a.type)}</p>
            <h1>${esc(a.title)}</h1>
            <p class="en">${esc(a.en)}</p>
            <p class="meta">李志 · ${a.year} · ${a.tracks.length} 首${a.note ? ` · ${esc(a.note)}` : ""}</p>
            ${a.tracks.length ? `<div class="btns"><button class="btn" data-play-album="${a.id}">${I.play}播放</button><button class="btn alt" data-shuffle-album="${a.id}">${I.shuffle}随机播放</button></div>` : ""}
          </div>
        </header>
        ${a.tracks.length ? rows(a.tracks) : `<p class="lede">这张还没有音源。</p>`}
        <h2>${sameYear.length ? `同在 ${a.year} 年` : `其他${esc(a.type)}`}</h2><div class="sheet">${more.map(frame).join("")}</div>`;
    },
    liked() {
      const list = L.likedKeys().map(L.track).filter(Boolean);
      return `<h1>喜欢的歌</h1><p class="lede">${list.length ? `${list.length} 首。` : "还没有。点曲目右边的心，或者全屏播放时点封面旁边的心。"}</p>
        ${list.length ? `<div class="btns"><button class="btn" data-play-liked>${I.play}播放全部</button><button class="btn alt" data-shuffle-liked>${I.shuffle}随机播放</button></div>${rows(list, { cover: true })}` : ""}`;
    },
    recent() {
      const list = L.recent().map(L.track).filter(Boolean);
      return `<h1>最近播放</h1><p class="lede">${list.length ? `最近 ${list.length} 首，新的在上面。` : "还没听过任何一首。"}</p>${list.length ? rows(list, { cover: true }) : ""}`;
    },
    places() {
      const titles = new Map(L.allTracks().map((t) => [t.title, t.key]));
      return `<h1>歌里的地方</h1><p class="lede">以南京为原点。歌名可以直接点开播放。</p>
        <div class="places">${data.places.map((p) => `<section class="place glass"><h3>${esc(p.city)}</h3><p>${esc(p.text)}</p>
          ${p.items.map((it) => { const name = it.split(" ·")[0].replace(/[《》]/g, ""); const k = titles.get(name); const al = data.albums.find((a) => a.title === name);
            return k ? `<button class="it" data-play-key="${k}">${I.play}${esc(it)}</button>` : al ? `<a class="it" href="#album/${al.id}">${esc(it)}</a>` : `<span class="it">${esc(it)}</span>`; }).join("")}</section>`).join("")}</div>`;
    },
    timeline() {
      return `<h1>年表</h1><p class="lede">1978 年至今，当年发行的唱片排在右边。</p>
        <div class="years glass">${data.timeline.map((y) => { const as = data.albums.filter((a) => String(a.year) === String(y.year));
          return `<div class="year"><b>${esc(y.year)}</b><span>${esc(y.text)}</span><span class="covers">${as.map((a) => `<a href="#album/${a.id}" title="《${esc(a.title)}》"><img src="${a.cover}" alt="《${esc(a.title)}》"></a>`).join("")}</span></div>`; }).join("")}</div>`;
    },
    search(q = "") {
      q = decodeURIComponent(q);
      if (!q) return `<h1>搜索</h1><p class="lede">输入专辑名、歌名，或者记得的一句歌词。点歌词结果，就从那一句开始放。</p>
        <label class="find" style="max-width:520px;margin-top:20px;height:44px;font-size:17px"><span class="ico">${I.search}</span><input id="q2" type="search" placeholder="比如：天空没有方向" enterkeyhint="search"></label>`;
      const r = L.search(q);
      const none = !r.albums.length && !r.tracks.length && !r.lines.length;
      return `<h1>“${esc(q)}”</h1>
        ${none ? `<p class="lede">没有找到。换个说法，或者少打几个字试试。</p>` : ""}
        ${r.lines.length ? `<h2>歌词里有这句 · ${r.lines.length}</h2><div class="lines">${r.lines.map((h) => { const t = L.track(h.key); return `<button class="line-hit glass hit" data-line-key="${h.key}" data-line="${esc(h.line)}"><q>${hl(h.line, q)}</q><span>${esc(t.title)} ·《${esc(L.album(t.albumId).title)}》</span></button>`; }).join("")}</div>` : ""}
        ${r.tracks.length ? `<h2>歌曲 · ${r.tracks.length}</h2>${rows(r.tracks, { cover: true })}` : ""}
        ${r.albums.length ? `<h2>唱片 · ${r.albums.length}</h2><div class="sheet">${r.albums.map(frame).join("")}</div>` : ""}`;
    },
  };

  let page = "home";
  function route() {
    const [name, arg] = (location.hash.slice(1) || "home").split("/");
    page = pages[name] ? name : "home";
    view.innerHTML = pages[page](arg);
    scrollTo(0, 0);
    $$("[data-nav]").forEach((a) => a.classList.toggle("on", a.dataset.nav === page || (page === "album" && a.dataset.nav === "albums")));
    if (page !== "search") $("#q").value = "";
    $("#likeCount").textContent = L.likedKeys().length || "";
    const q2 = $("#q2");
    if (q2) {
      if (matchMedia("(min-width: 761px)").matches) q2.focus();
      // 桌面上开始打字就把焦点交给侧栏的搜索框（它不随页面重建，输入法不会被打断）；手机上没有侧栏，结果页自带输入框
      q2.addEventListener("input", (e) => { if (e.isComposing) return; if (matchMedia("(min-width: 761px)").matches) { const q = $("#q"); q.value = q2.value; q.focus(); } go(q2.value); });
    }
    tint();
    document.title = page === "home" ? "李志 · 唱片柜" : `${$("h1", view)?.textContent || ""} · 李志 · 唱片柜`;
  }
  // 专辑头和“今天这首”铺一层封面色
  function tint() {
    $$("[data-tint]", view).forEach(async (el) => { const c = await L.color(el.dataset.tint); el.querySelector(".today-tint").style.setProperty("--tint", L.rgb(c)); });
  }
  let searchTimer;
  function go(q) { clearTimeout(searchTimer); searchTimer = setTimeout(() => { const v = q.trim(); const h = v ? `#search/${encodeURIComponent(v)}` : "#search"; if (location.hash !== h) location.hash = h; }, 180); }
  $("#q").addEventListener("input", (e) => { if (!e.isComposing) go(e.target.value); });
  $("#q").addEventListener("keydown", (e) => { if (e.key === "Escape") { e.target.value = ""; e.target.blur(); } });
  addEventListener("hashchange", route);
  route();

  // ---------- 点击 ----------
  document.addEventListener("click", (e) => {
    const li = e.target.closest(".lyr li[data-li], .full-lyr li[data-li]");
    if (li) { L.seekLine(+li.dataset.li); freeScroll(li.parentElement, false); return; }
    const t = e.target.closest("button, [data-key]");
    if (!t) { hideMenu(); return; }
    if (t.closest(".menu")) return;
    if (t.dataset.like) { e.stopPropagation(); L.toggleLike(t.dataset.like); return; }
    if (t.dataset.more) { e.stopPropagation(); showMenu(t, t.dataset.more); return; }
    hideMenu();
    if (t.dataset.act) return act(t.dataset.act);
    if (t.dataset.playAlbum) return L.playAlbum(t.dataset.playAlbum);
    if (t.dataset.shuffleAlbum) return L.shuffleAlbum(t.dataset.shuffleAlbum);
    if (t.dataset.playKey) return L.playTrack(t.dataset.playKey);
    if (t.dataset.nextKey) { L.playNext(t.dataset.nextKey); return toast(`下一首放《${L.track(t.dataset.nextKey).title}》`); }
    if (t.dataset.lineKey) { L.playFromLine(t.dataset.lineKey, t.dataset.line); return toast("从这一句开始"); }
    if ("playLiked" in t.dataset) return L.playKeys(L.likedKeys());
    if ("shuffleLiked" in t.dataset) { if (!L.shuffle) L.toggleShuffle(); const k = L.likedKeys(); return L.playKeys(k, Math.floor(Math.random() * k.length)); }
    if (t.dataset.tab) return showTab(t.dataset.tab);
    if (t.dataset.qi != null) return L.jumpInQueue(+t.dataset.qi);
    if (t.dataset.qx != null) return L.removeFromQueue(+t.dataset.qx);
    if ("qclear" in t.dataset) return L.clearQueue();
    if (t.dataset.key) { const list = t.closest("[data-list]").dataset.list.split(","); return L.playKeys(list, +t.dataset.i); }
  });
  document.addEventListener("keydown", (e) => {
    if (e.key === "Enter" && e.target.matches(".row")) e.target.click();
    if (e.key === "Escape") { hideMenu(); if (!$(".full").hidden) act("full"); }
    if (e.key === "\\" && !e.target.closest("input, textarea") && matchMedia("(min-width: 761px)").matches) tog.click();
    if (e.key === "/" && !e.target.closest("input, textarea")) { e.preventDefault(); const q = matchMedia("(min-width: 761px)").matches ? $("#q") : null; q ? q.focus() : (location.hash = "search"); }
  });

  function act(a) {
    if (a === "toggle") L.toggle();
    else if (a === "prev") L.prev();
    else if (a === "next") L.next();
    else if (a === "shuffle") { L.toggleShuffle(); toast(L.shuffle ? "随机播放已打开" : "随机播放已关闭"); }
    else if (a === "repeat") { L.cycleRepeat(); toast({ off: "不循环", all: "列表循环", one: "单曲循环" }[L.repeat]); }
    else if (a === "mute") { if (L.volume > 0) { lastVol = L.volume; L.setVolume(0); } else L.setVolume(lastVol || 0.8); }
    else if (a === "like") { const c = L.current(); if (c) { L.toggleLike(c.key); toast(L.liked(c.key) ? "已加到喜欢的歌" : "已从喜欢的歌移除"); } }
    else if (a === "lyrics" || a === "queue") {
      const panel = $(".panel");
      const same = !panel.hidden && panel.dataset.tab === a;
      panel.hidden = same;
      body.classList.toggle("panel-open", !same);
      if (!same) showTab(a);
      syncPanelBtns();
    } else if (a === "full") {
      const f = $(".full");
      if (!L.current()) return toast("先放一首歌");
      f.hidden = !f.hidden;
      document.documentElement.style.overflow = f.hidden ? "" : "hidden";
      // 桌面默认连歌词一起看；手机默认封面模式
      if (!f.hidden) { setMode(matchMedia("(min-width: 761px)").matches && L.lyrics?.length ? "lyrics" : "art"); $(".grab").focus(); }
    } else if (a === "mode") {
      setMode($(".full").dataset.mode === "lyrics" ? "art" : "lyrics");
    } else if (a === "fullqueue") {
      act("full");
      const panel = $(".panel");
      if (panel.hidden || panel.dataset.tab !== "queue") act("queue");
    }
  }
  function setMode(m) {
    const f = $(".full");
    f.dataset.mode = m;
    const b = $('[data-act="mode"]');
    b.setAttribute("aria-pressed", m === "lyrics");
    b.setAttribute("aria-label", m === "lyrics" ? "收起歌词" : "歌词");
    if (m === "lyrics") { markLine(); requestAnimationFrame(() => centerLine(true)); }
  }
  function fullNext() { const n = L.upNext()[0]; $(".full-next").textContent = n ? `接下来：${n.title}` : "放完这首就停"; }
  let lastVol = 0.8;
  function showTab(tab) {
    const panel = $(".panel");
    panel.dataset.tab = tab;
    $$(".seg button").forEach((b) => { b.classList.toggle("on", b.dataset.tab === tab); b.setAttribute("aria-selected", b.dataset.tab === tab); });
    $(".lyr").hidden = tab !== "lyrics";
    $(".que").hidden = tab !== "queue";
    if (tab === "lyrics") centerLine(true);
    syncPanelBtns();
  }
  function syncPanelBtns() {
    const p = $(".panel");
    $('.tools [data-act="lyrics"]').setAttribute("aria-pressed", !p.hidden && p.dataset.tab === "lyrics");
    $('.tools [data-act="queue"]').setAttribute("aria-pressed", !p.hidden && p.dataset.tab === "queue");
  }

  // ---------- 更多菜单 ----------
  const menu = $(".menu");
  function showMenu(btn, key) {
    const t = L.track(key);
    menu.innerHTML = `<button data-m="next">下一首播放</button><button data-m="queue">加到队列末尾</button><button data-m="like">${L.liked(key) ? "取消喜欢" : "喜欢"}</button><button data-m="album">去《${esc(L.album(t.albumId).title)}》</button>`;
    menu.hidden = false;
    const r = btn.getBoundingClientRect();
    menu.style.left = Math.max(8, Math.min(r.right - 196, innerWidth - 204)) + "px";
    menu.style.top = (r.bottom + menu.offsetHeight + 8 > innerHeight ? r.top - menu.offsetHeight - 4 : r.bottom + 4) + "px";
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
  addEventListener("scroll", hideMenu, { passive: true });

  let toastTimer;
  function toast(msg) { const el = $(".toast"); el.textContent = msg; el.classList.add("show"); clearTimeout(toastTimer); toastTimer = setTimeout(() => el.classList.remove("show"), 1800); }

  // ---------- 底层氛围色：两张图交替淡入，换歌时不闪 ----------
  const amb = $$(".ambient img");
  let ambI = 0;
  function ambient(src) {
    const next = amb[ambI ^ 1];
    if (amb[ambI].getAttribute("src") === src) return;
    next.onload = () => { next.classList.add("on"); amb[ambI].classList.remove("on"); ambI ^= 1; };
    next.src = src;
  }
  ambient((L.current() ? L.album(nowAlbum()) : L.album("2014-1701") || data.albums[0]).cover);

  // ---------- 播放状态 → 界面 ----------
  L.on("track", (t) => {
    const a = L.album(t.albumId);
    $(".np-cover img").src = a.cover;
    $(".np-title").textContent = t.title;
    $(".np-sub").textContent = `李志 —《${a.title}》`;
    $(".full-cover").src = a.coverLarge;
    $(".full-cover").alt = `《${a.title}》封面`;
    $(".full-bg img").src = a.cover;
    $(".full-thumb").src = a.cover;
    $(".full-title").textContent = t.title;
    $(".full-sub").textContent = `李志 —《${a.title}》· ${a.year}`;
    ambient(a.cover);
    syncLike();
    $$(".row").forEach((r) => {
      const now = r.dataset.key === t.key;
      r.classList.toggle("now", now);
      const n = r.querySelector(".n");
      if (n) n.innerHTML = (now ? EQ : `<span class="num">${+r.dataset.i + 1}</span>`) + `<span class="pl">${I.play}</span>`;
    });
    $$(".frame").forEach((f) => f.classList.toggle("now", f.dataset.album === a.id));
  });
  function syncLike() { const c = L.current(), on = !!c && L.liked(c.key), b = $(".full-like"); b.innerHTML = I.heart(on); b.classList.toggle("on", on); b.setAttribute("aria-pressed", on); }
  L.on("state", (on) => {
    body.classList.toggle("playing", on);
    $$('[data-act="toggle"]').forEach((b) => { b.innerHTML = on ? I.pause : I.play; b.setAttribute("aria-label", on ? "暂停" : "播放"); });
    if (on) smooth();
  });
  L.on("buffering", (on) => body.classList.toggle("buffering", on));
  L.on("modes", () => {
    $$('[data-act="shuffle"]').forEach((b) => b.classList.toggle("on", L.shuffle));
    $$('[data-act="repeat"]').forEach((b) => { b.classList.toggle("on", L.repeat !== "off"); b.innerHTML = L.repeat === "one" ? I.repeatOne : I.repeat; });
  });

  // 进度：播放时用 requestAnimationFrame 平滑推进，不等 timeupdate（约 4 次/秒）
  let dragging = false;
  $$(".seek").forEach((s) => {
    s.addEventListener("input", () => { dragging = true; s.style.setProperty("--p", s.value / 10 + "%"); $$(".t0").forEach((x) => (x.textContent = L.fmtTime((s.value / 1000) * L.length))); });
    s.addEventListener("change", () => { dragging = false; L.seek((s.value / 1000) * L.length); });
  });
  function paintTime(t, d) {
    d = d || L.length;
    if (!dragging) $$(".seek").forEach((s) => { const p = d ? (t / d) * 100 : 0; s.value = p * 10; s.style.setProperty("--p", p + "%"); });
    const t0 = L.fmtTime(t), t1 = d ? "-" + L.fmtTime(Math.max(0, d - t)) : "–:––";
    $$(".t0").forEach((x) => { if (x.textContent !== t0 && !dragging) x.textContent = t0; });
    $$(".t1").forEach((x) => { if (x.textContent !== t1) x.textContent = t1; });
    const first = L.lyrics && L.lyrics[0];
    $$(".intro").forEach((x) => { x.hidden = L.line >= 0; if (first && L.line < 0) x.textContent = `前奏 · ${L.fmtTime(first.t - t)} 后开唱`; });
  }
  let raf = 0;
  function smooth() {
    cancelAnimationFrame(raf);
    const step = () => { if (!L.playing) return; paintTime(L.time, L.length); raf = requestAnimationFrame(step); };
    raf = requestAnimationFrame(step);
  }
  L.on("time", ({ t, d }) => { if (!L.playing) paintTime(t, d); });

  const vol = $(".vol");
  function paintVol(v) { vol.value = Math.round(v * 100); vol.style.setProperty("--p", vol.value + "%"); const m = $('[data-act="mute"]'); m.innerHTML = v > 0 ? I.volume : I.mute; m.setAttribute("aria-label", v > 0 ? "静音" : "取消静音"); }
  paintVol(L.volume);
  vol.addEventListener("input", () => L.setVolume(vol.value / 100));
  L.on("volume", paintVol);
  L.on("error", toast);
  L.on("likes", () => {
    syncLike();
    $("#likeCount").textContent = L.likedKeys().length || "";
    if (page === "liked") return route();
    $$("[data-like]").forEach((b) => { const on = L.liked(b.dataset.like); b.classList.toggle("liked", on); b.innerHTML = I.heart(on); b.setAttribute("aria-pressed", on); b.setAttribute("aria-label", on ? "取消喜欢" : "喜欢"); });
  });
  // 搜索索引到了：列表补上第一句歌词（搜索页、正在输入时不重画）
  L.on("index", () => { if (!["search", "places", "timeline"].includes(page)) { const y = scrollY; route(); scrollTo(0, y); } });

  // ---------- 歌词 ----------
  function lyricItems(ls) {
    if (ls === null) return `<li class="empty">歌词加载中……</li>`;
    if (!ls || !ls.length) return `<li class="empty">这首没有歌词。</li>`;
    const intro = ls[0].t > 8 ? `<li class="intro"></li>` : "";
    return intro + ls.map((l, i) => `<li data-li="${i}" class="${l.text ? "" : "gap"}">${l.text ? esc(l.text) : "· · ·"}</li>`).join("");
  }
  let lastLyrics = null;
  L.on("lyrics", (ls) => { lastLyrics = ls; $(".lyr").innerHTML = lyricItems(ls); $(".full-lyr").innerHTML = lyricItems(ls); markLine(); centerLine(true); });
  // 正在唱的一句清楚；离它两句以上的模糊一点，三句以上更模糊
  function markLine() {
    const i = L.line;
    for (const list of [$(".lyr"), $(".full-lyr")]) {
      list.querySelectorAll("[data-li]").forEach((li, j) => {
        const d = Math.abs(j - Math.max(i, 0));
        li.classList.toggle("on", j === i);
        li.classList.toggle("d2", i >= 0 && d === 2);
        li.classList.toggle("d3", i >= 0 && d >= 3);
      });
    }
  }
  // 自己滚动歌词后，3 秒内不自动跟随，也不模糊（Apple Music 的做法）
  const free = new WeakMap();
  function freeScroll(list, on) {
    clearTimeout(free.get(list));
    list.classList.toggle("free", on);
    if (on) free.set(list, setTimeout(() => { list.classList.remove("free"); centerLine(); }, 3000));
  }
  for (const list of [$(".lyr"), $(".full-lyr")]) {
    ["wheel", "touchmove"].forEach((ev) => list.addEventListener(ev, () => freeScroll(list, true), { passive: true }));
  }
  function centerLine(instant) {
    for (const list of [$(".lyr"), $(".full-lyr")]) {
      if (list.classList.contains("free") || !list.offsetParent) continue;
      const el = list.querySelectorAll("[data-li]")[L.line] || list.querySelector(".intro"); if (!el) continue;
      list.scrollTo({ top: el.offsetTop - list.clientHeight * 0.36, behavior: instant ? "auto" : "smooth" });
    }
  }
  L.on("line", () => { markLine(); centerLine(); });

  // ---------- 队列 ----------
  L.on("queue", renderQueue);
  L.on("track", renderQueue);
  function renderQueue() {
    fullNext();
    const cur = L.current(), up = L.upNext();
    $(".que").innerHTML = `${cur ? `<h3>正在播放</h3><div class="rows" data-list="${cur.key}" style="margin:0">${row(cur, 0, { cover: true })}</div>` : ""}
      <h3 style="margin-top:18px">接下来 · ${up.length} 首${up.length ? `<button data-qclear>清空</button>` : ""}</h3>
      ${up.length ? up.map((t, i) => `<div class="row" style="cursor:default"><img class="cv" src="${L.album(t.albumId).cover}" alt=""><button data-qi="${i}" style="text-align:left;min-width:0"><span class="tt">${esc(t.title)}</span><span class="fl">《${esc(L.album(t.albumId).title)}》</span></button><button class="ib" data-qx="${i}" aria-label="从队列移除">${I.close}</button></div>`).join("")
        : `<p class="empty">队列空了。曲目右边的“更多”里可以加歌。</p>`}`;
  }
  L.sync();
})();
