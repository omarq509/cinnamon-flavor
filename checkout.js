"use strict";
(() => {
  const {make, formatNumber, priceNode} = CF;
  const byId = id => document.getElementById(id);
  const digits = value => value.replace(/[٠-٩]/g, char => "٠١٢٣٤٥٦٧٨٩".indexOf(char))
    .replace(/[۰-۹]/g, char => "۰۱۲۳۴۵۶۷۸۹".indexOf(char));

  function normalizePhone(value) {
    const cleaned = digits(value).replace(/[\s()-]/g, "");
    return cleaned.replace(/^(?:\+966|00966|966)(5[0-9]{8})$/, "0$1");
  }

  function pickupText(details) {
    if (details.mode === "table") return "محلي · داخل المقهى";
    return "من السيارة · " + details.car_model + " · " + details.plate;
  }

  function totalFor(lines) {
    return lines.reduce((sum, item) => sum + item.quantity * item.unit_halalas, 0);
  }

  function locateCar() {
    return new Promise((resolve, reject) => {
      const geo = navigator.geolocation;
      if (!geo) return reject(Error("CF_CAR_LOCATION_UNAVAILABLE"));
      let best = null, watchId, finished = false;
      function finish(error) {
        if (finished) return;
        finished = true;
        clearTimeout(timer);
        if (watchId !== undefined) geo.clearWatch(watchId);
        if (!error && best) resolve(best);
        else reject(Error(error || "CF_CAR_LOCATION_TIMEOUT"));
      }
      const timer = setTimeout(() => finish(), 14000);
      try {
        watchId = geo.watchPosition(({coords}) => {
          const {latitude, longitude, accuracy} = coords;
          if (![latitude, longitude, accuracy].every(Number.isFinite) || accuracy < 0) return;
          if (!best || accuracy < best.accuracy) best = {latitude, longitude, accuracy};
          if (accuracy <= 25) finish();
        }, error => {
          if (error.code === 1) finish("CF_CAR_LOCATION_PERMISSION");
        }, {enableHighAccuracy: true, maximumAge: 0, timeout: 12000});
        if (finished) geo.clearWatch(watchId);
      } catch {
        finish("CF_CAR_LOCATION_UNAVAILABLE");
      }
    });
  }

  const carLocationMessages = {
    CF_CAR_LOCATION_REQUIRED: "تعذّر التحقق من موقعك. أعد المحاولة.",
    CF_CAR_LOCATION_PERMISSION: "اسمح بالوصول إلى موقعك من إعدادات المتصفح ثم أعد المحاولة.",
    CF_CAR_LOCATION_UNAVAILABLE: "تعذّر تحديد موقعك. افتح المنيو في متصفح الجوال وتأكد من تشغيل خدمة الموقع.",
    CF_CAR_LOCATION_TIMEOUT: "ما قدرنا نقرأ موقعك. تأكد من تشغيل الموقع الدقيق وأعد المحاولة وأنت في الموقف.",
    CF_CAR_LOCATION_ACCURACY: "دقة الموقع ضعيفة. فعّل الموقع الدقيق وانتقل إلى مكان مكشوف ثم أعد المحاولة.",
    CF_CAR_LOCATION_OUTSIDE: "موقع جوالك خارج منطقة الاستلام. توجّه إلى مواقف الكافيه وأعد المحاولة."
  };

  function bind({products, groups, onStart, refreshMenu}) {
    const dock = byId("order-dock");
    const start = byId("order-start");
    const methodDialog = byId("order-method");
    const optionsDialog = byId("options-dialog");
    const cartDialog = byId("order-cart");
    const receipt = byId("order-receipt");
    const form = byId("order-method-form");
    const methodSubmit = byId("order-method-submit");
    const phone = byId("order-phone");
    const plate = byId("order-plate");
    const car = byId("order-car");
    const send = byId("send-order");
    const edit = byId("edit-order-details");
    const closeCart = cartDialog.querySelector("[data-order-close]");
    const summary = byId("order-dock-summary");
    const cart = new Map();
    let enabled = window.CFSettings ? CFSettings.enabled() : true;
    let details = null;
    let optionsProductId = null;
    let reviewLines = [];
    let editing = false;
    let methodRevision = 0;
    let sending = false;
    let requestId = null;
    let requestSignature = "";

    function report(id, message = "") {
      const target = byId(id);
      target.textContent = message;
      target.hidden = !message;
    }

    function methodFields() {
      const mode = new FormData(form).get("mode");
      byId("order-details").hidden = !mode;
      phone.disabled = !mode;
      byId("car-details").hidden = mode !== "car";
      plate.required = car.required = mode === "car";
      plate.disabled = car.disabled = !plate.required;
      methodSubmit.textContent = mode === "car" ? "تحقق من موقعي وتابع" : "متابعة";
    }

    function currentLines() {
      const available = new Map(products().map(product => [product.id, product]));
      const lines = [];
      const missing = [];
      for (const [key, {productId, selectionIds, quantity}] of cart) {
        const product = available.get(productId);
        try {
          if (!product) throw Error("Unavailable product");
          const priced = CFOptions.priceLine(product, selectionIds, groups());
          lines.push({key, product_id: productId, quantity, ...priced});
        } catch { missing.push(key); }
      }
      return {lines, missing};
    }

    function updateDock() {
      dock.hidden = !enabled || (!CF.preview && !CF.client);
      const {lines} = currentLines();
      const units = lines.reduce((sum, item) => sum + item.quantity, 0);
      summary.hidden = units === 0;
      byId("order-dock-total").replaceChildren(priceNode(totalFor(lines) / 100));
      const compact = lines.slice(-2).reverse().map(item =>
        make("li", "", formatNumber.format(item.quantity) + " × " + item.name +
          (CFOptions.selectionText(item) ? " · " + CFOptions.selectionText(item) : "")));
      if (lines.length > 2) compact.push(make("li", "floating-more",
        "+" + formatNumber.format(lines.length - 2) + " أصناف أخرى"));
      byId("order-dock-items").replaceChildren(...compact);
      start.textContent = details ? "عرض الطلب" + (units ? " (" + formatNumber.format(units) + ")" : "") : "اطلب الآن";
      updateLatestTracking();
    }

    function updateLatestTracking() {
      const latest = CFOrders.latestTracking();
      const wrapper = byId("latest-tracking");
      wrapper.hidden = !latest;
      if (latest) wrapper.querySelector("a").href = CFOrders.trackingUrl(latest);
    }

    function changeQuantity(productId, selectionIds, delta) {
      const key = productId + "|" + CFOptions.selectionKey(selectionIds);
      const previous = cart.get(key);
      const quantity = (previous?.quantity || 0) + delta;
      const units = [...cart.values()].reduce((sum, row) => sum + row.quantity, 0);
      if (quantity > 20 || (delta > 0 && units >= 50) || (!previous && cart.size >= 30)) return false;
      if (quantity > 0) cart.set(key, {productId, selectionIds: [...selectionIds].sort(), quantity});
      else cart.delete(key);
      updateDock();
      return true;
    }

    function openMethod() {
      if (!enabled) return;
      report("order-method-error");
      methodFields();
      methodDialog.showModal();
    }

    function openOptions(product, availableGroups) {
      if (!enabled) return;
      optionsProductId = product.id;
      byId("options-product").textContent = product.name;
      report("options-error");
      byId("options-groups").replaceChildren(...availableGroups.map(group => {
        const fieldset = make("fieldset", "customer-option-group");
        fieldset.append(make("legend", "", group.name));
        const min = group.required ? Math.max(1, group.min_select) : 0;
        fieldset.append(make("p", "field-hint", (group.required ? "إجباري" : "اختياري") +
          " · الحد الأدنى " + formatNumber.format(min) + " · الحد الأقصى " + formatNumber.format(group.max_select)));
        const choices = group.choices.filter(choice => choice.visible);
        for (const choice of choices) {
          const label = make("label", "customer-option");
          const input = make("input");
          input.type = group.mode === "single" ? "radio" : "checkbox";
          input.name = "group-" + group.id;
          input.value = choice.id;
          const text = make("span", "", choice.name);
          label.append(input, text, priceNode(choice.extra_halalas / 100));
          fieldset.append(label);
        }
        if (group.mode === "single" && !group.required) {
          const label = make("label", "customer-option");
          const none = make("input"); none.type = "radio"; none.name = "group-" + group.id; none.value = ""; none.checked = true;
          label.append(none, make("span", "", "بدون اختيار")); fieldset.append(label);
        }
        return fieldset;
      }));
      updateOptionPrice();
      optionsDialog.showModal();
    }

    function selectedOptions() {
      return [...byId("options-groups").querySelectorAll("input:checked")].map(input => input.value).filter(Boolean);
    }

    function updateOptionPrice() {
      const product = products().find(item => item.id === optionsProductId);
      if (!product) return;
      const available = CFOptions.groupsFor(product, groups()).flatMap(group => group.choices.filter(choice => choice.visible));
      const ids = selectedOptions();
      const total = Math.round(CF.effectivePrice(product) * 100) + available.filter(choice => ids.includes(choice.id))
        .reduce((sum, choice) => sum + choice.extra_halalas, 0);
      byId("options-price").replaceChildren(priceNode(total / 100));
    }
    byId("options-form").addEventListener("change", updateOptionPrice);
    byId("options-form").addEventListener("submit", event => {
      event.preventDefault();
      if (!enabled) return;
      const product = products().find(item => item.id === optionsProductId);
      try {
        if (!product) throw Error("هذا المنتج لم يعد متاحًا.");
        const ids = selectedOptions();
        CFOptions.priceLine(product, ids, groups());
        if (!changeQuantity(product.id, ids, 1)) throw Error("بلغت الحد الأعلى للكمية.");
        optionsDialog.close(); announce(product.name);
      } catch (error) { report("options-error", error.message); }
    });

    function announce(name) {
      const units = currentLines().lines.reduce((sum, item) => sum + item.quantity, 0);
      byId("order-announcement").textContent = "أضيف " + name + ". العدد في الطلب " + formatNumber.format(units);
    }

    function openCart(message = "") {
      if (!enabled) return;
      const {lines, missing} = currentLines();
      missing.forEach(id => cart.delete(id));
      updateDock();
      reviewLines = lines;
      byId("cart-pickup").textContent = pickupText(details);
      const rows = lines.map(item => {
        const row = make("div", "cart-line");
        const description = make("div", "cart-line-name");
        description.append(make("strong", "", item.name));
        if (CFOptions.selectionText(item)) description.append(make("small", "order-crop-name", CFOptions.selectionText(item)));
        description.append(priceNode(item.unit_halalas * item.quantity / 100));
        const controls = make("div", "quantity-controls");
        for (const [label, delta, text] of [["ناقص", -1, "−"], ["زائد", 1, "+"]]) {
          const button = make("button", "qty-button", text);
          button.type = "button";
          button.dataset.line = item.key;
          button.dataset.delta = String(delta);
          button.setAttribute("aria-label", [label, item.name, CFOptions.selectionText(item)].filter(Boolean).join(" "));
          button.addEventListener("click", () => {
            const changed = changeQuantity(item.product_id, (item.selections || []).map(choice => choice.id), delta);
            openCart(changed ? "" : "بلغت الحد الأعلى للكمية.");
            const next = [...byId("cart-items").querySelectorAll("button")].find(candidate =>
              candidate.dataset.line === item.key && candidate.dataset.delta === String(delta)
            );
            (next || edit).focus();
          });
          controls.append(button);
          if (delta === -1) controls.append(make("span", "qty-value", formatNumber.format(item.quantity)));
        }
        row.append(description, controls);
        return row;
      });
      byId("cart-items").replaceChildren(...(rows.length ? rows : [make("p", "empty", "أضف أصنافًا من المنيو لتكوين طلبك.")]));
      byId("cart-total").replaceChildren(priceNode(totalFor(lines) / 100));
      send.disabled = sending || !lines.length;
      report("cart-error", message || (missing.length ? "أزلنا الأصناف أو المحاصيل التي لم تعد متاحة. راجع الطلب قبل الإرسال." : ""));
      if (!cartDialog.open) cartDialog.showModal();
    }

    start.addEventListener("click", async () => {
      try { await CFSettings.load(); } catch { return; }
      if (!enabled) return;
      if (details) openCart(); else openMethod();
    });
    function resetLocationCheck() {
      methodRevision += 1;
      methodSubmit.disabled = false;
      report("order-location-status");
      methodFields();
    }
    form.addEventListener("change", event => {
      if (event.target.name === "mode") {
        resetLocationCheck();
        report("order-method-error");
      }
    });
    form.addEventListener("submit", async event => {
      event.preventDefault();
      if (!enabled || methodSubmit.disabled) return;
      const version = ++methodRevision;
      report("order-method-error");
      try {
        const mode = new FormData(form).get("mode");
        const cleanPhone = normalizePhone(phone.value);
        const plateText = plate.value.trim();
        const carText = car.value.trim();
        if (!["table", "car"].includes(mode)) throw Error("اختر طريقة الاستلام.");
        if (!/^05[0-9]{8}$/.test(cleanPhone)) throw Error("أدخل رقم جوال سعودي صحيحًا.");
        if (mode === "car" && (plateText.length < 2 || carText.length < 2)) throw Error("أدخل رقم اللوحة ونوع السيارة.");
        if (mode === "car") {
          methodSubmit.disabled = true;
          report("order-location-status", "جارٍ التحقق من موقعك…");
          const location = await locateCar();
          if (version !== methodRevision || !methodDialog.open || !enabled) return;
          await CFOrders.checkCarLocation(location);
          if (version !== methodRevision || !methodDialog.open || !enabled) return;
          if (cleanPhone !== normalizePhone(phone.value) || plateText !== plate.value.trim() || carText !== car.value.trim()) {
            throw Error("تغيّرت بيانات الاستلام. اضغط متابعة لتأكيدها.");
          }
        }
        details = {mode, phone: cleanPhone, plate: mode === "car" ? plateText : null,
          car_model: mode === "car" ? carText : null};
        methodDialog.close();
        updateDock();
        onStart();
        if (editing) openCart();
        else byId("menu-area").scrollIntoView({block: "start"});
        editing = false;
      } catch (error) {
        if (version === methodRevision) {
          const message = error.code ? "تعذّر التحقق من الموقع. أعد المحاولة." : error.message;
          report("order-method-error", carLocationMessages[error.message] || message);
        }
      } finally {
        if (version === methodRevision) resetLocationCheck();
      }
    });
    edit.addEventListener("click", () => {
      editing = true;
      cartDialog.close();
      openMethod();
    });
    methodDialog.addEventListener("close", () => {
      if (!methodDialog.open) resetLocationCheck();
      if (!editing) return;
      editing = false;
      if (details && !cartDialog.open) openCart();
    });
    document.querySelectorAll("[data-order-close]").forEach(button => {
      button.addEventListener("click", () => byId(button.dataset.orderClose).close());
    });
    cartDialog.addEventListener("cancel", event => {
      if (sending) event.preventDefault();
    });
    cartDialog.addEventListener("click", event => {
      if (sending || event.target !== cartDialog) return;
      const bounds = cartDialog.getBoundingClientRect();
      if (event.clientX < bounds.left || event.clientX > bounds.right) cartDialog.close();
    });

    function setSending(pending) {
      sending = pending;
      send.disabled = pending || !enabled || cart.size === 0;
      send.textContent = pending ? "جارٍ الإرسال…" : "إرسال الطلب";
      edit.disabled = closeCart.disabled = pending;
      byId("cart-items").querySelectorAll("button").forEach(button => { button.disabled = pending; });
    }

    send.addEventListener("click", async () => {
      if (sending || !details || !enabled) return;
      const {lines, missing} = currentLines();
      if (missing.length || JSON.stringify(lines) !== JSON.stringify(reviewLines)) {
        openCart("تغيّر المنيو. راجع الأصناف والإجمالي ثم أرسل الطلب.");
        return;
      }
      if (!lines.length) return;
      setSending(true);
      report("cart-error");
      try {
        await CFSettings.load();
        if (!CFSettings.enabled()) throw Error("CF_ORDER_DISABLED");
        const signature = JSON.stringify([details, lines]);
        if (signature !== requestSignature) {
          requestId = crypto.randomUUID();
          requestSignature = signature;
        }
        const orderDetails = details;
        let location;
        if (orderDetails.mode === "car") {
          send.textContent = "جارٍ التحقق من موقعك…";
          location = await locateCar();
          send.textContent = "جارٍ الإرسال…";
          if (!enabled || details !== orderDetails) throw Error("CF_ORDER_DISABLED");
        }
        const order = await CFOrders.place(orderDetails, lines, totalFor(lines), requestId, location);
        byId("order-receipt-number").textContent = "رقم الطلب " + formatNumber.format(order.number);
        byId("order-receipt-pickup").textContent = pickupText(details);
        byId("order-track").href = CFOrders.trackingUrl(order.token);
        CFOrders.rememberTracking(order.token);
        cart.clear();
        details = null;
        requestId = null;
        requestSignature = "";
        form.reset();
        cartDialog.close();
        updateDock();
        onStart();
        receipt.showModal();
      } catch (error) {
        const message = error.message || "";
        if (message.includes("CF_ORDER_DISABLED")) {
          setEnabled(false); onStart();
          const notice = byId("menu-message");
          notice.hidden = false; notice.textContent = "استقبال الطلبات متوقف حاليًا. يمكنك تصفح المنيو ومتابعة طلبك السابق.";
          CFSettings.load().catch(() => {});
        } else if (/CF_ORDER_(PRICE_CHANGED|UNAVAILABLE)/.test(message)) {
          try { await refreshMenu(); } catch {}
          openCart("تغيّرت الأسعار أو الخيارات المتاحة. راجع الطلب قبل إعادة الإرسال.");
        } else if (message.includes("CF_ORDER_RATE")) {
          report("cart-error", "أرسلت عدة طلبات خلال وقت قصير. حاول بعد دقيقة.");
        } else if (/CF_ORDER_(DETAILS|ITEMS)/.test(message)) {
          report("cart-error", "راجع بيانات الاستلام والأصناف والكميات وحاول مرة أخرى.");
        } else {
          report("cart-error", carLocationMessages[message] || "تعذّر إرسال الطلب. حاول مرة أخرى.");
        }
      } finally {
        setSending(false);
      }
    });

    function setEnabled(value) {
      enabled = value;
      if (!enabled) {
        editing = false;
        for (const dialog of [methodDialog, optionsDialog, cartDialog]) if (dialog.open) dialog.close();
        cart.clear(); details = null; requestId = null; requestSignature = ""; reviewLines = [];
        form.reset();
      }
      updateDock();
    }
    updateDock();
    return {
      updateDock, setEnabled,
      productAction(product, availableGroups) {
        if (!enabled || !details) return null;
        const hasOptions = availableGroups.length > 0;
        const action = make("button", "btn btn-secondary add-to-order", hasOptions ? "اختر الخيارات" : "+ إضافة");
        action.type = "button";
        action.setAttribute("aria-label", hasOptions ? "خيارات " + product.name : "أضف " + product.name + " للطلب");
        action.addEventListener("click", () => {
          if (!enabled) return;
          if (hasOptions) openOptions(product, availableGroups);
          else if (changeQuantity(product.id, [], 1)) announce(product.name);
          else openCart("بلغت الحد الأعلى للكمية.");
        });
        return action;
      }
    };
  }

  window.CFCheckout = {bind};
})();
