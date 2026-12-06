"use strict";
(() => {
  const {make, formatNumber, priceNode} = CF;
  const service = CFMenuGrowth;
  const $ = id => document.getElementById(id);
  const dialog = $("campaign-dialog");
  const form = $("campaign-form");
  const scope = $("campaign-scope");
  const category = $("campaign-category");
  const productFilter = $("campaign-product-search");
  const open = $("campaign-open");
  const save = $("campaign-publish");
  const selected = new Set();
  let owner = false;
  let request = 0;
  let catalog = {categories: [], products: []};

  function message(id, text = "") {
    $(id).textContent = text;
    $(id).hidden = !text;
  }
  function targets() {
    if (scope.value === "all") return catalog.products;
    if (scope.value === "category") return catalog.products.filter(product => product.category_id === category.value);
    return catalog.products.filter(product => selected.has(product.id));
  }
  function renderPreview() {
    const rate = $("campaign-discount");
    const products = targets();
    const preview = $("campaign-preview");
    if (!products.length || !rate.validity.valid) {
      preview.replaceChildren();
      return;
    }
    const bps = Math.round(rate.valueAsNumber * 100);
    const visible = products.slice(0, 8);
    const rows = visible.map(product => {
      const line = make("li");
      const before = make("del");
      before.append(priceNode(product.price));
      line.append(make("span", "", product.name), before, priceNode(CF.campaignPrice(product.price, bps)));
      return line;
    });
    const list = make("ul");
    list.append(...rows);
    const heading = make("h3", "", "معاينة أسعار " + formatNumber.format(products.length) + " صنف");
    preview.replaceChildren(heading, list);
    if (products.length > visible.length) preview.append(make("p", "field-hint",
      "ويشمل العرض " + formatNumber.format(products.length - visible.length) + " أصناف أخرى."));
  }
  function renderProducts() {
    const term = productFilter.value.trim().toLocaleLowerCase("ar");
    const names = new Map(catalog.categories.map(row => [row.id, row.name]));
    const labelFor = product => [product.name, names.get(product.category_id)].filter(Boolean).join(" · ");
    const choices = catalog.products.filter(product => labelFor(product).toLocaleLowerCase("ar").includes(term)).map(product => {
      const label = make("label", "crop-checkbox");
      const input = make("input");
      input.type = "checkbox";
      input.value = product.id;
      input.checked = selected.has(product.id);
      input.onchange = () => {
        if (input.checked) selected.add(product.id);
        else selected.delete(product.id);
        renderPreview();
      };
      label.append(input, make("span", "", labelFor(product)));
      return label;
    });
    $("campaign-products").replaceChildren(...choices);
  }
  function renderScope() {
    const byCategory = scope.value === "category";
    $("campaign-products-fields").hidden = scope.value !== "products";
    $("campaign-products-fields").disabled = scope.value !== "products";
    $("campaign-category-field").hidden = category.disabled = !byCategory;
    category.required = byCategory;
    renderPreview();
  }
  function describe(campaign, day) {
    if (!campaign.enabled) return "موقوف";
    if (campaign.starts_on > day) return "مجدول";
    if (campaign.ends_on < day) return "منتهٍ";
    return "نشط";
  }
  async function refresh() {
    if (!owner) return;
    const version = ++request;
    message("campaign-status", "جارٍ تحميل العروض…");
    try {
      const rows = await service.campaigns();
      if (!owner || version !== request) return;
      const day = service.siteDay(Date.now());
      const cards = rows.map(campaign => {
        const card = make("article", "admin-row campaign-card");
        const main = make("div", "row-main");
        const status = describe(campaign, day);
        const target = campaign.scope === "all" ? "كل المنيو" : campaign.scope === "category" ? "قسم كامل"
          : formatNumber.format(campaign.product_ids.length) + " أصناف";
        main.append(make("h3", "", campaign.name), make("span", "badge", status),
          make("small", "", target + " · خصم " + CF.formatPrice.format(campaign.discount_bps / 100) + "٪"));
        const range = make("small", "", campaign.starts_on + " – " + campaign.ends_on);
        range.dir = "ltr";
        main.append(range);
        const actions = make("div", "row-buttons");
        card.append(main, actions);
        if (campaign.ends_on >= day) {
          const toggle = make("button", "btn btn-secondary", campaign.enabled ? "إيقاف العرض" : "تشغيل العرض");
          toggle.type = "button";
          toggle.onclick = async () => {
            if (!owner) return;
            toggle.disabled = true;
            try { await service.setCampaign(campaign.id, !campaign.enabled); await refresh(); }
            catch { message("campaign-status", "تعذّر تعديل حالة العرض."); }
            finally { toggle.disabled = false; }
          };
          actions.append(toggle);
        }
        const remove = make("button","btn btn-danger","حذف العرض");
        remove.type = "button";
        remove.onclick = async () => {
          if (!owner || !confirm("حذف عرض «" + campaign.name + "»؟")) return;
          for (const control of actions.children) control.disabled = true;
          try { await service.deleteCampaign(campaign.id); await refresh(); }
          catch { message("campaign-status","تعذّر حذف العرض. حاول مجددًا."); }
          finally { for (const control of actions.children) control.disabled = false; }
        };
        actions.append(remove);
        return card;
      });
      $("campaign-list").replaceChildren(...cards);
      message("campaign-status", cards.length ? "" : "ما فيه عروض منشأة من هنا.");
    } catch {
      if (owner && version === request) message("campaign-status", "تعذّر تحميل العروض. افتح المربع للمحاولة.");
    }
  }

  open.onclick = async () => {
    if (!owner) return;
    open.disabled = true;
    try {
      catalog = await CF.loadMenu(true);
      if (!owner) return;
      form.reset();
      selected.clear();
      category.replaceChildren(make("option", "", "اختر القسم"), ...catalog.categories.map(row => {
        const option = make("option", "", row.name);
        option.value = row.id;
        return option;
      }));
      category.options[0].value = "";
      const day = service.siteDay(Date.now());
      $("campaign-start").value = $("campaign-end").value = day;
      message("campaign-error");
      renderProducts();
      renderScope();
      dialog.showModal();
    } catch { if (owner) message("campaign-status", "تعذّر تحميل الأصناف لإنشاء العرض."); }
    finally { open.disabled = false; }
  };
  scope.onchange = renderScope;
  form.addEventListener("input", event => {
    if (event.target === productFilter) renderProducts();
    else if (event.target === category || event.target === $("campaign-discount")) renderPreview();
  });
  form.onsubmit = async event => {
    event.preventDefault();
    if (!owner || save.disabled) return;
    const name = $("campaign-name").value.trim();
    const start = $("campaign-start").value, end = $("campaign-end").value;
    if (!name || !targets().length || end < start || end < service.siteDay(Date.now())) {
      message("campaign-error", "راجع اسم العرض والأصناف والفترة. اختر نهاية في اليوم أو بعده.");
      return;
    }
    save.disabled = true;
    message("campaign-error");
    try {
      await service.createCampaign({
        name, scope:scope.value, product_ids:scope.value === "products" ? [...selected] : [],
        category_id:scope.value === "category" ? category.value : null,
        discount_bps:Math.round($("campaign-discount").valueAsNumber * 100), starts_on:start, ends_on:end
      });
      if (!owner) return;
      dialog.close();
      await refresh();
    } catch { if (owner) message("campaign-error", "تعذّر إنشاء العرض. راجع الخيارات وحاول مجددًا."); }
    finally { save.disabled = false; }
  };
  window.CFAdminCampaigns = {
    refresh,
    setOwner(value) {
      owner = value;
      request++;
      $("campaign-list").replaceChildren();
      if (!owner && dialog.open) dialog.close();
    }
  };
})();
