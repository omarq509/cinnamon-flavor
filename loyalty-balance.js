"use strict";
(() => {
  const {client, preview, formatNumber, normalizePhone} = CF;
  const byId = id => document.getElementById(id);
  const storageKey = "cinnamon-loyalty-lookup-v1";
  let remembered = null;
  let balance = null;
  let revision = 0;
  let checkedAt = 0;
  let refreshPending = false;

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

  function render() {
    const enabled = CFLoyalty.settings().enabled;
    byId("quick-loyalty").hidden = !enabled;
    byId("quick-loyalty-balance").hidden = balance === null;
    byId("quick-loyalty-balance").textContent = balance === null ? "" : "رصيدك " + formatNumber.format(balance) + " نقطة";
    byId("quick-loyalty-open").textContent = balance === null ? "عرض نقاطي" : "تغيير بيانات النقاط";
    if (!enabled && byId("quick-loyalty-dialog").open) byId("quick-loyalty-dialog").close();
  }

  async function query(phone, name) {
    if (!CFLoyalty.settings().enabled || !/^05[0-9]{8}$/.test(phone) || !name) return null;
    const version = ++revision;
    if (remembered && (remembered.phone !== phone || remembered.name !== name)) {
      remembered = null;
      balance = null;
      writeStored(null);
      render();
    }
    const result = await lookup(phone, name);
    if (revision !== version || !CFLoyalty.settings().enabled) return null;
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
    if (!remembered || !CFLoyalty.settings().enabled || document.hidden || refreshPending || Date.now() - checkedAt < 15000) return;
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
    byId("quick-loyalty-open").addEventListener("click", () => {
      phoneInput.value = remembered?.phone || "";
      nameInput.value = remembered?.name || "";
      byId("quick-loyalty-forget").hidden = !remembered;
      report();
      dialog.showModal();
    });
    byId("quick-loyalty-close").addEventListener("click", () => dialog.close());
    byId("quick-loyalty-forget").addEventListener("click", () => {
      ++revision;
      remembered = null;
      balance = null;
      writeStored(null);
      render();
      dialog.close();
    });
    byId("quick-loyalty-form").addEventListener("submit", async event => {
      event.preventDefault();
      const phone = normalizePhone(phoneInput.value);
      const name = nameInput.value.trim();
      if (!/^05[0-9]{8}$/.test(phone)) return report("أدخل رقم جوال سعودي صحيحًا.");
      if (!name) return report("اكتب الاسم الذي استخدمته في طلبك.");
      submit.disabled = true;
      report();
      try {
        if (await query(phone, name) !== null) dialog.close();
        else report("ما قدرنا نعرض الرصيد. استخدم الاسم ورقم الجوال من طلبك المسلّم أو جرّب لاحقًا.");
      } catch { report("تعذّر تحميل النقاط. حاول مجددًا."); }
      finally { submit.disabled = false; }
    });
    CFLoyalty.subscribe(() => { render(); refresh(); });
    document.addEventListener("visibilitychange", refresh);
    window.addEventListener("focus", refresh);
    setInterval(refresh, 30000);
    render();
    refresh();
  }

  window.CFQuickLoyalty = {bind, remembered: () => remembered, lookupForOrder(phone, name) {
    if (phone === remembered?.phone && name === remembered?.name && Date.now() - checkedAt < 15000) return;
    query(phone, name).catch(() => {});
  }};
})();
