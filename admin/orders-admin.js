"use strict";
(() => {
  const {make, priceNode, formatNumber} = CF;
  const {has} = CFStaffAccess;
  const {statusLabels, modes, orderMode, paymentLabels, bucketLabel} = CFOrderCore;
  const byId = id => document.getElementById(id);
  const menu = byId("manager-menu");
  const menuToggle = byId("manager-menu-toggle");
  const viewControls = [...document.querySelectorAll("[data-manager-view]")];
  const views = new Set(viewControls.map(control => control.dataset.managerView));
  const numberFormat = new Intl.NumberFormat("ar-SA", {maximumFractionDigits: 2});
  const dates = new Intl.DateTimeFormat("ar-SA-u-ca-gregory", {dateStyle: "medium", timeStyle: "short", timeZone: "Asia/Riyadh"});
  const labels = {number: "رقم الطلب", date: "التاريخ والوقت", mode: "الاستلام", phone: "الجوال", car: "السيارة واللوحة", status: "الحالة", units: "عدد الوحدات", total: "الإجمالي"};
  const defaultColumns = Object.keys(labels).map(id => ({id, visible: true}));
  const states = {};
  let selected = "orders";
  let stopWatch = null;
  let session = 0;
  let userKey = "preview";
  let managerRole = null;
  let selectedInvoice = null;
  let columnDraft = [];
  let columnTarget = null;
  let chartTarget = null;
  let chartResult = null;
  let chartVersion = 0;
  let awardOrder = null;
  const awardDialog = byId("loyalty-award-dialog");
  const awardButton = byId("loyalty-award-submit");

  const redemptionDialog = byId("loyalty-confirm-dialog");
  const verified = byId("loyalty-confirm-verified");
  const applyDiscount = byId("loyalty-confirm-apply");
  const skipDiscount = byId("loyalty-confirm-skip");
  const cancelDiscount = byId("loyalty-confirm-cancel");
  let redemptionOrder = null;
  let completing = false;
  let balanceVersion = 0;

  function message(id, text = "") {
    byId(id).textContent = text;
    byId(id).hidden = !text;
  }
  function updateNewOrderCount(value) {
    const count = formatNumber.format(value);
    for (const id of ["new-order-count","manager-menu-count","main-new-order-count"]) {
      const badge = byId(id);
      badge.hidden = value === 0;
      badge.textContent = count;
    }
    menuToggle.setAttribute("aria-label", value ? "أقسام لوحة التحكم، طلبات جديدة " + count : "أقسام لوحة التحكم");
  }

  function money(value) { return numberFormat.format(value / 100); }
  function button(text, type, action) {
    const node = make("button", "btn btn-" + type, text);
    node.type = "button"; node.onclick = action; return node;
  }
  function emptyFilter(prefix) {
    return {q: "", item: "", status: prefix === "orders" ? "active" : "", mode: "", from: null, to: null,
      min_total: null, max_total: null, sort: "date_desc", group_by: "day", include_previous: false};
  }
  function preferences(prefix) {
    try {
      const stored = JSON.parse(localStorage.getItem("cf-records-view-" + userKey + "-" + prefix) || "null");
      const columns = stored?.columns;
      if (!Array.isArray(columns) || columns.length !== defaultColumns.length ||
        new Set(columns.map(column => column.id)).size !== defaultColumns.length ||
        columns.some(column => !Object.hasOwn(labels, column.id)) || !columns.some(column => column.visible)) throw Error();
      return {columns, layout: ["compact", "detailed", "table"].includes(stored.layout) ? stored.layout : "compact"};
    } catch { return {columns: structuredClone(defaultColumns), layout: prefix === "invoices" ? "table" : "compact"}; }
  }
  function savePreferences(prefix) {
    const state = states[prefix];
    try { localStorage.setItem("cf-records-view-" + userKey + "-" + prefix, JSON.stringify({columns: state.columns, layout: state.layout})); } catch {}
  }
  function readFilter(prefix) {
    const fields = new FormData(byId(prefix + "-filters"));
    const amount = name => {
      const value = fields.get(name).trim();
      if (!value) return null;
      return Math.round(Number(value) * 100);
    };
    const date = name => {
      const value = fields.get(name);
      if (!value) return null;
      const timestamp = new Date((value.length === 16 ? value + ":00" : value) + "+03:00").getTime();
      return new Date(timestamp + (name === "to" && value.length === 16 ? 59999 : 0)).toISOString();
    };
    return CFOrderCore.validateFilter({q: fields.get("q").trim(), item: fields.get("item").trim(),
      status: fields.get("status"), mode: fields.get("mode"), from: date("from"), to: date("to"),
      min_total: amount("min_total"), max_total: amount("max_total"), sort: fields.get("sort"), group_by: "day", include_previous: fields.has("include_previous")});
  }
  function filterDescription(filter) {
    const parts = [];
    if (filter.include_previous) parts.push("يشمل السجل قبل التصفير");
    if (filter.q) parts.push("بحث «" + filter.q + "»");
    if (filter.item) parts.push("صنف أو خيار «" + filter.item + "»");
    if (filter.status) parts.push(filter.status === "active" ? "الطلبات الجارية" : statusLabels[filter.status]);
    if (filter.mode) parts.push(modes[filter.mode]);
    if (filter.from) parts.push("من " + dates.format(new Date(filter.from)));
    if (filter.to) parts.push("إلى " + dates.format(new Date(filter.to)));
    if (filter.min_total != null) parts.push("من " + money(filter.min_total) + " ريال");
    if (filter.max_total != null) parts.push("حتى " + money(filter.max_total) + " ريال");
    return parts;
  }

  function metrics(summary, target) {
    const entries = [["الطلبات", summary.count], ["أرقام الجوال المختلفة", summary.phones], ["الوحدات", summary.units]];
    target.replaceChildren(...entries.map(([label, value]) => {
      const card = make("div", "record-metric"); card.append(make("span", "", label), make("strong", "", formatNumber.format(value))); return card;
    }));
    const total = make("div", "record-metric");
    total.append(make("span", "", "إجمالي الطلبات"), priceNode(summary.total_halalas / 100));
    target.append(total);
  }
  function pickup(order) {
    if (order.mode !== "car") return "داخل المقهى";
    return [order.car_model, order.plate].filter(Boolean).join(" · ") || "من السيارة";
  }
  function units(order) { return order.items.reduce((sum, item) => sum + item.quantity, 0); }
  function valueNode(order, column) {
    if (column === "total") return priceNode(order.total_halalas / 100);
    if (column === "number" && order.branch_name) {
      const value = make("span", "order-phone-details");
      value.append(make("span", "", "#" + formatNumber.format(order.number)), make("small", "badge", order.branch_name));
      return value;
    }
    const text = {
      number: "#" + formatNumber.format(order.number), date: dates.format(new Date(order.created_at)),
      mode: orderMode(order), phone: order.phone || "—", car: order.mode === "car" ? pickup(order) : "—",
      status: statusLabels[order.status], units: formatNumber.format(units(order))
    }[column];
    if (column === "phone") {
      const phone = make("bdi", "", text);
      phone.dir = "ltr";
      if (!order.phone || !Object.hasOwn(order, "loyalty_balance")) return phone;
      const details = make("span", "order-phone-details");
      details.append(phone, make("small", "badge", orderBalanceText(order.loyalty_balance)));
      return details;
    }
    return make("span", column === "status" ? "order-status " + order.status : "", text);
  }

  function orderBalanceText(balance) {
    return Number.isFinite(balance) ? "الرصيد " + formatNumber.format(balance) + " نقطة" : "الرصيد غير متاح";
  }

  async function refreshDialogBalance(number, dialog, target, initial) {
    const version = ++balanceVersion, currentSession = session;
    message(target, Number.isFinite(initial) ? orderBalanceText(initial) : "جارٍ تحميل رصيد النقاط…");
    const balances = await CFOrders.loyaltyBalances([number]).catch(() => ({}));
    if (version !== balanceVersion || currentSession !== session || !dialog.open) return;
    message(target, orderBalanceText(balances[number]));
  }

  function openRedemption(order) {
    redemptionOrder = order;
    verified.checked = false;
    applyDiscount.disabled = true;
    applyDiscount.hidden = verified.closest("label").hidden = !has("loyalty_adjust");
    message("loyalty-confirm-customer", "طلب " + formatNumber.format(order.number) + " · " +
      [order.customer_name, order.phone].filter(Boolean).join(" · "));
    const discount = order.loyalty_requested_discount_halalas;
    const payable = order.total_halalas - discount;
    const totals = [
      ["الإجمالي قبل الخصم", priceNode(order.total_halalas / 100)],
      ["الخصم المطلوب", priceNode(discount / 100)],
      ["المبلغ بعد الخصم", priceNode(payable / 100)],
      ["النقاط التي ستُخصم", make("span", "", formatNumber.format(order.loyalty_requested_points))],
      ["النقاط التي يمكن منحها بعد التسليم", make("span", "", formatNumber.format(CFLoyalty.earned(payable)))]
    ];
    byId("loyalty-confirm-totals").replaceChildren(...totals.map(([label, value]) => {
      const row = make("div"), amount = make("dd");
      amount.append(value);
      row.append(make("dt", "", label), amount);
      return row;
    }));
    message("loyalty-confirm-error");
    redemptionDialog.showModal();
    if (has("loyalty_view") || has("loyalty_adjust")) refreshDialogBalance(order.number, redemptionDialog, "loyalty-confirm-balance", order.loyalty_balance);
    else message("loyalty-confirm-balance");
  }

  async function finishRedemption(accept) {
    if (!redemptionOrder || completing || (accept && (!verified.checked || !has("loyalty_adjust")))) return;
    completing = true;
    const order = redemptionOrder, activeSession = session;
    verified.disabled = applyDiscount.disabled = skipDiscount.disabled = cancelDiscount.disabled = true;
    message("loyalty-confirm-error");
    try {
      const total = await CFOrders.advance(order, accept);
      if (activeSession !== session) return;
      redemptionDialog.close();
      await refresh("orders");
      if (activeSession !== session) return;
      message("orders-notice", accept ? "تم التسليم وخصم النقاط." : "تم التسليم بالمبلغ الكامل.");
      const delivered = {...order, status: "delivered", total_halalas: total};
      if (canAward(delivered)) openAward(delivered);
    } catch (error) {
      if (activeSession !== session) return;
      const reason = error.message || "";
      if (reason.includes("CF_ORDER_CONFLICT")) {
        redemptionDialog.close();
        await refresh("orders");
        message("orders-error", "تغيّرت حالة الطلب. راجع الحالة الحالية.");
        return;
      }
      const text = reason.includes("CF_LOYALTY_INSUFFICIENT")
        ? "الرصيد الحالي ما يكفي للخصم المطلوب. راجع المبلغ مع العميل قبل التسليم بالسعر الكامل."
        : reason.includes("CF_LOYALTY_NAME")
          ? "اسم الطلب لا يطابق الاسم المسجّل لحساب النقاط. راجع البيانات مع العميل."
          : reason.includes("CF_LOYALTY_DISABLED")
            ? "برنامج الولاء متوقف حاليًا. راجع المبلغ مع العميل."
            : "تعذّر تأكيد التسليم. حاول مجددًا.";
      message("loyalty-confirm-error", text);
      if (reason.includes("CF_LOYALTY_INSUFFICIENT"))
        refreshDialogBalance(order.number, redemptionDialog, "loyalty-confirm-balance");
    } finally {
      completing = false;
      verified.disabled = skipDiscount.disabled = cancelDiscount.disabled = false;
      applyDiscount.disabled = !verified.checked;
    }
  }

  verified.onchange = () => { applyDiscount.disabled = !verified.checked; };
  applyDiscount.onclick = () => finishRedemption(true);
  skipDiscount.onclick = () => finishRedemption(false);
  cancelDiscount.onclick = () => redemptionDialog.close();
  redemptionDialog.addEventListener("cancel", event => { if (completing) event.preventDefault(); });
  redemptionDialog.addEventListener("close", () => { if (!redemptionDialog.open) redemptionOrder = null; });

  async function advance(order, control) {
    if (order.status === "preparing" && order.loyalty_requested_points > 0) {
      openRedemption(order);
      return;
    }
    control.disabled = true;
    try {
      await CFOrders.advance(order);
      if (order.status === "preparing" && canAward(order)) openAward(order);
      await refresh(selected);
    } catch (error) {
      await refresh(selected);
      message(selected + "-error", error.message?.includes("CF_ORDER_CONFLICT") ?
        "عدّل موظف آخر الطلب. عرضنا الحالة الحالية." : "تعذّر تغيير الحالة. راجع الطلب وحاول مرة أخرى.");
    } finally { control.disabled = false; }
  }
  function canAward(order) {
    return has("loyalty_adjust") && CFLoyalty.settings().enabled && order.phone && order.total_halalas > 0 && !order.loyalty_earned;
  }
  function openAward(order) {
    awardOrder = order.number;
    message("loyalty-award-info", "تم تسليم الطلب #" + formatNumber.format(order.number) + ". احتُسبت النقاط على المبلغ المدفوع " +
      money(order.total_halalas) + " ريال.");
    message("loyalty-award-error");
    awardButton.textContent = "منح النقاط";
    if (!awardDialog.open) awardDialog.showModal();
    refreshDialogBalance(order.number, awardDialog, "loyalty-award-balance");
  }
  awardButton.addEventListener("click", async () => {
    if (awardOrder === null || awardButton.disabled) return;
    const activeSession = session;
    awardButton.disabled = true;
    message("loyalty-award-error");
    try {
      const points = await CFOrders.awardLoyalty(awardOrder);
      if (activeSession !== session) return;
      awardDialog.close();
      await refresh("orders");
      message("orders-notice", "تم منح " + formatNumber.format(points) + " نقطة.");
    } catch (error) {
      if (activeSession === session) message("loyalty-award-error", error.message?.includes("CF_LOYALTY_INELIGIBLE")
        ? "المبلغ المدفوع لا يؤهّل هذا الطلب لمنح نقاط." : "تعذّر منح النقاط. راجع حالة الطلب وتفعيل البرنامج ثم حاول مجددًا.");
    } finally { awardButton.disabled = false; }
  });
  awardDialog.addEventListener("close", () => { if (!awardDialog.open) awardOrder = null; });
  CFLoyalty.watch();
  CFLoyalty.subscribe(() => {
    if (stopWatch && states.orders?.result) renderResults("orders");
  });
  function actions(order, prefix) {
    const box = make("div", "manager-order-actions");
    box.append(button("التفاصيل", "secondary", () => openInvoice(order.number)));
    if (prefix === "orders" && order.status !== "delivered" && order.loyalty_requested_points > 0)
      box.append(make("span", "badge", "خصم نقاط بانتظار التأكيد"));
    if (prefix === "orders" && order.status === "preparing") {
      if (order.ready_at) box.append(make("span","badge","جاهز للاستلام"));
      else {
        const ready = button("جاهز للاستلام","secondary",async () => {
          ready.disabled = true;
          try { await CFOrders.markReady(order); await refresh(prefix); }
          catch { message(prefix + "-error","تعذّر تحديث حالة الطلب. أعد تحميل القائمة وحاول مجددًا."); ready.disabled = false; }
        });
        box.append(ready);
      }
    }
    if (prefix === "orders" && CFOrders.transitions[order.status]) {
      const next = button(order.status === "new" ? "بدء التجهيز" : "تم التسليم", "primary", () => advance(order, next));
      box.append(next);
    } else if (prefix === "orders" && order.status === "delivered") {
      if (order.loyalty_earned) box.append(make("span", "badge", "مُنحت " + formatNumber.format(order.loyalty_earned) + " نقطة"));
      else if (canAward(order)) box.append(button("إعطاء النقاط", "secondary", () => openAward(order)));
    }
    return box;
  }
  function renderResults(prefix) {
    const state = states[prefix], rows = state.result.rows;
    const target = byId(prefix + "-results");
    if (!rows.length) { target.replaceChildren(make("p", "empty", "لا توجد نتائج مطابقة للفلاتر الحالية.")); return; }
    const visible = state.columns.filter(column => column.visible);
    if (state.layout === "table") {
      const wrapper = make("div", "records-table-wrap");
      const table = make("table", "records-table"), thead = make("thead"), header = make("tr");
      for (const column of visible) { const th = make("th", "", labels[column.id]); th.scope = "col"; header.append(th); }
      const th = make("th", "", "الإجراءات"); th.scope = "col"; header.append(th); thead.append(header);
      const tbody = make("tbody");
      for (const order of rows) {
        const row = make("tr");
        for (const column of visible) { const cell = make("td"); cell.append(valueNode(order, column.id)); row.append(cell); }
        const cell = make("td"); cell.append(actions(order, prefix)); row.append(cell); tbody.append(row);
      }
      table.append(thead, tbody); wrapper.append(table); target.replaceChildren(wrapper); return;
    }
    const list = make("div", "orders-list");
    for (const order of rows) {
      const card = make("article", "manager-order");
      const head = make("div", "manager-order-top");
      head.append(make("h2", "", "طلب #" + formatNumber.format(order.number)), valueNode(order, "status")); card.append(head);
      if (order.branch_name) card.append(make("p", "badge", order.branch_name));
      const info = make("dl", "compact-record-info");
      for (const column of visible.filter(column => !["number", "status"].includes(column.id))) {
        const item = make("div"); const dd = make("dd"); dd.append(valueNode(order, column.id));
        item.append(make("dt", "", labels[column.id]), dd); info.append(item);
      }
      if (order.table_number && !visible.some(column => column.id === "mode")) card.append(make("p", "badge", orderMode(order)));
      card.append(info);
      if (state.layout === "detailed") {
        const items = make("ul", "manager-order-items");
        for (const item of order.items) {
          const line = make("li"), description = make("span", "", item.name);
          const selections = CFOptions.selectionText(item);
          if (selections) description.append(make("small", "order-crop-name", selections));
          line.append(description, make("span", "", "×" + formatNumber.format(item.quantity))); items.append(line);
        }
        card.append(items);
      }
      card.append(actions(order, prefix)); list.append(card);
    }
    target.replaceChildren(list);
  }

  async function refresh(prefix) {
    if (!stopWatch) return;
    const state = states[prefix], version = ++state.version, currentSession = session;
    byId(prefix + "-results").setAttribute("aria-busy", "true");
    byId(prefix + "-chart").disabled = true;
    try {
      const result = await CFOrders.search(state.filter, state.page);
      if (version !== state.version || currentSession !== session) return;
      if (state.page > 1 && (state.page - 1) * 20 >= result.summary.count) {
        state.page = Math.max(1, Math.ceil(result.summary.count / 20)); return refresh(prefix);
      }
      if (prefix === "orders" && (has("loyalty_view") || has("loyalty_adjust"))) {
        const withPhone = result.rows.filter(order => order.phone);
        const balances = await CFOrders.loyaltyBalances(withPhone.map(order => order.number)).catch(() => ({}));
        if (version !== state.version || currentSession !== session) return;
        for (const order of withPhone) order.loyalty_balance = balances[order.number] ?? null;
      }
      byId(prefix + "-history-filter").hidden = !result.statistics_reset_at;
      const previousOpen = prefix === "orders" && result.previous_open_count && !state.filter.include_previous;
      message(prefix + "-previous-open", previousOpen
        ? "طلبات جارية قبل التصفير: " + formatNumber.format(result.previous_open_count) + ". اعرض السجل السابق لمتابعتها." : "");
      state.result = result;
      metrics(result.summary, byId(prefix + "-metrics"));
      byId(prefix + "-applied").replaceChildren(...filterDescription(state.filter).map(text => make("span", "filter-chip", text)));
      byId(prefix + "-page-label").textContent = "عدد النتائج " + formatNumber.format(result.summary.count);
      byId(prefix + "-page").textContent = formatNumber.format(state.page) + " / " + formatNumber.format(Math.max(1, Math.ceil(result.summary.count / 20)));
      byId(prefix + "-previous").disabled = state.page <= 1;
      byId(prefix + "-next").disabled = state.page * 20 >= result.summary.count;
      for (const tab of byId(prefix + "-panel").querySelectorAll("[data-status]")) {
        const active = tab.dataset.status === state.filter.status;
        tab.classList.toggle("current", active); tab.setAttribute("aria-pressed", String(active));
      }
      updateNewOrderCount(result.new_count || 0);
      if (prefix === "orders") {
        if (state.latest != null && result.latest_number > state.latest) message("orders-notice", "وصل طلب جديد.");
        state.latest = result.latest_number;
      }
      message(prefix + "-error"); renderResults(prefix);
      byId(prefix + "-chart").disabled = false;
      if (selectedInvoice && byId("invoice-dialog").open) updateInvoice();
    } catch {
      if (version === state.version && currentSession === session) message(prefix + "-error", "تعذّر تحديث النتائج. اضغط تحديث للمحاولة.");
    } finally {
      if (version === state.version) byId(prefix + "-results").setAttribute("aria-busy", "false");
    }
  }

  function invoiceContent(order) {
    const cashier = order.source === "cashier";
    byId("invoice-dialog").classList.toggle("cashier-receipt", cashier);
    byId("invoice-title").textContent = (cashier ? "إيصال بيع #" : "فاتورة طلب #") + formatNumber.format(order.number);
    const entries = [["الإنشاء بتوقيت السعودية", dates.format(new Date(order.created_at))],
      [cashier ? "المصدر" : "الاستلام", orderMode(order)], ["الحالة", statusLabels[order.status]]];
    if (order.customer_name) entries.push(["الاسم",order.customer_name]);
    if (order.phone) entries.push(["رقم الجوال", order.phone]);
    if (order.coupon_code) entries.push(["كوبون الخصم",order.coupon_code + " · خصم " + money(order.coupon_discount_halalas) + " ريال"]);
    if (order.loyalty_spent) entries.push(["النقاط المستبدلة", formatNumber.format(order.loyalty_spent) + " نقطة · خصم " + money(order.loyalty_discount_halalas) + " ريال"]);
    if (order.loyalty_earned) entries.push(["النقاط الممنوحة", formatNumber.format(order.loyalty_earned) + " نقطة"]);
    if (order.loyalty_requested_points > 0 && !order.loyalty_spent) entries.push(["طلب خصم النقاط",
      order.status === "delivered" ? "تم التسليم دون تطبيق الخصم" : "بانتظار التأكيد · " + money(order.loyalty_requested_discount_halalas) + " ريال"]);
    if (cashier) entries.push(["طريقة الدفع", paymentLabels[order.payment_method]]);
    if (order.mode === "car" && order.plate && order.car_model) {
      entries.push(["رقم اللوحة", order.plate], ["نوع السيارة", order.car_model]);
    }

    byId("invoice-info").replaceChildren(...entries.map(([label, text]) => {
      const box = make("div"), dd = make("dd", "", text); if (label === "رقم الجوال") dd.dir = "ltr";
      box.append(make("dt", "", label), dd); return box;
    }));
    byId("invoice-items").replaceChildren(...order.items.map(item => {
      const row = make("tr"), name = make("th", "", item.name); name.scope = "row";
      const base = item.base_halalas ?? item.unit_halalas;
      if (item.selections?.length) {
        name.append(make("small", "invoice-option", "الأساسي " + money(base) + " ريال"));
        for (const choice of item.selections) name.append(make("small", "invoice-option",
          choice.group_name + " · " + choice.name + " (+" + money(choice.extra_halalas) + " ريال)"));
      } else if (item.crop_name) name.append(make("small", "invoice-option", item.crop_name));
      const unit = make("td"), total = make("td");
      unit.append(priceNode(item.unit_halalas / 100));
      if (item.offer_units>0 && item.offer_units<item.quantity) unit.append(make("small","invoice-option",
        formatNumber.format(item.offer_units)+" بسعر العرض، و"+formatNumber.format(item.quantity-item.offer_units)+" بالسعر العادي"),priceNode(item.regular_unit_halalas/100));
      total.append(priceNode(CFOptions.lineTotal(item) / 100));
      row.append(name, make("td", "", formatNumber.format(item.quantity)), unit, total); return row;
    }));
    byId("invoice-total").replaceChildren(priceNode(order.total_halalas / 100));
    const history = order.history || [{status: "new", at: order.created_at, actor: "الزبون"}];
    byId("invoice-history").replaceChildren(...history.map(event => {
      const row = make("li");
      row.append(make("strong", "", statusLabels[event.status]), make("span", "", event.at ? dates.format(new Date(event.at)) : "وقت التغيير غير مسجل"),
        make("small", "", event.actor || "—")); return row;
    }));
  }
  async function updateInvoice() {
    const number = selectedInvoice, currentSession = session;
    try {
      const order = await CFOrders.get(number);
      if (currentSession !== session || selectedInvoice !== number || !byId("invoice-dialog").open) return;
      if (order) invoiceContent(order);
    } catch {}
  }
  async function openInvoice(number, onError = () => message(selected + "-error", "تعذّر فتح تفاصيل الطلب.")) {
    selectedInvoice = number;
    const currentSession = session;
    try {
      const order = await CFOrders.get(number);
      if (!stopWatch || currentSession !== session || number !== selectedInvoice) return;
      if (!order) throw Error();
      invoiceContent(order); byId("invoice-dialog").showModal();
    } catch { if (currentSession === session) onError(); }
  }
  byId("close-invoice").onclick = () => byId("invoice-dialog").close();
  byId("invoice-dialog").addEventListener("close", () => { selectedInvoice = null; });
  byId("print-invoice").onclick = () => {
    document.body.classList.add("printing-invoice");
    window.print();
  };
  window.addEventListener("afterprint", () => document.body.classList.remove("printing-invoice"));

  function renderColumnDraft() {
    byId("column-list").replaceChildren(...columnDraft.map((column, index) => {
      const row = make("div", "column-choice"), label = make("label", "crop-checkbox"), input = make("input");
      input.type = "checkbox"; input.checked = column.visible;
      input.onchange = () => { column.visible = input.checked; };
      label.append(input, make("span", "", labels[column.id]));
      const up = button("أعلى", "secondary", () => {
        [columnDraft[index - 1], columnDraft[index]] = [columnDraft[index], columnDraft[index - 1]]; renderColumnDraft();
      });
      const down = button("أسفل", "secondary", () => {
        [columnDraft[index + 1], columnDraft[index]] = [columnDraft[index], columnDraft[index + 1]]; renderColumnDraft();
      });
      up.disabled = index === 0; down.disabled = index === columnDraft.length - 1;
      row.append(label, up, down); return row;
    }));
  }
  byId("save-columns").onclick = () => {
    if (!columnDraft.some(column => column.visible)) {
      message("columns-error", "اختر عمودًا واحدًا على الأقل."); return;
    }
    states[columnTarget].columns = structuredClone(columnDraft);
    savePreferences(columnTarget); if (states[columnTarget].result) renderResults(columnTarget);
    byId("columns-dialog").close();
  };

  function renderChart() {
    const groupBy = chartResult.group_by || "day", metric = byId("chart-metric").value;
    byId("chart-phone-hint").hidden = metric !== "phones";
    const buckets = chartResult.buckets;
    metrics(chartResult.summary, byId("chart-summary"));
    const maximum = Math.max(1, ...buckets.map(bucket => Number(bucket[metric])));
    const bars = buckets.map(bucket => {
      const row = make("div", "chart-row");
      const value = metric === "total_halalas" ? money(bucket[metric]) + " ريال" : formatNumber.format(bucket[metric]);
      row.append(make("span", "chart-row-label", bucketLabel(bucket.key, groupBy)));
      const track = make("div", "chart-track"), bar = make("div", "chart-bar");
      bar.style.width = (Number(bucket[metric]) / maximum * 100) + "%"; track.append(bar);
      row.append(track, make("strong", "", value)); return row;
    });
    byId("chart-bars").replaceChildren(...(bars.length ? bars : [make("p", "empty", "لا توجد بيانات للرسم ضمن البحث الحالي.")]));
    const metricLabel = byId("chart-metric").selectedOptions[0].textContent;
    byId("chart-bars").setAttribute("aria-label", metricLabel + " حسب " + ({day:"اليوم",hour:"الساعة",status:"الحالة",mode:"الاستلام"}[groupBy]) +
      ". " + buckets.map(bucket => bucketLabel(bucket.key, groupBy) + " " + (metric === "total_halalas" ? money(bucket[metric]) : bucket[metric])).join("، "));
    byId("chart-data").replaceChildren(...buckets.map(bucket => {
      const row = make("tr"); const label = make("th", "", bucketLabel(bucket.key, groupBy)); label.scope = "row";
      const total = make("td"); total.append(priceNode(bucket.total_halalas / 100));
      row.append(label, make("td", "", formatNumber.format(bucket.count)), total, make("td", "", formatNumber.format(bucket.phones))); return row;
    }));
  }
  byId("chart-metric").onchange = () => { if (chartResult) renderChart(); };
  byId("chart-group").onchange = async () => {
    const version = ++chartVersion, currentSession = session;
    const filter = {...states[chartTarget].filter, group_by: byId("chart-group").value};
    message("chart-error");
    byId("chart-bars").setAttribute("aria-busy", "true");
    try {
      const result = await CFOrders.search(filter, 1);
      if (version !== chartVersion || currentSession !== session) return;
      chartResult = {...result, group_by: filter.group_by}; renderChart();
    } catch { if (version === chartVersion) message("chart-error", "تعذّر تحديث الرسم."); }
    finally { if (version === chartVersion) byId("chart-bars").setAttribute("aria-busy", "false"); }
  };
  byId("chart-dialog").addEventListener("close", () => { chartVersion++; });

  for (const prefix of ["orders", "invoices"]) {
    const form = byId(prefix + "-filters");
    form.onsubmit = event => {
      event.preventDefault();
      try {
        states[prefix].filter = readFilter(prefix); states[prefix].page = 1; message(prefix + "-notice"); refresh(prefix);
      } catch (err) { message(prefix + "-error", err.message); }
    };
    byId(prefix + "-clear").onclick = () => {
      form.reset(); states[prefix].filter = emptyFilter(prefix); states[prefix].page = 1; refresh(prefix);
    };
    form.elements.include_previous.onchange = event => {
      states[prefix].filter = {...states[prefix].filter, include_previous: event.target.checked};
      states[prefix].page = 1;
      refresh(prefix);
    };
    byId(prefix + "-refresh").onclick = () => refresh(prefix);
    for (const control of byId(prefix + "-panel").querySelectorAll("[data-status]")) {
      control.onclick = () => {
        form.elements.status.value = control.dataset.status;
        states[prefix].filter = {...states[prefix].filter, status: control.dataset.status};
        states[prefix].page = 1; refresh(prefix);
      };
    }
    for (const [id, delta] of [["previous", -1], ["next", 1]]) {
      byId(prefix + "-" + id).onclick = () => { states[prefix].page += delta; refresh(prefix); };
    }
    byId(prefix + "-layout").onchange = event => {
      states[prefix].layout = event.target.value; savePreferences(prefix);
      if (states[prefix].result) renderResults(prefix);
    };
    byId(prefix + "-columns").onclick = () => {
      message("columns-error"); columnTarget = prefix; columnDraft = structuredClone(states[prefix].columns);
      renderColumnDraft(); byId("columns-dialog").showModal();
    };
    byId(prefix + "-chart").onclick = () => {
      chartTarget = prefix; chartResult = {...states[prefix].result, group_by: states[prefix].filter.group_by};
      byId("chart-group").value = states[prefix].filter.group_by;
      message("chart-error");
      const parts = filterDescription(states[prefix].filter);
      byId("chart-scope").textContent = "جميع نتائج البحث · " + (parts.join(" · ") || "كل الفواتير") + " · توقيت السعودية";
      renderChart(); byId("chart-dialog").showModal();
    };
  }
  const packageDialog = byId("dashboard-package-dialog");
  const upgradeButton = byId("dashboard-package-upgrade");
  let packageView = null;
  let attemptingView = false;

  function showPackageNotice(view, label, available) {
    packageView = available ? view : null;
    byId("dashboard-package-title").textContent = available ? label : "تعذّر التحقق من الصلاحيات";
    byId("dashboard-package-message").textContent = available
      ? "باقتك الحالية لا تشمل هذه الميزة."
      : "أعد فتح القسم للتحقق من باقتك.";
    upgradeButton.hidden = !available;
    upgradeButton.disabled = false;
    message("dashboard-package-status");
    if (!packageDialog.open) packageDialog.showModal();
  }

  byId("dashboard-package-close").addEventListener("click", () => packageDialog.close());
  upgradeButton.addEventListener("click", async () => {
    if (!packageView || upgradeButton.disabled) return;
    const view = packageView;
    const currentSession = session;
    upgradeButton.disabled = true;
    try {
      await CFStaffAccess.requestUpgrade(view);
      if (session === currentSession && packageDialog.open && view === packageView) {
        message("dashboard-package-status", "وصل طلب الترقية لإدارة منيو لك.");
      }
    } catch (error) {
      if (session !== currentSession || !packageDialog.open || view !== packageView) return;
      upgradeButton.disabled = false;
      message("dashboard-package-status", error?.message === "ML_TOOL_ALREADY_AVAILABLE"
        ? "الميزة متاحة الآن. أغلق الرسالة وافتح القسم مجددًا."
        : "تعذّر إرسال طلب الترقية. حاول مجددًا.");
    }
  });

  function select(view) {
    const prefix = view === "invoices-panel" || !has("orders") ? "invoices" : "orders";
    selected = prefix;
    for (const control of viewControls) {
      const active = control.dataset.managerView === view;
      control.classList.toggle("current", active);
      if (active) control.setAttribute("aria-current", "page"); else control.removeAttribute("aria-current");
    }
    for (const id of views) byId(id).hidden = id !== view;
    byId("dashboard-back").hidden = view === "home-panel";
    const activePanel = byId(view);
    if (!window.matchMedia("(prefers-reduced-motion: reduce)").matches && typeof activePanel.animate === "function") {
      for (const animation of activePanel.getAnimations()) {
        if (animation.id === "dashboard-panel") animation.cancel();
      }
      const transition = activePanel.animate(
        [{opacity:.8, transform:"translateY(6px)"},{opacity:1, transform:"translateY(0)"}],
        {duration:180, easing:"ease-out"}
      );
      transition.id = "dashboard-panel";
    }
    document.dispatchEvent(new CustomEvent("cf:manager-view",{detail:view}));
    if (view === "customers-panel") CFCustomersAdmin.refresh();
    else if (view === "orders-panel" || view === "invoices-panel") refresh(prefix);
    CFManagementAdmin.select(view);
    CFAdminGrowth.select(view);
  }
  menuToggle.addEventListener("click", () => {
    if (menu.open) return;
    menu.showModal();
    menuToggle.setAttribute("aria-expanded", "true");
    menu.querySelector("[aria-current=page]")?.focus();
  });
  byId("manager-menu-close").addEventListener("click", () => menu.close());
  menu.addEventListener("click", event => { if (event.target === menu) menu.close(); });
  menu.addEventListener("close", () => {
    if (!menu.open) menuToggle.setAttribute("aria-expanded", "false");
  });
  for (const control of viewControls) {
    control.addEventListener("click", async () => {
      if (control.closest("[hidden]") || attemptingView) return;
      const view = control.dataset.managerView;
      if (menu.open) menu.close();
      if (!CFStaffAccess.roleCanOpen(view)) return;
      if (view !== "home-panel") {
        const currentSession = session;
        attemptingView = true;
        const available = await CFStaffAccess.load();
        if (currentSession !== session) return;
        attemptingView = false;
        if (!available || CFStaffAccess.isLocked(view)) {
          const label = control.querySelector("span")?.textContent?.trim() || control.textContent.trim();
          showPackageNotice(view, label, available);
          return;
        }
        if (!CFStaffAccess.openPanel(view)) return;
      }
      select(view);
      const heading = byId(view).querySelector("h1, h2");
      if (heading) {
        heading.tabIndex = -1;
        heading.focus({preventScroll: true});
      }
      window.scrollTo(0, 0);
    });
  }
  window.CFOrdersAdmin = {
    openInvoice,
    statisticsReset() {
      for (const prefix of ["orders", "invoices"]) {
        states[prefix].filter.include_previous = false;
        states[prefix].page = 1;
        byId(prefix + "-filters").elements.include_previous.checked = false;
      }
      refresh("orders");
    },
    start(identity = {id: "preview"}) {
      this.stop(); userKey = identity.id || "preview";
      managerRole = identity.role;
      for (const prefix of ["orders", "invoices"]) {
        states[prefix] = {filter: emptyFilter(prefix), page: 1, version: 0, result: null, latest: null, ...preferences(prefix)};
        byId(prefix + "-filters").reset(); byId(prefix + "-layout").value = states[prefix].layout;
      }
      if (has("orders") || has("invoices")) stopWatch = CFOrders.watch(() => {
        if (has(selected)) { states[selected].page = 1; refresh(selected); }
        if (byId("chart-dialog").open) {
          byId("chart-group").onchange();
        }
      });
      menuToggle.hidden = false;
      select("home-panel");
      if (has("orders")) refresh("orders");
    },
    stop() {
      stopWatch?.(); stopWatch = null; session++; chartVersion++; selectedInvoice = null;
      menuToggle.hidden = true;
      managerRole = null;
      attemptingView = false;
      packageView = null;
      for (const id of ["dashboard-package-dialog", "manager-menu", "staff-access-dialog", "invoice-dialog", "chart-dialog", "columns-dialog", "loyalty-award-dialog", "loyalty-confirm-dialog"]) if (byId(id).open) byId(id).close();
      for (const prefix of ["orders", "invoices"]) {
        if (states[prefix]) states[prefix].version++;
        byId(prefix + "-results").replaceChildren(); byId(prefix + "-metrics").replaceChildren();
        message(prefix + "-error"); message(prefix + "-notice");
      }
      byId("invoice-info").replaceChildren(); byId("invoice-items").replaceChildren(); byId("invoice-history").replaceChildren();
      updateNewOrderCount(0);
    }
  };
})();
