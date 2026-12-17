"use strict";
(() => {
  const {make, formatNumber, normalizePhone, priceNode} = CF;
  const {has} = CFStaffAccess;
  const {orderMode, statusLabels} = CFOrderCore;
  const byId = id => document.getElementById(id);
  const dates = new Intl.DateTimeFormat("ar-SA-u-ca-gregory", {
    dateStyle:"medium", timeStyle:"short", timeZone:"Asia/Riyadh"
  });
  const dialog = byId("customer-dialog"), history = byId("customer-history-dialog");
  const form = byId("customer-form"), phoneInput = byId("customer-phone");
  const deleteDialog = byId("customer-delete-dialog"), deleteForm = byId("customer-delete-form");
  const deleteCancel = byId("customer-delete-cancel"), deleteConfirm = byId("customer-delete-confirm");
  let deletePhone = null;
  const save = form.querySelector("button[type=submit]");
  const pointsDialog = byId("customer-points-dialog"), pointsForm = byId("customer-points-form");
  const pointsFields = byId("customer-points-fields"), amountInput = pointsForm.elements.points;
  const deductButton = pointsForm.querySelector("button[type=submit]");
  let pointsCustomer, pointsPage = 1, pointsLookup = 0, pendingDeduction, deducting = false;
  let owner = false, session = 0, lookup = 0, historyLookup = 0;
  let query = "", page = 1, pages = 1, historyPage = 1, historyPages = 1;
  let editing = null, historyPhone = null;

  function message(id, text = "") {
    const element = byId(id);
    element.textContent = text;
    element.hidden = !text;
  }

  function displayDate(value) {
    return value ? dates.format(new Date(value)) : "—";
  }

  function button(text, action) {
    const control = make("button", "btn btn-secondary", text);
    control.type = "button";
    control.addEventListener("click", action);
    return control;
  }

  function openEditor(customer = null) {
    if (!owner || !has("customer_admin")) return;
    editing = customer;
    phoneInput.value = customer?.phone || "";
    phoneInput.readOnly = Boolean(customer);
    const name = byId("customer-name");
    byId("customer-registration-name").hidden = name.disabled = Boolean(customer);
    name.required = !customer;
    name.value = "";
    byId("customer-car-enabled").checked = customer?.car_enabled_manually || false;
    byId("customer-dialog-title").textContent = customer ? "تعديل أهلية الزبون" : "إضافة زبون";
    message("customer-save-error");
    save.disabled = false;
    dialog.showModal();
  }

  function customerCard(customer) {
    const row = make("article", "admin-row customer-row");
    const details = make("div", "row-main");
    const heading = make("h3");
    const number = make("bdi", "", customer.phone);
    number.dir = "ltr";
    const eligibility = customer.car_enabled_manually ? "السيارة · تفعيل يدوي"
      : customer.car_eligible ? "السيارة · مؤهّل" : "السيارة · غير مؤهّل";
    const badge = make("span", "badge" + (customer.car_eligible ? "" : " off"), eligibility);
    if (customer.name) {
      const name = make("bdi", "", customer.name);
      name.dir = "auto";
      heading.append(name, badge);
      details.append(heading, number);
    } else {
      heading.append(number, badge);
      details.append(heading);
    }
    details.append(make("strong","customer-loyalty-balance","رصيد النقاط: "+formatNumber.format(customer.loyalty_balance ?? 0)));
    if (has("orders")) {
      const sales = make("small","","إجمالي قيمة الطلبات المسلّمة ");
      sales.append(priceNode((customer.delivered_halalas || 0) / 100));
      details.append(make("small","","أول طلب "+displayDate(customer.first_order)+" · آخر طلب "+displayDate(customer.last_order)),
        make("small","","محلية مكتملة "+formatNumber.format(customer.completed_local)+" · إجمالي الطلبات "+formatNumber.format(customer.order_count)),sales);
    }
    const actions = make("div", "row-buttons");
    if (has("orders") || has("invoices")) actions.append(button("سجل الطلبات",()=>openHistory(customer.phone)));
    if (has("customer_admin")) {
      const remove = button("حذف الزبون", () => openDelete(customer));
      remove.classList.replace("btn-secondary", "btn-danger");
      actions.append(button("تعديل الأهلية", () => openEditor(customer)), remove);
    }
    if (has("loyalty_adjust")) actions.append(button("خصم النقاط",()=>openPoints(customer)));
    row.append(details, actions);
    return row;
  }

  function openDelete(customer) {
    if (!owner || !has("customer_admin")) return;
    deletePhone = customer.phone;
    const phone = make("bdi", "", customer.phone);
    phone.dir = "ltr";
    byId("customer-delete-person").replaceChildren(...(customer.name
      ? [make("bdi", "", customer.name), " · ", phone] : [phone]));
    message("customer-delete-error");
    deleteConfirm.disabled = deleteCancel.disabled = false;
    deleteDialog.showModal();
  }

  deleteCancel.onclick = () => deleteDialog.close();
  deleteDialog.addEventListener("cancel", event => {
    if (deleteConfirm.disabled) event.preventDefault();
  });
  deleteForm.addEventListener("submit", async event => {
    event.preventDefault();
    if (!owner || !has("customer_admin") || !deletePhone || deleteConfirm.disabled) return;
    const current = session;
    deleteConfirm.disabled = deleteCancel.disabled = true;
    message("customer-delete-error");
    try {
      await CFOrders.deleteCustomer(deletePhone);
      if (current !== session) return;
      deleteDialog.close();
      deletePhone = null;
      message("customers-notice", "تم حذف الزبون نهائيًا.");
      await refresh();
    } catch (error) {
      if (current !== session) return;
      message("customer-delete-error", error.message?.includes("CF_CUSTOMER_ACTIVE_ORDERS")
        ? "لهذا الزبون طلبات قيد التنفيذ. سلّمها قبل الحذف."
        : error.message?.includes("CF_CUSTOMER_BUSY") || error.code === "55P03"
          ? "يجري تحديث بيانات الزبون. حاول مرة أخرى بعد لحظات."
          : "تعذّر حذف الزبون. حاول مجددًا.");
    } finally {
      if (current === session) deleteConfirm.disabled = deleteCancel.disabled = false;
    }
  });

  function drawPoints() {
    const balance = pointsCustomer.balance, points = amountInput.valueAsNumber;
    const valid = Number.isSafeInteger(points) && points>0 && points<=balance;
    amountInput.max = String(balance);
    byId("customer-points-balance").textContent = "الرصيد الحالي " + formatNumber.format(balance) + " نقطة";
    byId("customer-points-remaining").textContent = valid
      ? "الرصيد بعد الخصم " + formatNumber.format(balance-points) + " نقطة"
      : balance ? "أدخل عددًا لا يتجاوز الرصيد الحالي." : "رصيد هذا الزبون صفر.";
    pointsFields.disabled = deducting || balance<=0;
    deductButton.disabled = !valid;
    byId("customer-points-close").disabled = deducting;
  }

  async function loadPointsHistory() {
    const current = ++pointsLookup;
    const status = byId("customer-points-history-status");
    status.textContent = "جارٍ تحميل السجل…";
    byId("customer-points-prev").disabled = byId("customer-points-next").disabled = true;
    try {
      const {rows,count} = await CFOrders.customerPointDeductions(pointsCustomer.phone,pointsPage);
      if (current!==pointsLookup || !pointsDialog.open) return;
      byId("customer-points-history").replaceChildren(...rows.map(entry=>{
        const item = make("li");
        const time = make("time","",displayDate(entry.created_at));
        time.dateTime = entry.created_at;
        item.append(make("strong","","خصم " + formatNumber.format(entry.points) + " نقطة"),time);
        if (entry.reason) item.append(make("span","",entry.reason));
        return item;
      }));
      status.textContent = count ? "" : "ما فيه خصومات يدوية سابقة.";
      const pages = Math.ceil(count/10);
      byId("customer-points-pagination").hidden = pages<=1;
      byId("customer-points-page").textContent = formatNumber.format(pointsPage) + " / " + formatNumber.format(pages);
      byId("customer-points-prev").disabled = pointsPage<=1;
      byId("customer-points-next").disabled = pointsPage>=pages;
    } catch {
      if (current===pointsLookup && pointsDialog.open) status.textContent = "تعذّر تحميل سجل الخصم.";
    }
  }

  function openPoints(customer) {
    if (!owner || !has("loyalty_adjust")) return;
    pointsCustomer = {phone:customer.phone,balance:Number(customer.loyalty_balance ?? 0)};
    pointsPage = 1;
    deducting = false;
    pendingDeduction = null;
    pointsForm.reset();
    const person = byId("customer-points-person");
    const phone = make("bdi","",customer.phone); phone.dir="ltr";
    person.replaceChildren(...(customer.name ? [make("bdi","",customer.name)," · ",phone] : [phone]));
    message("customer-points-error");
    message("customer-points-notice");
    byId("customer-points-history").replaceChildren();
    byId("customer-points-pagination").hidden = true;
    drawPoints();
    pointsDialog.showModal();
    loadPointsHistory();
  }

  pointsForm.addEventListener("input",drawPoints);
  byId("customer-points-all").onclick = () => { amountInput.value = pointsCustomer.balance; drawPoints(); };
  byId("customer-points-close").onclick = () => pointsDialog.close();
  byId("customer-points-prev").onclick = () => { pointsPage--; loadPointsHistory(); };
  byId("customer-points-next").onclick = () => { pointsPage++; loadPointsHistory(); };
  pointsDialog.addEventListener("cancel",event=> { if (deducting) event.preventDefault(); });
  pointsDialog.addEventListener("close",()=>{ pointsLookup++; });

  pointsForm.addEventListener("submit",async event=>{
    event.preventDefault();
    const points = amountInput.valueAsNumber;
    if (!owner || !has("loyalty_adjust") || deducting || !Number.isSafeInteger(points) || points<1 || points>pointsCustomer.balance) return;
    const reason = pointsForm.elements.reason.value.trim() || null;
    const phone = pointsCustomer.phone;
    const current = session;
    if (!pendingDeduction || pendingDeduction.points!==points || pendingDeduction.reason!==reason) {
      pendingDeduction = {id:crypto.randomUUID(),phone,points,reason};
    }
    deducting = true;
    message("customer-points-error");
    message("customer-points-notice");
    drawPoints();
    try {
      const balance = await CFOrders.deductCustomerPoints(pendingDeduction);
      if (current!==session) return;
      pointsCustomer.balance = Number(balance);
      pendingDeduction = null;
      pointsForm.reset();
      message("customer-points-notice","تم خصم " + formatNumber.format(points) + " نقطة.");
      pointsPage = 1;
      loadPointsHistory();
      refresh();
    } catch (failure) {
      if (current!==session) return;
      if (failure.message?.includes("CF_LOYALTY_INSUFFICIENT")) {
        const balance = Number(failure.details);
        if (Number.isSafeInteger(balance) && balance>=0) pointsCustomer.balance = balance;
        message("customer-points-error","تغيّر رصيد الزبون. راجع الرصيد الحالي وعدّل العدد.");
        refresh();
      } else {
        message("customer-points-error","تعذّر تأكيد الخصم. حاول مجددًا.");
      }
    } finally {
      if (current===session) { deducting = false; drawPoints(); }
    }
  });

  async function refresh() {
    if (!owner) return;
    const current = ++lookup;
    message("customers-error");
    byId("customers-page").textContent = "جارٍ تحميل الزبائن…";
    byId("customers-previous").disabled = byId("customers-next").disabled = true;
    try {
      const result = await CFOrders.searchCustomers(query, page, byId("customer-sort").value);
      if (current !== lookup) return;
      pages = Math.max(1, Math.ceil(result.count / 25));
      if (page > pages) {
        page = pages;
        return refresh();
      }
      byId("customer-results").replaceChildren(...(result.rows.length ? result.rows.map(customerCard)
        : [make("p", "empty", "ما فيه زبائن مطابقون.")]));
      const total = formatNumber.format(result.count);
      const scope = result.statistics_reset_at
        ? formatNumber.format(result.active_count) + " زبون منذ التصفير · " + total + " في السجل"
        : total + " زبون";
      byId("customers-page").textContent = scope + " · صفحة " + formatNumber.format(page) + " من " + formatNumber.format(pages);
      byId("customers-previous").disabled = page <= 1;
      byId("customers-next").disabled = page >= pages;
    } catch {
      if (current === lookup) {
        byId("customers-page").textContent = "";
        message("customers-error", "تعذّر تحميل الزبائن. اضغط تحديث للمحاولة.");
      }
    }
  }

  async function refreshHistory() {
    if (!owner || !history.open) return;
    const current = ++historyLookup;
    message("customer-history-error");
    byId("customer-history-page").textContent = "جارٍ تحميل الطلبات…";
    byId("customer-history-previous").disabled = byId("customer-history-next").disabled = true;
    try {
      const result = await CFOrders.customerOrders(historyPhone, historyPage);
      if (current !== historyLookup || !history.open) return;
      historyPages = Math.max(1, Math.ceil(result.count / 20));
      const rows = result.rows.map(order => {
        const row = make("article", "admin-row");
        const main = make("div", "row-main");
        main.append(make("h3", "", "طلب " + formatNumber.format(order.number)),
          make("small", "", displayDate(order.created_at) + " · " + orderMode(order) + " · " + statusLabels[order.status]),
          priceNode(order.total_halalas / 100));
        if (order.loyalty_earned || order.loyalty_spent) {
          main.append(make("small", "field-hint", "النقاط المكتسبة " + formatNumber.format(order.loyalty_earned || 0) +
            " · المستبدلة " + formatNumber.format(order.loyalty_spent || 0)));
          if (order.loyalty_discount_halalas) {
            const discount = make("small", "field-hint", "الخصم ");
            discount.append(priceNode(order.loyalty_discount_halalas / 100));
            main.append(discount);
          }
        }
        row.append(main, button("التفاصيل", () => CFOrdersAdmin.openInvoice(order.number,
          () => message("customer-history-error", "تعذّر فتح تفاصيل الطلب."))));
        return row;
      });
      byId("customer-history-results").replaceChildren(...(rows.length ? rows : [make("p", "empty", "هذا الزبون ما عنده طلبات.")]));
      byId("customer-history-page").textContent = "صفحة " + formatNumber.format(historyPage) + " من " + formatNumber.format(historyPages);
      byId("customer-history-previous").disabled = historyPage <= 1;
      byId("customer-history-next").disabled = historyPage >= historyPages;
    } catch {
      if (current === historyLookup) {
        byId("customer-history-page").textContent = "";
        message("customer-history-error", "تعذّر تحميل سجل الطلبات.");
      }
    }
  }

  function openHistory(phone) {
    if (!owner) return;
    historyPhone = phone;
    historyPage = 1;
    byId("customer-history-phone").textContent = phone;
    byId("customer-history-results").replaceChildren();
    history.showModal();
    refreshHistory();
  }

  byId("add-customer").onclick = () => openEditor();
  byId("refresh-customers").onclick = refresh;
  byId("customer-sort").onchange = () => { page = 1; refresh(); };
  byId("customers-previous").onclick = () => { if (page > 1) { page--; refresh(); } };
  byId("customers-next").onclick = () => { if (page < pages) { page++; refresh(); } };
  byId("customer-history-previous").onclick = () => { if (historyPage > 1) { historyPage--; refreshHistory(); } };
  byId("customer-history-next").onclick = () => { if (historyPage < historyPages) { historyPage++; refreshHistory(); } };
  byId("customers-search").addEventListener("submit", event => {
    event.preventDefault();
    if (!owner) return;
    const requested = normalizePhone(byId("customer-query").value);
    if (!/^\d{0,10}$/.test(requested)) {
      message("customers-error", "اكتب رقم الجوال أو جزءًا منه.");
      return;
    }
    query = requested;
    page = 1;
    refresh();
  });

  form.addEventListener("submit", async event => {
    event.preventDefault();
    if (!owner || !has("customer_admin") || save.disabled) return;
    const phone = normalizePhone(phoneInput.value);
    if (!/^05[0-9]{8}$/.test(phone)) {
      message("customer-save-error", "أدخل رقم جوال سعودي صحيحًا.");
      return;
    }
    const current = session;
    const isNew = !editing;
    const name = byId("customer-name").value.trim();
    if (isNew && !name) { message("customer-save-error","أدخل اسم الزبون."); return; }
    save.disabled = true;
    message("customer-save-error");
    try {
      await CFOrders.saveCustomer(phone, byId("customer-car-enabled").checked, isNew, name);
      if (current !== session) return;
      dialog.close();
      if (isNew) {
        query = byId("customer-query").value = phone;
        page = 1;
      }
      message("customers-notice", isNew ? "تم حفظ الزبون." : "تم حفظ الأهلية.");
      refresh();
    } catch (err) {
      if (current === session) message("customer-save-error", err.message?.includes("CF_CUSTOMER_EXISTS")
        ? "هذا الرقم مسجّل. ابحث عنه واضغط «تعديل الأهلية»." : "تعذّر حفظ الزبون. حاول مجددًا.");
    } finally {
      if (current === session) save.disabled = false;
    }
  });
  dialog.addEventListener("cancel", event => { if (save.disabled) event.preventDefault(); });
  for (const control of dialog.querySelectorAll("[data-close]")) {
    control.addEventListener("click", event => { if (save.disabled) event.stopImmediatePropagation(); });
  }

  window.CFCustomersAdmin = {
    refresh,
    setOwner(value) {
      owner = value;
      byId("add-customer").hidden = !has("customer_admin");
      const sort = byId("customer-sort");
      for (const option of sort.options) if (["orders","sales"].includes(option.value)) option.hidden = option.disabled = !has("orders");
      if (!has("orders")) sort.value = "points";
      session++; lookup++; historyLookup++;
      query = byId("customer-query").value = "";
      page = 1; pages = 1;
      deletePhone = null;
      for (const modal of [dialog, history, pointsDialog, deleteDialog]) if (modal.open) modal.close();
      for (const id of ["customer-results", "customer-history-results"]) byId(id).replaceChildren();
      for (const id of ["customers-error","customers-notice","customer-save-error","customer-history-error"]) message(id);
      byId("customer-history-phone").textContent = "";
      phoneInput.value = "";
    }
  };
})();
