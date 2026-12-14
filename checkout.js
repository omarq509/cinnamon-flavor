"use strict";
(() => {
  const {make, formatNumber, priceNode, normalizePhone} = CF;
  const byId = id => document.getElementById(id);
  function pickupText(details) {
    if (details.mode === "table") return details.table_number ? "الطاولة " + formatNumber.format(details.table_number) : "محلي · داخل المقهى";
    return "من السيارة · " + details.car_model + " · " + details.plate;
  }

  function totalFor(lines) {
    return lines.reduce((sum, item) => sum + CFOptions.lineTotal(item), 0);
  }

  function bind({products, groups, onStart, refreshMenu}) {
    const dock = byId("order-dock");
    const start = byId("order-start");
    const methodDialog = byId("order-method");
    const optionsDialog = byId("options-dialog");
    const cartDialog = byId("order-cart");
    const receipt = byId("order-receipt");
    const verification = byId("order-verification");
    const verificationForm = byId("order-verification-form");
    const verificationCode = byId("order-verification-code");
    const verificationConfirm = byId("order-verification-confirm");
    const verificationResend = byId("order-verification-resend");
    const verificationClose = byId("order-verification-close");
    const form = byId("order-method-form");
    const phone = byId("order-phone");
    const customerName = byId("order-name");
    const methodSubmit = byId("order-method-submit");
    const choices = byId("order-mode-options");
    const methodTitle = byId("order-method-title");
    const plate = byId("order-plate");
    const car = byId("order-car");
    const send = byId("send-order");
    const closeCart = cartDialog.querySelector("[data-order-close]");
    const summary = byId("order-dock-summary");
    const cart = new Map();
    const usePoints = byId("cart-loyalty-toggle");
    const pointsAmount = byId("cart-loyalty-amount");
    const couponForm = byId("cart-coupon-form");
    const couponInput = couponForm.elements.code;
    const couponRemove = byId("cart-coupon-remove");
    const couponVisibility = CFSettings.couponInput;
    let coupon = null, couponVersion = 0, couponPending = false;
    CFQuickLoyalty.bind();
    CFLoyalty.bindShopper();
    let pointsBalance = null;
    let reviewedRate = 0;
    let redemptionInvalid = false;
    let redemption = null;
    let enabled = window.CFSettings ? CFSettings.enabled() : true;
    let details = null;
    let resumeReview = false;
    let optionsProductId = null;
    let reviewLines = [];
    let eligiblePhone = null;
    let lookupVersion = 0;
    let sending = false;
    let requestId = null;
    let requestSignature = "";
    let verificationPending = false;
    let codeRequested = false;

    function report(id, message = "") {
      const target = byId(id);
      target.textContent = message;
      target.hidden = !message;
    }

    function methodFields() {
      const mode = new FormData(form).get("mode");
      const showCar = eligiblePhone !== null && mode === "car";
      byId("car-details").hidden = !showCar;
      plate.required = car.required = showCar;
      plate.disabled = car.disabled = !plate.required;
    }

    function resetEligibility() {
      lookupVersion += 1;
      eligiblePhone = null;
      choices.hidden = choices.disabled = true;
      for (const option of choices.querySelectorAll("input")) option.checked = false;
      methodTitle.textContent = "بيانات الطلب";
      methodSubmit.textContent = "متابعة";
      methodSubmit.disabled = false;
      methodFields();
    }

    function acceptPickup(mode, cleanPhone, plateText = null, carText = null, tableNumber = null) {
      details = {mode, phone: cleanPhone, plate: plateText, car_model: carText,
        customer_name: customerName.value.trim(), table_number: tableNumber};
      clearPoints();
      const pickup = details;
      CFLoyalty.load().then(() => CFQuickLoyalty.lookupForOrder(cleanPhone, pickup.customer_name)).then(balance => {
        if (details !== pickup) return;
        pointsBalance = balance;
        if (cartDialog.open && !sending) updateRedemptionSelection(reviewLines);
      }).catch(() => {});
      methodDialog.close();
      updateDock();
      onStart();
      if (resumeReview) { resumeReview = false; openCart(); return; }
      byId("menu-area").scrollIntoView({block: "start"});
    }

    function currentLines() {
      const available = new Map(products().map(product => [product.id, product]));
      const lines = [];
      const missing = [];
      const allocated = new Map();
      for (const [key, {productId, selectionIds, quantity}] of cart) {
        const product = available.get(productId);
        try {
          if (!product || CF.isSoldOut(product)) throw Error("Unavailable product");
          const used=allocated.get(productId)||0;
          const priced = CFOptions.quoteLine(product, selectionIds, groups(),quantity,used);
          allocated.set(productId,used+priced.offer_units);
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
    }

    function changeQuantity(productId, selectionIds, delta) {
      const key = productId + "|" + CFOptions.selectionKey(selectionIds);
      const previous = cart.get(key);
      const quantity = (previous?.quantity || 0) + delta;
      const units = [...cart.values()].reduce((sum, row) => sum + row.quantity, 0);
      if (quantity > 20 || (delta > 0 && units >= 50) || (!previous && cart.size >= 30)) return false;
      if (quantity > 0) cart.set(key, {productId, selectionIds: [...selectionIds].sort(), quantity});
      else cart.delete(key);
      if (delta > 0) CFMenuManagement.activity(productId, "cart");
      updateDock();
      return true;
    }

    function openMethod() {
      if (!enabled) return;
      report("order-method-error");
      resetEligibility();
      const wallet = CFLoyalty.wallet();
      const remembered = CFQuickLoyalty.remembered();
      if (!phone.value) phone.value = wallet?.phone || remembered?.phone || "";
      if (!customerName.value && phone.value === remembered?.phone) customerName.value = remembered.name;
      methodDialog.showModal();
    }

    function openOptions(product, availableGroups) {
      if (!enabled) return;
      CFMenuManagement.activity(product.id, "view");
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
        if (!product || CF.isSoldOut(product)) throw Error("هذا المنتج لم يعد متاحًا.");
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
      couponVisibility.load().catch(() => {});
      if (coupon && coupon.lines !== JSON.stringify(lines)) applyCoupon(coupon.code);
      reviewedRate = CFLoyalty.settings().rate;
      updateRedemptionSelection(lines);
      report("cart-pickup", details.mode === "car" || details.table_number ? pickupText(details) : "");
      const rows = lines.map(item => {
        const row = make("div", "cart-line");
        const description = make("div", "cart-line-name");
        description.append(make("strong", "", item.name));
        if (CFOptions.selectionText(item)) description.append(make("small", "order-crop-name", CFOptions.selectionText(item)));
        description.append(priceNode(CF