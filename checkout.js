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
        description.append(priceNode(CFOptions.lineTotal(item) / 100));
        if (item.offer_units>0 && item.offer_units<item.quantity) description.append(make("small","field-hint",
          formatNumber.format(item.offer_units)+" بسعر العرض، و"+formatNumber.format(item.quantity-item.offer_units)+" بالسعر العادي"));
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
            (next || closeCart).focus();
          });
          controls.append(button);
          if (delta === -1) controls.append(make("span", "qty-value", formatNumber.format(item.quantity)));
        }
        row.append(description, controls);
        return row;
      });
      byId("cart-items").replaceChildren(...(rows.length ? rows : [make("p", "empty", "أضف أصنافًا من المنيو لتكوين طلبك.")]));
      report("cart-error", message || (missing.length ? "أزلنا الأصناف أو المحاصيل التي لم تعد متاحة. راجع الطلب قبل الإرسال." : ""));
      if (!cartDialog.open) cartDialog.showModal();
    }

    function couponMessage(message, failed = false) {
      byId("cart-coupon-status").className = failed ? "error" : "field-hint";
      report("cart-coupon-status", message);
    }

    function removeCoupon(message = "") {
      couponVersion++;
      couponPending = false;
      coupon = null;
      couponRemove.hidden = true;
      couponMessage(message, Boolean(message));
      if (details) updateRedemptionSelection(reviewLines);
    }

    couponVisibility.subscribe(isVisible => {
      couponForm.hidden = !isVisible;
      if (!isVisible && (coupon || couponPending)) {
        couponInput.value = "";
        removeCoupon();
        if (cartDialog.open) report("cart-error","أُخفيت خانة الكوبون. راجع مبلغ الطلب قبل الإرسال.");
      }
    });

    async function applyCoupon(code) {
      if (!couponVisibility.enabled()) return;
      const lines = reviewLines;
      const version = ++couponVersion;
      coupon = null;
      couponPending = true;
      couponRemove.hidden = true;
      couponMessage("جارٍ التحقق من الكوبون…");
      updateRedemptionSelection(lines);
      try {
        if (!/^[A-Z0-9_-]{3,24}$/.test(code)) throw Error("CF_COUPON_INVALID");
        if (!lines.length) throw Error("CF_COUPON_ITEMS");
        const discount = await CFPremium.quoteCoupon(code, lines);
        if (version !== couponVersion) return;
        if (lines !== reviewLines) { applyCoupon(code); return; }
        if (!discount) throw Error("CF_COUPON_ITEMS");
        coupon = {code, discount, lines:JSON.stringify(lines)};
        couponInput.value = code;
        couponRemove.hidden = false;
        couponMessage("خصم الكوبون " + CF.formatPrice.format(discount / 100) + " ريال.");
      } catch (error) {
        if (version !== couponVersion) return;
        if (lines !== reviewLines) { applyCoupon(code); return; }
        couponMessage(error.message?.includes("CF_COUPON_ITEMS") ? "الكوبون لا ينطبق على الأصناف في الطلب."
          : error.message?.includes("CF_COUPON_INVALID") ? "الكوبون غير صالح أو انتهت مدته." : "تعذّر التحقق من الكوبون. حاول مرة أخرى.", true);
      } finally {
        if (version === couponVersion) {
          couponPending = false;
          updateRedemptionSelection(reviewLines);
        }
      }
    }

    couponForm.onsubmit = event => {
      event.preventDefault();
      if (!sending) applyCoupon(couponInput.value.trim().toUpperCase());
    };
    couponInput.addEventListener("input", () => { if (coupon || couponPending) removeCoupon(); });
    couponRemove.onclick = () => { couponInput.value = ""; removeCoupon(); };

    function clearPoints() {
      pointsBalance = null;
      usePoints.checked = false;
      pointsAmount.value = "";
      redemptionInvalid = false;
      redemption = null;
    }

    function updateRedemptionSelection(lines) {
      const total = totalFor(lines) - (coupon?.discount || 0);
      const enabled = total > 0 && CFLoyalty.settings().enabled && Boolean(details?.phone);
      const verify = enabled && CFLoyalty.shopperEnabled();
      const wallet = CFLoyalty.wallet();
      const availablePoints = verify ? (wallet?.phone === details.phone ? wallet.balance : null) : pointsBalance;
      const needsVerification = verify && !Number.isFinite(availablePoints);
      const max = Math.min(total, Math.floor(Math.max(availablePoints ?? 0, 0) * reviewedRate / 100));
      const eligible = enabled && max > 0;
      if (!enabled) usePoints.checked = false;
      pointsAmount.max = String(max / 100);
      const selected = eligible && usePoints.checked;
      const desired = Math.round(pointsAmount.valueAsNumber * 100);
      const valid = selected && pointsAmount.validity.valid && desired > 0 && desired <= max;
      redemptionInvalid = enabled && usePoints.checked && !valid;
      redemption = valid ? {discount: desired, rate: reviewedRate} : null;
      byId("cart-loyalty").hidden = !eligible && !usePoints.checked;
      byId("cart-loyalty-toggle-label").hidden = !eligible && !usePoints.checked;
      byId("cart-loyalty-amount-label").hidden = !selected;
      const hasBalance = enabled && Number.isFinite(availablePoints);
      const balanceText = hasBalance ? "رصيدك " + formatNumber.format(availablePoints) + " نقطة" : "";
      const summary = !enabled ? ""
        : eligible ? balanceText + " · خصم متاح حتى " + CF.formatPrice.format(max / 100) + " ريال."
        : hasBalance ? balanceText + "."
        : needsVerification ? "تحقق من رقم الجوال لعرض رصيدك واستخدام نقاطك."
        : !details.customer_name ? "أضف اسمك المستخدم في طلب سابق لعرض خصم النقاط."
        : "لم يظهر رصيد لهذا الاسم والجوال.";
      const summaryNode = byId("cart-loyalty-summary");
      if (summaryNode.textContent !== summary) summaryNode.textContent = summary;
      summaryNode.hidden = !summary;
      byId("cart-loyalty-verify").hidden = !needsVerification;
      byId("cart-pickup-panel").hidden = !summary && details?.mode !== "car";
      byId("cart-pickup-panel").classList.toggle("has-loyalty-balance", hasBalance);
      report("cart-loyalty-quote", redemptionInvalid ? "عدّل قيمة الخصم أو ألغِ طلب الخصم." : valid
        ? "الخصم " + CF.formatPrice.format(desired / 100) + " ريال مقابل " + formatNumber.format(CFLoyalty.cost(desired, reviewedRate)) + " نقطة، بعد موافقة الموظف عند التسليم." : "");
      byId("cart-total-label").textContent = valid ? "المبلغ بعد الموافقة على الخصم" : "المبلغ المطلوب";
      byId("cart-total").replaceChildren(priceNode((total - (valid ? desired : 0)) / 100));
      send.disabled = sending || couponPending || !lines.length || redemptionInvalid;
    }
    byId("cart-loyalty-verify").onclick = () => CFLoyalty.openAccount(details?.phone);
    usePoints.addEventListener("change", () => {
      if (usePoints.checked) pointsAmount.value = pointsAmount.max;
      updateRedemptionSelection(reviewLines);
    });
    pointsAmount.addEventListener("input", () => updateRedemptionSelection(reviewLines));
    CFLoyalty.subscribe(() => {
      if (sending || !cartDialog.open || !details) return;
      const changed = usePoints.checked && reviewedRate !== CFLoyalty.settings().rate;
      openCart(changed ? "تغيّرت قيمة النقاط. راجع الخصم والمبلغ قبل الإرسال." : "");
    });

    start.addEventListener("click", async () => {
      try { await CFSettings.load(); } catch { return; }
      if (!enabled) return;
      if (details) openCart(); else openMethod();
    });
    form.addEventListener("change", methodFields);
    phone.addEventListener("input", () => {
      resetEligibility();
      report("order-method-error");
    });
    form.addEventListener("submit", async event => {
      event.preventDefault();
      if (!enabled || methodSubmit.disabled) return;
      report("order-method-error");
      if (!customerName.value.trim()) {
        report("order-method-error", "أدخل اسمك للمتابعة.");
        customerName.focus();
        return;
      }
      const cleanPhone = normalizePhone(phone.value);
      if (!/^05[0-9]{8}$/.test(cleanPhone)) {
        report("order-method-error", "أدخل رقم جوال سعودي صحيحًا.");
        return;
      }
      if (cleanPhone === eligiblePhone) {
        const mode = new FormData(form).get("mode");
        if (mode === "table") acceptPickup(mode, cleanPhone);
        else if (mode === "car") {
          const plateText = plate.value.trim(), carText = car.value.trim();
          if (plateText.length < 2 || carText.length < 2) {
            report("order-method-error", "أدخل رقم اللوحة ونوع السيارة.");
            return;
          }
          acceptPickup(mode, cleanPhone, plateText, carText);
        }
        return;
      }

      const version = ++lookupVersion;
      methodSubmit.disabled = true;
      methodSubmit.textContent = "جارٍ التحقق…";
      try {
        const tableNumber = await CFMenuGrowth.confirmedTable();
        if (version !== lookupVersion || !methodDialog.open || !enabled) return;
        if (tableNumber) {
          acceptPickup("table", cleanPhone, null, null, tableNumber);
          return;
        }
        const carAvailable = await CFOrders.canOrderFromCar(cleanPhone);
        if (version !== lookupVersion || !methodDialog.open || !enabled) return;
        if (!customerName.value.trim()) { report("order-method-error", "أدخل اسمك للمتابعة."); return; }
        if (!carAvailable) {
          acceptPickup("table", cleanPhone);
          return;
        }
        eligiblePhone = cleanPhone;
        choices.hidden = choices.disabled = false;
        methodTitle.textContent = "كيف تستلم طلبك؟";
        choices.querySelector("input").focus();
      } catch {
        if (version === lookupVersion) report("order-method-error", "تعذّر التحقق من طريقة الاستلام. حاول مرة أخرى.");
      } finally {
        if (version === lookupVersion) {
          methodSubmit.disabled = false;
          methodSubmit.textContent = "متابعة";
        }
      }
    });
    methodDialog.addEventListener("close", () => {
      if (!methodDialog.open) resetEligibility();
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
      send.disabled = pending || couponPending || !enabled || cart.size === 0 || redemptionInvalid;
      send.textContent = pending ? "جارٍ الإرسال…" : "إرسال الطلب";
      closeCart.disabled = pending;
      for (const control of byId("cart-items").querySelectorAll("button")) control.disabled = pending;
      usePoints.disabled = pointsAmount.disabled = pending;
      for (const control of couponForm.elements) control.disabled = pending;
    }

    function setVerificationBusy(pending) {
      verificationPending = pending;
      verificationConfirm.disabled = pending || !codeRequested;
      verificationCode.disabled = pending || !codeRequested;
      verificationResend.disabled = pending;
      verificationClose.disabled = pending;
    }

    async function requestCode(resend = false) {
      if (verificationPending || !details) return;
      const phone = details.phone;
      setVerificationBusy(true);
      report("order-verification-error");
      report("order-verification-status", "جارٍ طلب رمز التحقق…");
      try {
        const outcome = await CFLoyalty.requestPhoneCode(phone, {resend});
        if (!verification.open || details?.phone !== phone) return;
        if (outcome === "verified") {
          verification.close();
          report("cart-error", "رقم جوالك مؤكّد. اضغط إرسال الطلب للمتابعة.");
          return;
        }
        codeRequested = true;
        verificationCode.value = "";
        verificationResend.textContent = "إعادة إرسال الرمز";
        report("order-verification-status", CF.preview ? "الرمز في المعاينة 123456."
          : outcome === "pending" ? "استخدم آخر رمز أُرسل إلى جوالك." : "أرسلنا الرمز إلى جوالك.");
      } catch (error) {
        if (!verification.open) return;
        report("order-verification-status");
        const limited = error.status === 429 || /rate_limit/.test(error.code || "");
        report("order-verification-error", limited
          ? "انتظر دقيقة قبل طلب رمز آخر."
          : "تعذّر إرسال الرمز. حاول مجددًا. طلبك لم يُرسل بعد.");
      } finally {
        setVerificationBusy(false);
        if (verification.open && codeRequested) verificationCode.focus();
      }
    }

    function openVerification() {
      if (!details || verification.open) return;
      codeRequested = false;
      verificationCode.value = "";
      verificationResend.textContent = "إرسال الرمز";
      byId("order-verification-phone").textContent = details.phone;
      verification.showModal();
      requestCode();
    }

    verificationResend.onclick = () => requestCode(codeRequested);
    verificationClose.onclick = () => verification.close();
    verification.addEventListener("cancel", event => {
      if (verificationPending) event.preventDefault();
    });
    verificationForm.addEventListener("submit", async event => {
      event.preventDefault();
      if (verificationPending || !codeRequested || !details) return;
      const token = normalizePhone(verificationCode.value);
      if (!/^[0-9]{6}$/.test(token)) {
        report("order-verification-error", "أدخل رمز التحقق المكوّن من ستة أرقام.");
        return;
      }
      const phone = details.phone;
      setVerificationBusy(true);
      report("order-verification-error");
      try {
        await CFLoyalty.verifyPhoneCode(phone, token);
      } catch {
        report("order-verification-error", "الرمز غير صحيح أو انتهت صلاحيته. حاول مجددًا أو اطلب رمزًا جديدًا.");
        return;
      } finally {
        setVerificationBusy(false);
      }
      if (!verification.open || details?.phone !== phone) return;
      verification.close();
      await submitOrder();
    });

    async function submitOrder() {
      if (sending || couponPending || !details || !enabled || redemptionInvalid) return;
      const {lines, missing} = currentLines();
      if (missing.length || JSON.stringify(lines) !== JSON.stringify(reviewLines)) {
        openCart("تغيّر المنيو. راجع الأصناف والإجمالي ثم أرسل الطلب.");
        return;
      }
      if (!lines.length) return;
      setSending(true);
      report("cart-error");
      try {
        await CFSettings.load().catch(() => {});
        if (!CFSettings.enabled()) throw Error("CF_ORDER_DISABLED");
        const verify = await CFSettings.checkoutVerification.load();
        if (verify && await CFLoyalty.verifiedPhone() !== details.phone) {
          openVerification();
          return;
        }
        if (coupon) {
          const applied = coupon;
          await couponVisibility.load();
          if (coupon !== applied) return;
        }
        const selection = redemption;
        const appliedCoupon = coupon;
        const signature = JSON.stringify([details, lines, selection, appliedCoupon, CFMenuGrowth.source()]);
        if (signature !== requestSignature) {
          requestId = crypto.randomUUID();
          requestSignature = signature;
        }
        const order = await CFOrders.place(details, lines, totalFor(lines), requestId, selection, appliedCoupon, verify);
        const receiptNumber = byId("order-receipt-number");
        receiptNumber.dataset.number = order.number;
        receiptNumber.textContent = "رقم الطلب " + formatNumber.format(order.number);
        byId("order-receipt-pickup").textContent = pickupText(details);
        report("order-receipt-loyalty", selection
          ? "خصم النقاط بانتظار موافقة الموظف. المبلغ بعد الموافقة " + CF.formatPrice.format((totalFor(lines) - (appliedCoupon?.discount || 0) - selection.discount) / 100) + " ريال."
          : "");
        byId("order-track").href = CFOrders.trackingUrl(order.token);
        try { CFQuickLoyalty.recordOrder(order.number, details.phone, lines); } catch {}
        cart.clear();
        clearPoints();
        CFLoyalty.refreshWallet().catch(() => {});
        details = null;
        couponForm.reset();
        removeCoupon();
        requestId = null;
        requestSignature = "";
        form.reset();
        cartDialog.close();
        updateDock();
        receipt.showModal();
        onStart();
        if (lines.some(item => item.offer_units>0)) refreshMenu().catch(() => {});
      } catch (error) {
        const message = error.message || "";
        if (message.includes("CF_ORDER_DISABLED")) {
          setEnabled(false); onStart();
          const notice = byId("menu-message");
          notice.hidden = false; notice.textContent = "استقبال الطلبات متوقف حاليًا. يمكنك تصفح المنيو ومتابعة طلبك السابق.";
          CFSettings.load().catch(() => {});
        } else if (message.includes("CF_ORDER_TABLES_DISABLED")) {
          report("cart-error", "الطلب من رمز الطاولة متوقف حاليًا. اطلب من رابط الفرع أو من الكاونتر.");
        } else if (message.includes("CF_ORDER_SOURCE_INVALID")) {
          report("cart-error", "رابط الفرع أو الطاولة متوقف. استخدم الرمز المتاح في المقهى.");
        } else if (message.includes("CF_ORDER_PHONE_VERIFICATION")) {
          openVerification();
        } else if (/CF_ORDER_(PRICE_CHANGED|UNAVAILABLE|SOLD_OUT)/.test(message)) {
          try { await refreshMenu(); } catch {}
          openCart("تغيّرت الأسعار أو الخيارات المتاحة. راجع الطلب قبل إعادة الإرسال.");
        } else if (message.includes("CF_COUPON_")) {
          removeCoupon("تغيّر الكوبون أو انتهى. طبّقه من جديد أو أكمل بدون كوبون.");
        } else if (message.includes("CF_LOYALTY_RATE_CHANGED") || message.includes("CF_LOYALTY_DISABLED")) {
          try { await CFLoyalty.load(); } catch {}
          openCart("تغيّرت إعدادات النقاط. راجع شرط الاستبدال قبل إعادة الإرسال.");
        } else if (message.includes("CF_LOYALTY_INSUFFICIENT")) {
          try { await CFLoyalty.refreshWallet(); } catch {}
          openCart("رصيد النقاط غير كافٍ. راجع قيمة الخصم المطلوبة.");
        } else if (message.includes("CF_LOYALTY_SIGN_IN")) {
          report("cart-error", "أعد تسجيل الدخول برقم جوال الطلب قبل الاستبدال.");
        } else if (message.includes("CF_CAR_NOT_ELIGIBLE")) {
          details = null;
          resumeReview = true;
          clearPoints();
          cartDialog.close();
          updateDock();
          openMethod();
          report("order-method-error", "الطلب من السيارة غير متاح حاليًا. تابع لاختيار الاستلام داخل المقهى.");
        } else if (message.includes("CF_ORDER_RATE")) {
          report("cart-error", "أرسلت عدة طلبات خلال وقت قصير. حاول بعد دقيقة.");
        } else if (message.includes("CF_DAILY_PRODUCT_LIMIT")) {
          report("cart-error", "وصلت للحد اليومي لأحد الأصناف بهذا الرقم. عدّل الكمية أو جرّب غدًا.");
        } else if (/CF_ORDER_(DETAILS|ITEMS)/.test(message)) {
          report("cart-error", "راجع بيانات الاستلام والأصناف والكميات وحاول مرة أخرى.");
        } else {
          report("cart-error", "تعذّر إرسال الطلب. حاول مرة أخرى.");
        }
      } finally {
        setSending(false);
      }
    }
    send.addEventListener("click", submitOrder);

    function setEnabled(value) {
      enabled = value;
      if (!enabled) {
        for (const dialog of [methodDialog, optionsDialog, cartDialog, verification]) if (dialog.open) dialog.close();
        cart.clear();
        clearPoints();
        CFLoyalty.refreshWallet().catch(() => {}); details = null; requestId = null; requestSignature = ""; reviewLines = [];
        form.reset();
        resetEligibility();
      }
      updateDock();
    }
    updateDock();
    CFSettings.englishNumbers.subscribe(() => {
      if (cartDialog.open && !sending) openCart();
      const receiptNumber = byId("order-receipt-number");
      if (receiptNumber.dataset.number) receiptNumber.textContent = "رقم الطلب " + formatNumber.format(Number(receiptNumber.dataset.number));
    });
    return {
      updateDock, setEnabled,
      productAction(product, availableGroups) {
        if (!enabled || !details || CF.isSoldOut(product)) return null;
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
