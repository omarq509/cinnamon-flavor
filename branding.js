"use strict";
(() => {
  const {client, preview, imageUrl} = CF;
  const key = "cinnamon-menu-branding";
  const defaults = {
    headerName: "CINNAMON\nFLAVOR",
    tagline: "قهوة وحلى، على ذوقك.",
    caption: "منيو سينامون فليفر"
  };
  if (CF.tenant) {
    defaults.headerName = CF.tenant.name;
    defaults.caption = CF.tenant.name.startsWith("منيو ") ? CF.tenant.name : "منيو " + CF.tenant.name;
    const isAdmin = location.pathname.startsWith("/admin/");
    document.title = CF.tenant.name + (isAdmin ? " | لوحة الإدارة" : " | قائمة الطعام");
    const ownerHeading = document.querySelector(".admin-brand > span:last-child");
    if (ownerHeading) ownerHeading.firstChild.nodeValue = CF.tenant.name;
    const loginLogo = document.querySelector(".login-card > img.logo");
    if (loginLogo) { loginLogo.removeAttribute("src"); loginLogo.hidden = true; }
    const publicMenuLink = document.querySelector(".admin-actions a[href='../']");
    if (publicMenuLink) publicMenuLink.href = CF.branchUrl(CF.tenant.published ? "../" : "../?preview=1");
  }
  const imageFields = ["headerLogo", "heroLogo", "heroPhoto", "footerLogo", "trackingLogo"];
  const limits = {headerName: 50, tagline: 120, caption: 60};
  const defaultColor = "#253722";
  const defaultBackgroundColor = "#efebdc";
  const color = (value, fallback = defaultColor) => /^#[0-9a-fA-F]{6}$/.test(value || "") ? value.toLowerCase() : fallback;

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

  function luminance(value) {
    return [1,3,5].map((index, channel) => {
      const n = parseInt(value.slice(index,index+2),16) / 255;
      return (n <= .04045 ? n / 12.92 : ((n + .055) / 1.055) ** 2.4) * [.2126,.7152,.0722][channel];
    }).reduce((sum, channel) => sum + channel, 0);
  }

  function theme(root, values = {}) {
    const primary = color(values.primaryColor);
    const background = color(values.backgroundColor, defaultBackgroundColor);
    const topLight = luminance(primary);
    const backgroundLight = luminance(background);
    const contrast = (Math.max(topLight, backgroundLight) + .05) / (Math.min(topLight, backgroundLight) + .05);
    const target = root === document ? document.documentElement : root;
    target.style.setProperty("--green", primary);
    target.style.setProperty("--on-green", topLight > .179 ? "#17231c" : "#fffdf8");
    target.style.setProperty("--menu-intro-bg", background);
    target.style.setProperty("--menu-intro-text", background === defaultBackgroundColor || contrast >= 4.5
      ? primary : backgroundLight > .179 ? "#17231c" : "#fffdf8");
  }
  function render(root, values = {}, localImages = {}) {
    theme(root, values);
    for (const [name, fallback] of Object.entries(defaults)) {
      const node = root.querySelector(`[data-brand-text="${name}"]`);
      const value = typeof values[name] === "string" ? values[name].slice(0, limits[name]) : fallback;
      node.textContent = value;
      node.hidden = !value;
    }
    for (const name of imageFields) {
      const node = root.querySelector(`[data-brand-image="${name}"]`);
      if (!node) continue;
      const url = localImages[name] || imageUrl(values[name]) || (CF.tenant ? null : node.dataset.defaultSrc);
      if (url && node.getAttribute("src") !== url) node.src = url;
      if (CF.tenant) {
        if (!url) node.removeAttribute("src");
        node.hidden = !url;
      }
      if (name === "headerLogo") {
        node.hidden = !url;
        root.querySelector("[data-brand-emblem]").hidden = !!url;
      }
    }
    const name = root.querySelector('[data-brand-text="headerName"]').textContent.replace(/\s+/g, " ").trim();
    const home = root.querySelector("[data-brand-home]");
    home.setAttribute("aria-label", name || "العودة إلى المنيو");
    if (root === document && CF.tenant?.branchId && home instanceof HTMLAnchorElement) {
      home.href = CF.branchUrl("./");
    }
    for (const field of ["heroLogo", "footerLogo"]) {
      root.querySelector(`[data-brand-image="${field}"]`).alt = name || "شعار المقهى";
    }
    root.querySelector('[data-brand-image="heroPhoto"]').alt = CF.tenant || values.heroPhoto || localImages.heroPhoto ? "صورة واجهة المنيو" : "سينابون من سينامون فليفر";
  }

  window.CFBranding = {defaults, defaultColor, defaultBackgroundColor, color, imageFields, load, save, render, theme};
  if (!document.body.hasAttribute("data-public-branding")) return;
  if (CF.tenant) render(document);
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
