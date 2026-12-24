// lizhi.wulill.cyou · 唱片柜：路由、各页面、播放条、歌词与队列面板、全屏正在播放、底层氛围色。
// 启动顺序：先用静态的唱片数据（data.js）把页面画出来，再拉曲目清单；清单到了刷新当前页，没到也能浏览。
(function () {
  const L = window.Lizhi, I = window.Icon, esc = L.esc;
  const $ = (s, r = document) => r.querySelector(s);
  const $$ = (s, r = document) => [...r.querySelectorAll(s)];
  const view = $("#view");
  const body = document.body;
  const full = $(".full"), panel = $(".panel");
  const TYPES = ["录音室专辑", "现场专辑", "精选集", "电影配乐单曲"];
  const TYPE_RANK = { 录音室专辑: 0, 精选集: 1, 现场专辑: 2, 电影配乐单曲: 3 };
  const EQ = `<span class="eq" aria-hidden="true"><i></i><i></i><i></i></span>`;
  const wideMQ = matchMedia("(min-width: 761px)");
  const drawerMQ = matchMedia("(max-width: 1180px)");   // 这个宽度以下歌词 / 队列是盖在内容上的抽屉
  const reduced = matchMedia("(prefers-reduced-motion: reduce)");
  const data = { albums: L.albums, places: PLACES, timeline: TIMELINE };

  // ---------- 图标 ----------
  $$("[data-icon]").forEach((e) => (e.innerHTML = e.dataset.icon === "heart" ? I.heart(true) : I[e.dataset.icon]));
  const ACT_ICON = { shuffle: I.shuffle, prev: I.prev, next: I.next, toggle: I.play, repeat: I.repeat, lyrics: I.lyrics, queue: I.queue, mute: I.volume, like: I.heart(false), mode: I.lyrics, fullqueue: I.queue };
  $$("button[data-act]").forEach((b) => { if (ACT_ICON[b.dataset.act]) b.innerHTML = ACT_ICON[b.dataset.act]; });   // 只填按钮：遮罩也带 data-act

  // ---------- 神奇移动（FLIP） ----------
  // 侧栏收起、展开时内容区的边距一次到位（只重排一次），再让看得见的块从旧位置平移、缩放回新位置；
  // 不再让边距逐帧过渡，那样唱片墙每一帧都重排，卡片看着在抖。动画中途再触发时从当前画面位置接着走
  // 玻璃卡片（.today、.album-head）整块移动，不单独动里面的东西：玻璃里的子元素各自做变换时，Safari 会把玻璃背景画成黑的
  const MOVE = "#view h1, #view h2, #view .today, #view .album-head, #view .sheet > *, #view .row";
  const SPRING = "cubic-bezier(.32, .72, 0, 1)";   // 和 style.css 的 --spring 一致
  const MOVE_EASE = { duration: 560, easing: SPRING, id: "move" };
  function magicMove(change) {
    if (reduced.matches) return change();
    const els = $$(MOVE).filter((el) => { if (el.parentElement.closest("#view .glass")) return false; const r = el.getBoundingClientRect(); return r.width && r.bottom > -80 && r.top < innerHeight + 80; });
    const before = new Map(els.map((el) => [el, el.getBoundingClientRect()]));
    els.forEach((el) => el.getAnimations().forEach((a) => a.id === "move" && a.cancel()));
    change();
    const delta = new Map();
    for (const el of els) {
      const a = before.get(el), b = el.getBoundingClientRect();
      if (b.width) delta.set(el, { x: a.left - b.left, y: a.top - b.top, s: el.parentElement.classList.contains("sheet") ? a.width / b.width : 1 });
    }
    for (const [el, d] of delta) {
      const p = delta.get(el.parentElement.closest(MOVE));   // 父块自己也在移动时，子块只补差值
      const x = d.x - (p ? p.x : 0), y = d.y - (p ? p.y : 0);
      if (Math.abs(x) < 1 && Math.abs(y) < 1 && Math.abs(d.s - 1) < .005) continue;
      el.animate([{ transform: `translate(${x}px, ${y}px) scale(${d.s})`, transformOrigin: "0 0" }, { transform: "none", transformOrigin: "0 0" }], MOVE_EASE);
    }
  }

  // ---------- 弹层退场 ----------
  // 面板、遮罩、菜单、全屏收起时先播退场动画再隐藏；退场期间不可点、不可聚焦，中途又打开就直接取消退场。
  // “开着”一律用 shown() 判断：退场中算已经关了
  const OUT = {
    fade: [{ opacity: 1 }, { opacity: 0 }],
    slide: [{ opacity: 1 }, { opacity: 0, transform: "translateX(16px)" }],
    pop: [{ opacity: 1 }, { opacity: 0, scale: .96 }],
  };
  const shown = (el) => !el.hidden && !el._leave;
  function conceal(el, frames, ms = 220) {
    if (!shown(el)) return;
    if (reduced.matches) { el.hidden = true; return; }
    el.classList.add("leaving"); el.inert = true;
    const a = el._leave = el.animate(frames, { duration: ms, easing: "ease", fill: "forwards" });
    a.onfinish = () => { el._leave = null; el.classList.remove("leaving"); el.inert = false; el.hidden = true; a.cancel(); };
  }
  function reveal(el) {
    if (el._leave) { el._leave.onfinish = null; el._leave.cancel(); el._leave = null; el.classList.remove("leaving"); el.inert = false; }
    el.hidden = false;
  }
  // 换页：新页面的几块内容依次轻轻浮上来
  let booted = false;   // 刷新后的第一次渲染不播动画
  function enterPage() {
    if (reduced.matches || !booted) return;
    [...view.children].slice(0, 8).forEach((el, i) => el.animate([{ opacity: 0, transform: "translateY(12px)" }, { opacity: 1, transform: "none" }], { duration: 420, delay: i * 35, easing: SPRING, fill: "backwards" }));
  }

  // ---------- 手机：播放条和标签栏收在右下角按钮里 ----------
  const dock = $(".dock");
  function setDock(on, { focus } = {}) {
    if (body.classList.contains("dock-open") === on) return;
    body.classList.toggle("dock-open", on);
    dock.setAttribute("aria-expanded", on);
    clearTimeout(dockTimer); if (on) dockIdle();
    if (focus) requestAnimationFrame(() => (on ? $(".np") : dock).focus({ preventScroll: true }));   // 等可见性生效再移焦点
  }
  // 长按约半秒直接进入全屏歌词（不弹系统的图片菜单）；长按后松手不再当成点击去展开
  let pressTimer = 0, longPressed = false;
  dock.addEventListener("pointerdown", () => {
    longPressed = false; clearTimeout(pressTimer);
    pressTimer = setTimeout(() => { longPressed = true; navigator.vibrate?.(10); openFull(dock); if (shown(full)) setMode("lyrics"); }, 500);
  });
  for (const ev of ["pointerup", "pointercancel", "pointerleave"]) dock.addEventListener(ev, () => clearTimeout(pressTimer));
  dock.addEventListener("contextmenu", (e) => e.preventDefault());
  dock.addEventListener("click", () => { if (longPressed) { longPressed = false; return; } setDock(true, { focus: true }); });
  // 展开后 3 秒没有操作就自动收回；在播放条、标签栏上点按、按键都重新计时
  let dockTimer = 0;
  function dockIdle() { clearTimeout(dockTimer); dockTimer = setTimeout(() => setDock(false, { focus: !!document.activeElement?.closest(".player, .tabbar") }), 3000); }   // 焦点在里面就移到收纳按钮上，不留在看不见的地方
  for (const el of [$(".player"), $(".tabbar")]) for (const ev of ["pointerdown", "keydown", "input"]) el.addEventListener(ev, () => { if (body.classList.contains("dock-open")) dockIdle(); }, { passive: true });
  // 点播放条、标签栏以外的地方（菜单、全屏除外）收回
  document.addEventListener("pointerdown", (e) => {
    if (body.classList.contains("dock-open") && !e.target.closest(".player, .tabbar, .dock, .menu, .full, .panel, .scrim")) setDock(false);
  });
  addEventListener("scroll", () => { if (!wideMQ.matches) setDock(false); }, { passive: true });
  wideMQ.addEventListener("change", () => setDock(false));

  // ---------- 侧栏收起成顶栏 ----------
  // 顺序：里面的内容淡出 → 外框变形（位置、尺寸、圆角，0.56 秒）→ 快到终点时内容按新布局淡入。
  // 目标状态记在 want 里，连续点击、按 \ 时取消上一轮定时器，按最新的目标走
  const side = $(".side"), tog = $(".side-toggle");
  let want = false, morphTimers = [];
  function setCollapsed(on, animate) {
    want = on;
    morphTimers.forEach(clearTimeout); morphTimers = [];
    const apply = () => {
      if (animate) magicMove(() => body.classList.toggle("collapsed", on)); else body.classList.toggle("collapsed", on);
      tog.innerHTML = I.sidebar;
      tog.setAttribute("aria-expanded", !on);
      tog.setAttribute("aria-label", on ? "展开侧栏" : "收起侧栏");
      tog.title = on ? "展开侧栏（\\）" : "收起侧栏（\\）";
      try { localStorage.setItem("lz.collapsed", on ? "1" : ""); } catch {}
    };
    if (!animate || reduced.matches) { side.classList.remove("morph"); return apply(); }
    side.classList.add("morph");
    morphTimers.push(setTimeout(apply, 170), setTimeout(() => side.classList.remove("morph"), 170 + 380));
  }
  setCollapsed(L.store.get("collapsed", 0) === 1, false);   // 走 store：浏览器禁用存储时不会抛错
  tog.addEventListener("click", () => setCollapsed(!want, true));

  // ---------- 小部件 ----------
  const nowAlbum = () => L.current()?.albumId;
  const ph = (n) => `<div class="rows">${'<div class="row"><span></span><span><span class="ph" style="display:block;height:14px;width:40%"></span><span class="ph" style="display:block;height:12px;width:65%;margin-top:6px"></span></span></div>'.repeat(n)}</div>`;
  const frame = (a) => `<div class="frame${nowAlbum() === a.id ? " now" : ""}" data-album="${a.id}">
      <a class="art" href="#album/${a.id}"><img src="${a.cover}" alt="《${esc(a.title)}》封面" loading="lazy" width="200" height="200"></a>
      ${a.tracks.length ? `<button class="pp glass" data-play-album="${a.id}" aria-label="播放《${esc(a.title)}》">${I.play}</button>` : ""}
      <a href="#album/${a.id}"><b>${esc(a.title)}</b></a><span class="sub">${a.year} · ${esc(a.type.replace("专辑", ""))}</span></div>`;
  // 曲目行：整行可点；键盘上标题区是一个真正的按钮，喜欢和更多各自单独聚焦
  const flText = (t, cover) => { const a = L.album(t.albumId), f = L.firstLine(t.key); return cover ? `《${a.title}》${f ? " · " + f : ""}` : f; };
  function row(t, i, opts = {}) {
    const a = L.album(t.albumId);
    const now = L.current()?.key === t.key;
    const d = L.duration(t.key), lk = L.liked(t.key);
    const sub = opts.sub ?? flText(t, opts.cover);
    return `<div class="row${now ? " now" : ""}" data-key="${t.key}" data-i="${i}">
      ${opts.cover ? `<img class="cv" src="${a.cover}" alt="" loading="lazy">` : `<span class="n">${now ? EQ : `<span class="num">${opts.num ?? i + 1}</span>`}<span class="pl">${I.play}</span></span>`}
      <button class="row-main" data-row aria-label="${now ? "正在播放" : "播放"}：${esc(t.title)}"><span class="tt">${esc(t.title)}</span><span class="fl"${opts.sub == null ? ` data-fl="${opts.cover ? "cover" : "plain"}"` : ""}>${esc(sub)}</span></button>
      <button class="ib${lk ? " liked" : ""}" data-like="${t.key}" aria-label="${lk ? "取消喜欢" : "喜欢"}：${esc(t.title)}" aria-pressed="${lk}">${I.heart(lk)}</button>
      <span class="du">${d ? L.fmtTime(d) : ""}</span>
      <button class="ib" data-more="${t.key}" aria-label="更多：${esc(t.title)}" aria-haspopup="menu">${I.more}</button>
    </div>`;
  }
  const rows = (list, opts) => `<div class="rows" data-list="${list.map((t) => t.key).join(",")}">${list.map((t, i) => row(t, i, opts)).join("")}</div>`;
  const hl = (s, q) => esc(s).replace(new RegExp(q.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "gi"), (m) => `<mark>${m}</mark>`);
  const notReady = () => L.ready ? "" : loadFailed ? `<p class="lede">曲目加载失败 <button class="link" data-act="reload">重试</button></p>` : ph(6);
  // 同名歌在几张唱片里都有时，优先录音室版
  function bestTrack(title) {
    const all = L.allTracks().filter((t) => t.title === title);
    return all.sort((a, b) => (TYPE_RANK[L.album(a.albumId).type] ?? 9) - (TYPE_RANK[L.album(b.albumId).type] ?? 9))[0];
  }

  // ---------- 页面 ----------
  const pages = {
    home() {
      const recent = L.recentAlbums().slice(0, 6);
      let today = `<section class="today glass" aria-label="今天这首"><span class="art ph"></span><div class="today-text"><span class="ph" style="display:block;height:14px;width:40%"></span><span class="ph" style="display:block;height:28px;width:80%;margin-top:12px"></span></div></section>`;
      if (L.ready) {
        const pool = L.allTracks().filter((t) => t.lyrics);
        const list = pool.length ? pool : L.allTracks();
        if (!list.length) today = "";
        else {
          const day = Math.floor((Date.now() + 8 * 3600e3) / 864e5);   // 按北京时间换日
          const pick = list[(day * 7919) % list.length];
          const pa = L.album(pick.albumId);
          today = `<section class="today glass" aria-labelledby="todayH" data-tint="${pa.id}">
            <span class="today-tint"></span>
            <a class="art" href="#album/${pa.id}"><img src="${pa.cover}" srcset="${pa.cover} 400w, ${pa.coverLarge} 800w" sizes="(max-width: 760px) 96px, 200px" width="200" height="200" alt="《${esc(pa.title)}》封面"></a>
            <div class="today-text">
              <h2 id="todayH">今天这首</h2>
              <b class="today-title">${esc(pick.title)}</b>
              <p>《${esc(pa.title)}》· ${pa.year}</p>
            </div>
            <div class="btns"><button class="btn" data-play-key="${pick.key}">${I.play}播放这首</button><button class="btn alt" data-next-key="${pick.key}">${I.queue}下一首播放</button></div>
          </section>`;
        }
      } else if (loadFailed) today = "";
      return `
        <h1 class="sr">李志 · 唱片柜</h1>
        ${today}
        ${recent.length ? `<h2>最近听过 <a href="#recent">全部</a></h2><div class="sheet">${recent.map(frame).join("")}</div>` : ""}
        ${TYPES.map((ty) => { const as = data.albums.filter((a) => a.type === ty); return as.length ? `<h2>${ty} · ${as.length} 张</h2><div class="sheet">${as.map(frame).join("")}</div>` : ""; }).join("")}`;
    },
    albums() {
      return `<h1>全部唱片</h1><p class="lede">${data.albums.length} 张，按年份排列</p>
        <div class="sheet" style="margin-top:28px">${[...data.albums].sort((a, b) => a.year - b.year).map(frame).join("")}</div>`;
    },
    album(id) {
      const a = L.album(id);
      if (!a) return `<h1>没有这张唱片</h1><p class="lede"><a href="#albums" class="link">回到全部唱片</a></p>`;
      const sameYear = data.albums.filter((x) => x.year === a.year && x.id !== a.id);
      const more = sameYear.length ? sameYear : data.albums.filter((x) => x.type === a.type && x.id !== a.id).slice(0, 6);
      return `
        <header class="album-head glass" data-tint="${a.id}">
          <span class="today-tint"></span>
          <span class="art"><img src="${a.cover}" srcset="${a.cover} 400w, ${a.coverLarge} 800w" sizes="(max-width: 760px) 116px, 260px" width="260" height="260" alt="《${esc(a.title)}》封面"></span>
          <div class="head-text">
            <p class="type">${esc(a.type)}</p>
            <h1>${esc(a.title)}</h1>
            <p class="en">${esc(a.en)}</p>
            <p class="meta">李志 · ${a.year}${L.ready ? ` · ${a.tracks.length} 首` : ""}${a.note ? ` · ${esc(a.note)}` : ""}</p>
          </div>
          ${a.tracks.length ? `<div class="btns"><button class="btn" data-play-album="${a.id}">${I.play}播放</button><button class="btn alt" data-shuffle-album="${a.id}">${I.shuffle}随机播放</button></div>` : ""}
        </header>
        ${!L.ready ? notReady() : a.tracks.length ? rows(a.tracks) : `<p class="lede">暂无音源</p>`}
        <h2>${sameYear.length ? `同在 ${a.year} 年` : `其他${esc(a.type)}`}</h2><div class="sheet">${more.map(frame).join("")}</div>`;
    },
    liked() {
      if (!L.ready) return `<h1>喜欢的歌</h1>${notReady()}`;
      const list = L.likedKeys().map(L.track).filter(Boolean);
      return `<h1>喜欢的歌</h1><p class="lede">${list.length ? `${list.length} 首` : "还没有喜欢的歌"}</p>
        ${list.length ? `<div class="btns"><button class="btn" data-play-liked>${I.play}播放全部</button><button class="btn alt" data-shuffle-liked>${I.shuffle}随机播放</button></div>${rows(list, { cover: true })}` : ""}`;
    },
    recent() {
      if (!L.ready) return `<h1>最近播放</h1>${notReady()}`;
      const list = L.recent().map(L.track).filter(Boolean);
      return `<h1>最近播放</h1><p class="lede">${list.length ? `${list.length} 首` : "还没有播放记录"}</p>${list.length ? rows(list, { cover: true }) : ""}`;
    },
    // 手机上的“我的”：喜欢、最近播放和两个档案页的入口（桌面侧栏里本来就有）
    library() {
      const n = L.likedKeys().length, r = L.recent().length;
      const item = (href, icon, title, sub) => `<a class="lib-item glass" href="${href}"><span class="ico">${icon}</span><span><b>${title}</b><span>${sub}</span></span></a>`;
      return `<h1>我的</h1>
        <div class="lib">
          ${item("#liked", I.heart(true), "喜欢的歌", n ? `${n} 首` : "还没有")}
          ${item("#recent", I.history, "最近播放", r ? `${r} 首` : "还没听过")}
        </div>
        <h2>档案</h2>
        <div class="lib">
          ${item("#places", I.pin, "歌里的地方", "以南京为原点")}
          ${item("#timeline", I.clock, "年表", "1978 年至今")}
          ${item("#albums", I.grid, "全部唱片", `${data.albums.length} 张，按年份`)}
        </div>
        <p class="lede" style="margin-top:28px">非官方乐迷站 · <a class="link" href="https://lizhi.wulill.bond/">经典版 lizhi.wulill.bond</a></p>`;
    },
    // 歌里的地方：“歌名 ·《唱片》”按标注的那张唱片找歌；只写了歌名的优先录音室版
    places() {
      return `<h1>歌里的地方</h1><p class="lede">以南京为原点</p>
        <div class="places">${data.places.map((p) => `<section class="place glass"><h3>${esc(p.city)}</h3>${p.text ? `<p>${esc(p.text)}</p>` : ""}
          ${p.items.map((it) => {
            const m = it.match(/^(.+?) ·《(.+)》$/);
            const name = (m ? m[1] : it).replace(/[《》]/g, "").trim();
            const inAlbum = m && data.albums.find((a) => a.title === m[2]);
            const t = (inAlbum && inAlbum.tracks.find((x) => x.title === name)) || bestTrack(name);
            const al = !m && data.albums.find((a) => a.title === name);
            if (t) {
              const other = inAlbum && t.albumId !== inAlbum.id ? ` · 《${esc(L.album(t.albumId).title)}》版` : "";
              return `<button class="it" data-play-key="${t.key}">${I.play}<span>${esc(it)}${other}</span></button>`;
            }
            return al ? `<a class="it" href="#album/${al.id}">${esc(it)}</a>` : `<span class="it">${esc(it)}</span>`;
          }).join("")}</section>`).join("")}</div>`;
    },
    timeline() {
      return `<h1>年表</h1><p class="lede">1978 年至今</p>
        <div class="years glass">${data.timeline.map((y) => { const as = data.albums.filter((a) => String(a.year) === String(y.year));
          return `<div class="year"><b>${esc(y.year)}</b><span>${esc(y.text)}</span><span class="covers">${as.map((a) => `<a href="#album/${a.id}" title="《${esc(a.title)}》"><img src="${a.cover}" alt="《${esc(a.title)}》" loading="lazy" width="56" height="56"></a>`).join("")}</span></div>`; }).join("")}</div>`;
    },
    // 搜索页只画一次外壳（标题、输入框、结果容器）；之后打字只换结果，输入框和焦点一直在
    search() {
      return `<h1>搜索</h1>
        <label class="find find-page"><span class="ico">${I.search}</span><input id="q2" type="search" placeholder="比如：天空没有方向" autocomplete="off" enterkeyhint="search" aria-label="搜索专辑、歌名或一句歌词" aria-controls="sr"></label>
        <div id="sr" aria-live="polite"></div>`;
    },
  };

  // ---------- 路由 ----------
  let page = null, pageArg = "", loadFailed = false;
  function parseHash() {
    const raw = location.hash.slice(1) || "home";
    const i = raw.indexOf("/");
    return { name: i < 0 ? raw : raw.slice(0, i), arg: i < 0 ? "" : raw.slice(i + 1) };
  }
  function searchQuery(arg) { try { return { q: decodeURIComponent(arg) }; } catch { return { q: "", bad: true }; } }
  function route() {
    const { name, arg } = parseHash();
    const next = Object.hasOwn(pages, name) ? name : "home";
    if (next !== "search") clearTimeout(searchTimer);   // 刚打完字就换页：别再被拉回搜索
    hideMenu(false);
    setDock(false);
    if (drawerMQ.matches) closePanel({ quiet: true });   // 抽屉模式下换页就收起
    if (next === "search" && page === "search") { pageArg = arg; return syncSearch(); }
    page = next; pageArg = arg;
    render();
    syncAmbient();
    enterPage();
    scrollTo(0, 0);
    if (!(page === "search" && document.activeElement.matches("#q, #q2"))) view.focus({ preventScroll: true });   // 正在搜索框里打字时不抢焦点
  }
  function render() {
    view.innerHTML = pages[page](pageArg);
    $$("[data-nav]").forEach((a) => {
      const on = a.dataset.nav === page || (page === "album" && a.dataset.nav === "albums") || (a.dataset.also || "").split(" ").includes(page);
      a.classList.toggle("on", on);
      on ? a.setAttribute("aria-current", "page") : a.removeAttribute("aria-current");
    });
    $("#likeCount").textContent = L.likedKeys().length || "";
    if (page === "search") syncSearch();
    else { $("#q").value = ""; document.title = page === "home" ? "李志 · 唱片柜" : `${$("h1", view)?.textContent || ""} · 李志 · 唱片柜`; }
    tint();
  }
  // 数据到了（或变了）以后原地重画当前页，保留滚动位置
  function rerender() {
    const keep = focusPath(document.activeElement);
    if (page === "search") { renderResults(); return refocus(keep); }
    const y = scrollY;
    // 原来的封面图（加载好的、正在加载的）原样搬到新内容里：新建的 <img> 解码前是空的，整面唱片墙会闪一下
    const loaded = new Map();
    $$("img[src]", view).forEach((i) => { const k = i.getAttribute("src"); loaded.set(k, [...(loaded.get(k) || []), i]); });
    render();
    $$("img", view).forEach((n) => {
      const o = loaded.get(n.getAttribute("src"))?.shift(); if (!o) return;
      if (o.classList.contains("ok")) n.classList.add("ok");   // 换回旧节点不会再触发 load，别把“已显示”标记弄丢
      for (const a of n.attributes) if (o.getAttribute(a.name) !== a.value) o.setAttribute(a.name, a.value);
      n.replaceWith(o);
    });
    scrollTo(0, y);
    refocus(keep);
  }
  // 重画会换掉按钮：记下焦点在哪个控件上，画完放回同一个；已经没有了（比如取消喜欢后那一行）就放到内容区
  function focusPath(f) {
    if (!f || f === view || !view.contains(f)) return "";
    if (f.id) return `#${CSS.escape(f.id)}`;
    const a = ["href", "data-like", "data-more", "data-play-key", "data-next-key", "data-play-album", "data-shuffle-album", "data-line-key"].find((n) => f.hasAttribute(n));
    if (a) return `[${a}="${CSS.escape(f.getAttribute(a))}"]`;
    const row = f.closest("[data-key]");
    return row ? `[data-key="${CSS.escape(row.dataset.key)}"] .row-main` : "main";
  }
  function refocus(path) { if (path && !view.contains(document.activeElement)) ($(path, view) || view).focus({ preventScroll: true }); }
  // 专辑头和“今天这首”铺一层封面色
  function tint() {
    $$("[data-tint]", view).forEach(async (el) => { const c = await L.color(el.dataset.tint); el.querySelector(".today-tint")?.style.setProperty("--tint", L.rgb(c)); });
  }

  // ---------- 搜索 ----------
  const curQ = () => searchQuery(pageArg);
  function syncSearch() {
    const { q } = curQ();
    for (const el of [$("#q"), $("#q2")]) if (el && el !== document.activeElement) el.value = q;
    if (L.indexState === "idle") L.loadIndex();
    renderResults();
    if (wideMQ.matches && !q && document.activeElement !== $("#q")) $("#q2")?.focus();
  }
  function renderResults() {
    const sr = $("#sr"); if (!sr) return;
    const { q, bad } = curQ();
    document.title = q ? `“${q}” · 搜索 · 李志 · 唱片柜` : "搜索 · 李志 · 唱片柜";
    if (bad) { sr.innerHTML = `<p class="lede">搜索链接无效 <a class="link" href="#search">重新搜索</a></p>`; return; }
    if (!q) { sr.innerHTML = `<p class="lede">搜索专辑、歌名或歌词</p>`; return; }
    if (!L.ready) { sr.innerHTML = loadFailed ? notReady() : `<p class="lede">加载中…</p>`; return; }
    const r = L.search(q);
    const idx = r.indexState;
    const count = (n, total) => (total > n ? `前 ${n} 条 / 共 ${total} 条` : `${total}`);
    let lines = "";
    if (r.lines.length) {
      lines = `<h2>歌词 · ${count(r.lines.length, r.linesTotal)}</h2><div class="lines">${r.lines.map((h) => {
        const t = L.track(h.key);
        const vers = h.versions.length > 1 ? `<span class="vers">其他版本：${h.versions.slice(1).map((k) => `<button class="link" data-line-key="${k}" data-line="${esc(h.line)}">《${esc(L.album(L.track(k).albumId).title)}》</button>`).join("")}</span>` : "";
        return `<div class="line-hit glass hit"><button class="hit-main" data-line-key="${h.key}" data-line="${esc(h.line)}"><q>${hl(h.line, q)}</q><span>${esc(t.title)} ·《${esc(L.album(t.albumId).title)}》</span></button>${vers}</div>`;
      }).join("")}</div>`;
    } else if (idx === "loading" || idx === "idle") lines = `<p class="lede note">歌词结果加载中…</p>`;
    else if (idx === "failed") lines = `<p class="lede note">歌词搜索暂不可用 <button class="link" data-act="reindex">重试</button></p>`;
    const none = !r.albums.length && !r.tracks.length && !r.lines.length && idx === "ready";
    sr.innerHTML = `${none ? `<p class="lede">没有找到“${esc(q)}”</p>` : ""}
      ${lines}
      ${r.tracks.length ? `<h2>歌曲 · ${count(r.tracks.length, r.tracksTotal)}</h2>${rows(r.tracks, { cover: true })}` : ""}
      ${r.albums.length ? `<h2>唱片 · ${r.albums.length}</h2><div class="sheet">${r.albums.map(frame).join("")}</div>` : ""}`;
  }
  // 打字：两个输入框同步，停顿 160ms 后更新结果。第一次进搜索页记一条历史，之后只替换，后退一步就离开搜索
  let searchTimer;
  function onSearchInput(el) {
    for (const o of [$("#q"), $("#q2")]) if (o && o !== el) o.value = el.value;
    clearTimeout(searchTimer);
    searchTimer = setTimeout(() => searchTo(el.value.trim()), 160);
  }
  function searchTo(q) {
    const h = q ? `#search/${encodeURIComponent(q)}` : "#search";
    if (page !== "search") { location.hash = h; return; }
    if (location.hash !== h) history.replaceState(history.state, "", h);
    pageArg = h.slice(8);
    renderResults();
  }
  document.addEventListener("input", (e) => { if (e.target.matches("#q, #q2") && !e.isComposing) onSearchInput(e.target); });
  document.addEventListener("compositionend", (e) => { if (e.target.matches("#q, #q2")) onSearchInput(e.target); });
  document.addEventListener("keydown", (e) => {
    if (!e.target.matches("#q, #q2")) return;
    if (e.key === "Escape") { e.preventDefault(); e.target.value = ""; onSearchInput(e.target); clearTimeout(searchTimer); if (page === "search") searchTo(""); e.target.blur(); }
    if (e.key === "Enter" && !e.isComposing) { clearTimeout(searchTimer); searchTo(e.target.value.trim()); if (!wideMQ.matches) e.target.blur(); }
  });
  addEventListener("hashchange", route);

  // ---------- 点击 ----------
  document.addEventListener("click", (e) => {
    const t = e.target.closest("button, [data-key], .scrim");
    if (!t) { hideMenu(false); return; }
    if (t.closest(".menu")) return;
    if (t.dataset.li != null) { L.seekLine(+t.dataset.li); freeScroll(t.closest("ol"), false); centerLine(); return; }
    if (t.dataset.like) { L.toggleLike(t.dataset.like); return; }
    if (t.dataset.more) { e.stopPropagation(); showMenu(t, t.dataset.more); return; }
    hideMenu(false);
    if (t.dataset.act) return act(t.dataset.act, t);
    if (t.dataset.playAlbum) return L.playAlbum(t.dataset.playAlbum);
    if (t.dataset.shuffleAlbum) return L.shuffleAlbum(t.dataset.shuffleAlbum);
    if (t.dataset.playKey) return L.playTrack(t.dataset.playKey);
    if (t.dataset.nextKey) return queued(L.playNext(t.dataset.nextKey), t.dataset.nextKey, "next");
    if (t.dataset.lineKey) { toast("从这一句开始"); return L.playFromLine(t.dataset.lineKey, t.dataset.line); }
    if ("playLiked" in t.dataset) return L.playKeys(L.likedKeys());
    if ("shuffleLiked" in t.dataset) { if (!L.shuffle) L.toggleShuffle(); const k = L.likedKeys(); return L.playKeys(k, Math.floor(Math.random() * k.length)); }
    if (t.dataset.tab) return showTab(t.dataset.tab, true);
    if (t.dataset.qi != null) return L.jumpInQueue(+t.dataset.qi);
    if (t.dataset.qx != null) return L.removeFromQueue(+t.dataset.qx);
    if ("qclear" in t.dataset) return L.clearQueue();
    if ("relyrics" in t.dataset) return L.retryLyrics();
    const r = t.closest(".row[data-key]");
    if (r && (t === r || "row" in t.dataset)) {
      if (L.current()?.key === r.dataset.key) return L.loading ? undefined : L.toggle();   // 点正在放的那首：播放 / 暂停；还在加载时不理会，免得双击变成取消
      const list = r.closest("[data-list]").dataset.list.split(",");
      return L.playKeys(list, +r.dataset.i);
    }
  });
  function queued(res, key, how) {
    const t = L.track(key); if (!t) return;
    toast(res === "ready" ? `已放入播放器：《${t.title}》` : how === "next" ? `下一首播放：《${t.title}》` : `已添加到队列：《${t.title}》`);
  }
  document.addEventListener("keydown", (e) => {
    if (e.key === "Escape") {
      if (shown(menu)) return hideMenu(true);
      if (shown(full)) return closeFull();
      if (shown(panel) && drawerMQ.matches) return closePanel();
      if (body.classList.contains("dock-open")) return setDock(false, { focus: true });
    }
    const typing = e.target.closest("input, textarea, [contenteditable]");
    if (e.key === "\\" && !typing && wideMQ.matches) tog.click();
    if (e.key === "/" && !typing) { e.preventDefault(); wideMQ.matches ? $("#q").focus() : (location.hash = "search"); }
  });

  function act(a, el) {
    if (a === "toggle") L.toggle();
    else if (a === "prev") L.prev();
    else if (a === "next") L.next();
    else if (a === "shuffle") { L.toggleShuffle(); toast(L.shuffle ? "随机播放：开" : "随机播放：关"); }
    else if (a === "repeat") { L.cycleRepeat(); toast({ off: "不循环", all: "列表循环", one: "单曲循环" }[L.repeat]); }
    else if (a === "mute") { if (L.volume > 0) { lastVol = L.volume; L.setVolume(0); } else L.setVolume(lastVol || 0.8); }
    else if (a === "like") { const c = L.current(); if (c) { L.toggleLike(c.key); toast(L.liked(c.key) ? "已喜欢" : "已取消喜欢"); } }
    else if (a === "lyrics" || a === "queue") { shown(panel) && panel.dataset.tab === a ? closePanel() : openPanel(a, el); }
    else if (a === "closepanel") closePanel();
    else if (a === "full") shown(full) ? closeFull() : openFull(el);
    else if (a === "mode") { waitLyrics = false; setMode(full.dataset.mode === "lyrics" ? "art" : "lyrics"); }
    else if (a === "fullqueue") { waitLyrics = false; setMode(full.dataset.mode === "queue" ? queueFrom : "queue"); }   // 在全屏里换成播放列表，不退出；再点回到原来的页面
    else if (a === "reload") boot(true);
    else if (a === "reindex") { L.loadIndex(); renderResults(); }
  }
  let lastVol = 0.8;

  // ---------- 浮层和浏览器“返回” ----------
  // 打开全屏或抽屉时记一条历史：手机上按返回先关掉它，而不是离开页面
  function pushModal(kind) {
    if (history.state && history.state.lz) history.replaceState({ lz: kind }, "");
    else history.pushState({ lz: kind }, "");
  }
  function dropModal() { if (history.state && history.state.lz) history.back(); }
  addEventListener("popstate", () => {
    const k = history.state && history.state.lz;
    if (shown(full) && k !== "full") closeFull({ fromPop: true });
    if (shown(panel) && drawerMQ.matches && k !== "panel") closePanel({ fromPop: true });
  });
  const focusable = (el) => el && document.contains(el) && el.getClientRects().length && !el.closest("[inert], [hidden]") && getComputedStyle(el).visibility !== "hidden";

  // ---------- 歌词 / 队列面板（宽屏是侧栏，1180px 以下是抽屉） ----------
  let panelOpener = null;
  function openPanel(tab, opener) {
    panelOpener = opener || document.activeElement;
    const wasHidden = !shown(panel);
    reveal(panel); body.classList.add("panel-open");   // 面板悬浮，背后的内容不动
    showTab(tab);
    if (drawerMQ.matches) {
      reveal($(".scrim"));
      drawerInert(true);
      if (wasHidden) pushModal("panel");
      $(`[data-tab="${tab}"]`, panel).focus();
    }
    syncPanelBtns();
  }
  // quiet：换页时收起，不动历史和焦点
  function closePanel({ fromPop, quiet } = {}) {
    if (!shown(panel)) return;
    if (quiet) { panel.hidden = true; body.classList.remove("panel-open"); }
    else { body.classList.remove("panel-open"); conceal(panel, OUT.slide, 260); }
    conceal($(".scrim"), OUT.fade);
    drawerInert(false);
    syncPanelBtns();
    if (quiet) return;
    if (!fromPop && history.state?.lz === "panel") dropModal();
    [panelOpener, $(".np"), dock].find(focusable)?.focus();
    panelOpener = null;
  }
  // 抽屉开着时，遮罩后面的内容和侧栏不能聚焦（播放条、标签栏在遮罩上面，照样能用）
  function drawerInert(on) { if (!shown(full)) view.inert = side.inert = on; }
  drawerMQ.addEventListener("change", () => { const on = shown(panel) && drawerMQ.matches; $(".scrim").hidden = !on; drawerInert(on); });
  function showTab(tab, focus) {
    panel.dataset.tab = tab;
    $$(".seg button").forEach((b) => { const on = b.dataset.tab === tab; b.classList.toggle("on", on); b.setAttribute("aria-selected", on); b.tabIndex = on ? 0 : -1; });
    $(".lyr").hidden = tab !== "lyrics";
    $(".panel .que").hidden = tab !== "queue";
    if (focus) $(`[data-tab="${tab}"]`, panel).focus();
    if (tab === "lyrics") { markLine(); centerLine(true); } else renderQueue();
    syncPanelBtns();
  }
  // 标签：左右键切换（WAI-ARIA 标签组件的做法）
  $(".seg").addEventListener("keydown", (e) => {
    if (e.key !== "ArrowLeft" && e.key !== "ArrowRight") return;
    e.preventDefault();
    showTab(panel.dataset.tab === "lyrics" ? "queue" : "lyrics", true);
  });
  function syncPanelBtns() {
    $('.tools [data-act="lyrics"]').setAttribute("aria-pressed", shown(panel) && panel.dataset.tab === "lyrics");
    $('.tools [data-act="queue"]').setAttribute("aria-pressed", shown(panel) && panel.dataset.tab === "queue");
  }

  // ---------- 全屏正在播放（模态：背后的页面 inert，焦点留在里面） ----------
  let fullOpener = null, swipeTimer = 0, waitLyrics = false;
  function setInert(on) { for (const el of body.children) if (el !== full && el.tagName !== "SCRIPT" && !el.classList.contains("toast")) el.inert = on; }
  function openFull(opener) {
    if (!L.current()) return toast("先放一首歌");
    if (shown(full)) return;
    if (shown(panel) && drawerMQ.matches) closePanel({ quiet: true });   // 抽屉让位给全屏：按一次返回只关一层
    fullOpener = opener || document.activeElement;
    clearTimeout(swipeTimer);
    full.style.transform = full.style.transition = "";
    reveal(full);
    syncAmbient();
    setInert(true);
    document.documentElement.style.overflow = "hidden";
    document.documentElement.classList.add("full-on");
    themeColor();
    const a = L.album(L.current().albumId);
    if ($(".full-cover").getAttribute("src") !== a.coverLarge) $(".full-cover").src = a.coverLarge;   // 大图到打开时才加载
    // 桌面默认连歌词一起看；手机和矮的横屏默认封面模式
    const roomy = wideMQ.matches && innerHeight > 600, has = !!L.lyrics?.length;
    waitLyrics = roomy && !has;   // 歌词还没到：到了再换过去，除非这之前自己切过
    setMode(roomy && has ? "lyrics" : "art");
    paintTime(L.time, L.length);
    flyCover(true);
    $(".grab").focus();
    pushModal("full");
  }
  // 神奇移动：全屏的封面从播放条上的小封面放大出来，收起时缩回去（下拉关闭时照旧整片滑下）
  function flyCover(opening) {
    const a = $(".np-cover"), b = $(".full-art");
    if (reduced.matches || !a.offsetWidth || !b.offsetWidth) return;
    const r = a.getBoundingClientRect(), t = b.getBoundingClientRect();
    const k = [{ transform: `translate(${r.left - t.left}px, ${r.top - t.top}px) scale(${r.width / t.width})`, transformOrigin: "0 0", opacity: .4 }, { transform: "none", transformOrigin: "0 0", opacity: 1 }];
    b.animate(opening ? k : k.reverse(), { duration: opening ? 560 : 260, easing: SPRING, fill: opening ? "none" : "forwards" }).onfinish = (e) => { if (!opening) e.target.cancel(); };
  }
  // 可以重复调用：已经关了就只清理残留的位移和定时器
  function closeFull({ fromPop, keepHistory, noFocus } = {}) {
    clearTimeout(swipeTimer);
    const swiped = full.style.transform.includes("100%");   // 已经整片滑下去了，直接隐藏
    if (!shown(full)) { full.style.transform = full.style.transition = ""; return; }
    clearTimeout(calmTimer); full.classList.remove("calm");
    if (swiped) full.hidden = true; else { flyCover(false); conceal(full, OUT.fade, 260); }
    syncAmbient();
    full.style.transform = full.style.transition = "";
    setInert(false);
    drawerInert(shown(panel) && drawerMQ.matches);   // 全屏期间窗口变窄，面板成了抽屉
    document.documentElement.style.overflow = "";
    document.documentElement.classList.remove("full-on");
    themeColor();
    if (!fromPop && !keepHistory && history.state?.lz === "full") dropModal();
    if (!noFocus) [fullOpener, $(".np"), dock].find(focusable)?.focus();
  }
  // Apple Music 式：手机歌词模式下，播放中 3 秒没碰屏幕，进度条和控制键收起、歌词占满；碰一下就回来，暂停时也回来
  let calmTimer = 0, queueFrom = "art";   // queueFrom：打开播放列表之前是歌词还是封面
  function wake() {
    clearTimeout(calmTimer);
    full.classList.remove("calm");
    if (shown(full) && full.dataset.mode === "lyrics" && !wideMQ.matches && L.playing) calmTimer = setTimeout(() => full.classList.add("calm"), 3000);
    // 手机上播放列表 3 秒没操作自动收起，回到原来的页面
    if (shown(full) && full.dataset.mode === "queue" && !wideMQ.matches) calmTimer = setTimeout(() => setMode(queueFrom), 3000);
  }
  for (const ev of ["pointerdown", "keydown", "wheel"]) full.addEventListener(ev, wake, { passive: true });
  $(".full-que").addEventListener("scroll", wake, { passive: true });   // 手指甩一下列表还在滑：滑动中不算“没操作”
  function setMode(m) {
    if (m === "queue" && full.dataset.mode !== "queue") queueFrom = full.dataset.mode;
    full.dataset.mode = m;
    wake();
    const b = $('[data-act="mode"]');
    b.setAttribute("aria-pressed", m === "lyrics");
    b.setAttribute("aria-label", m === "lyrics" ? "收起歌词" : "歌词");
    const q = $('[data-act="fullqueue"]');
    q.setAttribute("aria-pressed", m === "queue");
    q.setAttribute("aria-label", m === "queue" ? "收起播放列表" : "播放列表");
    if (m === "queue") { renderQueue(); $(".full-que").scrollTop = 0; }
    if (m === "lyrics") { markLine(); requestAnimationFrame(() => centerLine(true)); }
  }
  function fullNext() { const n = L.upNext()[0]; $(".full-next").textContent = n ? `接下来：${n.title}` : "没有下一首"; }

  // ---------- 更多菜单 ----------
  const menu = $(".menu");
  let menuOpener = null;
  function showMenu(btn, key) {
    const t = L.track(key);
    menuOpener?.setAttribute("aria-expanded", "false");
    menuOpener = btn;
    menu.innerHTML = `<button role="menuitem" data-m="next">下一首播放</button><button role="menuitem" data-m="queue">加到队列末尾</button><button role="menuitem" data-m="like">${L.liked(key) ? "取消喜欢" : "喜欢"}</button><button role="menuitem" data-m="album">去《${esc(L.album(t.albumId).title)}》</button>`;
    menu.setAttribute("aria-label", `《${t.title}》`);
    reveal(menu);
    btn.setAttribute("aria-expanded", "true");
    const r = btn.getBoundingClientRect();
    menu.style.left = Math.max(8, Math.min(r.right - 196, innerWidth - 204)) + "px";
    menu.style.top = (r.bottom + menu.offsetHeight + 8 > innerHeight ? r.top - menu.offsetHeight - 4 : r.bottom + 4) + "px";
    menu.querySelector("button").focus();
    menu.onclick = (e) => {
      const m = e.target.closest("[data-m]")?.dataset.m; if (!m) return;
      if (m === "next") queued(L.playNext(key), key, "next");
      if (m === "queue") queued(L.addToQueue(key), key, "queue");
      if (m === "like") L.toggleLike(key);
      hideMenu(m !== "album");
      if (m === "album") location.hash = `album/${t.albumId}`;
    };
  }
  menu.addEventListener("keydown", (e) => {
    const items = $$("button", menu), i = items.indexOf(document.activeElement);
    if (e.key === "ArrowDown" || e.key === "ArrowUp") { e.preventDefault(); items[(i + (e.key === "ArrowDown" ? 1 : items.length - 1)) % items.length].focus(); }
    else if (e.key === "Home" || e.key === "End") { e.preventDefault(); items[e.key === "Home" ? 0 : items.length - 1].focus(); }
    else if (e.key === "Tab") hideMenu(true);   // 焦点先回到“更多”按钮，再由浏览器移到下一个
  });
  function hideMenu(restore) {
    if (!shown(menu)) return;
    conceal(menu, OUT.pop, 150);
    menuOpener?.setAttribute("aria-expanded", "false");
    if (restore && focusable(menuOpener)) menuOpener.focus();
    menuOpener = null;
  }
  addEventListener("scroll", () => hideMenu(false), { passive: true });

  let toastTimer;
  function toast(msg) { const el = $(".toast"); el.textContent = msg; el.classList.add("show"); clearTimeout(toastTimer); toastTimer = setTimeout(() => el.classList.remove("show"), 2200); }

  // ---------- 底层氛围色：两张图交替淡入，换歌时不闪 ----------
  const amb = $$(".ambient img");
  let ambI = 0, ambId = null;
  // 页面底色和 theme-color 也跟着封面走：iOS Safari 用它们给状态栏和底部工具栏上色，固定的深灰会在上下各露出一条
  let coverRGB = null, veil = null;
  const darkMQ = matchMedia("(prefers-color-scheme: dark)");
  const theme = () => (darkMQ.matches ? { bg: [17, 17, 19], ink2: [185, 185, 193], op: 0.42, min: 0.3 } : { bg: [242, 242, 244], ink2: [76, 76, 83], op: 0.55, min: 0.45 });
  const lum = (c) => { const f = (v) => { v /= 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; }; return 0.2126 * f(c[0]) + 0.7152 * f(c[1]) + 0.0722 * f(c[2]); };
  const contrast = (a, b) => { const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p); return (x + 0.05) / (y + 0.05); };
  const mixRGB = (c, bg, k) => [c.r, c.g, c.b].map((x, i) => x * k + bg[i] * (1 - k));
  // 氛围色上那层底色的浓度：从主题的默认值往上加，直到次要文字（年份、类型这些小字）对比度 ≥ 4.8。
  // 很深的封面在浅色主题、很浅的封面在深色主题下会自动盖厚一点，背景始终和主题的明暗一致
  function veilFor(c) {
    const t = theme();
    for (let v = t.min; v < 0.9; v += 0.05) if (contrast(t.ink2, mixRGB(c, t.bg, t.op * (1 - v))) >= 4.8) return +v.toFixed(2);
    return 0.9;
  }
  function themeColor() {
    const c = coverRGB || { r: 34, g: 34, b: 34 };
    const t = theme();
    // 和 style.css 里 html 的底色同一个算法：封面色按 --amb-op ×（1 − --veil-a）混进 --bg；全屏时用 --full-c（见 fullTone）
    const v = shown(full) && darkMQ.matches ? fullTone(c) : mixRGB(c, t.bg, t.op * (1 - (veil ?? t.min)));   // 浅色主题全屏和页面同色
    const content = `rgb(${v.map(Math.round).join(",")})`;
    $$('meta[name="theme-color"]').forEach((m) => { if (m.content !== content) m.content = content; });
  }
  // 全屏背景是模糊封面加 saturate(1.6) brightness(.55)：底色、状态栏、工具栏用同一组滤镜算出来的颜色，上下才和中间接得上
  function fullTone({ r, g, b }) {
    const s = 1.6, k = 0.55, cl = (x) => Math.max(0, Math.min(255, x * k));
    return [
      cl((0.213 + 0.787 * s) * r + (0.715 - 0.715 * s) * g + (0.072 - 0.072 * s) * b),
      cl((0.213 - 0.213 * s) * r + (0.715 + 0.285 * s) * g + (0.072 - 0.072 * s) * b),
      cl((0.213 - 0.213 * s) * r + (0.715 - 0.715 * s) * g + (0.072 + 0.928 * s) * b),
    ];
  }
  // 只在值真的变了时才写根元素的变量：同一张唱片里切歌不触发整页样式重算（玻璃层会跟着重绘、看着像在抖）
  function applyCover() {
    if (!coverRGB) return;
    const root = document.documentElement.style, cov = L.rgb(coverRGB), v = String(veilFor(coverRGB));
    if (root.getPropertyValue("--cover") !== cov) root.setProperty("--cover", cov);
    if (root.getPropertyValue("--veil-a") !== v) root.setProperty("--veil-a", v);
    const fc = `rgb(${fullTone(coverRGB).map(Math.round).join(" ")})`;
    if (root.getPropertyValue("--full-c") !== fc) root.setProperty("--full-c", fc);
    veil = +v;
    themeColor();
    try { localStorage.setItem("lz.paint", JSON.stringify({ "--cover": cov, "--veil-a": v, "--full-c": fc })); } catch {}
    preloadOff();
  }
  // 只执行一次：先强制算一次样式，让启动时的颜色在“无过渡”下生效，两帧后再打开过渡
  let preloadDone = false;
  function preloadOff() {
    if (preloadDone) return;
    preloadDone = true;
    getComputedStyle(document.documentElement).backgroundColor;
    requestAnimationFrame(() => requestAnimationFrame(() => document.documentElement.classList.remove("preload")));
  }
  darkMQ.addEventListener("change", applyCover);
  // 快速跨专辑切歌时，只有最后那张的取色结果生效
  function ambient(a) {
    const src = a.cover;
    if (ambId === a.id) return;          // 同一张唱片：什么都不用动
    ambId = a.id;
    L.color(a.id).then((c) => {
      if (ambId !== a.id) return;
      coverRGB = c; applyCover();
    });
    const next = amb[ambI ^ 1];
    // 要的这张已经在显示：取消另一张还没下完的切换（刷新时先恢复了正在放的那首，紧接着专辑页又要换回这张，
    // 不取消的话那张下完会把背景盖掉，颜色就和页面对不上了）
    if (amb[ambI].getAttribute("src") === src) { next.onload = null; return; }
    next.onload = () => {
      if (next.getAttribute("src") !== src) return;
      const first = !amb[ambI].classList.contains("on");   // 刷新后的第一张：直接出现，不淡入
      if (first) next.style.transition = "none";
      next.classList.add("on"); amb[ambI].classList.remove("on"); ambI ^= 1;
      if (first) { getComputedStyle(next).opacity; requestAnimationFrame(() => requestAnimationFrame(() => { next.style.transition = ""; })); }   // 先让“直接出现”生效，再恢复过渡
      try { localStorage.setItem("lz.amb", src); } catch {}   // 下次刷新时 boot.js 先把这张放上
    };
    next.src = src;
  }
  // 刷新时不再先放一张默认封面：那样页面会先变成它的颜色、再淡到正在放的那首（看着像闪一下）
  // 页面取色跟着“正在看的”走：专辑页用这张专辑的封面，其他页和全屏用正在放的那首
  function syncAmbient() {
    const viewing = page === "album" && !shown(full) && L.album(pageArg);
    const playing = L.current() && L.album(L.current().albumId);
    const a = viewing || playing || L.album("2014-1701") || data.albums[0];   // 什么都没放时用《1701》
    if (a) ambient(a);
  }

  // 同一张唱片里切歌时图片地址不变：不重新赋值，避免图片重新加载、闪一下
  const setSrc = (img, url) => { if (img.getAttribute("src") !== url) img.src = url; };

  // ---------- 播放状态 → 界面 ----------
  L.on("track", (t) => {
    const a = L.album(t.albumId);
    setSrc($(".np-cover img"), a.cover);
    setSrc($(".dock img"), a.cover);
    dock.setAttribute("aria-label", `播放器与导航：${t.title}`);
    $(".np-title").textContent = t.title;
    $(".np-sub").textContent = `李志 —《${a.title}》`;
    $(".np").setAttribute("aria-label", `打开正在播放：${t.title}`);
    if (!full.hidden) setSrc($(".full-cover"), a.coverLarge);
    $(".full-cover").alt = `《${a.title}》封面`;
    setSrc($(".full-bg img"), a.cover);
    setSrc($(".full-thumb"), a.cover);
    $(".full-title").textContent = t.title;
    $(".full-sub").textContent = `李志 —《${a.title}》· ${a.year}`;
    syncAmbient();
    syncLike();
    for (const list of [$(".lyr"), $(".full-lyr")]) freeScroll(list, false);
    $$(".row[data-key]").forEach((r) => {
      const now = r.dataset.key === t.key;
      r.classList.toggle("now", now);
      const n = r.querySelector(".n");
      if (n) n.innerHTML = (now ? EQ : `<span class="num">${+r.dataset.i + 1}</span>`) + `<span class="pl">${I.play}</span>`;
      const m = r.querySelector(".row-main");
      if (m) m.setAttribute("aria-label", `${now ? "正在播放" : "播放"}：${r.querySelector(".tt").textContent}`);
    });
    $$(".frame").forEach((f) => f.classList.toggle("now", f.dataset.album === a.id));
  });
  function syncLike() { const c = L.current(), on = !!c && L.liked(c.key), b = $(".full-like"); b.innerHTML = I.heart(on); b.classList.toggle("on", on); b.setAttribute("aria-pressed", on); b.setAttribute("aria-label", on ? "取消喜欢" : "喜欢"); }
  L.on("state", (on) => {
    body.classList.toggle("playing", on);
    wake();
    $$('[data-act="toggle"]').forEach((b) => { b.innerHTML = on ? I.pause : I.play; b.setAttribute("aria-label", on ? "暂停" : L.failed ? "重试播放" : "播放"); });
    if (on) smooth();
  });
  L.on("buffering", (on) => body.classList.toggle("buffering", on));
  L.on("loading", (on) => body.classList.toggle("loading", on));
  L.on("failed", (on) => {
    body.classList.toggle("failed", on);
    const c = L.current();
    if (on) $(".np-sub").textContent = "播放失败，点击重试";
    else if (c) $(".np-sub").textContent = `李志 —《${L.album(c.albumId).title}》`;
    $$('[data-act="toggle"]').forEach((b) => b.setAttribute("aria-label", on ? "重试播放" : L.playing ? "暂停" : "播放"));
  });
  L.on("modes", () => {
    $$('[data-act="shuffle"]').forEach((b) => { b.classList.toggle("on", L.shuffle); b.setAttribute("aria-pressed", L.shuffle); });
    const label = { off: "循环：关", all: "循环：列表循环", one: "循环：单曲循环" }[L.repeat];
    $$('[data-act="repeat"]').forEach((b) => { b.classList.toggle("on", L.repeat !== "off"); b.setAttribute("aria-pressed", L.repeat !== "off"); b.setAttribute("aria-label", label); b.title = label; b.innerHTML = L.repeat === "one" ? I.repeatOne : I.repeat; });
  });

  // 进度：播放时用 requestAnimationFrame 平滑推进，只画看得见的那一套；文字按秒更新
  let dragging = false;
  const barSeek = $(".player .seek"), fullSeek = $(".full .seek");
  const barT = [$(".player .t0"), $(".player .t1")], fullT = [$(".full .t0"), $(".full .t1")];
  [barSeek, fullSeek].forEach((s, k) => {
    const [t0] = k ? fullT : barT;
    s.addEventListener("input", () => { dragging = true; s.style.setProperty("--p", s.value / 10 + "%"); t0.textContent = L.fmtTime((s.value / 1000) * L.length); sayTime(s, t0.textContent, L.length); });
    s.addEventListener("change", () => { dragging = false; L.seek((s.value / 1000) * L.length); });
  });
  // 读屏报的进度：和看得见的文字分开比较，时长后到、拖动时都会更新
  function sayTime(s, t0, d) { const v = `${t0}，共 ${d ? L.fmtTime(d) : "未知"}`; if (s.getAttribute("aria-valuetext") !== v) s.setAttribute("aria-valuetext", v); }
  let introText = "";
  function paintTime(t, d) {
    d = d || L.length;
    const p = d ? Math.min(100, (t / d) * 100) : 0;
    const t0 = L.fmtTime(t), t1 = d ? "-" + L.fmtTime(Math.max(0, d - t)) : "–:––";
    dock.style.setProperty("--p", p.toFixed(1) + "%");
    const sets = [];
    if (wideMQ.matches) sets.push([barSeek, barT]);
    if (!full.hidden) sets.push([fullSeek, fullT]);
    for (const [s, [a, b]] of sets) {
      if (!dragging) { s.value = p * 10; s.style.setProperty("--p", p + "%"); sayTime(s, t0, d); }
      if (a.textContent !== t0 && !dragging) a.textContent = t0;
      if (b.textContent !== t1) b.textContent = t1;
    }
    const first = L.lyrics && L.lyrics[0];
    const txt = first && L.line < 0 ? `前奏 · ${L.fmtTime(first.t - t)} 后开唱` : "";
    if (txt !== introText) { introText = txt; $$(".intro").forEach((x) => { x.hidden = !txt; x.textContent = txt; }); }
  }
  let raf = 0;
  function smooth() {
    cancelAnimationFrame(raf);
    const step = () => { if (!L.playing) return; paintTime(L.time, L.length); raf = requestAnimationFrame(step); };
    raf = requestAnimationFrame(step);
  }
  L.on("time", ({ t, d }) => { if (!L.playing) paintTime(t, d); });
  wideMQ.addEventListener("change", () => paintTime(L.time, L.length));

  const vol = $(".vol");
  function paintVol(v) { vol.value = Math.round(v * 100); vol.style.setProperty("--p", vol.value + "%"); const m = $('[data-act="mute"]'); m.innerHTML = v > 0 ? I.volume : I.mute; m.setAttribute("aria-label", v > 0 ? "静音" : "取消静音"); }
  paintVol(L.volume);
  vol.addEventListener("input", () => L.setVolume(vol.value / 100));
  L.on("volume", paintVol);
  L.on("error", toast);
  L.on("likes", () => {
    syncLike();
    $("#likeCount").textContent = L.likedKeys().length || "";
    $$("[data-like]").forEach((b) => { const on = L.liked(b.dataset.like); b.classList.toggle("liked", on); b.innerHTML = I.heart(on); b.setAttribute("aria-pressed", on); b.setAttribute("aria-label", `${on ? "取消喜欢" : "喜欢"}：${L.track(b.dataset.like)?.title || ""}`); });
    if (page === "liked" || page === "library") rerender();
  });
  L.on("recent", () => { if (["home", "recent", "library"].includes(page)) rerender(); });
  // 搜索索引到了（或失败了）：搜索页更新结果，其他页原地补上第一句歌词，不重画、不丢焦点
  L.on("index", () => {
    if (page === "search") return rerender();
    $$(".fl[data-fl]").forEach((el) => { const t = L.track(el.closest("[data-key]").dataset.key); if (t) el.textContent = flText(t, el.dataset.fl === "cover"); });
  });

  // ---------- 歌词 ----------
  // 每一句是一个按钮：点击或回车跳到那一句
  function lyricItems(ls) {
    if (ls === null) return `<li class="empty">歌词加载中…</li>`;
    if (ls === false) return `<li class="empty">歌词加载失败 <button class="link" data-relyrics>重试</button></li>`;
    if (!ls.length) return `<li class="empty">暂无歌词</li>`;
    const intro = ls[0].t > 8 ? `<li class="intro" hidden></li>` : "";
    return intro + ls.map((l, i) => `<li class="${l.text ? "" : i && !ls[i - 1].text ? "gap dup" : "gap"}"><button data-li="${i}"${l.text ? "" : ` aria-label="间奏"`}>${l.text ? esc(l.text) : `<span class="notes" aria-hidden="true"><i>♪</i><i>♫</i><i>♪</i></span>`}</button></li>`).join("");
  }
  L.on("lyrics", (ls) => { introText = null; $(".lyr").innerHTML = lyricItems(ls); $(".full-lyr").innerHTML = lyricItems(ls); if (waitLyrics && shown(full) && ls?.length) { waitLyrics = false; setMode("lyrics"); } markLine(); centerLine(true); paintTime(L.time, L.length); });
  // 正在唱的一句清楚；离它两句的淡一点，三句以上更淡（只处理看得见的列表）
  // 连续几行空白（间奏）只显示第一行音符，唱到后面几行时仍然高亮、定位到第一行
  function shownLine() {
    let i = L.line;
    const ls = L.lyrics || [];
    while (i > 0 && ls[i] && !ls[i].text && !ls[i - 1].text) i--;
    return i;
  }
  function markLine() {
    const i = shownLine();
    for (const list of [$(".lyr"), $(".full-lyr")]) {
      if (!list.offsetParent) continue;
      list.querySelectorAll("[data-li]").forEach((b, j) => {
        const li = b.parentElement, d = Math.abs(j - Math.max(i, 0));
        li.classList.toggle("on", j === i);
        li.classList.toggle("d2", i >= 0 && d === 2);
        li.classList.toggle("d3", i >= 0 && d >= 3);
        j === i ? b.setAttribute("aria-current", "true") : b.removeAttribute("aria-current");
      });
    }
  }
  // 自己滚动、用键盘翻歌词后进入“阅读”状态：不自动跟随，所有行都清楚。3 秒没有操作（滚动停下后算起）就平滑滚回当前句；
  // 点某一句、换歌也会立刻回去
  function freeScroll(list, on) {
    if (!list) return;
    clearTimeout(list._back);
    list.classList.toggle("free", on);
    if (on) list._back = setTimeout(() => backToLine(list), 3000);
  }
  function backToLine(list) {
    freeScroll(list, false);
    if (!list.offsetParent) return;
    const btn = list.querySelectorAll("[data-li]")[shownLine()];
    const el = btn ? btn.parentElement : list.querySelector(".intro"); if (!el) return;
    list.scrollTo({ top: el.offsetTop - list.clientHeight * 0.22, behavior: reduced.matches ? "auto" : "smooth" });
  }
  const SCROLL_KEYS = ["ArrowUp", "ArrowDown", "PageUp", "PageDown", "Home", "End", " "];
  for (const list of [$(".lyr"), $(".full-lyr")]) {
    ["wheel", "touchmove"].forEach((ev) => list.addEventListener(ev, () => freeScroll(list, true), { passive: true }));
    // 手指离开后的惯性滚动还在走时也算“在操作”，停下来才开始计 3 秒
    list.addEventListener("scroll", () => { if (list.classList.contains("free")) freeScroll(list, true); }, { passive: true });
    list.addEventListener("keydown", (e) => { if (SCROLL_KEYS.includes(e.key) && !(e.key === " " && e.target.closest("button"))) freeScroll(list, true); });
  }
  // 当前句停在上方约 1/4 处，要唱的在下面。换句时列表一次滚到位，再让看得见的行从原来的位置自上而下依次往上滑
  // （用 translate，不碰当前句的 scale）。跳得太远（拖进度、换歌）或减少动态效果时直接到位
  function centerLine(instant) {
    for (const list of [$(".lyr"), $(".full-lyr")]) {
      if (list.classList.contains("free") || !list.offsetParent) continue;
      const btn = list.querySelectorAll("[data-li]")[shownLine()];
      const el = btn ? btn.parentElement : list.querySelector(".intro"); if (!el) continue;
      const from = list.scrollTop;
      list.scrollTop = el.offsetTop - list.clientHeight * 0.22;
      const dy = list.scrollTop - from;   // 内容往上走了 dy，每行先放回原处（下移 dy）再滑上来
      if (instant || reduced.matches || !dy || Math.abs(dy) > list.clientHeight / 2) continue;
      // 滚动前后看得见的行都要动：上面那行要滑出去，不能直接消失
      const lo = list.scrollTop - Math.abs(dy), hi = list.scrollTop + list.clientHeight + Math.abs(dy);
      const lis = [...list.children].filter((li) => li.offsetTop + li.offsetHeight > lo && li.offsetTop < hi);
      const at = lis.indexOf(el);
      lis.forEach((li, k) => {
        // 上一次还没滑完：从它此刻的位置接着滑，不先跳到终点
        const now = parseFloat((getComputedStyle(li).translate || "").split(" ")[1]) || 0;
        li.getAnimations().forEach((a) => a.id === "lyr" && a.cancel());
        // 当前句和上面的行一起走，下面的行一行比一行稍晚一点跟上
        li.animate([{ translate: `0 ${dy + now}px` }, { translate: "0 0" }], { id: "lyr", duration: 520, delay: Math.min(Math.max(k - at, 0), 8) * 22, easing: SPRING, fill: "backwards" });
      });
    }
  }
  L.on("line", () => { markLine(); centerLine(); });

  // ---------- 队列 ----------
  // 面板和全屏各一份，只画看得见的那份；打开面板、切到播放列表时再画（换歌前引擎总会先发 queue，不用另外听 track）
  L.on("queue", renderQueue);
  function renderQueue() {
    fullNext();
    const lists = [shown(panel) && panel.dataset.tab === "queue" && $(".panel .que"), shown(full) && full.dataset.mode === "queue" && $(".full-que")].filter(Boolean);
    if (!lists.length) return;
    const cur = L.current(), up = L.upNext();
    const html = `${cur ? `<h3>正在播放</h3><div class="rows" data-list="${cur.key}" style="margin:0">${row(cur, 0, { cover: true })}</div>` : ""}
      <h3 style="margin-top:18px">接下来 · ${up.length} 首${up.length ? `<button data-qclear>清空</button>` : ""}</h3>
      ${up.length ? up.map((t, i) => `<div class="row"><img class="cv" src="${L.album(t.albumId).cover}" alt="" loading="lazy"><button class="row-main" data-qi="${i}" aria-label="跳到：${esc(t.title)}"><span class="tt">${esc(t.title)}</span><span class="fl">《${esc(L.album(t.albumId).title)}》</span></button><button class="ib" data-qx="${i}" aria-label="从队列移除：${esc(t.title)}">${I.close}</button></div>`).join("")
        : `<p class="empty">队列为空</p>`}`;
    lists.forEach((el) => { el.innerHTML = html; });
  }

  // ---------- 全屏下拉关闭 ----------
  // 封面模式、歌词模式都行；先判断方向：往下才接管，横滑、往上、多指、进度条、歌词和播放列表上的拖动都不管
  (() => {
    let sw = null;
    const reset = () => { sw = null; full.style.transition = reduced.matches ? "" : "transform .32s var(--spring)"; full.style.transform = ""; };
    full.addEventListener("touchstart", (e) => {
      if (sw?.dir === "down") reset();   // 拖到一半又放上一根手指：先复位
      sw = null;
      if (e.touches.length !== 1 || e.target.closest(".full-prog, .full-lyr, .full-que")) return;
      sw = { x: e.touches[0].clientX, y: e.touches[0].clientY, t: Date.now(), dy: 0, dir: null };
    }, { passive: true });
    full.addEventListener("touchmove", (e) => {
      if (!sw) return;
      if (e.touches.length !== 1) return reset();
      const dx = e.touches[0].clientX - sw.x, dy = e.touches[0].clientY - sw.y;
      if (!sw.dir) {
        if (Math.abs(dx) < 8 && Math.abs(dy) < 8) return;
        sw.dir = dy > 0 && dy > Math.abs(dx) ? "down" : "other";
      }
      if (sw.dir !== "down") return;
      e.preventDefault();
      sw.dy = Math.max(0, dy);
      full.style.transition = "none";
      full.style.transform = sw.dy ? `translateY(${sw.dy}px)` : "";
    }, { passive: false });
    full.addEventListener("touchend", () => {
      if (!sw || sw.dir !== "down") { sw = null; return; }
      const { dy, t } = sw; sw = null;
      const fast = dy > 50 && dy / (Date.now() - t) > 0.6;
      if (dy > innerHeight * 0.18 || fast) {
        if (reduced.matches) return closeFull();
        full.style.transition = "transform .3s var(--spring)";
        full.style.transform = "translateY(100%)";
        swipeTimer = setTimeout(() => closeFull(), 300);
      } else reset();
    });
    full.addEventListener("touchcancel", () => { if (sw) reset(); });
  })();

  // ---------- 启动 ----------
  L.sync();
  L.loadCached();   // 上次的曲目清单：首屏就有“今天这首”、最近听过、曲目，不等网络
  // 内容区的图片加载好（或失败）才显示，配合 CSS 慢慢浮现
  const imgDone = (e) => { if (e.target.tagName === "IMG") e.target.classList.add("ok"); };
  view.addEventListener("load", imgDone, true);
  view.addEventListener("error", imgDone, true);
  route();
  booted = true;
  reveal1st();
  // 首屏：等第一次渲染完、看得见的封面解码好（最多 0.4 秒）再一起显示，不先露出空壳、灰块再逐张冒出来
  function reveal1st() {
    const vh = innerHeight, imgs = $$("img", view).filter((i) => { const r = i.getBoundingClientRect(); return r.bottom > 0 && r.top < vh; });
    const root = document.documentElement;
    const show = () => { root.classList.add("revealing"); root.classList.remove("booting"); setTimeout(() => root.classList.remove("revealing"), 2500); };
    Promise.race([Promise.all(imgs.map((i) => i.decode().catch(() => {}))), new Promise((r) => setTimeout(r, 400))]).then(show);
  }
  // 启动阶段结束再打开过渡（见 boot.js）：等这次的封面色算出来、直接画上以后（applyCover 里调用），最多等 1 秒
  setTimeout(() => preloadOff(), 1000);
  async function boot(retry) {
    $(".banner").hidden = true;
    loadFailed = false;
    if (retry && !L.ready) rerender();   // 重试时先换回占位；第一次启动 route() 刚画过同样的内容，不再重画一遍
    try { await L.load(); }
    catch (e) {
      if (L.ready) return toast("曲目更新失败，先用上次的清单");   // 有存下的清单，照样能播放
      loadFailed = true; $(".banner").hidden = false; rerender(); return;
    }
    rerender();
  }
  boot();
})();
