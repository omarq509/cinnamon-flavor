"use strict";
(() => {
  function setting(column, previewKey, defaultValue, preserveOnError = false) {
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
        if (version === revision && !preserveOnError) apply(false, false);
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
  const contactsKey = "cf-cafe-contacts-preview";
  const whatsappKey = "cf-whatsapp-phone-preview";
  const socials = {
    tiktok_url: ["تيك توك", "https://www.tiktok.com/@", "tiktok.com"],
    snapchat_url: ["سناب شات", "https://www.snapchat.com/add/", "snapchat.com"],
    instagram_url: ["إنستغرام", "https://www.instagram.com/", "instagram.com"],
    twitter_url: ["تويتر (X)", "https://x.com/", "x.com", "twitter.com"],
    telegram_url: ["تيليجرام", "https://t.me/", "t.me", "telegram.me"]
  };
  const fields = ["whatsapp_phone", "contact_phone", "contact_email", "website_url", "google_maps_url", ...Object.keys(socials)];
  const contactColumns = [...fields, "google_review_url"].join(",");

  function normalizeGoogleMaps(value, allowReview = false) {
    const text = String(value ?? "").trim();
    if (!text) return null;
    const url = new URL(text);
    if (url.protocol !== "https:" || url.port || url.username || url.password || url.href.length > 2048)
      throw Error("Invalid Google Maps link");

    const host = url.hostname, path = url.pathname;
    const shortMap = host === "maps.app.goo.gl" && /^\/[a-z0-9_-]+\/?$/i.test(path);
    const legacyMap = host === "goo.gl" && /^\/maps\/[a-z0-9_-]+\/?$/i.test(path);
    const directReview = host === "g.page" && /^\/(?:r\/)?[a-z0-9_-]+\/review\/?$/i.test(path);
    const placeReview = host === "search.google.com" && path === "/local/writereview" &&
      Boolean(url.searchParams.get("placeid"));
    const googleMap = /^(?:(?:www|maps)\.)?google\.(?:com|com\.sa)$/.test(host) &&
      (/^\/maps\/(?:place|search)\/.+/.test(path) ||
        (["/", "/maps", "/maps/"].includes(path) && ["cid", "query", "q"].some(key => url.searchParams.has(key))));
    if (!shortMap && !legacyMap && !googleMap && !(allowReview && (directReview || placeReview))) throw Error("Invalid Google Maps link");
    return url.href;
  }

  function normalizeContact(field, value) {
    const text = String(value ?? "").trim();
    if (!text) return null;
    if (field === "google_review_url" || field === "google_maps_url") return normalizeGoogleMaps(text, field === "google_review_url");
    if (field === "whatsapp_phone" || field === "contact_phone") {
      const phone = CF.normalizePhone(text);
      const number = /^0[1-9][0-9]{8}$/.test(phone) ? "966" + phone.slice(1)
        : phone.replace(/^(?:\+|00)/, "");
      if (!/^[1-9][0-9]{6,14}$/.test(number)) throw Error("Invalid phone");
      return number;
    }
    if (field === "contact_email") {
      if (text.length > 254 || !/^[^\s@<>]+@[^\s@<>.]+(?:\.[^\s@<>.]+)+$/.test(text)) throw Error("Invalid email");
      return text;
    }

    const network = socials[field];
    const handle = text.replace(/^@/, "");
    if (network && /^[a-z0-9_][a-z0-9_.-]{0,99}$/i.test(handle)) {
      const [, profilePrefix, ...domains] = network;
      const host = handle.toLowerCase();
      if (!domains.some(domain => host === domain || host.endsWith("." + domain))) return profilePrefix + handle;
    }
    const url = new URL(/^[a-z][a-z0-9+.-]*:/i.test(text) ? text : "https://" + text);
    if (!["http:", "https:"].includes(url.protocol) || url.username || url.password ||
        !url.hostname.includes(".") || url.href.length > 2048) throw Error("Invalid URL");
    if (network && (url.pathname === "/" ||
        !network.slice(2).some(domain => url.hostname === domain || url.hostname.endsWith("." + domain)))) {
      throw Error("Invalid social link");
    }
    return url.href;
  }

  const contacts = {
    previewKey: contactsKey,
    normalize: normalizeContact,
    async load() {
      if (CF.preview) {
        const stored = localStorage.getItem(contactsKey);
        return stored ? JSON.parse(stored) : {whatsapp_phone: localStorage.getItem(whatsappKey)};
      }
      const {data, error} = await CF.client.from("cf_site_settings").select(contactColumns).eq("id", true).single();
      if (error) throw error;
      return data;
    },
    async loadReview() {
      let value;
      if (CF.preview) value = (await contacts.load()).google_review_url;
      else {
        const {data, error} = await CF.client.from("cf_site_settings").select("google_review_url").eq("id", true).single();
        if (error) throw error;
        value = data.google_review_url;
      }
      try { return normalizeGoogleMaps(value, true); }
      catch { return null; }
    },
    async save(values) {
      if (CF.preview) {
        localStorage.setItem(contactsKey, JSON.stringify(values));
        return values;
      }
      const {data, error} = await CF.client.from("cf_site_settings").update(values).eq("id", true).select(contactColumns).single();
      if (error) throw error;
      return data;
    },
    links(values) {
      const links = [];
      for (const field of fields.slice(1)) {
        let value;
        try { value = normalizeContact(field, values[field]); }
        catch { continue; }
        if (!value) continue;
        if (field === "contact_phone") links.push({label: "اتصال", value: "+" + value, href: "tel:+" + value});
        else if (field === "contact_email") links.push({
          label: "البريد الإلكتروني", value, href: "mailto:" + encodeURIComponent(value).replace("%40", "@")
        });
        else if (field === "google_maps_url") links.push({label: "موقع المقهى على خرائط Google", href: value, external: true});
        else links.push({label: socials[field]?.[0] ?? "الموقع الإلكتروني", href: value, external: true});
      }
      return links;
    }
  };
  const statisticsKey = "cf-statistics-reset-preview";
  function previewStatisticsReset() {
    return localStorage.getItem(statisticsKey);
  }
  const statistics = {
    previewReset: previewStatisticsReset,
    includes(value, reset = previewStatisticsReset()) {
      return !reset || Boolean(value && Date.parse(value) >= Date.parse(reset));
    },
    async load() {
      if (CF.preview) return previewStatisticsReset();
      const {data, error} = await CF.client.from("cf_site_settings").select("statistics_reset_at").eq("id", true).single();
      if (error) throw error;
      return data.statistics_reset_at === "-infinity" ? null : data.statistics_reset_at;
    },
    async reset() {
      if (CF.preview) {
        const resetAt = new Date().toISOString();
        localStorage.setItem(statisticsKey, resetAt);
        window.dispatchEvent(new Event("cf-orders-changed"));
        return resetAt;
      }
      const {data, error} = await CF.client.rpc("cf_reset_statistics");
      if (error) throw error;
      return data;
    }
  };
  const englishNumbers = setting("menu_english_numbers", "cf-menu-english-numbers-preview", false);
  englishNumbers.subscribe(CF.setEnglishNumbers);
  window.CFSettings = {
    checkoutVerification: setting("checkout_phone_verification_enabled", "cf-checkout-verification-preview", true),
    couponInput: setting("coupon_input_enabled", "cf-coupon-input-preview", true, true),
    englishNumbers,
    contacts,
    statistics,
    carMinimum,
    carOrders: setting("car_orders_enabled", "cf-car-orders-enabled-preview", true),
    ...setting("ordering_enabled", "cf-ordering-preview", true),
    offers: setting("offers_first", "cf-offers-first-preview", false),
    shifts: setting("cashier_shifts_enabled", "cf-cashier-shifts-enabled-preview", true)
  };
})();
