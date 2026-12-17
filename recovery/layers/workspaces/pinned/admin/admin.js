"use strict";
(() => {
  const {client,preview,make,imageUrl,productPriceNode,configuredOfferPrice,isSoldOut,discountRate,formatNumber,loadMenu,changePreviewMenu}=CF;
  const $=id=>document.getElementById(id);
  const {has} = CFStaffAccess;
  const branding = initBrandingAdmin({optimize, previewImage, requireOwner});
  let data={categories:[],products:[],groups:[]}, currentUser=null, editingProduct=null, editingCategory=null;
  let panelAccess = {};
  function syncPanelAccess() {
    const access = {
      settings: has("menu_settings"), feedback: has("feedback"), sources: has("menu_sources"),
      offers: has("offers"), customers: has("customer_admin") || has("loyalty_view") || has("loyalty_adjust")
    };
    const handlers = {settings: branding, feedback: CFAdminPremium, sources: CFAdminGrowth,
      offers: CFAdminCampaigns, customers: CFCustomersAdmin};
    for (const key of Object.keys(access)) {
      if (access[key] !== panelAccess[key]) handlers[key].setOwner(access[key]);
    }
    panelAccess = access;
  }
  document.addEventListener("cf:dashboard-access", () => {
    for (const control of document.querySelectorAll("[data-manager-view]")) {
      const view = control.dataset.managerView;
      if (CFStaffAccess.panelIsDelegated(view)) {
        control.hidden = !(CFStaffAccess.roleCanOpen(view) || CFStaffAccess.isLocked(view));
      }
    }
    $("locked-table-qr").hidden = !CFStaffAccess.isLocked("table-qr-page");
    syncPanelAccess();
  });
  function error(id,msg){const n=$(id);n.textContent=msg||"";n.hidden=!msg;}
  function notice(msg,failed=false){const n=$("notice");n.className=failed?"error":"success";n.textContent=msg;n.hidden=false;}
  function setBusy(form,yes){for(const b of form.querySelectorAll("button[type=submit]"))b.disabled=yes;}
  function textError(e){
    if (CFStaffAccess.isPackageError(e)) return "باقتك الحالية لا تسمح باستخدام هذه الميزة. اطلب ترقية الباقة.";
    return e?.message || "تعذّر إتمام العملية. حاول مجددًا.";
  }
  async function requireOwner(){
    if (!has("menu_settings")) throw Error("ما عندك صلاحية تعديل هوية المنيو.");
  }
  function showLogin(){
    currentUser=null;
    panelAccess = {};
    CFStaffAccess.set(null);
    branding.setOwner(false);
    CFAdminPremium.setOwner(false);
    CFOrdersAdmin.stop();
    CFCustomersAdmin.setOwner(false);
    CFManagementAdmin.setRole(null);
    CFAdminGrowth.setOwner(false);
    CFAdminCampaigns.setOwner(false);
    staffForm.reset();
    closeOwnerPassword();
    $("staff-owner-email").textContent = "";
    error("staff-password-notice","");
    $("staff-list").replaceChildren();
    error("staff-error","");
    error("staff-notice","");
    $("car-eligibility-fields").disabled = true;
    $("loyalty-settings-fields").disabled = true;
    error("loyalty-settings-error", "");
    error("loyalty-settings-notice", "");
    error("quick-settings-error", "");
    contactForm.reset();
    contactFields.disabled = true;
    error("cafe-contacts-error", "");
    error("cafe-contacts-notice", "");
    $("statistics-reset-open").disabled = true;
    error("statistics-reset-status", "");
    favoritesReady = false;
    favoritesToggle.disabled = favoritesCount.disabled = saveFavoritesCount.disabled = true;
    $("login").hidden=false;
    $("dashboard").hidden=true;
    $("logout").hidden=true;
  }
  async function showBranchPicker(identity) {
    const field = $("active-branch-field"), select = $("active-branch");
    field.hidden = true;
    if (!CF.tenant || preview || identity.role !== "owner") return;
    try {
      const {data,error} = await client.schema("public").rpc("ml_my_branch_choices", {p_slug:CF.tenant.profileSlug || CF.tenant.slug});
      if (error || !Array.isArray(data) || data.length < 2) return;
      select.replaceChildren(...data.map(branch => option(branch.id || "",branch.name)));
      select.value = CF.tenant.branchId || "";
      field.hidden = false;
    } catch {}
  }
  $("active-branch").addEventListener("change", event => {
    location.assign(CF.branchUrl("./", event.currentTarget.value || null));
  });

  async function enter(){
    const identity = await CFOrders.session();
    const user = preview ? {id: "preview"} : (await client.auth.getUser()).data.user;
    currentUser = {...user, role: identity.role};
    CFStaffAccess.set(identity);
    const accessReady = await CFStaffAccess.load();
    if (currentUser?.id !== user?.id) return;
    $("loyalty-settings-fields").disabled = true;
    favoritesReady = false;
    if ($("staff-permissions-dialog").open) $("staff-permissions-dialog").close();
    if (identity.role!=="owner") {
      staffForm.reset();
      closeOwnerPassword();
      $("staff-owner-email").textContent = "";
      $("staff-list").replaceChildren();
      error("staff-error","");
      error("staff-notice","");
      error("staff-password-notice","");
    }
    for (const tab of document.querySelectorAll("[data-owner-tab]")) tab.hidden = identity.role !== "owner";
    for (const section of document.querySelectorAll("[data-staff-admin-only]")) section.hidden = identity.role !== "owner";
    $("staff-owner-title").textContent = identity.role === "owner" ? "الحساب الأساسي للمالك" : "حساب الموظف";
    for (const tab of document.querySelectorAll("[data-staff-tab]")) tab.hidden = identity.role !== "staff";
    for (const tab of document.querySelectorAll("[data-manager-view]")) {
      if (tab.hasAttribute("data-owner-tab") && !CFStaffAccess.panelIsDelegated(tab.dataset.managerView)) continue;
      if (CFStaffAccess.panelIsDelegated(tab.dataset.managerView)) tab.hidden = !(CFStaffAccess.roleCanOpen(tab.dataset.managerView) || CFStaffAccess.isLocked(tab.dataset.managerView));
    }
    CFManagementAdmin.setRole(identity.role);
    syncPanelAccess();
    $("preview-role-label").hidden = !preview;
    $("preview-sample-orders").hidden = identity.role !== "owner";
    $("login").hidden = true;
    $("dashboard").hidden = false;
    $("logout").hidden = preview;
    $("statistics-reset-open").disabled = !has("statistics_reset");
    CFOrdersAdmin.start(currentUser);
    showBranchPicker(identity);
    if (!accessReady) notice("تعذّر التحقق من صلاحيات الباقة. افتح القسم للمحاولة مجددًا.",true);
    try {
      if (["products","categories","options","offers"].some(has)) {
        data = await loadMenu(true);
        render();
      }
      if (has("menu_settings") || has("statistics_reset")) await loadWebsiteSettings();
    } catch (err) {
      notice(textError(err), true);
    }
    error("login-error", "");
  }
  $("login-form").addEventListener("submit",async e=>{
    e.preventDefault();error("login-error","");setBusy(e.target,true);
    try{
      if(!client)throw Error("لم يتم ربط لوحة التحكم بقاعدة البيانات بعد.");
      const email=$("email").value.trim().toLowerCase();
      const r=await client.auth.signInWithPassword({email,password:$("password").value});
      if(r.error)throw Error("البريد الإلكتروني أو كلمة المرور غير صحيحة، أو الحساب غير مؤكد.");
      try{await enter();}catch(err){await client.auth.signOut();throw err;}
      $("password").value="";
    }catch(err){error("login-error",textError(err));}
    finally{setBusy(e.target,false);}
  });
  function bindWebsiteSetting(setting, inputId, quickId, prefix, enabledText, disabledText, allowed = () => has("menu_settings")) {
    const toggles = quickId ? [$(inputId), $(quickId)] : [$(inputId)];
    const status = $(prefix + "-status");
    let saving = false;
    function renderSetting() {
      for (const toggle of toggles) {
        toggle.checked = setting.enabled();
        toggle.disabled = saving || !setting.ready() || !allowed();
      }
      if (saving) status.textContent = "جارٍ الحفظ…";
      else if (!setting.ready()) status.textContent = "تعذّر قراءة الإعداد.";
      else status.textContent = setting.enabled() ? enabledText : disabledText;
    }
    async function loadSetting() {
      try { await setting.load(); error(prefix + "-error", ""); }
      catch {
        const message = "تعذّر تحميل الإعداد. افتح الإعدادات للمحاولة مجددًا.";
        error(prefix + "-error", message);
        if (quickId) error("quick-settings-error", message);
      }
      renderSetting();
    }
    setting.subscribe(renderSetting);
    async function saveSetting(event) {
      if (saving || !allowed()) return;
      const value = event.currentTarget.checked;
      saving = true;
      for (const toggle of toggles) toggle.disabled = true;
      status.textContent = "جارٍ الحفظ…";
      error(prefix + "-error", "");
      if (quickId) error("quick-settings-error", "");
      try { await setting.save(value); }
      catch (cause) {
        await loadSetting();
        const message = CFStaffAccess.isPackageError(cause)
          ? "باقتك الحالية لا تسمح بحفظ هذا الإعداد. اطلب ترقية الباقة."
          : "تعذّر تأكيد حفظ الإعداد. حاول مجددًا.";
        error(prefix + "-error", message);
        if (quickId) error("quick-settings-error", message);
      } finally {
        saving = false;
        renderSetting();
      }
    }
    for (const toggle of toggles) toggle.addEventListener("change", saveSetting);
    return loadSetting;
  }
  const loadOrdering = bindWebsiteSetting(CFSettings, "ordering-enabled", "quick-ordering", "ordering",
    "الطلبات مفعّلة · يمكن للزبائن الطلب من الموقع.", "منيو فقط · استقبال الطلبات متوقف.");
  const loadCarOrders = bindWebsiteSetting(CFSettings.carOrders, "car-orders-enabled", "quick-car-orders", "car-orders",
    "طلبات السيارة متاحة للزبائن المؤهلين.", "طلبات السيارة متوقفة حاليًا.");
  const loadOffers = bindWebsiteSetting(CFSettings.offers, "offers-first", null, "offers",
    "قسم العروض يظهر أعلى المنيو.", "المنتجات المخفّضة تظهر ضمن أقسامها.", () => has("offers"));
  const loadMenuNumbers = bindWebsiteSetting(CFSettings.englishNumbers, "menu-english-numbers", null, "menu-numbers",
    "المنيو يعرض الأرقام بصيغة 123.", "المنيو يعرض الأرقام بصيغة ١٢٣.");
  const eligibilityFields = $("car-eligibility-fields");
  const minimumOrders = $("car-min-local-orders");
  let readingMinimum = false;
  async function loadCarMinimum() {
    if (!has("menu_settings") || readingMinimum || !eligibilityFields.disabled) return;
    const user = currentUser;
    readingMinimum = true;
    error("car-eligibility-error", "");
    try {
      const value = await CFSettings.carMinimum.load();
      if (currentUser !== user) return;
      minimumOrders.value = value;
      eligibilityFields.disabled = false;
    } catch {
      error("car-eligibility-error", "تعذّر تحميل الحد الأدنى. افتح إعدادات الموقع مجددًا.");
    } finally { readingMinimum = false; }
  }
  $("car-eligibility-form").addEventListener("submit", async event => {
    event.preventDefault();
    if (eligibilityFields.disabled || !has("menu_settings")) return;
    const user = currentUser;
    eligibilityFields.disabled = true;
    error("car-eligibility-error", "");
    error("car-eligibility-notice", "");
    try {
      const saved = await CFSettings.carMinimum.save(minimumOrders.valueAsNumber);
      if (currentUser !== user) return;
      minimumOrders.value = saved;
      error("car-eligibility-notice", "تم حفظ الحد الأدنى للطلبات المحلية المكتملة.");
    } catch {
      if (currentUser === user) error("car-eligibility-error", "تعذّر حفظ الحد الأدنى. حاول مجددًا.");
    } finally {
      if (currentUser === user) eligibilityFields.disabled = false;
    }
  });
  const contactForm = $("cafe-contacts-form");
  const contactFields = $("cafe-contacts-fields");
  const contactInputs = [...contactFields.querySelectorAll("input")];
  let contactRequest = null;

  function showContacts(values) {
    for (const input of contactInputs) {
      const value = values[input.name];
      input.value = value && input.type === "tel" ? "+" + value : value || "";
    }
  }
  async function loadContacts() {
    const user = currentUser;
    if (!has("cafe_contacts") || !contactFields.disabled || contactRequest === user) return;
    contactRequest = user;
    error("cafe-contacts-error", "");
    try {
      const values = await CFSettings.contacts.load();
      if (currentUser !== user) return;
      showContacts(values);
      contactFields.disabled = false;
    } catch {
      if (currentUser === user) error("cafe-contacts-error", "تعذّر تحميل معلومات المقهى. افتح القسم مجددًا للمحاولة.");
    } finally {
      if (contactRequest === user) contactRequest = null;
    }
  }
  contactForm.addEventListener("submit", async event => {
    event.preventDefault();
    const user = currentUser;
    if (contactFields.disabled || !has("cafe_contacts")) return;
    error("cafe-contacts-error", "");
    error("cafe-contacts-notice", "");
    const values = {};
    for (const input of contactInputs) {
      try { values[input.name] = CFSettings.contacts.normalize(input.name, input.value); }
      catch {
        error("cafe-contacts-error", "راجع خانة «" + input.labels[0].textContent.trim() + "» وأدخل قيمة صحيحة.");
        input.focus();
        return;
      }
    }
    contactFields.disabled = true;
    contactRequest = user;
    try {
      const saved = await CFSettings.contacts.save(values);
      if (currentUser !== user) return;
      showContacts(saved);
      error("cafe-contacts-notice", "تم حفظ معلومات المقهى.");
    } catch {
      if (currentUser === user) error("cafe-contacts-error", "تعذّر حفظ معلومات المقهى. حاول مجددًا.");
    } finally {
      if (contactRequest === user) contactRequest = null;
      if (currentUser === user) contactFields.disabled = false;
    }
  });
  CFStaffAccess.onPanel("cafe-contacts-panel", loadContacts);
  const favoritesToggle = $("loyalty-favorites-enabled");
  const favoritesCount = $("loyalty-favorites-count");
  const saveFavoritesCount = $("favorites-count-save");
  const favoritesStatus = $("favorites-status");
  let favoritesBusy = false;
  let favoritesReady = false;
  function renderFavorites() {
    const enabled = CFLoyalty.settings().favorites;
    favoritesToggle.checked = enabled;
    favoritesToggle.disabled = favoritesCount.disabled = saveFavoritesCount.disabled = favoritesBusy || !favoritesReady || !has("loyalty_settings");
    if (!favoritesBusy) favoritesStatus.textContent = !favoritesReady ? "تعذّر تحميل الإعداد."
      : enabled ? "يظهر حتى " + formatNumber.format(CFLoyalty.settings().favoritesCount) + " أصناف في حساب الزبون." : "اقتراحات الأصناف مخفية.";
  }
  async function updateFavorites(changes) {
    if (!has("loyalty_settings") || favoritesBusy) return;
    const user = currentUser;
    favoritesBusy = true;
    favoritesToggle.disabled = favoritesCount.disabled = saveFavoritesCount.disabled = true;
    const saving = Boolean(changes);
    favoritesStatus.textContent = saving ? "جارٍ الحفظ…" : "جارٍ تحميل الإعداد…";
    error("favorites-error", "");
    try {
      const settings = saving ? await CFLoyalty.saveFavorites(changes) : await CFLoyalty.load();
      if (currentUser === user) {
        if (!saving || changes.count !== undefined) favoritesCount.value = settings.favoritesCount;
        favoritesReady = true;
      }
    } catch {
      if (currentUser === user) {
        if (!saving) favoritesReady = false;
        error("favorites-error", saving ? "تعذّر حفظ الإعداد. حاول مجددًا." : "تعذّر تحميل الإعداد. افتح القسم مجددًا للمحاولة.");
      }
    } finally {
      favoritesBusy = false;
      renderFavorites();
    }
  }
  CFStaffAccess.onPanel("showcase-panel", () => {
    loadOffers();
    CFAdminCampaigns.refresh();
    const field = $("schedule-product");
    field.replaceChildren(...data.products.map(product=>option(product.id,product.name)));
    $("schedule-product-open").disabled = !data.products.length;
  });
  $("schedule-product-open").onclick = () => {
    const product = data.products.find(row=>row.id===$("schedule-product").value);
    if (has("offers") && product) openProduct(product,true);
  };
  favoritesToggle.addEventListener("change", () => updateFavorites({enabled: favoritesToggle.checked}));
  $("favorites-count-form").addEventListener("submit", event => {
    event.preventDefault();
    updateFavorites({count: favoritesCount.valueAsNumber});
  });
  CFLoyalty.subscribe(renderFavorites);
  const loyaltyFields = $("loyalty-settings-fields");
  const loyaltyToggle = $("loyalty-enabled");
  const loyaltyRate = $("loyalty-rate");
  let loyaltyBusy = false;
  function showLoyaltySettings(settings) {
    loyaltyToggle.checked = settings.enabled;
    loyaltyRate.value = settings.rate / 100;
  }
  async function loadLoyaltySettings() {
    if (loyaltyBusy || !loyaltyFields.disabled || !has("loyalty_settings")) return;
    const user = currentUser;
    loyaltyBusy = true;
    error("loyalty-settings-error", "");
    try {
      const settings = await CFLoyalty.load();
      if (user !== currentUser) return;
      showLoyaltySettings(settings);
      loyaltyFields.disabled = false;
    } catch {
      if (user === currentUser) error("loyalty-settings-error", "تعذّر تحميل إعدادات الولاء. افتح القسم مجددًا للمحاولة.");
    } finally { loyaltyBusy = false; }
  }
  $("loyalty-settings-form").addEventListener("submit", async event => {
    event.preventDefault();
    if (loyaltyFields.disabled || loyaltyBusy || !has("loyalty_settings")) return;
    const user = currentUser;
    loyaltyFields.disabled = true;
    loyaltyBusy = true;
    error("loyalty-settings-error", "");
    error("loyalty-settings-notice", "");
    try {
      const saved = await CFLoyalty.save(loyaltyToggle.checked, Math.round(loyaltyRate.valueAsNumber * 100));
      if (user !== currentUser) return;
      showLoyaltySettings(saved);
      error("loyalty-settings-notice", "تم حفظ إعدادات الولاء.");
    } catch {
      if (user === currentUser) error("loyalty-settings-error", "تعذّر حفظ إعدادات الولاء. حاول مجددًا.");
    } finally {
      loyaltyBusy = false;
      if (user === currentUser) loyaltyFields.disabled = false;
    }
  });
  CFStaffAccess.onPanel("loyalty-panel", () => { loadLoyaltySettings(); updateFavorites(); });
  const resetDialog = $("statistics-reset-dialog");
  const resetConfirm = $("statistics-reset-confirm");
  const resetCancel = $("statistics-reset-cancel");
  const statisticsDate = new Intl.DateTimeFormat("ar-SA-u-ca-gregory", {
    dateStyle: "medium", timeStyle: "short", timeZone: "Asia/Riyadh"
  });
  function showStatisticsReset(at) {
    error("statistics-reset-status", at ? "آخر تصفير " + statisticsDate.format(new Date(at)) : "");
  }
  async function loadStatisticsReset() {
    const user = currentUser;
    try {
      const at = await CFSettings.statistics.load();
      if (currentUser === user) showStatisticsReset(at);
    } catch {}
  }
  $("statistics-reset-open").addEventListener("click", () => {
    if (!has("statistics_reset") || resetDialog.open) return;
    error("statistics-reset-error", "");
    resetDialog.showModal();
  });
  resetCancel.addEventListener("click", () => resetDialog.close());
  resetDialog.addEventListener("cancel", event => {
    if (resetConfirm.disabled) event.preventDefault();
  });
  $("statistics-reset-form").addEventListener("submit", async event => {
    event.preventDefault();
    const user = currentUser;
    if (!has("statistics_reset") || resetConfirm.disabled) return;
    resetConfirm.disabled = resetCancel.disabled = true;
    error("statistics-reset-error", "");
    try {
      const at = await CFSettings.statistics.reset();
      if (currentUser !== user) return;
      showStatisticsReset(at);
      CFOrdersAdmin.statisticsReset();
      resetDialog.close();
      notice("تم تصفير الإحصائيات. بدأ العدّ من جديد.");
    } catch {
      if (currentUser === user) error("statistics-reset-error", "تعذّر تصفير الإحصائيات. حاول مجددًا.");
    } finally { resetConfirm.disabled = resetCancel.disabled = false; }
  });

  function loadWebsiteSettings() {
    const tasks = [];
    if (has("menu_settings")) tasks.push(loadOrdering(),loadCarOrders(),loadMenuNumbers(),loadCarMinimum(),branding.open());
    if (has("statistics_reset")) tasks.push(loadStatisticsReset());
    return Promise.all(tasks);
  }
  CFStaffAccess.onPanel("website-settings-panel", loadWebsiteSettings);
  $("logout").addEventListener("click",async()=>{if(client)await client.auth.signOut();showLogin();});
  document.querySelectorAll("[data-close]").forEach(b=>b.onclick=()=>$(b.dataset.close).close());
  function button(label,kind,action){const b=make("button","btn btn-"+kind,label);b.type="button";b.addEventListener("click",async()=>{b.disabled=true;try{await action();}catch(e){notice(textError(e),true);}finally{b.disabled=false;}});return b;}
  function option(value,label){const o=make("option","",label);o.value=value;return o;}
  function categoryOptions(select,all=false,value=""){
    select.replaceChildren(...(all?[option("","كل الأقسام")]:[]),...data.categories.map(c=>option(c.id,c.name)));
    if([...select.options].some(o=>o.value===value))select.value=value;
  }
  function badge(visible){return make("span","badge"+(visible?"":" off"),visible?"متاح":"مخفي");}
  function render(){
    $("metric-products").textContent=formatNumber.format(data.products.length);
    $("metric-visible").textContent=formatNumber.format(data.products.filter(p=>p.visible&&data.categories.some(c=>c.id===p.category_id&&c.visible)).length);
    categoryOptions($("category-filter"),true,$("category-filter").value);
    $("add-product").disabled=!data.categories.length;
    renderProducts();renderCategories();optionsAdmin.render();
  }
  function renderProducts(){
    const search=$("search").value.trim().toLowerCase(),category=$("category-filter").value;
    const rows=data.products.filter(p=>(!category||p.category_id===category)&&p.name.toLowerCase().includes(search)).map(p=>{
      const row=make("article","admin-row"),url=imageUrl(p.image);
      const img=url?make("img","thumb"):make("div","thumb no-image","—");if(url){img.src=url;img.alt="";img.loading="lazy";}
      const main=make("div","row-main");const c=data.categories.find(c=>c.id===p.category_id);
      main.append(make("h3","",p.name),make("small","",c?.name||""));
      if(typeof p.note==="string"&&p.note.trim())main.append(make("p","product-note admin-note",p.note.trim()));
      const groups = data.groups.filter(group => p.option_group_ids?.includes(group.id));
      if (groups.length) main.append(make("p", "order-crop-name", groups.map(group => group.name).join(" · ")));
      main.append(productPriceNode(p),badge(p.visible&&c?.visible));
      if (p.offer_start || p.offer_from || p.offer_through || p.offer_days?.length) {
        const description = [p.offer_days?.map(day => weekDays[day]).join("، ") || "كل الأيام",
          p.offer_from && "من " + p.offer_from, p.offer_through && "حتى " + p.offer_through,
          p.offer_start ? p.offer_start.slice(0,5) + " إلى " + p.offer_end.slice(0,5) : "طوال اليوم"];
        main.append(make("small", "", "عرض مجدول · " + description.filter(Boolean).join(" · ")));
      }
      if (p.offer_limit) main.append(make("small", "", "حد العرض " + formatNumber.format(p.offer_limit) + " · المتبقي " + formatNumber.format(p.offer_remaining ?? p.offer_limit)));
      if (isSoldOut(p)) main.append(make("span", "badge off", CFMenuManagement.availabilityLabel(p)));
      const actions=make("div","row-buttons");
      actions.append(button("تعديل","secondary",()=>openProduct(p)),
        button(configuredOfferPrice(p) === null ? "إضافة عرض" : "تعديل العرض", "secondary", () => openProduct(p, true)),
        button(p.visible?"إخفاء":"إظهار","secondary",async()=>{
        await saveEntry("products",p.id,{visible:!p.visible});await reload("تم تحديث التوفر.");
      }),button("حذف","danger",async()=>{
        if(!confirm("حذف "+p.name+"؟"))return;
        await saveEntry("products",p.id,null);await reload("تم حذف المنتج.");
      }));
      if (!has("offers")) actions.children[1].remove();
      if (p.visible && c?.visible && has("availability")) actions.prepend(...CFMenuManagement.availabilityActions(p, (label, mode) =>
        button(label, "secondary", async () => {
          await CFMenuManagement.soldOut(p, mode);
          await reload("تم تحديث توفر الصنف.");
        })));
      row.append(img,main,actions);return row;
    });
    $("product-list").replaceChildren(...rows);
    if(!rows.length)$("product-list").append(make("p","empty","لا توجد منتجات مطابقة."));
  }
  function renderCategories(){
    $("category-list").replaceChildren(...data.categories.map(c=>{
      const row=make("article","admin-row"),main=make("div","row-main");
      main.append(make("h3","",c.name),make("small","",formatNumber.format(data.products.filter(p=>p.category_id===c.id).length)+" أصناف · ترتيب "+formatNumber.format(c.position)),badge(c.visible));
      const actions=make("div","row-buttons");
      actions.append(button("تعديل","secondary",()=>openCategory(c)),button(c.visible?"إخفاء":"إظهار","secondary",async()=>{
        await saveEntry("categories",c.id,{visible:!c.visible});await reload("تم تحديث القسم.");
      }),button("حذف","danger",async()=>{
        if(data.products.some(p=>p.category_id===c.id))throw Error("انقل منتجات القسم أو احذفها قبل حذف القسم.");
        if(!confirm("حذف قسم "+c.name+"؟"))return;
        await saveEntry("categories",c.id,null);await reload("تم حذف القسم.");
      }));
      row.append(main,actions);return row;
    }));
  }
  async function mutate(query){
    const result=await query.select("id");
    if(result.error)throw result.error;
    if(!result.data?.length)throw Error("لم يُحفظ التعديل. تحقق من الصلاحية.");
    return result.data;
  }
  async function saveEntry(collection, id, values) {
    if (preview) return changePreviewMenu(collection, id, values);
    const tables = {products: "cf_menu_products", categories: "cf_menu_categories", groups: "cf_option_groups"};
    const table = client.from(tables[collection]);
    if (!values) return mutate(table.delete().eq("id", id));
    return mutate(id ? table.update(values).eq("id", id) : table.insert(values));
  }
  async function previewImage(blob) {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(reader.result);
      reader.onerror = () => reject(Error("تعذّر قراءة الصورة."));
      reader.readAsDataURL(blob);
    });
  }
  async function reload(msg){data=await loadMenu(true);render();notice(msg);}
  const optionsAdmin = CFOptionAdmin.bind({getData: () => data, reload});
  $("search").oninput=renderProducts;$("category-filter").onchange=renderProducts;
  $("add-product").onclick=()=>openProduct(null);$("add-category").onclick=()=>openCategory(null);
  const offerEnabled = $("product-offer-enabled");
  const basePrice = $("product-price");
  const discountedPrice = $("product-offer-price");
  const offerRate = $("product-offer-rate");
  const offerLimit = $("product-offer-limit");
  const showOfferRemaining = $("show-offer-remaining");
  const scheduleEnabled = $("offer-schedule-enabled");
  const offerStart = $("offer-start"), offerEnd = $("offer-end");
  const offerFrom = $("offer-from"), offerThrough = $("offer-through");
  const weekDays = ["", "الاثنين", "الثلاثاء", "الأربعاء", "الخميس", "الجمعة", "السبت", "الأحد"];
  const dayInputs = [6,7,1,2,3,4,5].map(day => {
    const label = make("label"), input = make("input");
    input.type = "checkbox";
    input.value = String(day);
    label.append(input, make("span", "", weekDays[day]));
    $("offer-days-list").append(label);
    return input;
  });
  let offerInput = offerRate;
  function showOfferFields() {
    const enabled = has("offers") && offerEnabled.checked;
    for (const input of [discountedPrice, offerRate]) {
      input.closest(".field").hidden = !enabled;
      input.disabled = !enabled;
    }
    discountedPrice.required = enabled;
    offerLimit.closest("label").hidden = offerLimit.disabled = !enabled;
    const validLimit = Number.isInteger(offerLimit.valueAsNumber) && offerLimit.valueAsNumber > 0 && offerLimit.validity.valid;
    showOfferRemaining.closest("label").hidden = showOfferRemaining.disabled = !enabled || !validLimit;
    $("product-offer-hint").hidden = !enabled;
    $("product-offer-schedule").hidden = $("product-offer-schedule").disabled = !enabled;
    const timed = enabled && scheduleEnabled.checked;
    $("offer-schedule-times").hidden = !timed;
    for (const input of [offerStart,offerEnd,offerFrom,offerThrough,...dayInputs]) input.disabled = !timed;
  }
  function updateOfferFields() {
    if (!offerEnabled.checked) return;
    const original = basePrice.valueAsNumber;
    if (offerInput === offerRate) {
      const rate = offerRate.valueAsNumber;
      const halalas = Math.round(original * 100);
      discountedPrice.value = original > 0 && rate > 0 && rate <= 100
        ? (Math.round(halalas * (100000000 - Math.round(rate * 1000000)) / 100000000) / 100).toFixed(2)
        : "";
    } else {
      const price = discountedPrice.valueAsNumber;
      offerRate.value = price >= 0 && price < original ? Number(discountRate(original, price).toFixed(6)) : "";
    }
  }
  offerEnabled.addEventListener("change", showOfferFields);
  offerLimit.addEventListener("input", showOfferFields);
  scheduleEnabled.addEventListener("change", showOfferFields);
  basePrice.addEventListener("input", updateOfferFields);
  for (const input of [discountedPrice, offerRate]) {
    input.addEventListener("input", () => {
      offerInput = input;
      updateOfferFields();
    });
  }
  function openProduct(p, editOffer = false){
    editingProduct=p;$("product-form").reset();error("product-error","");
    $("product-dialog-title").textContent=p?"تعديل المنتج":"إضافة منتج";
    categoryOptions($("product-category"),false,p?.category_id||$("category-filter").value||data.categories[0]?.id);
    $("product-note").value=p?.note||"";
    const dailyLimitField = $("product-daily-limit");
    dailyLimitField.value = p?.daily_limit ?? "";
    dailyLimitField.disabled = dailyLimitField.closest("label").hidden = currentUser?.role !== "owner";
    $("product-groups").replaceChildren(...data.groups.map(group => {
      const label = make("label", "crop-checkbox");
      const input = make("input");
      input.type = "checkbox"; input.name = "option_group_id"; input.value = group.id;
      input.checked = p?.option_group_ids?.includes(group.id) || false;
      label.append(input, make("span", "", group.name + (group.visible ? "" : " (مخفية)")));
      return label;
    }));
    if (!data.groups.length) $("product-groups").append(make("p", "field-hint", "أضف مجموعة من قسم خيارات المنتجات."));
    $("product-name").value=p?.name||"";basePrice.value=p?.price??"";
    const discount = p ? configuredOfferPrice(p) : null;
    $("remove-product-offer").hidden = !has("offers") || discount === null;
    offerEnabled.closest(".product-offer-controls").hidden = !has("offers");
    const productFields = ["product-name","product-note","product-category","product-position","product-image","product-visible"];
    for (const id of productFields) $(id).disabled = !has("products");
    basePrice.readOnly = !has("products");
    for (const input of $("product-groups").querySelectorAll("input")) input.disabled = !has("options");
    scheduleEnabled.checked = Boolean(p?.offer_start || p?.offer_from || p?.offer_through || p?.offer_days?.length);
    offerFrom.value = p?.offer_from || "";
    offerThrough.value = p?.offer_through || "";
    for (const input of dayInputs) input.checked = Boolean(p?.offer_days?.includes(Number(input.value)));
    offerStart.value = p?.offer_start?.slice(0,5) || "";
    offerEnd.value = p?.offer_end?.slice(0,5) || "";
    offerEnabled.checked = editOffer || discount !== null;
    offerLimit.value = p?.offer_limit ?? "";
    showOfferRemaining.checked = p?.show_offer_remaining ?? true;
    discountedPrice.value = discount === null ? "" : discount.toFixed(2);
    offerRate.value = discount === null ? "" : Number(discountRate(p.price, discount).toFixed(6));
    offerInput = offerRate;
    showOfferFields();
    $("product-position").value=p?.position??Math.max(-1,...data.products.filter(x=>x.category_id===$("product-category").value).map(x=>x.position))+1;
    $("product-visible").checked=p?.visible??true;$("remove-image").checked=false;$("remove-image").disabled=!has("products") || !p?.image;
    const existing=imageUrl(p?.image);$("product-preview").hidden=!existing;if(existing)$("product-preview").src=existing;else $("product-preview").removeAttribute("src");
    $("product-dialog").showModal();
    if (editOffer) discountedPrice.focus();
  }
  let previewURL;
  $("product-image").onchange=()=>{
    if(previewURL){URL.revokeObjectURL(previewURL);previewURL=null;}
    const file=$("product-image").files[0];if(file){previewURL=URL.createObjectURL(file);$("product-preview").src=previewURL;$("product-preview").hidden=false;$("remove-image").checked=false;}
  };
  async function optimize(file){
    if (!["image/jpeg","image/png","image/webp"].includes(file.type)) throw Error("اختر صورة بصيغة JPG أو PNG أو WebP.");
    if (file.size > 18.75 * 1024 * 1024) throw Error("حجم الصورة يتجاوز الحد المسموح 18.75 ميغابايت.");
    const bitmap=await createImageBitmap(file);
    try{
      const ratio=Math.min(1,1000/Math.max(bitmap.width,bitmap.height));const canvas=document.createElement("canvas");
      canvas.width=Math.max(1,Math.round(bitmap.width*ratio));canvas.height=Math.max(1,Math.round(bitmap.height*ratio));
      canvas.getContext("2d").drawImage(bitmap,0,0,canvas.width,canvas.height);
      const result=await new Promise((resolve,reject)=>canvas.toBlob(b=>b?resolve(b):reject(Error("تعذر تجهيز الصورة.")),"image/webp",.85));
      if(result.type!=="image/webp"||result.size>2097152)throw Error("تعذر تجهيز الصورة بحجم مناسب.");
      return result;
    }finally{bitmap.close();}
  }
  $("remove-product-offer").onclick = async () => {
    const product = editingProduct;
    if (!product || !has("offers") || !confirm("حذف عرض «" + product.name + "»؟")) return;
    const control = $("remove-product-offer"), form = $("product-form");
    control.disabled = true;
    setBusy(form,true);
    error("product-error","");
    try {
      await saveEntry("products",product.id,{offer_price:null,offer_limit:null,offer_start:null,offer_end:null,
        offer_days:null,offer_from:null,offer_through:null});
      $("product-dialog").close();
      await reload("تم حذف عرض الصنف.");
    } catch { error("product-error","تعذّر حذف عرض الصنف."); }
    finally { control.disabled = false; setBusy(form,false); }
  };
  $("product-form").onsubmit=async e=>{
    e.preventDefault();setBusy(e.target,true);error("product-error","");
    let uploaded=null,committed=false;
    try{
      const name=$("product-name").value.trim(),price=$("product-price").valueAsNumber,position=$("product-position").valueAsNumber;
      if(!name||!Number.isFinite(price)||price<0||!Number.isInteger(position)||position<0)throw Error("تأكد من الاسم والسعر وترتيب العرض.");
      const offer_price = has("offers") && offerEnabled.checked ? discountedPrice.valueAsNumber : null;
      if (has("offers") && offerEnabled.checked && (!Number.isFinite(offer_price) || offer_price < 0 || offer_price >= price)) {
        throw Error("أدخل سعر عرض أقل من السعر الأساسي، أو عدّل نسبة العرض.");
      }
      let image=$("remove-image").checked?null:editingProduct?.image||null;
      const file=$("product-image").files[0];
      if(file){
        const blob = await optimize(file);
        if (preview) image = await previewImage(blob);
        else {
          const path = crypto.randomUUID() + ".webp";
          const up = await client.storage.from(CF.imageBucket).upload(path, blob, {contentType:"image/webp",upsert:false,cacheControl:"31536000"});
          if (up.error) throw up.error;
          uploaded = path;
          image = "storage:" + path;
        }
      }
      const note=$("product-note").value.trim();
      const daily_limit=$("product-daily-limit").value ? $("product-daily-limit").valueAsNumber : null;
      if (daily_limit!==null && (!Number.isInteger(daily_limit)||daily_limit<1||daily_limit>1000)) throw Error("اكتب حدًا يوميًا من 1 إلى 1000 أو اتركه فارغًا.");
      if([...note].length>250)throw Error("الملاحظة يجب ألا تتجاوز 250 حرفًا.");
      const option_group_ids = new FormData(e.target).getAll("option_group_id");
      if (option_group_ids.length > 20) throw Error("الحد الأعلى ٢٠ مجموعة خيارات للمنتج.");
      const scheduled = offer_price !== null && scheduleEnabled.checked;
      const days = scheduled ? dayInputs.filter(input => input.checked).map(input => Number(input.value)).sort((a,b) => a-b) : [];
      const start = scheduled && offerStart.value || null, end = scheduled && offerEnd.value || null;
      const from = scheduled && offerFrom.value || null, through = scheduled && offerThrough.value || null;
      if (Boolean(start) !== Boolean(end) || start && start === end) throw Error("أدخل وقتين مختلفين، أو اترك الوقت فارغًا لعرض اليوم الكامل.");
      if (from && through && from > through) throw Error("تاريخ النهاية لازم يكون بعد البداية أو في نفس اليوم.");
      if (scheduled && !days.length && !start && !from && !through) throw Error("اختر يومًا أو تاريخًا أو وقتًا للعرض.");
      const offer_limit = offer_price !== null && offerLimit.value ? offerLimit.valueAsNumber : null;
      if (offer_limit !== null && (!Number.isInteger(offer_limit) || offer_limit<1 || offer_limit>100000)) throw Error("اكتب حد كمية العرض من ١ إلى ١٠٠٬٠٠٠.");
      const values = {};
      if (has("products")) Object.assign(values,{name,price,position,note:note||null,category_id:$("product-category").value,visible:$("product-visible").checked,image});
      if (currentUser?.role === "owner") values.daily_limit = daily_limit;
      if (has("offers")) Object.assign(values,{offer_price,offer_limit,show_offer_remaining:showOfferRemaining.checked,offer_start:start,
        offer_end:end,offer_days:days.length?days:null,offer_from:from,offer_through:through});
      if (has("options")) values.option_group_ids=option_group_ids;
      await saveEntry("products",editingProduct?.id,values);committed=true;
      $("product-dialog").close();await reload("تم حفظ المنتج.");
    }catch(err){if(uploaded&&!committed)await client.storage.from(CF.imageBucket).remove([uploaded]);error("product-error",textError(err));if(committed)notice("تم الحفظ، لكن تعذّر تحديث العرض. أعد تحميل الصفحة.",true);}
    finally{setBusy(e.target,false);}
  };
  function openCategory(c){
    editingCategory=c;error("category-error","");$("category-dialog-title").textContent=c?"تعديل القسم":"إضافة قسم";$("category-name").value=c?.name||"";$("category-position").value=c?.position??Math.max(-1,...data.categories.map(x=>x.position))+1;$("category-visible").checked=c?.visible??true;$("category-dialog").showModal();
  }
  $("category-form").onsubmit=async e=>{
    e.preventDefault();setBusy(e.target,true);error("category-error","");
    try{
      const name=$("category-name").value.trim(),position=$("category-position").valueAsNumber;
      if(!name||!Number.isInteger(position)||position<0)throw Error("تأكد من اسم القسم وترتيب العرض.");
      const values={name,position,visible:$("category-visible").checked};
      await saveEntry("categories",editingCategory?.id,values);
      $("category-dialog").close();await reload("تم حفظ القسم.");
    }catch(err){error("category-error",textError(err));}finally{setBusy(e.target,false);}
  };
  const ownerPasswordForm = $("change-password");
  const ownerPasswordButton = $("staff-change-password");
  function closeOwnerPassword() {
    ownerPasswordForm.reset();
    $("password-settings").hidden = true;
    ownerPasswordButton.setAttribute("aria-expanded","false");
    error("staff-password-error","");
  }
  ownerPasswordButton.onclick = () => {
    error("staff-password-notice","");
    if (!$("password-settings").hidden) { closeOwnerPassword(); return; }
    $("password-settings").hidden = false;
    ownerPasswordButton.setAttribute("aria-expanded","true");
    $("current-password").focus();
  };
  ownerPasswordForm.onsubmit = async event => {
    event.preventDefault();
    const user = currentUser;
    if (!["owner","staff"].includes(user?.role)) return;
    setBusy(ownerPasswordForm,true);
    ownerPasswordButton.disabled = true;
    error("staff-password-error","");
    error("staff-password-notice","");
    try {
      const password = $("new-password").value;
      if (password!==$("confirm-password").value) throw Error("كلمتا المرور الجديدتان غير متطابقتين.");
      if (preview) throw Error("تغيير كلمة المرور متاح في لوحة الإدارة المنشورة.");
      const currentPassword = $("current-password").value;
      const result = await client.auth.signInWithPassword({email:user.email,password:currentPassword});
      if (result.error || result.data.user?.id!==user.id) throw Error("كلمة المرور الحالية غير صحيحة.");
      if (currentUser!==user) return;
      const updated = await client.auth.updateUser({password,current_password:currentPassword});
      if (updated.error) throw Error("تعذّر تغيير كلمة المرور. اختر كلمة يقبلها نظام الدخول وحاول مجددًا.");
      closeOwnerPassword();
      error("staff-password-notice","تم تغيير كلمة مرور حسابك.");
    } catch (failure) {
      if (currentUser===user) error("staff-password-error",textError(failure));
    } finally { setBusy(ownerPasswordForm,false); ownerPasswordButton.disabled = false; }
  };
  const staffForm = $("staff-form");
  const staffPassword = $("staff-password");
  const staffSubmit = $("staff-submit");
  let staffListRequest = 0;

  async function renderStaff() {
    const user = currentUser;
    if (!user) return;
    $("staff-owner-email").textContent = user.email || (preview ? "حساب المالك في المعاينة" : "");
    if (user.role!=="owner") return;
    const request = ++staffListRequest;
    const status = $("staff-list-status");
    status.textContent = "جارٍ تحميل الموظفين…";
    try {
      let rows;
      if (preview) rows = previewStaff();
      else {
        const result = await client.rpc("cf_staff_directory");
        if (result.error) throw result.error;
        rows = result.data;
      }
      if (user!==currentUser || request!==staffListRequest) return;
      $("staff-list").replaceChildren(...rows.map(row => {
        const box = make("div","admin-row staff-directory-row"), main = make("div","row-main");
        const email = make("bdi","",row.email);
        email.dir = "ltr";
        const mask = make("span","staff-password-mask","••••••••");
        mask.setAttribute("aria-label","كلمة المرور مخفية");
        const permission = make("span",row.enabled ? "badge" : "badge off",row.enabled ? "الصلاحية مفعّلة" : "بانتظار الصلاحية");
        main.append(email,mask,permission);
        const actions = make("div","row-buttons");
        const change = async action => {
          if (currentUser!==user) return;
          error("staff-error","");
          error("staff-notice","");
          for (const control of actions.querySelectorAll("button")) control.disabled = true;
          try {
            if (preview) {
              let rows = previewStaff();
              if (action==="remove") rows = rows.filter(item=>item.email!==row.email);
              else rows = rows.map(item=>item.email===row.email ? {...item,enabled:action==="grant"} : item);
              localStorage.setItem("cf-staff-preview",JSON.stringify(rows));
            } else {
              const {error} = await client.rpc("cf_change_staff_directory",{p_email:row.email,p_action:action});
              if (error) throw error;
            }
            if (currentUser!==user) return;
            const feedback = {grant:"تم إعطاء صلاحية الموظف.",revoke:"تم سحب صلاحية الموظف.",remove:"تم حذف الموظف من القائمة."};
            error("staff-notice",feedback[action]);
            await renderStaff();
          } catch {
            if (currentUser===user) error("staff-error","تعذّر تحديث الموظف. حاول مجددًا.");
          } finally { for (const control of actions.querySelectorAll("button")) control.disabled = false; }
        };
        actions.append(button("تعديل الصلاحيات","secondary",()=>editStaffPermissions(row)));
        actions.append(button(row.enabled ? "سحب الصلاحية" : "إعطاء صلاحية","secondary",()=>change(row.enabled ? "revoke" : "grant")));
        actions.append(button("حذف من القائمة","danger",()=>{
          if (confirm("حذف «" + row.email + "» من قائمة الموظفين وسحب صلاحيته؟")) return change("remove");
        }));
        box.append(main,actions);
        return box;
      }));
      status.textContent = rows.length ? "" : "ما فيه موظفون مضافون.";
    } catch {
      if (user===currentUser && request===staffListRequest) status.textContent = "تعذّر تحميل قائمة الموظفين. افتح القسم مجددًا.";
    }
  }
  CFStaffAccess.onPanel("staff-panel", renderStaff);

  const permissionsDialog = $("staff-permissions-dialog");
  const permissionsForm = $("staff-permissions-form");
  const preset = permissionsForm.elements.preset;
  let permissionTarget;
  const permissionChoices = Object.entries(CFStaffAccess.labels).map(([key,label])=>{
    const input = make("input"); input.type="checkbox"; input.name="permission"; input.value=key;
    const field = make("label"); field.append(input,make("span","",label));
    $("staff-permissions-options").append(field);
    return input;
  });
  preset.onchange = () => {
    $("staff-permissions-custom").hidden = preset.value!=="custom";
    if (preset.value!=="custom") {
      for (const input of permissionChoices) input.checked = preset.value==="all" || input.value==="orders";
    }
  };
  function editStaffPermissions(row) {
    if (currentUser?.role!=="owner") return;
    permissionTarget = row;
    const values = row.permissions ?? ["orders"];
    $("staff-permissions-email").textContent = row.email;
    for (const input of permissionChoices) input.checked = values.includes(input.value);
    preset.value = values.length===permissionChoices.length ? "all" : values.length===1 && values[0]==="orders" ? "orders" : "custom";
    preset.onchange();
    error("staff-permissions-error","");
    permissionsDialog.showModal();
  }
  permissionsForm.onsubmit = async event=>{
    event.preventDefault();
    const user = currentUser;
    if (user?.role!=="owner" || !permissionTarget) return;
    const permissions = permissionChoices.filter(input=>input.checked).map(input=>input.value);
    if (!permissions.length) { error("staff-permissions-error","اختر صلاحية واحدة على الأقل."); return; }
    const submit = permissionsForm.querySelector("button[type=submit]");
    if (submit.disabled) return;
    const {email} = permissionTarget;
    submit.disabled = true;
    try {
      if (preview) {
        localStorage.setItem("cf-staff-preview",JSON.stringify(previewStaff().map(row=>row.email===email ? {...row,permissions} : row)));
        localStorage.setItem("cf-preview-selected-staff-permissions",JSON.stringify(permissions));
      } else {
        const result = await client.rpc("cf_set_staff_permissions",{p_email:email,p_permissions:permissions});
        if (result.error) throw result.error;
      }
      if (currentUser!==user) return;
      permissionsDialog.close();
      error("staff-notice","تم حفظ صلاحيات الموظف.");
      await renderStaff();
    } catch {
      if (currentUser===user) error("staff-permissions-error","تعذّر حفظ الصلاحيات.");
    } finally { submit.disabled=false; }
  };

  const staffErrors = {
    INVALID_EMAIL: "أدخل بريدًا إلكترونيًا صحيحًا.",
    INVALID_PASSWORD: "اختر كلمة مرور يقبلها نظام تسجيل الدخول.",
    OWNER_ACCOUNT: "هذا البريد لحساب المالك الأساسي.",
    ACCOUNT_UNAVAILABLE: "هذا البريد مسجّل، لكنه غير جاهز للدخول بكلمة مرور.",
    OWNER_REQUIRED: "هذه العملية متاحة للمالك فقط.",
    ML_DASHBOARD_TOOL_LOCKED: "باقتك الحالية لا تشمل إدارة الموظفين.",
    SIGN_IN_REQUIRED: "سجّل الدخول مجددًا ثم حاول مرة أخرى.",
    RATE_LIMITED: "حاول مرة أخرى بعد قليل.",
  };
  function previewStaff() {
    return JSON.parse(localStorage.getItem("cf-staff-preview") || "[]")
      .map(row=>({...row,enabled:row.enabled ?? true}));
  }
  staffForm.onsubmit = async event => {
    event.preventDefault();
    if (currentUser?.role!=="owner" || staffSubmit.disabled) return;
    const user = currentUser;
    const email = $("staff-email").value.trim().toLowerCase();
    const password = staffPassword.value;
    error("staff-error","");
    error("staff-notice","");
    setBusy(staffForm,true);
    try {
      let created;
      if (preview) {
        const rows = previewStaff();
        created = !rows.some(row=>row.email===email);
        if (created) rows.push({email,enabled:true,permissions:["orders"]});
        localStorage.setItem("cf-staff-preview",JSON.stringify(rows));
      } else {
        const functionName = CF.tenant ? "ml-create-staff" : "cf-create-staff";
        const body = CF.tenant ? {email,password,store:CF.tenant.slug,branch:CF.tenant.branchId} : {email,password};
        const {data,error} = await client.functions.invoke(functionName,{body});
        if (error) {
          const response = await error.context?.json?.().catch(() => null);
          throw Error(response?.code ?? (error.context?.status===401 ? "SIGN_IN_REQUIRED" : "CREATE_FAILED"));
        }
        if (typeof data?.created!=="boolean") throw Error("CREATE_FAILED");
        if (!CF.tenant) {
          const granted = await client.rpc("cf_change_staff_directory",{p_email:email,p_action:"grant"});
          if (granted.error) throw granted.error;
        }
        created = data.created;
      }
      if (currentUser!==user) return;
      staffForm.reset();
      error("staff-notice",created ? "تم إنشاء حساب الموظف وتفعيل دخوله."
        : "تم تفعيل الموظف. يدخل بكلمة مروره الحالية.");
      await renderStaff();
    } catch (failure) {
      if (currentUser===user) error("staff-error",staffErrors[failure.message] ?? "تعذّر حفظ حساب الموظف. حاول مجددًا.");
    } finally { setBusy(staffForm,false); }
  };
  $("preview-sample-orders").onclick = async event => {
    const control = event.currentTarget;
    control.disabled = true;
    try {
      await CFOrders.addSampleOrders();
      control.textContent = "تمت إضافة ٤٢ طلبًا تجريبيًا";
      await new Promise(resolve => setTimeout(resolve, 1500));
      control.textContent = "إضافة طلبات تجريبية للرسم";
    } catch (err) {
      const error = $("orders-error"); error.textContent = textError(err); error.hidden = false;
    }
    finally { control.disabled = false; }
  };
  $("preview-role").onchange = async event => {
    CFOrders.setPreviewRole(event.target.value); await enter();
  };
  if(preview){
    $("admin-preview-banner").hidden = false;
    $("password-settings").hidden = true;
    enter();
  }else if(client){
    client.auth.getSession().then(async r=>{
      if(r.data.session)try{await enter();}catch(err){await client.auth.signOut();showLogin();error("login-error",textError(err));}
    });
    client.auth.onAuthStateChange((event)=>{if(event==="SIGNED_OUT")showLogin();});
  }else{error("login-error","لوحة التحكم جاهزة، لكن يلزم ربط مشروع Supabase أولًا.");$("login-button").disabled=true;}
})();
