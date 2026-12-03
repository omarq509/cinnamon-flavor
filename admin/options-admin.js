"use strict";
(() => {
  const {make, formatNumber, priceNode} = CF;
  const byId = id => document.getElementById(id);

  function bind({getData, reload, selectedProducts, updateProductSelection}) {
    let editing = null;
    let draft = [];
    let originalLinks = new Set();
    let linkedProducts = new Set();
    const form = byId("option-group-form");
    const dialog = byId("option-group-dialog");

    function error(id, message = "") {
      byId(id).textContent = message;
      byId(id).hidden = !message;
    }

    function limits() {
      const single = byId("option-group-mode").value === "single";
      if (single) byId("option-group-max").value = 1;
      byId("option-selection-limits").hidden = single;
      byId("option-group-min").disabled = byId("option-group-max").disabled = single;
      if (byId("option-group-required").checked && Number(byId("option-group-min").value) === 0) {
        byId("option-group-min").value = 1;
      }
      if (single) byId("option-group-min").value = byId("option-group-required").checked ? 1 : 0;
    }

    function renderChoices() {
      byId("option-choices").replaceChildren(...draft.map((choice, index) => {
        const row = make("div", "choice-editor");
        const nameLabel = make("label", "field", "اسم الخيار");
        const name = make("input");
        name.name = "choice_name";
        name.value = choice.name; name.required = true; name.maxLength = 80;
        name.addEventListener("input", () => { choice.name = name.value; });
        nameLabel.append(name);
        const priceLabel = make("label", "field", "إضافة (ريال)");
        const price = make("input");
        price.type = "number"; price.min = 0; price.max = 99999; price.step = "0.01";
        price.value = choice.extra_halalas / 100; price.required = true;
        price.addEventListener("input", () => { choice.extra_halalas = Math.round(price.valueAsNumber * 100); });
        priceLabel.append(price);
        const availability = make("label", "crop-checkbox");
        const check = make("input"); check.type = "checkbox"; check.checked = choice.visible;
        check.addEventListener("change", () => { choice.visible = check.checked; });
        availability.append(check, make("span", "", "متاح"));
        const remove = make("button", "btn btn-danger", "حذف");
        remove.type = "button"; remove.setAttribute("aria-label", "حذف الخيار " + (index + 1));
        remove.addEventListener("click", () => {
          draft.splice(index, 1);
          renderChoices();
          (byId("option-choices").querySelectorAll(".choice-editor input[name=choice_name]")[index]
            || byId("add-choice")).focus();
        });
        row.append(nameLabel, priceLabel, availability, remove);
        return row;
      }));
      byId("add-choice").disabled = draft.length >= 50;
    }

    function newChoice() {
      return {id: crypto.randomUUID(), name: "", extra_halalas: 0, visible: true};
    }

    function matchingProducts() {
      const search = byId("option-product-search").value.trim().toLowerCase();
      const {products, categories} = getData();
      const categoryNames = new Map(categories.map(category => [category.id, category.name]));
      return products.map(product => ({product, category: categoryNames.get(product.category_id) || ""}))
        .filter(({product, category}) => (product.name + " " + category).toLowerCase().includes(search));
    }

    function updateLinkControls(matches) {
      byId("option-linked-count").textContent = "المنتجات المحددة " + formatNumber.format(linkedProducts.size);
      byId("option-select-visible").disabled = matches.every(({product}) => linkedProducts.has(product.id));
    }

    function renderProductLinks() {
      const matches = matchingProducts();
      byId("option-product-list").replaceChildren(...matches.map(({product, category}) => {
        const label = make("label", "option-product-link");
        const check = make("input");
        check.type = "checkbox";
        check.checked = linkedProducts.has(product.id);
        check.addEventListener("change", () => {
          if (check.checked) linkedProducts.add(product.id);
          else linkedProducts.delete(product.id);
          updateLinkControls(matches);
        });
        const text = make("span", "", product.name);
        text.append(make("small", "", category + (product.visible ? "" : " · مخفي")));
        label.append(check, text);
        return label;
      }));
      if (!matches.length) byId("option-product-list").append(make("p", "subtle", "ما فيه منتجات مطابقة."));
      updateLinkControls(matches);
    }

    byId("option-product-search").addEventListener("input", renderProductLinks);
    byId("option-select-visible").addEventListener("click", () => {
      for (const {product} of matchingProducts()) linkedProducts.add(product.id);
      renderProductLinks();
    });

    async function saveGroup(values) {
      const add = [...linkedProducts].filter(id => !originalLinks.has(id));
      const remove = [...originalLinks].filter(id => !linkedProducts.has(id));
      if (!CF.preview) {
        const {error} = await CF.client.rpc("cf_save_option_group", {
          p_id: editing?.id ?? null, p_values: values, p_add: add, p_remove: remove
        });
        if (error) throw error;
        return;
      }
      const menu = await CF.loadMenu(true);
      const groupId = editing?.id || crypto.randomUUID();
      const index = menu.groups.findIndex(group => group.id === groupId);
      if (editing && index < 0) throw Error("المجموعة لم تعد موجودة.");
      const group = {...values, id: groupId};
      if (index < 0) menu.groups.push(group);
      else menu.groups[index] = group;
      for (const id of [...add, ...remove]) {
        const product = menu.products.find(candidate => candidate.id === id);
        if (!product) throw Error("أحد المنتجات لم يعد موجودًا. أعد فتح المجموعة.");
        const links = new Set(product.option_group_ids || []);
        if (linkedProducts.has(id)) links.add(groupId);
        else links.delete(groupId);
        if (links.size > 20) throw Error("بلغ أحد المنتجات حد ٢٠ مجموعة خيارات.");
        product.option_group_ids = [...links];
      }
      localStorage.setItem(CF.previewMenuKey, JSON.stringify(menu));
    }

    function open(group) {
      editing = group;
      form.reset();
      error("option-group-error");
      byId("option-group-title").textContent = group ? "تعديل مجموعة الخيارات" : "إضافة مجموعة خيارات";
      byId("option-group-name").value = group?.name || "";
      byId("option-group-mode").value = group?.mode || "single";
      byId("option-group-required").checked = group?.required ?? false;
      byId("option-group-min").value = group?.min_select ?? 0;
      byId("option-group-max").value = group?.max_select ?? 1;
      byId("option-group-position").value = group?.position ?? getData().groups.length;
      byId("option-group-visible").checked = group?.visible ?? true;
      draft = group ? structuredClone(group.choices) : [newChoice()];
      originalLinks = new Set(getData().products.filter(product => product.option_group_ids?.includes(group?.id))
        .map(product => product.id));
      linkedProducts = new Set(originalLinks);
      byId("option-advanced").open = false;
      renderChoices();
      renderProductLinks();
      limits();
      dialog.showModal();
    }

    byId("add-option-group").onclick = () => open(null);
    byId("option-group-mode").onchange = () => {
      if (byId("option-group-mode").value === "multiple" && Number(byId("option-group-max").value) === 1) {
        byId("option-group-max").value = 20;
      }
      limits();
    };
    byId("option-group-required").onchange = limits;
    byId("add-choice").onclick = () => {
      draft.push(newChoice());
      renderChoices();
      byId("option-choices").querySelector(".choice-editor:last-child input[name=choice_name]").focus();
    };
    form.onsubmit = async event => {
      event.preventDefault();
      const button = form.querySelector("button[type=submit]");
      if (button.disabled) return;
      button.disabled = true; error("option-group-error");
      try {
        const values = CFOptions.validateGroup({
          name: byId("option-group-name").value.trim(), mode: byId("option-group-mode").value,
          required: byId("option-group-required").checked, min_select: Number(byId("option-group-min").value),
          max_select: Number(byId("option-group-max").value), position: Number(byId("option-group-position").value),
          visible: byId("option-group-visible").checked,
          choices: draft.map(choice => ({...choice, name: choice.name.trim()}))
        });
        await saveGroup(values);
        dialog.close(); await reload("تم حفظ مجموعة الخيارات وربطها بالمنتجات.");
      } catch (err) {
        const message = err.message?.includes("CF_OPTIONS_LINK")
          ? "تعذّر ربط المنتجات. تأكد أن المنتجات ما زالت متاحة للتعديل وأن كل منتج مرتبط بـ٢٠ مجموعة أو أقل."
          : err.message || "تعذّر حفظ المجموعة. حاول مجددًا.";
        error("option-group-error", message);
      }
      finally { button.disabled = false; }
    };

    byId("bulk-options").onclick = () => {
      error("bulk-error");
      byId("bulk-options-count").textContent = "عدد المنتجات " + formatNumber.format(selectedProducts.size);
      byId("bulk-group").replaceChildren(...getData().groups.map(group => {
        const option = make("option", "", group.name); option.value = group.id; return option;
      }));
      byId("bulk-options-dialog").showModal();
    };
    byId("bulk-options-form").onsubmit = async event => {
      event.preventDefault();
      const button = event.target.querySelector("button[type=submit]");
      button.disabled = true; error("bulk-error");
      try {
        const groupId = byId("bulk-group").value, operation = byId("bulk-operation").value;
        if (!getData().groups.some(group => group.id === groupId)) throw Error("اختر مجموعة.");
        const ids = [...selectedProducts];
        if (CF.preview) {
          const menu = await CF.loadMenu(true);
          for (const product of menu.products.filter(product => selectedProducts.has(product.id))) {
            const groups = new Set(product.option_group_ids || []);
            if (operation === "add") groups.add(groupId); else groups.delete(groupId);
            product.option_group_ids = [...groups];
          }
          localStorage.setItem(CF.previewMenuKey, JSON.stringify(menu));
        } else {
          const result = await CF.client.rpc("cf_link_options", {p_products: ids, p_group: groupId, p_remove: operation === "remove"});
          if (result.error) throw result.error;
        }
        byId("bulk-options-dialog").close();
        selectedProducts.clear(); updateProductSelection();
        await reload("تم تحديث ربط الخيارات لجميع المنتجات المحددة.");
      } catch (err) { error("bulk-error", err.message); }
      finally { button.disabled = false; }
    };

    return {
      render() {
        byId("option-group-list").replaceChildren(...getData().groups.map(group => {
          const row = make("article", "admin-row");
          const main = make("div", "row-main");
          main.append(make("h3", "", group.name), make("small", "",
            (group.mode === "single" ? "اختيار واحد" : "اختيار متعدد") + " · " +
            (group.required ? "إجباري" : "اختياري") + " · " + (group.visible ? "متاح" : "مخفي")));
          const linked = getData().products.filter(product => product.option_group_ids?.includes(group.id)).length;
          main.append(make("small", "", linked ? "مرتبطة بـ " + formatNumber.format(linked) + " منتجات" : "بدون منتجات مرتبطة"));
          for (const choice of group.choices) {
            const line = make("div", "option-preview");
            line.append(make("span", "", choice.name + (choice.visible ? "" : " (مخفي)")), priceNode(choice.extra_halalas / 100));
            main.append(line);
          }
          const actions = make("div", "row-buttons");
          const edit = make("button", "btn btn-secondary", "تعديل وربط"); edit.type = "button";
          edit.onclick = () => open(group);
          actions.append(edit); row.append(main, actions); return row;
        }));
        if (!getData().groups.length) byId("option-group-list").append(make("p", "empty", "أنشئ أول مجموعة خيارات."));
      }
    };
  }
  window.CFOptionAdmin = {bind};
})();
