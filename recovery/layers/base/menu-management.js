"use strict";
(() => {
  const {client, preview, isSoldOut, loadMenu, changePreviewMenu} = CF;
  const activityKey = "cf-menu-activity-preview";
  const auditKey = "cf-menu-audit-preview";
  const localDate = date => new Date(date + 10800000).toISOString().slice(0,10);
  const fields = ["name","price","offer_price","offer_start","offer_end","offer_days","offer_from","offer_through","offer_limit","show_offer_remaining","sold_out_until","note","image","category_id","position","visible","option_group_ids","mode","required","min_select","max_select","choices"];
  let visitor;

  function readRows(key) {
    try { return JSON.parse(localStorage.getItem(key)) || []; } catch { return []; }
  }
  function writeRows(key, rows) {
    try { localStorage.setItem(key, JSON.stringify(rows)); } catch {}
  }
  async function rpc(name, args) {
    if (!client) throw Error("الاتصال غير متاح.");
    const {data, error} = await client.rpc(name, args);
    if (error) throw error;
    return data;
  }
  const manualUntil = "9999-12-31T00:00:00.000Z";
  function availabilityLabel(product) {
    return Date.parse(product.sold_out_until) >= Date.parse(manualUntil) ? "غير متوفر حتى تفعّله" : "غير متوفر مؤقتًا";
  }
  function availabilityActions(product, makeAction) {
    return isSoldOut(product) ? [makeAction("إعادة التوفر","available")] : [
      makeAction("غير متوفر ٢٤ ساعة","24h"), makeAction("غير متوفر حتى أفعّله","manual")
    ];
  }
  async function soldOut(product, value) {
    if (!preview) return typeof value === "boolean" ? rpc("cf_set_menu_sold_out",{p_id:product.id,p_sold_out:value})
      : rpc("cf_set_menu_availability",{p_id:product.id,p_mode:value});
    const until = value === "manual" ? manualUntil : value === "24h" ? new Date(Date.now()+86400000).toISOString()
      : value === true ? new Date(Date.parse(localDate(Date.now()) + "T00:00:00+03:00") + 86400000).toISOString() : null;
    changePreviewMenu("products", product.id, {sold_out_until:until});
    return until;
  }
  function recordPreviewChange(collection, old, next) {
    const changes = {};
    for (const key of fields) {
      const from = old?.[key] ?? null, to = next?.[key] ?? null;
      if (JSON.stringify(from) !== JSON.stringify(to)) changes[key] = {from,to};
    }
    if (!Object.keys(changes).length) return;
    const rows = readRows(auditKey);
    const entity = {products:"cf_menu_products",categories:"cf_menu_categories",groups:"cf_option_groups"}[collection];
    rows.unshift({id:(rows[0]?.id || 0)+1,at:new Date().toISOString(),entity,label:next?.name ?? old?.name,
      action:!old ? "INSERT" : !next ? "DELETE" : "UPDATE",actor:CFOrders.previewIdentity().label,changes});
    writeRows(auditKey, rows);
  }
  async function auditPage(before) {
    if (!preview) return rpc("cf_menu_audit", {p_before:before});
    return readRows(auditKey).filter(row => before === null || row.id < before).slice(0,31);
  }
  function activity(product, event) {
    if (!preview && !client) return;
    if (preview) {
      const date = new Date();
      const day = localDate(+date), key = day + "|" + product + "|" + event;
      const rows = readRows(activityKey);
      if (!rows.some(row => row.key === key && CFSettings.statistics.includes(row.recorded_at))) {
        writeRows(activityKey, [...rows.filter(row => row.key !== key), {key,day,product,event,recorded_at:date.toISOString()}]);
      }
      return;
    }
    if (!visitor) {
      visitor = crypto.randomUUID();
      try {
        const stored = localStorage.getItem("cf-menu-browser-v1");
        if (stored && /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(stored)) visitor = stored;
        else localStorage.setItem("cf-menu-browser-v1", visitor);
      } catch {}
    }
    rpc("cf_record_menu_activity", {p_product:product,p_visitor:visitor,p_event:event}).catch(() => {});
  }
  async function performance(days) {
    if (!preview) return rpc("cf_menu_performance", {p_days:days});
    const since = localDate(Date.now() - (days-1)*86400000);
    const resetAt = CFSettings.statistics.previewReset();
    const activityRows = readRows(activityKey).filter(row => row.day >= since &&
      CFSettings.statistics.includes(row.recorded_at, resetAt));
    const orders = CFOrders.previewOrders().filter(row => row.source !== "cashier" && localDate(Date.parse(row.created_at)) >= since && CFSettings.statistics.includes(row.created_at, resetAt));
    const {products,categories} = await loadMenu(true);
    const categoryNames = new Map(categories.map(row => [row.id,row.name]));
    return products.map(p => ({id:p.id,name:p.name,category:categoryNames.get(p.category_id),views:activityRows.filter(r => r.product === p.id && r.event === "view").length,
      carts:activityRows.filter(r => r.product === p.id && r.event === "cart").length,
      orders:orders.filter(r => r.items.some(item => item.product_id === p.id)).length})).sort((a,b) => b.views-a.views || b.orders-a.orders);
  }
  window.CFMenuManagement = {isSoldOut,soldOut,availabilityLabel,availabilityActions,recordPreviewChange,activity,auditPage,performance};
})();
