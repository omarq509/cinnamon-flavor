"use strict";
(() => {
  let enabled = false, ready = false, revision = 0, watching = false;
  const listeners = new Set();
  const previewKey = "cf-ordering-preview";
  function apply(value, valid = true) {
    const changed = enabled !== value || ready !== valid;
    enabled = value; ready = valid;
    if (changed) for (const listener of listeners) listener(enabled);
    return enabled;
  }
  async function load() {
    const version = ++revision;
    try {
      let value;
      if (CF.preview) value = localStorage.getItem(previewKey) !== "false";
      else {
        if (!CF.client) throw Error("الاتصال غير متاح.");
        const {data, error} = await CF.client.from("cf_site_settings")
          .select("ordering_enabled").eq("id", true).single();
        if (error || typeof data?.ordering_enabled !== "boolean") throw error || Error("تعذر قراءة الإعداد.");
        value = data.ordering_enabled;
      }
      return version === revision ? apply(value) : enabled;
    } catch (error) {
      if (version === revision) apply(false, false);
      throw error;
    }
  }
  async function save(value) {
    if (typeof value !== "boolean") throw Error("إعداد غير صحيح.");
    ++revision;
    if (CF.preview) localStorage.setItem(previewKey, String(value));
    else {
      const {data, error} = await CF.client.from("cf_site_settings")
        .update({ordering_enabled: value}).eq("id", true).select("ordering_enabled").single();
      if (error || data?.ordering_enabled !== value) throw error || Error("تعذر حفظ الإعداد.");
    }
    ++revision;
    return apply(value);
  }
  function watch() {
    if (watching) return;
    watching = true;
    const refresh = () => { if (!document.hidden) load().catch(() => {}); };
    document.addEventListener("visibilitychange", refresh);
    window.addEventListener("focus", refresh);
    window.addEventListener("online", refresh);
    window.addEventListener("storage", event => { if (event.key === previewKey) refresh(); });
    setInterval(refresh, 10000);
  }
  window.CFSettings = {load, save, watch, enabled: () => enabled, ready: () => ready,
    subscribe(listener) { listeners.add(listener); return () => listeners.delete(listener); }};
})();
