"use strict";
(() => {
  const {make, imageUrl, productPriceNode, priceNode, formatNumber, normalizePhone} = CF;
  const byId = id => document.getElementById(id);
  const form = byId("cashier-form");
  const save = byId("cashier-save");
  const search = byId("cashier-search");
  const categories = byId("cashier-categories");
  const options = byId("cashier-options-dialog");
  const cart = new Map();
  let menu = {categories:[], products:[], groups:[]};
  let products = new Map();
  let user = null, session = 0, menuVersion = 0, saving = false;
  let activeCategory = "";
  let requestId = null, requestSignature = "", requestShiftId = null, receiptNumber = null, configuredProduct = null;

  const shifts = CFCashierShifts.bind({onChange:renderCart, saleBusy:() => saving});

  function message(id, text = "") {
    const element = byId(id);
    element.textContent = text;
    element.hidden = !text;
  }

  function button(text, className, action) {
    const control = make("button", className, text);
    control.type = "button";
    control.addEventListener("click", action);
    return control;
  }

  function renderProducts() {
    const query = search.value.trim().toLowerCase();
    const matches = menu.products.filter(product => (!activeCategory || product.category_id === activeCategory)
      && (!query || product.name.toLowerCase().includes(query)));
    const cards = matches.map(product => {
      const card = button("", "cashier-product", () => choose(product));
      const src = imageUrl(product.image);
      if (src) {
        const photo = make("img", "cashier-photo");
        photo.src = src; photo.alt = ""; photo.loading = "lazy"; photo.decoding = "async";
        photo.addEventListener("error", () => { photo.remove(); card.classList.add("cashier-product-no-photo"); });
        card.append(photo);
      } else card.classList.add("cashier-product-no-photo");
      card.append(make("strong", "", product.name), productPriceNode(product));
      card.disabled = saving;
      return card;
    });
    byId("cashier-products").replaceChildren(...(cards.length ? cards : [make("p", "empty", "ما فيه أصناف مطابقة.")]));
  }

  function cartState() {
    const allocated = new Map();
    const entries = [...cart.entries()].map(([key, row]) => {
      try {
        const product = products.get(row.productId);
        if (!product || CF.isSoldOut(product)) throw Error("الصنف غير متاح.");
        const used=allocated.get(product.id)||0;
        const priced=CFOptions.quoteLine(product,row.selectionIds,menu.groups,row.quantity,used);
        allocated.set(product.id,used+priced.offer_units);
        return {...row,key,priced};
      } catch (error) {
        return {...row, key, error:error.message};
      }
    });
    const total = entries.reduce((sum, row) => sum + (row.priced ? CFOptions.lineTotal(row.priced) : 0), 0);
    return {entries, total, valid:entries.length > 0 && entries.every(row => row.priced)};
  }

  function renderCart() {
    const {entries, total, valid} = cartState();
    const rows = entries.map(row => {
      const panel = make("div", "cart-line");
      const text = make("div", "cart-line-name");
      text.append(make("strong", "", row.priced?.name ?? row.name));
      if (row.priced) {
        const selections = CFOptions.selectionText(row.priced);
        if (selections) text.append(make("small", "order-crop-name", selections));
        text.append(priceNode(CFOptions.lineTotal(row.priced) / 100));
      } else text.append(make("small", "error", row.error));
      const controls = make("div", "quantity-controls");
      for (const [label, delta, symbol] of [["ناقص",-1,"−"],["زائد",1,"+"]]) {
        const control = button(symbol, "qty-button", () => {
          const quantity = row.quantity + delta;
          if (delta > 0 && !canAdd(row.key)) return;
          if (quantity) cart.get(row.key).quantity = quantity;
          else cart.delete(row.key);
          message("cashier-error");
          renderCart();
          const next = [...byId("cashier-cart").querySelectorAll("button")].find(item =>
            item.dataset.key === row.key && item.dataset.delta === String(delta));
          (next || search).focus();
        });
        control.dataset.key = row.key;
        control.dataset.delta = String(delta);
        control.disabled = saving || (delta > 0 && (!row.priced || row.quantity >= 20));
        control.setAttribute("aria-label", label + " " + (row.priced?.name ?? row.name));
        controls.append(control);
        if (delta < 0) controls.append(make("span", "qty-value", formatNumber.format(row.quantity)));
      }
      panel.append(text, controls);
      return panel;
    });
    byId("cashier-cart").replaceChildren(...(rows.length ? rows : [make("p", "empty", "اختر صنفًا لبدء البيع.")]));
    byId("cashier-total").replaceChildren(valid || !entries.length ? priceNode(total / 100) : make("span", "", "راجع الأصناف"));
    save.disabled = saving || !valid || shifts.working() || (!shifts.canSave() && !requestId);
    byId("cashier-save-hint").hidden = !shifts.needsShift();
  }

  function canAdd(key) {
    const quantity = cart.get(key)?.quantity || 0;
    if (quantity < 20 && (quantity || cart.size < 30)
      && [...cart.values()].reduce((sum, row) => sum + row.quantity, 0) < 50) return true;
    message("cashier-error", "بلغت الحد الأعلى للأصناف أو الكمية في البيع الواحد.");
    return false;
  }

  function add(product, selectionIds = []) {
    CFOptions.priceLine(product, selectionIds, menu.groups);
    const key = product.id + "|" + CFOptions.selectionKey(selectionIds);
    if (!canAdd(key)) return false;
    cart.set(key, {productId:product.id, name:product.name, selectionIds, quantity:(cart.get(key)?.quantity || 0) + 1});
    message("cashier-error");
    renderCart();
    return true;
  }

  function optionIds() {
    return [...byId("cashier-options-groups").querySelectorAll("input:checked")].map(input => input.value).filter(Boolean);
  }

  function updateOptionsPrice() {
    const ids = new Set(optionIds());
    const extra = CFOptions.groupsFor(configuredProduct, menu.groups).flatMap(group => group.choices)
      .reduce((total, choice) => total + (ids.has(choice.id) ? choice.extra_halalas : 0), 0);
    byId("cashier-options-price").replaceChildren(priceNode((Math.round(CF.effectivePrice(configuredProduct) * 100) + extra) / 100));
  }

  function choose(product) {
    if (!user || saving) return;
    const groups = CFOptions.groupsFor(product, menu.groups);
    if (!groups.length) { add(product); return; }
    configuredProduct = product;
    byId("cashier-options-product").textContent = product.name;
    message("cashier-options-error");
    byId("cashier-options-groups").replaceChildren(...groups.map(group => {
      const fieldset = make("fieldset", "customer-option-group");
      const minimum = group.required ? Math.max(1, group.min_select) : 0;
      const limits = minimum
        ? "اختر من " + formatNumber.format(minimum) + " إلى " + formatNumber.format(group.max_select)
        : "اختياري · حتى " + formatNumber.format(group.max_select);
      fieldset.append(make("legend", "", group.name), make("p", "field-hint", limits));
      const choices = group.choices.filter(choice => choice.visible);
      if (group.mode === "single" && !minimum) choices.unshift({id:"", name:"بدون اختيار", extra_halalas:0});
      for (const choice of choices) {
        const label = make("label", "customer-option");
        const input = make("input");
        input.type = group.mode === "single" ? "radio" : "checkbox";
        input.name = "cashier-option-" + group.id;
        input.value = choice.id;
        input.checked = !choice.id;
        label.append(input, make("span", "", choice.name));
        if (choice.extra_halalas) label.append(priceNode(choice.extra_halalas / 100));
        fieldset.append(label);
      }
      return fieldset;
    }));
    updateOptionsPrice();
    options.showModal();
  }

  function renderCategories() {
    const entries = [{id:"", name:"الكل"}, ...menu.categories];
    const controls = entries.map(({id, name}) => {
      const control = button(name, "cashier-category-tab", () => {
        activeCategory = id;
        for (const tab of categories.querySelectorAll("button")) {
          tab.setAttribute("aria-pressed", String(tab === control));
        }
        renderProducts();
      });
      control.setAttribute("aria-pressed", String(id === activeCategory));
      return control;
    });
    categories.replaceChildren(...controls);
  }

  async function refresh() {
    if (!user) return;
    const version = ++menuVersion;
    const control = byId("cashier-refresh");
    control.disabled = true;
    message("cashier-menu-error");
    try {
      const next = await CF.loadMenu();
      if (version !== menuVersion) return;
      const visibleCategories = new Set(next.categories.map(item => item.id));
      menu = {...next, products:next.products.filter(product => visibleCategories.has(product.category_id))};
      products = new Map(menu.products.map(product => [product.id, product]));
      if (!visibleCategories.has(activeCategory)) activeCategory = "";
      renderCategories();
      if (options.open) options.close();
      renderProducts(); renderCart();
    } catch {
      if (version === menuVersion) message("cashier-menu-error", "تعذّر تحديث الأصناف. حاول مجددًا.");
    } finally {
      if (version === menuVersion) control.disabled = false;
    }
  }

  function showReceipt() {
    if (receiptNumber) CFOrdersAdmin.openInvoice(receiptNumber,
      () => message("cashier-error", "البيع محفوظ. تعذّر فتح الإيصال، حاول مرة أخرى."));
  }

  function setBusy(value) {
    saving = value;
    byId("cashier-sale-fields").disabled = value;
    save.textContent = value ? "جارٍ حفظ البيع…" : "حفظ البيع";
    renderProducts(); renderCart();
    shifts.syncControls();
  }

  search.addEventListener("input", renderProducts);
  byId("cashier-refresh").addEventListener("click", () => { refresh(); shifts.refresh(); });
  byId("cashier-open-receipt").addEventListener("click", showReceipt);
  byId("cashier-options-form").addEventListener("change", updateOptionsPrice);
  byId("cashier-options-form").addEventListener("submit", event => {
    event.preventDefault();
    const product = products.get(configuredProduct?.id);
    if (!product || saving) return;
    try {
      if (add(product, optionIds())) options.close();
      else message("cashier-options-error", "بلغت الحد الأعلى للكمية.");
    } catch (error) { message("cashier-options-error", error.message); }
  });

  form.addEventListener("submit", async event => {
    event.preventDefault();
    if (!user || saving || shifts.working()) return;
    const phone = normalizePhone(byId("cashier-phone").value);
    const payment_method = new FormData(form).get("cashier-payment");
    if (phone && !/^05[0-9]{8}$/.test(phone)) {
      message("cashier-error", "أدخل رقم جوال سعوديًا صحيحًا أو اترك الحقل فارغًا.");
      return;
    }
    const {entries, total, valid} = cartState();
    if (!valid || !["cash","card"].includes(payment_method)) return;
    const items = entries.map(row => ({product_id:row.productId, quantity:row.quantity, ...row.priced}));
    const details = {phone:phone || null, payment_method};
    const signature = JSON.stringify([details, items, total]);
    if (signature !== requestSignature) {
      const shiftId = shifts.activeId();
      if (!shifts.canSave()) {
        message("cashier-error",shifts.needsShift() ? "افتح وردية لحفظ البيع." : "حدّث حالة الورديات ثم أعد المحاولة.");
        return;
      }
      requestId = crypto.randomUUID();
      requestSignature = signature;
      requestShiftId = shiftId;
    }

    const current = session;
    message("cashier-error");
    setBusy(true);
    try {
      const number = await CFOrders.placeCashier({...details,cashier_shift_id:requestShiftId}, items, total, requestId);
      if (current !== session) return;
      receiptNumber = number;
      cart.clear(); form.reset(); requestId = requestShiftId = null; requestSignature = "";
      shifts.refresh();
      byId("cashier-receipt").hidden = false;
      byId("cashier-success").textContent = "تم حفظ البيع #" + formatNumber.format(number) + ".";
      if (!byId("cashier-panel").hidden) showReceipt();
    } catch (error) {
      if (current !== session) return;
      if (/CF_SHIFT_(CLOSED|REQUIRED)/.test(error.message || "")) {
        requestId = requestShiftId = null; requestSignature = "";
        await shifts.refresh();
        if (current === session) message("cashier-error","الوردية غير مفتوحة. افتح وردية لحفظ البيع.");
      } else if (/CF_ORDER_(PRICE_CHANGED|UNAVAILABLE)/.test(error.message || "")) {
        requestId = requestShiftId = null; requestSignature = "";
        await refresh();
        if (current === session) message("cashier-error", "تغيّر سعر أو توفر صنف. راجع السلة والإجمالي قبل الحفظ.");
      } else message("cashier-error", "تعذّر تأكيد حفظ البيع. أعد المحاولة بنفس البيانات.");
    } finally {
      if (current === session) setBusy(false);
    }
  });

  CFSettings.shifts.subscribe(() => {
    if (user && !byId("cashier-panel").hidden) shifts.refresh();
  });

  window.CFCashier = {
    refresh() {
      CFSettings.shifts.watch();
      return Promise.all([refresh(),shifts.refresh()]);
    },
    setUser(value) {
      user = value;
      session++; menuVersion++;
      menu = {categories:[], products:[], groups:[]};
      products.clear(); cart.clear(); form.reset();
      receiptNumber = null; requestId = requestShiftId = null; requestSignature = "";
      search.value = ""; configuredProduct = null; activeCategory = "";
      renderCategories();
      if (options.open) options.close();
      byId("cashier-receipt").hidden = true;
      message("cashier-menu-error"); message("cashier-error");
      setBusy(false);
      shifts.setUser(value);
    }
  };
})();
