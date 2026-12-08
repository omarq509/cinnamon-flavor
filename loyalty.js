"use strict";
(() => {
  const {client, preview, formatNumber, normalizePhone} = CF;
  const settingsKey = "cf-loyalty-settings-preview";
  const phoneKey = "cf-loyalty-phone-preview";
  const columns = "loyalty_enabled,loyalty_halalas_per_100,loyalty_self_service_enabled,loyalty_favorites_enabled,loyalty_favorites_count";
  const listeners = new Set();
  let current = {enabled: false, rate: 300, selfService: false, favorites: true, favoritesCount: 3};
  let wallet = null;
  let shopper;
  let revision = 0;
  let walletRevision = 0;
  let watching = false;
  let pendingSave = Promise.resolve();

  function shopperClient() {
    if (!shopper && client) {
      const {supabaseUrl, supabaseKey} = window.CF_CONFIG;
      shopper = window.supabase.createClient(supabaseUrl, supabaseKey, {db: {schema: CF.schema}, auth: {
        storageKey: CF.storageKey("cf-loyalty-auth"), persistSession: true, autoRefreshToken: true, detectSessionInUrl: false
      }});
    }
    return shopper;
  }
  async function verifiedPhone() {
    if (preview) return localStorage.getItem(phoneKey);
    const {data, error} = await shopperClient().auth.getSession();
    if (error) throw error;
    const user = data.session?.user;
    return user?.phone_confirmed_at ? normalizePhone(user.phone || "") : null;
  }

  async function requestPhoneCode(phone) {
    if (preview) return;
    const {error} = await shopperClient().auth.signInWithOtp({phone: "+966" + phone.slice(1)});
    if (error) throw error;
  }

  async function verifyPhoneCode(phone, token) {
    if (preview) {
      if (token !== "123456") throw Error("CF_PHONE_CODE_INVALID");
      localStorage.setItem(phoneKey, phone);
      return;
    }
    const {data, error} = await shopperClient().auth.verifyOtp({phone: "+966" + phone.slice(1), token, type: "sms"});
    if (error) throw error;
    if (!data.session || normalizePhone(data.user?.phone || "") !== phone) throw Error("CF_PHONE_CODE_INVALID");
  }

  function notify() {
    for (const listener of listeners) listener();
  }
  function updateSettings(settings) {
    const changed = settings.enabled !== current.enabled || settings.rate !== current.rate || settings.selfService !== current.selfService || settings.favorites !== current.favorites || settings.favoritesCount !== current.favoritesCount;
    current = settings;
    if (!settings.enabled || !settings.selfService) wallet = null;
    if (changed) notify();
    return settings;
  }
  const defaults = {enabled: false, rate: 300, selfService: false, favorites: true, favoritesCount: 3};
  function previewSettings() {
    return {...defaults, ...JSON.parse(localStorage.getItem(settingsKey))};
  }
  function settingsFromRow(data) {
    return {enabled: data.loyalty_enabled, rate: data.loyalty_halalas_per_100,
      selfService: data.loyalty_self_service_enabled, favorites: data.loyalty_favorites_enabled, favoritesCount: data.loyalty_favorites_count};
  }
  async function load() {
    const version = ++revision;
    let settings;
    if (preview) settings = previewSettings();
    else {
      if (!client) throw Error("CF_LOYALTY_OFFLINE");
      const {data, error} = await client.from("cf_site_settings").select(columns).eq("id", true).single();
      if (error) throw error;
      settings = settingsFromRow(data);
    }
    return version === revision ? updateSettings(settings) : current;
  }
  function saveSettings(changes, previewChanges) {
    const request = pendingSave.then(async () => {
      ++revision;
      let settings;
      if (preview) {
        settings = {...previewSettings(), ...previewChanges};
        localStorage.setItem(settingsKey, JSON.stringify(settings));
      } else {
        const {data, error} = await client.from("cf_site_settings").update(changes).eq("id", true).select(columns).single();
        if (error) throw error;
        settings = settingsFromRow(data);
      }
      ++revision;
      return updateSettings(settings);
    });
    pendingSave = request.catch(() => {});
    return request;
  }
  async function save(enabled, rate) {
    if (!Number.isInteger(rate) || rate < 1 || rate > 100000) throw Error("CF_LOYALTY_RATE");
    return saveSettings({loyalty_enabled: enabled, loyalty_halalas_per_100: rate}, {enabled, rate});
  }
  async function saveFavorites({enabled, count}) {
    if (count !== undefined) {
      if (!Number.isInteger(count) || count < 1 || count > 10) throw Error("CF_FAVORITES_COUNT");
      return saveSettings({loyalty_favorites_count: count}, {favoritesCount: count});
    }
    if (typeof enabled !== "boolean") throw Error("CF_FAVORITES_ENABLED");
    return saveSettings({loyalty_favorites_enabled: enabled}, {favorites: enabled});
  }
  function shopperEnabled() { return current.enabled && current.selfService; }
  async function refreshWallet() {
    const version = ++walletRevision;
    let next = null;
    if (shopperEnabled() && preview) {
      const phone = localStorage.getItem(phoneKey);
      if (phone) next = {phone, balance: CFOrders.previewLoyaltyBalance(phone)};
    } else if (shopperEnabled() && shopperClient()) {
      const {data: {session}} = await shopper.auth.getSession();
      if (session) {
        const {data, error} = await shopper.rpc("cf_loyalty_wallet");
        if (error && !/CF_LOYALTY_(SIGN_IN|DISABLED)/.test(error.message)) throw error;
        next = data;
      }
    }
    if (version !== walletRevision) return wallet;
    if (!shopperEnabled()) next = null;
    if (next?.phone !== wallet?.phone || next?.balance !== wallet?.balance) {
      wallet = next;
      notify();
    }
    return wallet;
  }
  let openDialog;
  function openAccount(prefill) { return openDialog?.(prefill); }
  function bindShopper() {
    const byId = id => document.getElementById(id);
    const entry = byId("loyalty-entry");
    const activate = () => {
      if (!shopperEnabled() || openDialog) return;
      const template = byId("loyalty-dialog-template");
      template.after(template.content.cloneNode(true));
      openDialog = mountShopperDialog(entry, byId);
    };
    listeners.add(activate);
    activate();
    if (preview) CFOrders.watch(() => refreshWallet().catch(() => {}));
    watch(true);
    return openAccount;
  }
  function mountShopperDialog(entry, byId) {
    const dialog = byId("loyalty-dialog");
    const phoneInput = byId("loyalty-phone"), code = byId("loyalty-code");
    const submit = byId("loyalty-submit"), signOut = byId("loyalty-signout");
    const guestForm = byId("loyalty-auth-form"), status = byId("loyalty-status");
    const money = CF.formatPrice;
    let pendingPhone = null;
    function report(message = "") {
      status.textContent = message;
      status.hidden = !message;
    }
    function render() {
      entry.hidden = !shopperEnabled();
      if (!shopperEnabled() && dialog.open) dialog.close();
      const label = wallet ? "رصيدك " + formatNumber.format(wallet.balance) + " نقطة" : "حسابي · تحقق بالجوال";
      byId("loyalty-open").textContent = label;
      byId("loyalty-wallet-label").textContent = wallet ? label : "سجّل بجوالك لعرض رصيدك واستبدال نقاطك.";
      byId("loyalty-rate-display").textContent = "كل " + formatNumber.format(100) + " نقطة = " + money.format(current.rate / 100) + " ريال عند الاستبدال";
      signOut.hidden = !wallet;
      guestForm.hidden = !!wallet;
      const favoritesSection = byId("loyalty-verified-favorites");
      favoritesSection.hidden = !wallet || !current.favorites;
      const favorites = favoritesSection.hidden ? [] : CFQuickLoyalty.favoriteProducts(wallet.phone, current.favoritesCount);
      byId("loyalty-verified-favorites-empty").hidden = favorites.length > 0;
      byId("loyalty-verified-favorites-list").replaceChildren(...favorites.map(product => CF.make("li", "", product.name)));
    }
    function open(prefill) {
      if (!shopperEnabled()) return;
      report();
      if (!pendingPhone && typeof prefill === "string") phoneInput.value = prefill;
      if (!dialog.open) dialog.showModal();
      refreshWallet().catch(() => report("تعذّر تحديث الرصيد. حاول مجددًا."));
    }
    function resetCode() {
      pendingPhone = null;
      code.value = "";
      code.required = false;
      byId("loyalty-code-label").hidden = true;
      phoneInput.readOnly = false;
      byId("loyalty-edit-phone").hidden = true;
      submit.textContent = preview ? "دخول تجريبي" : "إرسال رمز التحقق";
    }
    byId("loyalty-open").addEventListener("click", open);
    byId("loyalty-close").addEventListener("click", () => dialog.close());
    byId("loyalty-edit-phone").addEventListener("click", () => { resetCode(); report(); phoneInput.focus(); });
    guestForm.addEventListener("submit", async event => {
      event.preventDefault();
      if (submit.disabled || !shopperEnabled()) return;
      const phone = normalizePhone(phoneInput.value);
      if (!/^05[0-9]{8}$/.test(phone)) return report("أدخل رقم جوال سعودي صحيحًا.");
      submit.disabled = true;
      report();
      try {
        if (preview) localStorage.setItem(phoneKey, phone);
        else if (pendingPhone) {
          await verifyPhoneCode(pendingPhone, normalizePhone(code.value.trim()));
        } else {
          await requestPhoneCode(phone);
          pendingPhone = phone;
          byId("loyalty-code-label").hidden = false;
          byId("loyalty-edit-phone").hidden = false;
          phoneInput.readOnly = true;
          code.required = true;
          submit.textContent = "تأكيد الرمز";
          code.focus();
          return;
        }
        resetCode();
        await refreshWallet();
        if (wallet) signOut.focus();
      } catch {
        report(pendingPhone ? "تعذّر تأكيد الرمز. تحقّق منه أو اطلب رمزًا جديدًا." : "تعذّر إرسال رمز التحقق. حاول مجددًا لاحقًا.");
      } finally { submit.disabled = false; }
    });
    signOut.addEventListener("click", async () => {
      signOut.disabled = true;
      report();
      try {
        if (preview) localStorage.removeItem(phoneKey);
        else {
          const {error} = await shopperClient().auth.signOut({scope: "local"});
          if (error) throw error;
        }
        phoneInput.value = "";
        resetCode();
        await refreshWallet();
      } catch { report("تعذّر تسجيل الخروج. حاول مجددًا."); }
      finally { signOut.disabled = false; }
    });
    resetCode();
    listeners.add(render);
    CFSettings.englishNumbers.subscribe(render);
    render();
    return open;
  }
  function watch(includeWallet = false) {
    if (watching) return;
    watching = true;
    const refresh = () => {
      if (!document.hidden) load().then(() => includeWallet && refreshWallet()).catch(() => {});
    };
    document.addEventListener("visibilitychange", refresh);
    window.addEventListener("focus", refresh);
    window.addEventListener("online", refresh);
    window.addEventListener("storage", event => { if (event.key === settingsKey || event.key === phoneKey) refresh(); });
    setInterval(refresh, 10000);
    refresh();
  }
  window.CFLoyalty = {load, save, saveFavorites, watch, bindShopper, refreshWallet, shopperEnabled, openAccount, shopperClient,
    verifiedPhone, requestPhoneCode, verifyPhoneCode, settings: () => current, wallet: () => wallet,
    cost: (halalas, rate = current.rate) => Math.ceil(halalas * 100 / rate),
    earned: halalas => Math.floor(halalas / 10),
    subscribe: listener => listeners.add(listener)};
})();
