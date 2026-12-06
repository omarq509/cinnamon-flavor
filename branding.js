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

  window.CFBranding = {defaults, imageFields, load, save, render};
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
