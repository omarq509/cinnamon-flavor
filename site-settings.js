"use strict";
(() => {
  function setting(column, previewKey, defaultValue) {
    let enabled = false, ready = false, revision = 0, watching = false;
    const listeners = new Set();
    function apply(value, valid = true) {
      const changed = enabled !== value || ready !== valid;
      enabled = value;
      ready = valid;
      if (changed) for (const listener of listeners) listener(enabled);
      return enabled;
    }
    async function load() {
      const version = ++revision;
      try {
        let value;
        if (CF.preview) {
          const stored = localStorage.getItem(previewKey);
          value = stored === null ? defaultValue : stored === "true";
        } else {
          if (!CF.client) throw Error("الاتصال غير متاح.");
          const {data, error} = await CF.client.from("cf_site_settings")
            .select(column).eq("id", true).single();
          if (error || typeof data?.[column] !== "boolean") throw error || Error("تعذر قراءة الإعداد.");
          value = data[column];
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
          .update({[column]: value}).eq("id", true).select(column).single();
        if (error || data?.[column] !== value) throw error || Error("تعذر حفظ الإعداد.");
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
    return {load, save, watch, enabled: () => enabled, ready: () => ready,
      subscribe(listener) { listeners.add(listener); return () => listeners.delete(listener); }};
  }
  const minimumKey = "cf-car-min-local-orders-preview";
  const carMinimum = {
    async load() {
      if (CF.preview) return Number(localStorage.getItem(minimumKey) ?? 4);
      const {data, error} = await CF.client.from("cf_site_settings").select("car_min_local_orders").eq("id", true).single();
      if (error) throw error;
      return data.car_min_local_orders;
    },
    async save(value) {
      if (CF.preview) {
        localStorage.setItem(minimumKey, String(value));
        return value;
      }
      const {data, error} = await CF.client.from("cf_site_settings")
        .update({car_min_local_orders: value}).eq("id", true).select("car_min_local_orders").single();
      if (error) throw error;
      return data.car_min_local_orders;
    }
  };
  window.CFSettings = {
    carMinimum,
    ...setting("ordering_enabled", "cf-ordering-preview", true),
    offers: setting("offers_first", "cf-offers-first-preview", false),
    shifts: setting("cashier_shifts_enabled", "cf-cashier-shifts-enabled-preview", true)
  };
})();
