// 首屏之前执行（紧跟在 .ambient 后面的第一个脚本）：先把上次的封面色、模糊背景图和侧栏状态放好，并关掉启动阶段的过渡，
// 避免刷新时先画一遍默认灰底、空背景、展开的侧栏，再变色、再出图、再收起（看着像闪一下）。app.js 启动完成后去掉 .preload
(() => {
  const root = document.documentElement;
  root.classList.add("preload", "booting");   // booting：首屏渲染完之前先只露出背景（app.js 的 reveal1st 去掉）
  try {
    const p = JSON.parse(localStorage.getItem("lz.paint") || "null");
    if (p) for (const k of ["--cover", "--veil-a", "--full-c"]) if (p[k]) root.style.setProperty(k, p[k]);
    const amb = localStorage.getItem("lz.amb"), img = document.querySelector(".ambient img");
    if (amb && img) { img.src = amb; img.classList.add("on"); }
    if (localStorage.getItem("lz.collapsed") === "1") document.body.classList.add("collapsed");
  } catch {}
})();
