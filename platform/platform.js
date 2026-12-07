"use strict";
(() => {
  const byId = id => document.getElementById(id);
  const login = byId("login-form");
  const period = byId("period-form");
  const editor = byId("store-form");
  const dialog = byId("store-dialog");
  const sms = byId("sms-form");
  const params = new URLSearchParams(location.search);
  const dateFormatter = new Intl.DateTimeFormat("sv-SE", {timeZone: "Asia/Riyadh"});
  const numbers = new Intl.NumberFormat("ar-SA");
  const money = new Intl.NumberFormat("ar-SA", {style: "currency", currency: "SAR"});
  const plans = {menu: "المنيو", orders: "المنيو والطلبات", complete: "الباقة الكاملة"};
  const kinds = {cafe: "مقهى", restaurant: "مطعم"};
  const authErrors = {
    invalid_credentials: "البريد الإلكتروني أو كلمة المرور غير صحيحة.",
    email_not_confirmed: "فعّل بريدك من رسالة Supabase قبل تسجيل الدخول.",
    over_request_rate_limit: "محاولات كثيرة. انتظر قليلًا وحاول مرة أخرى.",
    over_email_send_rate_limit: "تعذّر إرسال رسالة التفعيل الآن. حاول لاحقًا.",
    weak_password: "اختر كلمة مرور أقوى."
  };
  const storeErrors = {
    ML_FORBIDDEN: "حسابك ما عنده صلاحية لهذا الإجراء.",
    ML_OWNER_NOT_FOUND: "بريد المالك يحتاج حسابًا مفعّلًا أولًا.",
    ML_INVALID_STORE: "راجع الاسم والمعرّف ورابط الشعار.",
    ML_INVALID_CATALOG: "راجع بيانات الأصناف والأسعار.",
    ML_SLUG_FIXED: "معرّف الرابط ثابت بعد إنشاء المنشأة.",
    ML_INVALID_PERIOD: "اختر فترة صحيحة لا تتجاوز سنة.",
    ML_INVALID_USAGE: "أدخل عددًا صحيحًا وتاريخًا لا يتجاوز اليوم."
  };
  let client;
  let overview = {stores: [], platform_admin: false};
  let editing = null;
  let reportRequest = 0;
  let reporting = false;
  let signingUp = false;

  function node(tag, text, className) {
    const element = document.createElement(tag);
    if (text !== undefined) element.textContent = text;
    if (className) element.className = className;
    return element;
  }

  function message(id, text = "", error = false) {
    const element = byId(id);
    element.hidden = !text;
    element.textContent = text;
    element.classList.toggle("error", error);
  }

  function errorText(error) {
    if (error.code === "23505") return "معرّف الرابط مستخدم لمنشأة ثانية.";
    return storeErrors[error.message] || "تعذّر تنفيذ الإجراء. حاول مرة أخرى.";
  }

  function httpsUrl(value) {
    try {
      const url = new URL(value);
      if (url.protocol === "https:" && !url.username && !url.password) return url.href;
    } catch {}
    return null;
  }

  async function rpc(name, args) {
    const {data, error} = await client.rpc(name, args);
    if (error) throw error;
    return data;
  }

  function dayCount(from, to) {
    return (Date.parse(to) - Date.parse(from)) / 86400000 + 1;
  }

  function formatCount(value) {
    return value == null ? "—" : numbers.format(value);
  }

  function metric(label, value, note) {
    const card = node("div", undefined, "metric");
    card.append(node("span", label), node("strong", value));
    if (note) card.append(node("small", note));
    return card;
  }

  function renderedPeriod() {
    const from = period.elements.from.value;
    const to = period.elements.to.value;
    return {from, to, days: dayCount(from, to)};
  }

  function portalUrl(slug) {
    const url = new URL("./", location.href);
    url.searchParams.set("store", slug);
    return url.href;
  }

  function storeUrl(store) {
    return httpsUrl(store.public_url) || portalUrl(store.slug);
  }

  function smsNote(store, days) {
    if (!store.sms_days) return "بانتظار بيانات المزود";
    return "أيام مسجّلة " + formatCount(store.sms_days) + " من " + formatCount(days);
  }

  function drawTotals() {
    const stores = overview.stores;
    const orderStores = stores.filter(store => store.orders != null);
    const smsStores = stores.filter(store => store.sms_used != null);
    const sum = (rows, key) => rows.reduce((total, row) => total + Number(row[key]), 0);
    byId("totals").replaceChildren(
      metric("المنشآت", formatCount(stores.length), formatCount(stores.filter(store => store.status === "live").length) + " منشورة"),
      metric("طلبات المنيو", orderStores.length ? formatCount(sum(orderStores, "orders")) : "—",
        orderStores.length ? "المنشآت المرتبطة بالطلبات " + formatCount(orderStores.length) : "بانتظار الربط"),
      metric("الطلبات المسلّمة", orderStores.length ? formatCount(sum(orderStores, "delivered")) : "—"),
      metric("الرسائل المسجّلة", smsStores.length ? formatCount(sum(smsStores, "sms_used")) : "—",
        smsStores.length ? "من الإدخالات المسجّلة في الفترة" : "بانتظار بيانات المزود")
    );
  }

  function drawStores() {
    const phrase = byId("search").value.trim().toLowerCase();
    const stores = overview.stores.filter(store => [store.name, store.slug].some(value => value.toLowerCase().includes(phrase)));
    const {days} = renderedPeriod();
    byId("stores").replaceChildren(...stores.map(store => {
      const card = node("article", undefined, "panel store-card");
      const identity = node("div");
      const description = kinds[store.kind] + " · " + plans[store.plan];
      identity.append(node("h3", store.name), node("small", description),
        node("span", store.status === "live" ? "منشور" : "مسودة", "badge " + store.status));
      const order = node("div");
      order.append(node("small", "طلبات المنيو"), node("strong", formatCount(store.orders)));
      const usage = node("div");
      usage.append(node("small", "الرسائل المسجّلة"), node("strong", formatCount(store.sms_used)),
        node("small", smsNote(store, days)));
      const open = node("button", "فتح المنشأة", "button secondary");
      open.type = "button";
      open.addEventListener("click", () => openStore(store));
      card.append(identity, order, usage, open);
      return card;
    }));
    if (!stores.length) byId("stores").append(node("p", phrase ? "ما فيه منشآت مطابقة للبحث." : "ما فيه منشآت مرتبطة بحسابك.", "panel muted"));
  }

  async function loadOverview() {
    const request = ++reportRequest;
    const {from, to, days} = renderedPeriod();
    if (!Number.isFinite(days) || days < 1 || days > 367) {
      message("dashboard-message", storeErrors.ML_INVALID_PERIOD, true);
      return false;
    }
    reporting = true;
    message("dashboard-message", "جارٍ تحميل الأرقام…");
    try {
      const result = await rpc("ml_store_overview", {p_start: from, p_end: to});
      if (request !== reportRequest) return false;
      overview = result;
      byId("add-store").hidden = !overview.platform_admin;
      drawTotals();
      drawStores();
      message("dashboard-message");
      return true;
    } catch (error) {
      if (request === reportRequest) message("dashboard-message", errorText(error), true);
      return false;
    } finally {
      if (request === reportRequest) reporting = false;
    }
  }

  function appendProduct(product = {}) {
    const row = byId("product-row").content.firstElementChild.cloneNode(true);
    for (const key of ["name", "category", "price", "options", "note"]) {
      row.querySelector('[name="product-' + key + '"]').value = product[key] ?? "";
    }
    row.querySelector(".remove-product").addEventListener("click", () => row.remove());
    byId("products").append(row);
  }

  function drawStoreMetrics(store) {
    const area = byId("store-metrics");
    area.hidden = !store;
    if (!store) return;
    const {days} = renderedPeriod();
    area.replaceChildren(
      metric("طلبات المنيو", formatCount(store.orders), store.orders == null ? "بانتظار الربط" : ""),
      metric("مسلّمة", formatCount(store.delivered)),
      metric("مبيعات الطلبات المسلّمة", store.sales_halalas == null ? "—" : money.format(store.sales_halalas / 100)),
      metric("جوالات مختلفة", formatCount(store.customers)),
      metric("الرسائل المسجّلة", formatCount(store.sms_used), smsNote(store, days)),
      metric("حسابات المنشأة", formatCount(store.members))
    );
  }

  function drawQr(url) {
    const code = qrcode(0, "M");
    code.addData(url);
    code.make();
    const canvas = byId("qr-code");
    const count = code.getModuleCount();
    const size = 8, border = 4;
    canvas.width = canvas.height = (count + border * 2) * size;
    const context = canvas.getContext("2d");
    context.fillStyle = "#fff";
    context.fillRect(0, 0, canvas.width, canvas.height);
    context.fillStyle = "#162d24";
    for (let row = 0; row < count; row++) {
      for (let column = 0; column < count; column++) {
        if (code.isDark(row, column)) context.fillRect((column + border) * size, (row + border) * size, size, size);
      }
    }
    byId("download-qr").href = canvas.toDataURL("image/png");
  }

  function displayLinks(store) {
    byId("store-links").hidden = !store;
    message("link-message");
    if (!store) return;
    const url = storeUrl(store);
    byId("preview-link").href = url;
    byId("preview-link").textContent = store.status === "draft" ? "معاينة المسودة" : "فتح المنيو";
    const ownerLink = byId("store-admin-link");
    const direct = new URL("./", location.href);
    direct.searchParams.set("manage", store.slug);
    const adminUrl = httpsUrl(store.admin_url) || direct.href;
    ownerLink.hidden = !adminUrl;
    if (adminUrl) ownerLink.href = adminUrl;
    byId("copy-menu").hidden = store.status !== "live";
    byId("qr-details").hidden = store.status !== "live";
    byId("qr-details").open = false;
  }

  function populateStore(store) {
    const isAdmin = overview.platform_admin;
    const legacy = store?.legacy === true;
    byId("store-title").textContent = store?.name || "إضافة منشأة";
    for (const [name, initial] of Object.entries({name: "", slug: "", kind: "cafe", plan: "menu", status: "draft", contact: ""})) {
      editor.elements[name].value = store?.[name] ?? initial;
    }
    editor.elements.slug.readOnly = Boolean(store);
    editor.elements.name.readOnly = legacy && !isAdmin;
    editor.elements.kind.disabled = legacy || !isAdmin;
    editor.elements.plan.disabled = !isAdmin;
    editor.elements.status.disabled = legacy || !isAdmin;
    byId("assign-owner").hidden = !isAdmin || legacy;
    editor.elements.owner.value = "";
    editor.elements.owner.disabled = !isAdmin || legacy;
    byId("owners-list").hidden = !store?.owners?.length;
    byId("owners-list").textContent = store?.owners?.length ? "المالكون · " + store.owners.join("، ") : "";
    byId("catalog-fields").hidden = byId("catalog-fields").disabled = legacy;
    editor.elements.color.value = store?.appearance?.color || "#254234";
    editor.elements.logo.value = store?.appearance?.logo || "";
    byId("products").replaceChildren();
    if (!legacy) (store?.catalog || []).forEach(appendProduct);
    byId("save-store").hidden = legacy && !isAdmin;
    const connection = byId("store-connections");
    connection.hidden = !store;
    connection.textContent = legacy
      ? [["استقبال الطلبات", store.ordering_enabled], ["طلبات السيارة", store.car_orders_enabled], ["الولاء", store.loyalty_enabled]]
        .map(([label, enabled]) => label + " " + (enabled ? "مفعّل" : "متوقف")).join(" · ")
      : "المنيو متاح للعرض بعد النشر. استقبال الطلبات والولاء بانتظار الربط لهذه المنشأة.";
    drawStoreMetrics(store);
    displayLinks(store);
    sms.hidden = !isAdmin || !store;
    sms.elements.date.max = dateFormatter.format(new Date());
    sms.elements.date.value = sms.elements.date.max;
    sms.elements.used.value = "";
    message("store-message");
    message("sms-message");
  }

  function openStore(store = null) {
    if (!store && !overview.platform_admin) return;
    editing = store?.id ?? null;
    populateStore(store);
    dialog.showModal();
  }

  function collectCatalog() {
    return [...byId("products").children].map(row => Object.fromEntries(
      ["name", "category", "price", "options", "note"].map(key => [key, row.querySelector('[name="product-' + key + '"]').value.trim()])
    ));
  }

  editor.addEventListener("submit", async event => {
    event.preventDefault();
    const save = byId("save-store");
    if (save.disabled || save.hidden) return;
    save.disabled = true;
    message("store-message");
    try {
      const read = name => editor.elements[name].value.trim();
      const logo = read("logo");
      if (logo && !httpsUrl(logo)) throw Error("ML_INVALID_STORE");
      const id = await rpc("ml_save_store", {
        p_store: editing, p_name: read("name"), p_slug: read("slug"), p_kind: read("kind"),
        p_plan: read("plan"), p_status: read("status"), p_owner: read("owner"),
        p_appearance: {color: read("color"), logo}, p_contact: read("contact"), p_catalog: collectCatalog()
      });
      editing = id;
      if (await loadOverview()) {
        const saved = overview.stores.find(store => store.id === id);
        if (saved) populateStore(saved);
      }
      message("store-message", "تم حفظ المنشأة.");
    } catch (error) {
      message("store-message", errorText(error), true);
    } finally {
      save.disabled = false;
    }
  });

  sms.addEventListener("submit", async event => {
    event.preventDefault();
    const save = sms.querySelector('button[type="submit"],button:not([type])');
    if (!editing || save.disabled || !overview.platform_admin) return;
    save.disabled = true;
    try {
      await rpc("ml_record_sms_usage", {p_store: editing, p_date: sms.elements.date.value, p_used: sms.elements.used.valueAsNumber});
      if (await loadOverview()) {
        const store = overview.stores.find(row => row.id === editing);
        if (store) drawStoreMetrics(store);
      }
      message("sms-message", "تم حفظ العدد لهذا اليوم.");
    } catch (error) {
      message("sms-message", errorText(error), true);
    } finally {
      save.disabled = false;
    }
  });

  async function openDashboard() {
    byId("login-panel").hidden = true;
    byId("dashboard").hidden = false;
    byId("sign-out").hidden = false;
    if (await loadOverview() && params.has("manage")) {
      const store = overview.stores.find(row => row.slug === params.get("manage"));
      if (store) openStore(store);
    }
  }

  function accountMode(signup) {
    signingUp = signup;
    byId("login-title").textContent = signup ? "إنشاء حساب مالك" : "دخول الإدارة";
    byId("login-submit").textContent = signup ? "إنشاء الحساب" : "دخول";
    byId("account-mode").textContent = signup ? "العودة للدخول" : "إنشاء حساب مالك";
    login.elements.password.autocomplete = signup ? "new-password" : "current-password";
    login.elements.password.minLength = signup ? 8 : 0;
    login.elements.password.value = "";
    message("login-message");
  }

  byId("account-mode").addEventListener("click", () => accountMode(!signingUp));
  login.addEventListener("submit", async event => {
    event.preventDefault();
    const submit = byId("login-submit");
    if (!client || submit.disabled) return;
    submit.disabled = byId("account-mode").disabled = true;
    message("login-message");
    try {
      const credentials = {email: login.elements.email.value.trim(), password: login.elements.password.value};
      if (signingUp) {
        const {error} = await client.auth.signUp(credentials);
        if (error) throw error;
        accountMode(false);
        message("login-message", "أكّد بريدك من رسالة التفعيل. بعدها يقدر مدير المنصة يربط الحساب بمنشأتك.");
        return;
      }
      const {error} = await client.auth.signInWithPassword(credentials);
      if (error) throw error;
      login.reset();
      await openDashboard();
    } catch (error) {
      message("login-message", authErrors[error.code] || "تعذّر تسجيل الدخول. حاول مرة أخرى.", true);
    } finally {
      submit.disabled = byId("account-mode").disabled = false;
    }
  });

  byId("sign-out").addEventListener("click", async () => {
    const {error} = await client.auth.signOut({scope: "local"});
    if (error) return message("dashboard-message", "تعذّر تسجيل الخروج.", true);
    ++reportRequest;
    if (dialog.open) dialog.close();
    overview = {stores: [], platform_admin: false};
    byId("stores").replaceChildren();
    byId("totals").replaceChildren();
    byId("dashboard").hidden = true;
    byId("sign-out").hidden = true;
    byId("login-panel").hidden = false;
  });

  period.addEventListener("submit", event => {
    event.preventDefault();
    if (!reporting) loadOverview();
  });
  byId("search").addEventListener("input", drawStores);
  byId("add-store").addEventListener("click", () => openStore());
  function savingStore() {
    return byId("save-store").disabled || sms.querySelector("button").disabled;
  }
  byId("close-store").addEventListener("click", () => {
    if (!savingStore()) dialog.close();
  });
  dialog.addEventListener("cancel", event => {
    if (savingStore()) event.preventDefault();
  });
  byId("add-product").addEventListener("click", () => {
    if (byId("products").children.length < 300) appendProduct();
  });
  byId("copy-menu").addEventListener("click", async () => {
    try {
      await navigator.clipboard.writeText(byId("preview-link").href);
      message("link-message", "تم نسخ رابط المنيو.");
    } catch {
      message("link-message", "تعذّر النسخ. افتح المنيو وانسخ الرابط من شريط المتصفح.", true);
    }
  });
  byId("qr-details").addEventListener("toggle", event => {
    if (event.currentTarget.open) drawQr(byId("preview-link").href);
  });

  async function renderPublic(slug) {
    byId("public-menu").hidden = false;
    byId("site-label").textContent = "المنيو";
    byId("public-brand").hidden = true;
    try {
      const {data: {session}} = await client.auth.getSession();
      if (session && session.expires_at * 1000 < Date.now()) await client.auth.refreshSession();
      const store = await rpc("ml_public_menu", {p_slug: slug});
      if (!store) {
        message("menu-status", "هذا المنيو غير منشور أو الرابط غير صحيح.");
        return;
      }
      const legacy = httpsUrl(store.public_url);
      if (legacy) {
        location.replace(legacy);
        return;
      }
      document.title = store.name + " · منيو لك";
      byId("menu-name").textContent = store.name;
      byId("menu-contact").textContent = store.contact;
      byId("menu-contact").hidden = !store.contact;
      const color = store.appearance?.color;
      if (/^#[0-9a-f]{6}$/i.test(color)) {
        const brand = byId("public-brand");
        brand.style.setProperty("--menu-color", color);
        const [red, green, blue] = color.slice(1).match(/../g).map(component => parseInt(component, 16));
        const luminance = [red, green, blue].map(channel => {
          const value = channel / 255;
          return value <= .04045 ? value / 12.92 : ((value + .055) / 1.055) ** 2.4;
        });
        const brightness = luminance[0] * .2126 + luminance[1] * .7152 + luminance[2] * .0722;
        brand.style.color = brightness >= .18 ? "#121b16" : "#fff";
      }
      const image = httpsUrl(store.appearance?.logo);
      if (image) {
        byId("public-logo").src = image;
        byId("public-logo").hidden = false;
      }
      byId("public-brand").hidden = false;
      const categories = new Map();
      for (const product of store.catalog) {
        if (!categories.has(product.category)) categories.set(product.category, []);
        categories.get(product.category).push(product);
      }
      byId("menu-catalog").replaceChildren(...[...categories].map(([category, products]) => {
        const section = node("section", undefined, "panel menu-section");
        section.append(node("h2", category));
        for (const product of products) {
          const item = node("article", undefined, "menu-item");
          const description = node("div");
          description.append(node("h3", product.name));
          if (product.note) description.append(node("p", product.note, "muted"));
          if (product.options) description.append(node("p", product.options, "muted"));
          item.append(description, node("strong", money.format(product.price)));
          section.append(item);
        }
        return section;
      }));
      if (!categories.size) message("menu-status", "لم تُضف الأصناف بعد.");
    } catch {
      message("menu-status", "تعذّر تحميل المنيو. حاول مرة أخرى.", true);
    }
  }

  async function start() {
    const config = window.CF_CONFIG;
    if (!config?.supabaseUrl || !config?.supabaseKey || !window.supabase) {
      byId("login-panel").hidden = false;
      message("login-message", "الاتصال بخدمة المنصة غير متاح.", true);
      return;
    }
    client = window.supabase.createClient(config.supabaseUrl, config.supabaseKey, {
      auth: {storageKey: "ml-platform-auth", detectSessionInUrl: false}
    });
    if (params.has("store")) {
      await renderPublic(params.get("store"));
      return;
    }
    const now = new Date();
    period.elements.to.value = dateFormatter.format(now);
    period.elements.from.value = dateFormatter.format(new Date(now.getTime() - 29 * 86400000));
    try {
      const {data: {session}} = await client.auth.getSession();
      if (session) await openDashboard();
      else byId("login-panel").hidden = false;
    } catch {
      byId("login-panel").hidden = false;
      message("login-message", "تعذّر قراءة جلسة الدخول.", true);
    }
  }

  start();
})();
