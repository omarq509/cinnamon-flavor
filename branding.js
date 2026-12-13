"use strict";
(() => {
  const {client, preview, imageUrl} = CF;
  const key = "cinnamon-menu-branding";
  const defaults = {
    headerName: "CINNAMON\nFLAVOR",
    tagline: "قهوة وحلى، على ذوقك.",
    caption: "منيو سينامون فليفر"
  };
  const imageFields = ["headerLogo", "heroLogo", "heroPhoto", "footerLogo"];
  const limits = {headerName: 50, tagline: 120, caption: 60};
  const defaultColor = "#253722";
  function color(value) { return /^#[0-9a-fA-F]{6}$/.test(value || "") ? value : defaultColor; }

  async function load() {
    if (preview) return JSON.parse(localStorage.getItem(key) || "{}");
    if (!client) return {};
    const {data, error} = await client.from("cf_site_settings").select("brand_settings").eq("id", true).single();
    if (error) throw error;
    return data.brand_settings;
  }

  async function save(values) {
    if (preview) {
      localStorage.setItem(key, JSON.stringify(values));
      return;
    }
    const {error} = await client.from("cf_site_settings").update({brand_settings: values}).eq("id", true).select("id").single();
    if (error) throw error;
  }

  function render(root, values = {}, localImages = {}) {
    const primary = color(values.primaryColor);
    const rgb = [1,3,5].map(i => parseInt(primary.slice(i,i+2),16));
    const luminance = rgb.map(v => { const n=v/255; return n<=.04045?n/12.92:((n+.055)/1.055)**2.4; })
      .reduce((sum,v,i)=>sum+v*[.2126,.7152,.0722][i],0);
    const target = root === document ? document.documentElement : root;
    target.style.setProperty("--green",primary);
    target.style.setProperty("--on-green",luminance>.179?"#17231c":"#fffdf8");
    for (const [name, fallback] of Object.entries(defaults)) {
      const node = root.querySelector(`[data-brand-text="${name}"]`);
      const value = typeof values[name] === "string" ? values[name].slice(0, limits[name]) : fallback;
      node.textContent = value;
      node.hidden = !value;
    }
    for (const name of imageFields) {
      const node = root.querySelector(`[data-brand-image="${name}"]`);
      const url = localImages[name] || imageUrl(values[name]) || node.dataset.defaultSrc;
      if (url && node.getAttribute("src") !== url) node.src = url;
      if (name === "headerLogo") {
        node.hidden = !url;
        root.querySelector("[data-brand-emblem]").hidden = !!url;
      }
    }
    const name = root.querySelector('[data-brand-text="headerName"]').textContent.replace(/\s+/g, " ").trim();
    root.querySelector("[data-brand-home]").setAttribute("aria-label", name || "العودة إلى المنيو");
    for (const field of ["heroLogo", "footerLogo"]) {
      root.querySelector(`[data-brand-image="${field}"]`).alt = name || "شعار المقهى";
    }
    root.querySelector('[data-brand-image="heroPhoto"]').alt = values.heroPhoto || localImages.heroPhoto ? "صورة واجهة المنيو" : "سينابون من سينامون فليفر";
  }

  window.CFBranding = {defaults, defaultColor, color, imageFields, load, save, render};
  if (!document.body.hasAttribute("data-public-branding")) return;
  let loading = false;
  async function refresh() {
    if (loading || document.hidden) return;
    loading = true;
    try { render(document, await load()); }
    catch { /* Keep the last displayed design when the connection drops. */ }
    finally { loading = false; }
  }
  refresh();
  window.addEventListener("focus", refresh);
  document.addEventListener("visibilitychange", refresh);
  window.addEventListener("storage", event => { if (event.key === key) refresh(); });
  if (client) setInterval(refresh, 20000);
})();
