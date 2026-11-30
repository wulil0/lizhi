// 方案 C · 名字纪念碑：一屏一首歌。歌名铺满底边、四角放控件、中间走歌词，其余功能从角上打开整屏纸页。
(async function () {
  const L = window.Lizhi, I = window.Icon, esc = L.esc;
  const $ = (s, r = document) => r.querySelector(s);
  const $$ = (s, r = document) => [...r.querySelectorAll(s)];
  const root = document.documentElement;

  $$("[data-act]").forEach((b) => (b.innerHTML = { prev: I.prev, next: I.next, toggle: I.play, shuffle: I.shuffle, repeat: I.repeat, like: I.heart(false) }[b.dataset.act]));
  const lines = $(".lines");
  lines.innerHTML = `<li class="note">正在找唱片……</li>`;
  const data = await L.load();

  // ---------- 纪念碑：歌名按宽度定字号，一行铺满；太长的歌名就让字小一些，但高度不超过三分之一屏 ----------
  const title = $(".title"), span = $(".title span");
  function setTitle(text) {
    if (span.textContent !== text) { span.textContent = text; title.classList.remove("swap"); void title.offsetWidth; title.classList.add("swap"); }
    fit();
  }
  function fit() {
    const narrow = innerWidth <= 600;
    title.style.fontSize = "100px";
    const w = span.getBoundingClientRect().width || 1;
    const avail = title.clientWidth * (narrow ? 1.9 : 1);   // 手机上允许折成两行
    const size = Math.min((avail / w) * 100, innerHeight * (narrow ? 0.2 : 0.34));
    title.style.fontSize = size + "px";
  }
  addEventListener("resize", fit);

  // ---------- 歌词：只显示上一句、这一句和后面三句 ----------
  function draw() {
    const t = L.current(), ls = L.lyrics;
    if (!t) return welcome();
    if (ls === null || ls === undefined) { lines.innerHTML = `<li class="note">歌词在路上……</li>`; return; }
    if (!ls.length) { lines.innerHTML = `<li class="note"><b>${esc(t.title)}</b>这首没有歌词，安静听。</li>`; return; }
    const i = L.line;
    if (i < 0) {
      lines.innerHTML = `<li class="note intro"><b>前奏</b><span class="cd"></span></li>` + ls.slice(0, 3).map((l, j) => `<li data-li="${j}">${esc(l.text || "· · ·")}</li>`).join("");
      return tick();
    }
    const from = Math.max(0, i - 1);
    lines.innerHTML = ls.slice(from, i + 4).map((l, k) => {
      const j = from + k;
      return `<li data-li="${j}" class="${j === i ? "on" : j < i ? "past" : ""}">${esc(l.text || "· · ·")}${j === i ? "<i></i>" : ""}</li>`;
    }).join("");
    tick();
  }
  function tick() {
    const ls = L.lyrics, i = L.line, t = L.time;
    if (!ls || !ls.length) return;
    if (i < 0) { const cd = $(".cd"); if (cd) cd.textContent = `还有 ${L.fmtTime(ls[0].t - t)} 开唱`; return; }
    const end = ls[i + 1] ? ls[i + 1].t : L.length;
    const on = $(".lines li.on"); if (on) on.style.setProperty("--lp", Math.min(100, ((t - ls[i].t) / Math.max(0.5, end - ls[i].t)) * 100) + "%");
  }
  function welcome() {
    const picks = ["2014-1701", "2009-nanjing", "2005-fangao", "2016-ba"].map(L.album).filter(Boolean);
    const fallback = picks.length < 4 ? data.albums.filter((a) => a.type === "录音室专辑").slice(0, 4) : picks;
    lines.innerHTML = `<li class="note welcome"><div><b>二十一张唱片，${L.allTracks().length} 首歌。</b>挑一张开始，或者按空格从第一张听起。正在放的那首歌，名字会占满这块屏幕的底边；在“搜一句”里打一句歌词，就从那一句开始放。</div>
      <div class="picks">${fallback.map((a) => `<button data-play-album="${a.id}"><img src="${a.cover}" alt="">《${esc(a.title)}》<span>${a.year}</span></button>`).join("")}</div></li>`;
  }

  // ---------- 换歌：换底色、换纪念碑 ----------
  L.on("track", async (t) => {
    const a = L.album(t.albumId);
    $(".stage").classList.add("has-track");
    $(".cover img").src = a.cover;
    $(".cover img").alt = `《${a.title}》封面`;
    $(".where").textContent = `《${a.title}》· ${a.year} · 第 ${a.tracks.indexOf(t) + 1} / ${a.tracks.length} 首`;
    setTitle(t.title);
    syncLike();
    document.title = `${t.title} · 李志 · 名字纪念碑（方案 C）`;
    const c = await L.color(a.id);
    root.style.setProperty("--c", L.rgb(L.shade(c, 0.17)));
    root.style.setProperty("--c2", L.rgb(L.shade(c, 0.23)));
    if (!$(".sheet").hidden && sheetName === "albums") openSheet("albums", a.id);
  });
  L.on("lyrics", draw);
  L.on("line", draw);
  L.on("state", (on) => { const b = $('[data-act="toggle"]'); b.innerHTML = on ? I.pause : I.play; b.setAttribute("aria-label", on ? "暂停" : "播放"); });
  L.on("time", ({ t, d }) => {
    d = d || L.length;
    $(".t0").textContent = L.fmtTime(t); $(".t1").textContent = d ? L.fmtTime(d) : "–:––";
    const p = d ? (t / d) * 100 : 0;
    $(".bar").style.setProperty("--p", p + "%"); $(".bar").setAttribute("aria-valuenow", Math.round(p));
    tick();
  });
  L.on("queue", (up) => {
    $(".up-next").textContent = up[0] ? `${up[0].title}${up.length > 1 ? `  +${up.length - 1}` : ""}` : "放完这首就停";
    if (!$(".sheet").hidden && sheetName === "queue") openSheet("queue");
  });
  L.on("modes", () => {
    $('[data-act="shuffle"]').classList.toggle("on", L.shuffle);
    const r = $('[data-act="repeat"]'); r.classList.toggle("on", L.repeat !== "off"); r.innerHTML = L.repeat === "one" ? I.repeatOne : I.repeat;
  });
  L.on("likes", () => { syncLike(); if (!$(".sheet").hidden) $$("[data-like]").forEach((b) => { const on = L.liked(b.dataset.like); b.classList.toggle("liked", on); b.innerHTML = I.heart(on); }); });
  L.on("error", toast);
  function syncLike() { const c = L.current(), on = !!c && L.liked(c.key), b = $('[data-act="like"]'); b.innerHTML = I.heart(on); b.classList.toggle("on", on); b.setAttribute("aria-pressed", on); }

  // 进度条：点哪跳哪（键盘的 ← → 由引擎统一处理）
  const bar = $(".bar");
  bar.addEventListener("click", (e) => { const r = bar.getBoundingClientRect(); L.seek(((e.clientX - r.left) / r.width) * L.length); });

  // ---------- 整屏纸页 ----------
  const sheet = $(".sheet"), body = $(".sheet-body");
  let sheetName = "";
  function openSheet(name, arg) {
    sheetName = name;
    body.innerHTML = sheets[name](arg);
    if (sheet.hidden) { sheet.hidden = false; sheet.scrollTop = 0; }
    const say = $(".say", body);
    if (say) { say.focus(); say.addEventListener("input", (e) => { if (!e.isComposing) $(".hits-wrap").innerHTML = hits(say.value); }); }
  }
  function closeSheet() { sheet.hidden = true; sheetName = ""; }
  $(".close").addEventListener("click", closeSheet);

  const trackList = (a) => `<ol class="tracks" data-list="${a.tracks.map((t) => t.key).join(",")}">${a.tracks.map((t, i) => { const lk = L.liked(t.key);
    return `<li class="${L.current()?.key === t.key ? "now" : ""}"><button class="play" data-i="${i}"><span class="n">${i + 1}</span><span class="tt">${esc(t.title)}<small>${esc(L.firstLine(t.key))}</small></span></button><button class="ib${lk ? " liked" : ""}" data-like="${t.key}" aria-label="喜欢">${I.heart(lk)}</button><button class="ib" data-next="${t.key}" aria-label="下一首放">${I.queue}</button></li>`; }).join("")}</ol>`;
  const hl = (s, q) => esc(s).replace(new RegExp(q.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "gi"), (m) => `<mark>${m}</mark>`);
  function hits(q) {
    q = q.trim();
    if (!q) return `<p class="hint">打一句记得的歌词，点结果就从那一句开始放。也可以打歌名或专辑名。</p>`;
    const r = L.search(q, 40);
    const items = [
      ...r.lines.map((h) => { const t = L.track(h.key); return `<li><button data-line-key="${h.key}" data-line="${esc(h.line)}"><q>${hl(h.line, q)}</q><span>${esc(t.title)} ·《${esc(L.album(t.albumId).title)}》</span></button></li>`; }),
      ...r.tracks.map((t) => `<li><button data-play-key="${t.key}"><q>${hl(t.title, q)}</q><span>歌名 ·《${esc(L.album(t.albumId).title)}》</span></button></li>`),
      ...r.albums.map((a) => `<li><button data-show-album="${a.id}"><q>《${hl(a.title, q)}》</q><span>唱片 · ${a.year}</span></button></li>`),
    ];
    return items.length ? `<p class="hint">${r.lines.length} 句歌词、${r.tracks.length} 首歌名、${r.albums.length} 张唱片里有“${esc(q)}”。</p><ul class="hits">${items.join("")}</ul>` : `<p class="hint">没有找到“${esc(q)}”。少打几个字试试。</p>`;
  }
  const sheets = {
    albums(sel) {
      const a = L.album(sel) || L.album(L.current()?.albumId) || data.albums[0];
      return `<h2>唱片</h2><div class="shelf">
        <div class="wall">${data.albums.map((x) => `<button class="${x.id === a.id ? "sel" : ""}" data-show-album="${x.id}"><img src="${x.cover}" alt="" loading="lazy">《${esc(x.title)}》<br><span>${x.year} · ${esc(x.type.replace("专辑", ""))}</span></button>`).join("")}</div>
        <section class="pick" aria-label="《${esc(a.title)}》"><div class="pick-head"><img src="${a.coverLarge}" alt=""><div><b>${esc(a.title)}</b><span>${esc(a.type)} · ${a.year} · ${a.tracks.length} 首${a.note ? ` · ${esc(a.note)}` : ""}</span></div></div>
          ${a.tracks.length ? `<button class="go" data-play-album="${a.id}">${I.play}放这张</button><button class="go alt" data-shuffle-album="${a.id}">${I.shuffle}打乱</button>${trackList(a)}` : `<p class="hint">这张还没有音源。</p>`}</section></div>`;
    },
    album() { return sheets.albums(L.current()?.albumId); },
    search() { return `<h2>搜一句</h2><input class="say" type="search" placeholder="比如：天空没有方向" autocomplete="off"><div class="hits-wrap">${hits("")}</div>`; },
    places() {
      return `<h2>地方</h2><div class="cities">${data.places.map((p) => `<section><b>${esc(p.city)}</b><p>${esc(p.text)}</p>${p.items.map((it) => {
        const name = it.split(" ·")[0].replace(/[《》]/g, ""); const t = L.allTracks().find((x) => x.title === name); const al = data.albums.find((x) => x.title === name);
        return t ? `<button data-play-key="${t.key}">▶ ${esc(it)}</button>` : al ? `<button data-show-album="${al.id}">${esc(it)}</button>` : `<span>${esc(it)}</span>`; }).join("")}</section>`).join("")}</div>`;
    },
    timeline() {
      return `<h2>年表</h2><ol class="years">${data.timeline.map((y) => { const as = data.albums.filter((a) => String(a.year) === String(y.year));
        return `<li><b>${esc(y.year)}</b><span>${esc(y.text)}</span><span class="cv">${as.map((a) => `<button data-show-album="${a.id}" aria-label="《${esc(a.title)}》"><img src="${a.cover}" alt=""></button>`).join("")}</span></li>`; }).join("")}</ol>`;
    },
    queue() {
      const up = L.upNext(), cur = L.current();
      return `<h2>接下来</h2>${cur ? `<p class="hint">正在放《${esc(cur.title)}》。点一首直接跳过去。</p>` : ""}
        ${up.length ? `<ol class="tracks">${up.map((t, i) => `<li><button class="play" data-qi="${i}"><span class="n">${i + 1}</span><span class="tt">${esc(t.title)}<small>《${esc(L.album(t.albumId).title)}》</small></span></button><span></span><button class="ib" data-qx="${i}" aria-label="移出队列">${I.close}</button></li>`).join("")}</ol>
          <button class="go alt" data-qclear>清空队列</button>` : `<p class="hint">队列是空的，放完这首就停。在“唱片”里点曲目右边的按钮，可以把歌排到下一首。</p>`}
        <h3>喜欢的歌 · ${L.likedKeys().length}</h3>${L.likedKeys().length ? `<button class="go" data-play-liked>${I.play}放喜欢的歌</button>` : `<p class="hint">播放时点左下角的心。</p>`}`;
    },
  };

  // ---------- 点击 ----------
  document.addEventListener("click", (e) => {
    const t = e.target.closest("button, a, li[data-li]");
    if (!t) return;
    if (t.dataset.open !== undefined) { e.preventDefault(); return t.dataset.open ? openSheet(t.dataset.open) : closeSheet(); }
    if (t.dataset.act) return act(t.dataset.act);
    if (t.dataset.li) return L.seekLine(+t.dataset.li);
    if (t.dataset.playAlbum) { L.playAlbum(t.dataset.playAlbum); return closeSheet(); }
    if (t.dataset.shuffleAlbum) { L.shuffleAlbum(t.dataset.shuffleAlbum); return closeSheet(); }
    if (t.dataset.playKey) { L.playTrack(t.dataset.playKey); return closeSheet(); }
    if (t.dataset.showAlbum) return openSheet("albums", t.dataset.showAlbum);
    if (t.dataset.lineKey) { L.playFromLine(t.dataset.lineKey, t.dataset.line); closeSheet(); return toast("从这一句开始"); }
    if (t.dataset.like) return L.toggleLike(t.dataset.like);
    if (t.dataset.next) { L.playNext(t.dataset.next); return toast(`下一首放《${L.track(t.dataset.next).title}》`); }
    if (t.dataset.qi != null) { L.jumpInQueue(+t.dataset.qi); return closeSheet(); }
    if (t.dataset.qx != null) return L.removeFromQueue(+t.dataset.qx);
    if ("qclear" in t.dataset) return L.clearQueue();
    if ("playLiked" in t.dataset) { L.playKeys(L.likedKeys()); return closeSheet(); }
    if (t.classList.contains("play") && t.dataset.i != null) { L.playKeys(t.closest("[data-list]").dataset.list.split(","), +t.dataset.i); return closeSheet(); }
  });
  document.addEventListener("keydown", (e) => {
    if (e.key === "Escape" && !sheet.hidden) closeSheet();
  });
  function act(a) {
    if (a === "toggle") L.toggle();
    else if (a === "prev") L.prev();
    else if (a === "next") L.next();
    else if (a === "shuffle") { L.toggleShuffle(); toast(L.shuffle ? "打乱顺序" : "按顺序放"); }
    else if (a === "repeat") { L.cycleRepeat(); toast({ off: "不循环", all: "整列循环", one: "这首循环" }[L.repeat]); }
    else if (a === "like") { const c = L.current(); if (c) { L.toggleLike(c.key); toast(L.liked(c.key) ? "放进喜欢的歌" : "从喜欢的歌里拿掉"); } }
  }
  let tt;
  function toast(msg) { const el = $(".toast"); el.textContent = msg; el.classList.add("show"); clearTimeout(tt); tt = setTimeout(() => el.classList.remove("show"), 1600); }

  $(".where").textContent = "非官方乐迷档案 · 改版方案 C";
  setTitle("李志");
  draw();
  L.sync();
})();
