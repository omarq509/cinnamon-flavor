"use strict";
(() => {
  function groupsFor(product, groups) {
    return (product.option_group_ids || []).map(id => groups.find(group => group.id === id))
      .filter(group => group && group.visible).sort((a, b) => a.position - b.position);
  }

  function selectionKey(ids) {
    return [...ids].sort().join(",");
  }

  function priceLine(product, selectedIds, groups) {
    const linked = groupsFor(product, groups);
    const selected = [...selectedIds];
    if (selected.length > 50) throw Error("الحد الأعلى ٥٠ خيارًا للصنف في الطلب.");
    if (new Set(selected).size !== selected.length) throw Error("تكرر أحد الخيارات.");
    const choices = [];
    for (const group of linked) {
      const available = group.choices.filter(choice => choice.visible);
      const picked = available.filter(choice => selected.includes(choice.id));
      const min = group.required ? Math.max(1, group.min_select) : 0;
      if (picked.length < min || picked.length > group.max_select) {
        throw Error("اختر من " + min + " إلى " + group.max_select + " في «" + group.name + "».");
      }
      if (!group.required && picked.length && picked.length < group.min_select) {
        throw Error("الحد الأدنى في «" + group.name + "» هو " + group.min_select + ".");
      }
      choices.push(...picked.map(choice => ({
        id: choice.id, group_id: group.id, group_name: group.name,
        name: choice.name, extra_halalas: choice.extra_halalas
      })));
    }
    if (choices.length !== selected.length) throw Error("أحد الخيارات لم يعد متاحًا.");
    choices.sort((a, b) => a.id.localeCompare(b.id));
    const base = Math.round(CF.effectivePrice(product) * 100);
    const extra = choices.reduce((sum, choice) => sum + choice.extra_halalas, 0);
    return {name: product.name, base_halalas: base, unit_halalas: base + extra, selections: choices};
  }

  function lineTotal(item) { return item.line_halalas ?? item.unit_halalas*item.quantity; }

  function quoteLine(product,selectedIds,groups,quantity,used=0) {
    const priced=priceLine(product,selectedIds,groups);
    const regularBase=Math.round(Number(product.price)*100);
    const regular=regularBase+priced.unit_halalas-priced.base_halalas;
    const available=product.offer_limit && !CF.campaignOffer(product) ? Math.max(0,(product.offer_remaining??product.offer_limit)-used) : quantity;
    const offerUnits=priced.base_halalas<regularBase ? Math.min(quantity,available) : 0;
    return {...priced,quantity,base_halalas:offerUnits?priced.base_halalas:regularBase,
      unit_halalas:offerUnits?priced.unit_halalas:regular,regular_unit_halalas:regular,offer_units:offerUnits,
      line_halalas:priced.unit_halalas*offerUnits+regular*(quantity-offerUnits)};
  }

  function selectionText(item) {
    if (item.selections?.length) return item.selections.map(choice => choice.group_name + " · " + choice.name).join("، ");
    return item.crop_name || "";
  }

  function validateGroup(group) {
    if (!group.name.trim() || group.name.length > 80) throw Error("أدخل اسم المجموعة، حتى ٨٠ حرفًا.");
    if (!Number.isInteger(group.position) || group.position < 0) throw Error("راجع ترتيب المجموعة.");
    if (!Number.isInteger(group.min_select) || !Number.isInteger(group.max_select) ||
      group.min_select < 0 || group.max_select < 1 || group.max_select > 20 ||
      group.min_select > group.max_select || (group.mode === "single" && group.max_select !== 1)) {
      throw Error("راجع حدود الاختيار. الحد الأقصى للاختيار الواحد ١، وللمتعدد ٢٠.");
    }
    if (!["single", "multiple"].includes(group.mode)) throw Error("اختر نوع المجموعة.");
    if (group.choices.length > 50) throw Error("الحد الأعلى ٥٠ خيارًا لكل مجموعة.");
    const names = new Set();
    for (const choice of group.choices) {
      const name = choice.name.trim();
      if (!name || name.length > 80 || names.has(name)) throw Error("اكتب أسماء خيارات مختلفة، حتى ٨٠ حرفًا.");
      if (!Number.isInteger(choice.extra_halalas) || choice.extra_halalas < 0 || choice.extra_halalas > 9999900) {
        throw Error("راجع السعر الإضافي.");
      }
      names.add(name);
    }
    const minimum = group.required ? Math.max(1, group.min_select) : group.min_select;
    const available = group.choices.filter(choice => choice.visible).length;
    if (group.visible && minimum > available) throw Error("عدد الخيارات المتاحة أقل من الحد الأدنى المطلوب.");
    return group;
  }

  window.CFOptions = {groupsFor, selectionKey, priceLine, quoteLine, lineTotal, selectionText, validateGroup};
})();
