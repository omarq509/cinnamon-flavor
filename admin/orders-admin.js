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
          