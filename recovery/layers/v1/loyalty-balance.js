"use strict";
(() => {
  const {client, preview, formatNumber, normalizePhone} = CF;
  const byId = id => document.getElementById(id);
  const storageKey = CF.storageKey("cinnamon-loyalty-lookup-v1");
  const ordersKey = CF.storageKey("cinnamon-account-menu-orders-v1");
  let remembered = null;
  let balance = null;
  let revision = 0;
  let checkedAt = 0;
  let refreshPending = false;
  let editing = false;

  function writeStored(value) {
    try {
      if (value) localStorage.setItem(storageKey, JSON.stringify(value));
      else localStorage.removeItem(storageKey);
    } catch {}
  }

  async function lookup(phone, name) {
    if (preview) return CFOrders.previewNamedLoyaltyBalance(phone, name);
    if (!client) throw Error("CF_LOYALTY_OFFLINE");
    const {data, error} = await client.rpc("cf_lookup_loyalty_balance", {p_phone: phone, p_name: name});
    if (error) throw error;
    return data === null ? null : Number(data);
  }

  function storedOrders() {
    try {
      const rows = JSON.parse(localStorage.getItem(ordersKey));
      return Array.isArray(rows) ? rows.filter(order => order && Array.isArray(order.products)) : [];
    } catch { return []; }
  }

  function saveOrders(rows) {
    try { localStorage.setItem(ordersKey, JSON.stringify(rows)); } catch {}
  }

  function recordOrder(number, phone, items) {
    if (!phone) return;
    const existing = storedOrders();
    if (existing.some(order => order.number === number)) return;
    const products = [...new Map(items.map(item => [item.product_id, item.name]))];
    saveOrders([{number, phone, products}, ...existing]);
  }

  function favoriteProducts(phone, limit) {
    const counts = new Map();
    for (const order of storedOrders()) {
      if (order.phone !== phone) continue;
      for (const [id, name] of order.products) {
        const product = counts.get(id);
        if (product) product.count++;
        else counts.set(id, {name, count: 1});
      }
    }
    return [...counts.values()].sort((a, b) => b.count - a.count).slice(0, limit);
  }

  function render() {
    const settings = CFLoyalty.settings();
    const hasBalance = balance !== null && remembered;
    const open = byId("quick-loyalty-open");
    const quickEnabled = settings.enabled && !settings.selfService;
    open.hidden = false;
    open.setAttribute("aria-controls", settings.enabled && settings.selfService ? "loyalty-dialog" : "quick-loyalty-dialog");
    byId("quick-loyalty").hidden = !quickEnabled || !hasBalance;
    byId("quick-loyalty-balance").textContent = hasBalance ? "رصيدك " + formatNumber.format(balance) + " نقطة" : "";
    const hasProfile = Boolean(remembered?.phone && remembered?.name);
    byId("quick-loyalty-profile").hidden = !hasProfile || editing;
    byId("quick-loyalty-form").hidden = hasProfile && !editing;
    byId("quick-loyalty-cancel-edit").hidden = !hasProfile;
    byId("account-balance-card").hidden = !quickEnabled || !hasBalance;
    byId("quick-loyalty-submit").textContent = quickEnabled ? "عرض الرصيد" : "حفظ البيانات على هذا الجهاز";
    byId("account-favorites").hidden = !quickEnabled || !settings.favorites;
    if (!hasProfile || editing) return;
    byId("account-name").textContent = remembered.name;
    byId("account-phone").textContent = remembered.phone;
    if (quickEnabled && hasBalance) {
      byId("account-points").textContent = formatNumber.format(balance) + " نقطة";
      byId("account-value").replaceChildren(CF.priceNode(Math.floor(balance * settings.rate / 100) / 100));
    }
    const favorites = settings.favorites ? favoriteProducts(remembered.phone, settings.favoritesCount) : [];
    byId("account-favorites-empty").hidden = favorites.length > 0;
    byId("account-favorites-list").replaceChildren(...favorites.map(product => CF.make("li", "", product.name)));
  }

  async function query(phone, name) {
    if (!CFLoyalty.settings().enabled || CFLoyalty.shopperEnabled() || !/^05[0-9]{8}$/.test(phone) || !name) return null;
    const version = ++revision;
    const result = await lookup(phone, name);
    if (revision !== version || !CFLoyalty.settings().enabled || CFLoyalty.shopperEnabled()) return null;
    checkedAt = Date.now();
    if (result !== null) {
      remembered = {phone, name};
      balance = result;
      writeStored(remembered);
    } else if (remembered?.phone === phone && remembered?.name === name) {
      balance = null;
    }
    render();
    return result;
  }

  async function refresh() {
    if (!remembered || !CFLoyalty.settings().enabled || CFLoyalty.shopperEnabled() || document.hidden || refreshPending || Date.now() - checkedAt < 15000) return;
    refreshPending = true;
    try { await query(remembered.phone, remembered.name); }
    catch { /* Keep the last balance during temporary connection failures. */ }
    finally { refreshPending = false; }
  }

  function bind() {
    const dialog = byId("quick-loyalty-dialog");
    const phoneInput = byId("quick-loyalty-phone");
    const nameInput = byId("quick-loyalty-name");
    const submit = byId("quick-loyalty-submit");
    const message = byId("quick-loyalty-message");
    try { remembered = JSON.parse(localStorage.getItem(storageKey)) || null; } catch {}
    function report(text = "") {
      message.textContent = text;
      message.hidden = !text;
    }
    function fillForm() {
      phoneInput.value = remembered?.phone || "";
      nameInput.value = remembered?.name || "";
      report();
    }
    byId("quick-loyalty-open").addEventListener("click", () => {
      if (CFLoyalty.shopperEnabled()) { CFLoyalty.openAccount(); return; }
      editing = false;
      fillForm();
      render();
      dialog.showModal();
    });
    byId("quick-loyalty-edit").addEventListener("click", () => {
      editing = true;
      fillForm();
      render();
      nameInput.focus();
    });
    byId("quick-loyalty-cancel-edit").addEventListener("click", () => {
      editing = false;
      report();
      render();
      byId("quick-loyalty-edit").focus();
    });
    byId("quick-loyalty-close").addEventListener("click", () => dialog.close());
    dialog.addEventListener("click", event => {
      if (event.target !== dialog) return;
      const bounds = dialog.getBoundingClientRect();
      if (event.clientX > bounds.right || event.clientX < bounds.left) dialog.close();
    });
    byId("quick-loyalty-forget").addEventListener("click", () => {
      ++revision;
      const phone = remembered?.phone;
      saveOrders(storedOrders().filter(order => order.phone !== phone));
      remembered = null;
      balance = null;
      writeStored(null);
      fillForm();
      render();
      nameInput.focus();
    });
    window.addEventListener("storage", event => { if (event.key === ordersKey) render(); });
    byId("quick-loyalty-form").addEventListener("submit", async event => {
      event.preventDefault();
      const phone = normalizePhone(phoneInput.value);
      const name = nameInput.value.trim();
      if (!/^05[0-9]{8}$/.test(phone)) return report("أدخل رقم جوال سعودي صحيحًا.");
      if (!name) return report("اكتب اسمك.");
      if (!CFLoyalty.settings().enabled || CFLoyalty.shopperEnabled()) {
        ++revision;
        remembered = {phone, name}; balance = null;
        writeStored(remembered);
        editing = false; render();
        return;
      }
      submit.disabled = true;
      report();
      try {
        if (await query(phone, name) !== null) {
          editing = false;
          render();
          byId("quick-loyalty-edit").focus();
        } else if (CFLoyalty.settings().enabled) report("ما قدرنا نعرض الرصيد. استخدم الاسم ورقم الجوال من طلبك المسلّم أو جرّب لاحقًا.");
      } catch { if (CFLoyalty.settings().enabled) report("تعذّر تحميل النقاط. حاول مجددًا."); }
      finally { submit.disabled = false; }
    });
    CFLoyalty.subscribe(() => {
      if (!CFLoyalty.settings().enabled) { balance = null; checkedAt = 0; report(); }
      render(); refresh();
    });
    CFSettings.englishNumbers.subscribe(render);
    document.addEventListener("visibilitychange", refresh);
    window.addEventListener("focus", refresh);
    setInterval(refresh, 30000);
    render();
    refresh();
  }

  window.CFQuickLoyalty = {bind, recordOrder, favoriteProducts, remembered: () => remembered, lookupForOrder(phone, name) {
    if (CFLoyalty.shopperEnabled()) return Promise.resolve(null);
    if (phone === remembered?.phone && name === remembered?.name && Date.now() - checkedAt < 15000) return Promise.resolve(balance);
    return query(phone, name).catch(() => null);
  }};
})();
