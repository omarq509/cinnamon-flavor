"use strict";
(() => {
  const {make,formatNumber,formatPrice,loadMenu} = CF;
  const {has} = CFStaffAccess;
  const byId = id => document.getElementById(id);
  const statusLabels = {new:"جديدة",reviewing:"قيد المتابعة",resolved:"تمت المعالجة"};
  const date = new Intl.DateTimeFormat("ar-SA-u-ca-gregory",{dateStyle:"medium",timeStyle:"short",timeZone:"Asia/Riyadh"});
  const couponDialog = byId("coupon-dialog"), couponForm = byId("coupon-form");
  const bonusForm = byId("loyalty-bonus-form"), bonusFields = bonusForm.querySelector("fieldset");
  const pointsForm = byId("loyalty-product-form"), pointsFields = pointsForm.querySelector("fieldset");
  let pointsProducts = [], defaultPoints = 10;
  const comparisonPercent = new Intl.NumberFormat("ar-SA", {style:"percent", maximumFractionDigits:2});
  const alertDialog = byId("owner-alert-dialog");
  let owner = false, generation = 0, feedbackRequest = 0, couponRequest = 0, page = 0;
  const visibility = byId("coupon-input-enabled");
  const visibilitySettings = CFSettings.couponInput;
  let timer;

  async function loadCouponVisibility() {
    if (!owner || visibility.dataset.saving === "true") return;
    const current = generation;
    visibility.disabled = true;
    status("coupon-visibility-status");
    try {
      const enabled = await visibilitySettings.load();
      if (current === generation) {
        visibility.checked = enabled;
        visibility.disabled = false;
      }
    } catch {
      if (current === generation) status("coupon-visibility-status","تعذّر تحميل الإعداد. أعد فتح قسم العروض.",true);
    }
  }

  visibility.onchange = async () => {
    if (!owner || visibility.disabled) return;
    const current = generation, enabled = visibility.checked;
    visibility.dataset.saving = "true";
    visibility.disabled = true;
    status("coupon-visibility-status");
    try {
      await visibilitySettings.save(enabled);
      if (current === generation) status("coupon-visibility-status",enabled ? "خانة الكوبون ظاهرة للعميل." : "خانة الكوبون مخفية عن العميل.");
    } catch {
      if (current === generation) {
        visibility.checked = !enabled;
        status("coupon-visibility-status","تعذّر حفظ الإعداد.",true);
      }
    } finally {
      delete visibility.dataset.saving;
      if (current === generation) visibility.disabled = false;
    }
  };
  let countsPending = false;

  function status(id,message = "",failed = false) {
    const node = byId(id);
    node.textContent = message;
    node.hidden = !message;
    node.className = failed ? "error" : "field-hint";
  }

  function button(label, action) {
    const node = make("button","btn btn-secondary",label);
    node.type = "button";
    node.onclick = action;
    return node;
  }

  function countBadge(id, count) {
    const node = byId(id);
    node.hidden = !count;
    node.textContent = count ? formatNumber.format(count) : "";
  }

  async function refreshCounts() {
    if (!owner || countsPending || (document.hidden && !alertDialog.open)) return;
    const current = generation;
    countsPending = true;
    try {
      const {complaints,orders} = await CFPremium.counts();
      if (current !== generation) return;
      countBadge("owner-alert-count",complaints+orders);
      countBadge("feedback-tile-count",complaints);
      byId("owner-alert-open").setAttribute("aria-label","تنبيهات المالك · "+formatNumber.format(complaints+orders));
      byId("owner-alert-orders").textContent = "الطلبات الجديدة · " + formatNumber.format(orders);
      byId("owner-alert-feedback").textContent = "الشكاوى المفتوحة · " + formatNumber.format(complaints);
      status("owner-alert-status");
    } catch { if (current===generation) status("owner-alert-status","تعذّر تحديث التنبيهات.",true); }
    finally { if (current===generation) countsPending = false; }
  }

  async function loadFeedback() {
    if (!owner) return;
    const current = generation, request = ++feedbackRequest;
    const kind = byId("feedback-kind").value, filter = byId("feedback-status-filter").value;
    status("feedback-list-status","جارٍ تحميل الرسائل…");
    byId("feedback-prev").disabled = byId("feedback-next").disabled = true;
    try {
      const {rows,count} = await CFPremium.feedback(kind,filter,page);
      if (current!==generation || request!==feedbackRequest) return;
      if (!rows.length && page>0) { page--; loadFeedback(); return; }
      const cards = rows.map(row=>{
        const card = make("article","admin-row");
        const main = make("div","row-main");
        const phone = make("a","",row.phone);
        phone.href = "tel:" + row.phone; phone.dir = "ltr";
        const description = make("p","feedback-entry-text",row.message); description.dir = "auto";
        main.append(make("h3","",row.customer_name),make("span","badge",row.kind==="complaint" ? "شكوى" : "اقتراح"),
          make("small","",date.format(new Date(row.created_at))),phone,description);
        if (row.order_number) main.append(button("عرض طلب " + formatNumber.format(row.order_number), () =>
          CFOrdersAdmin.openInvoice(row.order_number,()=>status("feedback-list-status","تعذّر فتح الطلب بهذا الرقم.",true))));
        const label = make("label","field","حالة الرسالة");
        const select = make("select");
        for (const [value,text] of Object.entries(statusLabels)) {
          const option = make("option","",text); option.value=value; select.append(option);
        }
        select.value = row.status;
        select.onchange = async () => {
          select.disabled = true;
          try {
            await CFPremium.updateFeedback(row.id,select.value);
            if (current === generation) { loadFeedback(); refreshCounts(); }
          } catch {
            select.value=row.status;
            if (current === generation) status("feedback-list-status","تعذّر حفظ الحالة.",true);
          } finally { select.disabled = false; }
        };
        label.append(select);
        card.append(main,label);
        return card;
      });
      byId("feedback-list").replaceChildren(...cards);
      byId("feedback-page").textContent = count ? formatNumber.format(page+1)+" / "+formatNumber.format(Math.ceil(count/20)) : "";
      byId("feedback-prev").disabled = page===0;
      byId("feedback-next").disabled = (page+1)*20>=count;
      status("feedback-list-status",cards.length ? "" : "لا توجد رسائل مطابقة.");
    } catch { if (current===generation && request===feedbackRequest) status("feedback-list-status","تعذّر تحميل الرسائل.",true); }
  }

  async function loadCoupons() {
    if (!has("offers")) return;
    const current = generation, request = ++couponRequest;
    status("coupon-list-status","جارٍ تحميل الكوبونات…");
    try {
      const [rows,menu] = await Promise.all([CFPremium.coupons(),loadMenu(true)]);
      if (current!==generation || request!==couponRequest) return;
      const names = new Map(menu.products.map(product=>[product.id,product.name]));
      const day = CFPremium.today();
      const cards = rows.map(row=>{
        const card = make("article","admin-row"), main = make("div","row-main");
        const code = make("bdi","",row.code); code.dir="ltr";
        const heading = make("h3"); heading.append(code);
        const label = !row.enabled ? "موقوف" : day<row.starts_on ? "مجدول" : day>row.ends_on ? "منتهٍ" : "نشط";
        const scope = row.product_ids.length ? row.product_ids.map(id=>names.get(id) || "صنف محذوف").join("، ") : "كل المنيو";
        main.append(heading,make("span","badge",label),make("small","",scope+" · خصم "+formatPrice.format(row.discount_bps/100)+"٪"),
          make("small","",row.starts_on+" — "+row.ends_on),
          make("small","","الطلبات "+formatNumber.format(row.orders || 0)+" · إجمالي الخصم "+formatPrice.format((row.discount_halalas || 0)/100)+" ريال"));
        const control = button(row.enabled ? "إيقاف الكوبون" : "تشغيل الكوبون",async ()=>{
          control.disabled = true;
          try { await CFPremium.toggleCoupon(row.code,!row.enabled); loadCoupons(); }
          catch { status("coupon-list-status","تعذّر تحديث حالة الكوبون.",true); control.disabled = false; }
        });
        card.append(main,control);
        return card;
      });
      byId("coupon-list").replaceChildren(...cards);
      status("coupon-list-status",cards.length ? "" : "ما فيه كوبونات حتى الآن.");
    } catch { if (current===generation && request===couponRequest) status("coupon-list-status","تعذّر تحميل الكوبونات.",true); }
  }

  function updateScope() {
    const selected = couponForm.elements.scope.value === "products";
    byId("coupon-product-fields").hidden = byId("coupon-product-fields").disabled = !selected;
  }

  byId("coupon-open").onclick = async () => {
    if (!has("offers")) return;
    const current = generation;
    byId("coupon-open").disabled = true;
    try {
      const {products} = await loadMenu(true);
      if (current!==generation) return;
      couponForm.reset();
      couponForm.elements.start.value = couponForm.elements.end.value = CFPremium.today();
      const choices = products.map(product=>{
        const label = make("label","field flex-field");
        const input = make("input"); input.type="checkbox"; input.name="product"; input.value=product.id;
        label.append(input,document.createTextNode(product.name));
        return label;
      });
      byId("coupon-products").replaceChildren(...choices);
      updateScope();
      status("coupon-form-status");
      couponDialog.showModal();
    } catch { if (current===generation) status("coupon-list-status","تعذّر تحميل الأصناف.",true); }
    finally { byId("coupon-open").disabled = false; }
  };
  couponForm.elements.scope.onchange = updateScope;
  couponForm.onsubmit = async event => {
    event.preventDefault();
    if (!has("offers")) return;
    const fields = couponForm.elements;
    const productIds = fields.scope.value==="products" ? new FormData(couponForm).getAll("product") : [];
    if (fields.end.value < fields.start.value || (fields.scope.value==="products" && (!productIds.length || productIds.length>100))) {
      status("coupon-form-status","راجع الفترة وحدد من صنف واحد إلى ١٠٠ صنف عند تخصيص الكوبون.",true);
      return;
    }
    const submit = couponForm.querySelector("button[type=submit]");
    if (submit.disabled) return;
    submit.disabled = true;
    try {
      await CFPremium.saveCoupon({code:fields.code.value.trim().toUpperCase(),discount_bps:Math.round(fields.rate.valueAsNumber*100),
        product_ids:productIds,starts_on:fields.start.value,ends_on:fields.end.value,enabled:true});
      couponDialog.close();
      loadCoupons();
    } catch (error) {
      status("coupon-form-status",error.code==="23505" ? "هذا الرمز مستخدم. اختر رمزًا آخر." : "تعذّر حفظ الكوبون.",true);
    } finally { submit.disabled = false; }
  };

  function bonusDates() {
    const schedule = bonusForm.elements.multiplier.value !== "1";
    bonusForm.elements.every.disabled = !schedule;
    for (const field of [bonusForm.elements.start,bonusForm.elements.end]) { field.required = schedule; field.disabled = !schedule; }
  }

  async function loadBonus() {
    if (!has("loyalty_settings")) return;
    const current = generation;
    bonusFields.disabled = true;
    status("loyalty-bonus-status");
    try {
      const info = await CFPremium.bonus();
      if (current!==generation) return;
      bonusForm.elements.multiplier.value = info.loyalty_bonus_multiplier;
      bonusForm.elements.every.value = info.loyalty_bonus_every;
      bonusForm.elements.start.value = info.loyalty_bonus_start || "";
      bonusForm.elements.end.value = info.loyalty_bonus_end || "";
      bonusDates();
      bonusFields.disabled = false;
    } catch { if (current===generation) status("loyalty-bonus-status","تعذّر تحميل عرض الولاء.",true); }
  }
  bonusForm.elements.multiplier.onchange = bonusDates;
  bonusForm.onsubmit = async event => {
    event.preventDefault();
    if (!has("loyalty_settings") || bonusFields.disabled) return;
    const fields = bonusForm.elements, current = generation;
    const multiplier = Number(fields.multiplier.value);
    const start = multiplier>1 ? fields.start.value : null, end = multiplier>1 ? fields.end.value : null;
    if (start && end<start) { status("loyalty-bonus-status","اختر نهاية في يوم البداية أو بعده.",true); return; }
    bonusFields.disabled = true;
    try {
      await CFPremium.saveBonus({loyalty_bonus_multiplier:multiplier,loyalty_bonus_start:start,loyalty_bonus_end:end,loyalty_bonus_every:multiplier>1 ? Number(fields.every.value) : 1});
      if (current===generation) status("loyalty-bonus-status",multiplier>1 ? "تم حفظ عرض مضاعفة النقاط." : "تم إيقاف عرض مضاعفة النقاط.");
    } catch { if (current===generation) status("loyalty-bonus-status","تعذّر حفظ العرض.",true); }
    finally { if (current===generation) bonusFields.disabled = false; }
  };

  function drawPoints() {
    const product = pointsProducts.find(row=>row.id===pointsForm.elements.target.value);
    const input = pointsForm.elements.points;
    input.required = !product;
    input.value = product ? product.loyalty_points_per_riyal ?? "" : defaultPoints;
    input.placeholder = product ? String(defaultPoints) : "";
    byId("loyalty-product-rate-hint").textContent = product
      ? "اترك الحقل فارغًا ليستخدم الصنف المعدل العام تلقائيًا."
      : "ينطبق المعدل العام على كل صنف ما له معدل خاص.";
    showPointsComparison();
  }
  function showPointsComparison() {
    const input = pointsForm.elements.points;
    const hasProduct = Boolean(pointsForm.elements.target.value);
    const inherits = hasProduct && !input.value && !input.validity.badInput;
    const rate = inherits ? defaultPoints : input.valueAsNumber;
    const valid = input.validity.valid && Number.isInteger(rate) && rate > 0;
    byId("loyalty-product-comparison").hidden = !hasProduct || !valid;
    byId("loyalty-rate-example").textContent = valid
      ? "مثال على الاكتساب: دفع " + formatNumber.format(10) + " ريالات يكسب الزبون "
        + formatNumber.format(rate * 10) + " نقطة قبل عروض مضاعفة النقاط."
      : "";
    if (!hasProduct || !valid) return;
    byId("loyalty-general-rate").textContent = formatNumber.format(defaultPoints) + " نقطة لكل ريال";
    byId("loyalty-selected-rate").textContent = formatNumber.format(rate) + " نقطة لكل ريال" + (inherits ? " · من المعدل العام" : "");
    const difference = rate - defaultPoints;
    byId("loyalty-rate-difference").textContent = !difference ? "نفس المعدل · " + comparisonPercent.format(0)
      : formatNumber.format(Math.abs(difference)) + " نقطة لكل ريال " + (difference > 0 ? "زيادة" : "أقل")
        + " · " + comparisonPercent.format(Math.abs(difference / defaultPoints));
  }
  pointsForm.elements.points.addEventListener("input", showPointsComparison);
  async function loadPoints() {
    if (!has("loyalty_settings")) return;
    const current = generation;
    pointsFields.disabled = true;
    status("loyalty-product-status");
    try {
      const [menu,rate] = await Promise.all([loadMenu(true),CFPremium.pointsPerRiyal()]);
      if (current!==generation) return;
      const target = pointsForm.elements.target;
      const previous = target.value;
      pointsProducts = menu.products;
      defaultPoints = rate;
      const general = make("option","","المعدل العام"); general.value="";
      const categories = new Map(menu.categories.map(category => [category.id, category.name]));
      target.replaceChildren(general,...pointsProducts.map(row => {
        const category = categories.get(row.category_id);
        const option = make("option","",category ? row.name + " · " + category : row.name);
        option.value = row.id;
        return option;
      }));
      if (pointsProducts.some(row=>row.id===previous)) target.value=previous;
      drawPoints();
      pointsFields.disabled = false;
    } catch {
      if (current===generation) status("loyalty-product-status","تعذّر تحميل معدلات النقاط.",true);
    }
  }
  pointsForm.elements.target.onchange = () => { drawPoints(); status("loyalty-product-status"); };
  pointsForm.onsubmit = async event => {
    event.preventDefault();
    if (!has("loyalty_settings") || pointsFields.disabled) return;
    const product = pointsProducts.find(row=>row.id===pointsForm.elements.target.value);
    const input = pointsForm.elements.points;
    const rate = input.value ? input.valueAsNumber : null;
    if ((!product && rate===null) || (rate!==null && (!Number.isInteger(rate) || rate<1 || rate>1000))) return;
    const current = generation;
    pointsFields.disabled = true;
    try {
      await CFPremium.savePointsPerRiyal(product?.id,rate);
      if (current!==generation) return;
      if (product) product.loyalty_points_per_riyal = rate; else defaultPoints = rate;
      drawPoints();
      status("loyalty-product-status","تم حفظ معدل النقاط.");
    } catch {
      if (current===generation) status("loyalty-product-status","تعذّر حفظ معدل النقاط.",true);
    } finally { if (current===generation) pointsFields.disabled=false; }
  };

  byId("owner-alert-open").onclick = () => { alertDialog.showModal(); refreshCounts(); };
  byId("owner-alert-feedback").onclick = () => {
    alertDialog.close();
    byId("feedback-kind").value = "complaint";
    byId("feedback-status-filter").value = "";
    page = 0;
    loadFeedback();
  };
  byId("owner-alert-orders").onclick = () => {
    alertDialog.close();
    document.querySelector('#orders-panel [data-status="new"]').click();
  };
  for (const id of ["feedback-kind","feedback-status-filter"]) byId(id).onchange = () => { page=0; loadFeedback(); };
  byId("feedback-refresh").onclick = () => { loadFeedback(); refreshCounts(); };
  byId("feedback-prev").onclick = () => { page--; loadFeedback(); };
  byId("feedback-next").onclick = () => { page++; loadFeedback(); };
  for (const [panel,handler] of [["feedback-panel",loadFeedback],["showcase-panel",()=>{ loadCoupons(); loadCouponVisibility(); }],["loyalty-panel",()=>{ loadBonus(); loadPoints(); }]]) {
    document.querySelectorAll(`[data-manager-view="${panel}"]`).forEach(control=>control.addEventListener("click",handler));
  }
  window.addEventListener("focus",refreshCounts);
  document.addEventListener("visibilitychange",refreshCounts);

  window.CFAdminPremium = {
    setOwner(value) {
      owner = value;
      generation++;
      countsPending = false;
      byId("owner-alert-open").hidden = !owner;
      byId("coupon-visibility").hidden = !owner;
      visibility.disabled = true;
      status("coupon-visibility-status");
      clearInterval(timer);
      if (owner) { refreshCounts(); timer = setInterval(refreshCounts,20000); }
      else {
        page = 0;
        bonusFields.disabled = pointsFields.disabled = true;
        byId("feedback-list").replaceChildren();
        byId("coupon-list").replaceChildren();
        countBadge("owner-alert-count",0);
        countBadge("feedback-tile-count",0);
        if (alertDialog.open) alertDialog.close();
        if (couponDialog.open) couponDialog.close();
      }
    }
  };
})();
