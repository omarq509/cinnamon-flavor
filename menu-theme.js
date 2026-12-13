"use strict";
(() => {
  const key = "cinnamon-menu-appearance";
  const system = typeof matchMedia === "function" ? matchMedia("(prefers-color-scheme: dark)") : null;
  const root = document.documentElement;
  let preference = null;
  function read() {
    try {
      const mode = localStorage.getItem(key);
      return mode === "dark" || mode === "light" ? mode : null;
    } catch { return null; }
  }
  function refresh() {
    const mode = preference ?? (system?.matches ? "dark" : "light");
    root.dataset.menuTheme = mode;
    for (const button of document.querySelectorAll("[data-theme-toggle]")) {
      button.setAttribute("aria-pressed", String(mode === "dark"));
      button.title = mode === "dark" ? "التبديل إلى الوضع الفاتح" : "التبديل إلى الوضع الداكن";
    }
    const meta = document.querySelector('meta[name="theme-color"]');
    if (meta) meta.content = mode === "dark" ? "#131b15" : "#253722";
  }
  preference = read();
  refresh();
  document.addEventListener("DOMContentLoaded", refresh, {once:true});
  document.addEventListener("click", event => {
    if (!event.target.closest?.("[data-theme-toggle]")) return;
    preference = root.dataset.menuTheme === "dark" ? "light" : "dark";
    try { localStorage.setItem(key, preference); } catch {}
    refresh();
  });
  system?.addEventListener?.("change", () => { if (preference === null) refresh(); });
  window.addEventListener("storage", event => {
    if (event.key === key || event.key === null) { preference = read(); refresh(); }
  });
  window.CFMenuTheme = {refresh};
})();
