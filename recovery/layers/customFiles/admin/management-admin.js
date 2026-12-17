"use strict";
(() => {
  const {make,formatNumber,loadMenu,isSoldOut,priceNode} = CF;
  const {soldOut,availabilityLabel,availabilityActions,performance,auditPage} = CFMenuManagement;
  const byId = id => document.getElementById(id);
  const time = new Intl.DateTimeFormat("ar-SA-u-ca-gregory", {dateStyle:"medium",timeStyle:"short",timeZone:"Asia/Riyadh"});
  const labels = {name:"الاسم",price:"السعر الأساسي",offer_price:"سعر العرض",offer_start:"بداية العرض",offer_end:"نهاية العرض",offer_days:"أيام العرض",offer_from:"تاريخ بداية العرض",offer_through:"تاريخ نهاية العرض",offer_limit:"حد وحدات العرض",show_offer_remaining:"إظهار الكمية المتبقية",sold_out_until:"إيقاف توفر الصنف",note:"الملاحظة",image:"الصورة",category_id:"القسم",position:"ترتيب الظهور",visible:"الظهور",option_group_ids:"مجموعات الخيارات",mode:"نوع الاختيار",required:"إلزامي",min_select:"أقل عدد خيارات",max_select:"أقصى عدد خيارات",choices:"الخيارات"};
  const entities = {cf_menu_products:"صنف",cf_menu_categories:"قسم",cf_option_groups:"مجموعة خيارات"};
  const actions = {INSERT:"إضافة",UPDATE:"تعديل",DELETE:"حذف"};
  const versions = {availability:0,performance:0,audit:0};
  let role;
  let cursor = null;

  function button(text, action) {
    const node = make("button","btn btn-secondary",text);
    node.type = "button";
    node.onclick = action;
    return node;
  }
  async function refreshAvailability() {
    if (!role) return;
    const request = ++versions.availability;
    const status = byId("availability-status");
    status.textContent = "جارٍ تحميل الأصناف…";
    try {
      const menu = await loadMenu(false);
      if (request !== versions.availability) return;
      const rows = menu.products.map(product => {
        const row = make("article","admin-row"), detail = make("div","row-main");
        const unavailable = isSoldOut(product);
        detail.append(make("h3","",product.name),make("small","",menu.categories.find(c=>c.id===product.category_id)?.name || ""));
        if (unavailable) detail.append(make("span","badge off",availabilityLabel(product)));
        const actions = make("div","row-buttons");
        const controls = availabilityActions(product, (label,mode) => button(label,async()=>{
          for (const control of controls) control.disabled = true;
          try { await soldOut(product, mode); await refreshAvailability(); }
          catch { if (request === versions.availability) status.textContent = "تعذّر تحديث توفر الصنف. حاول مجددًا."; }
          finally { for (const control of controls) control.disabled = false; }
        }));
        actions.append(...controls);
        row.append(detail,actions);
        return row;
      });
      byId("availability-products").replaceChildren(...rows);
      status.textContent = rows.length ? "" : "ما فيه أصناف ظاهرة في المنيو.";
    } catch { if (request === versions.availability) status.textContent = "تعذّر تحميل الأصناف. اضغط تحديث."; }
  }
  async function refreshPerformance() {
    if (!CFStaffAccess.has("product_performance")) return;
    const request = ++versions.performance;
    const status = byId("menu-performance-status");
    status.textContent = "جارٍ تحميل أداء الأصناف…";
    try {
      const products = await performance(Number(byId("menu-performance-days").value));
      if (request !== versions.performance) return;
      byId("menu-performance-rows").replaceChildren(...products.map(product => {
        const row = make("tr"), name = make("th","",product.name);
        name.scope = "row";
        if (product.category) name.append(make("small","report-category",product.category));
        row.append(name,...[product.views,product.carts,product.orders].map(value => make("td","",formatNumber.format(value))));
        return row;
      }));
      status.textContent = products.length ? "" : "ما فيه أصناف لعرض أدائها.";
    } catch { if (request === versions.performance) status.textContent = "تعذّر تحميل أداء الأصناف. اضغط تحديث."; }
  }
  function valueFor(key,value) {
    if (value == null) return document.createTextNode("—");
    if (key === "price" || key === "offer_price") return priceNode(Number(value));
    if (key === "offer_days") {
      const days = ["", "الاثنين", "الثلاثاء", "الأربعاء", "الخميس", "الجمعة", "السبت", "الأحد"];
      return document.createTextNode(value.map(day => days[day]).join("، "));
    }
    if (key === "sold_out_until") return document.createTextNode(availabilityLabel({sold_out_until:value}) === "غير متوفر حتى تفعّله" ? "حتى التفعيل اليدوي" : time.format(new Date(value)));
    if (typeof value === "boolean") return document.createTextNode(value ? "نعم" : "لا");
    if (key === "choices") return document.createTextNode(value.map(choice => choice.name + " (" + formatNumber.format(choice.extra_halalas/100) + " ريال" + (choice.visible ? "" : "، مخفي") + ")").join("، ") || "—");
    if (key === "option_group_ids") return document.createTextNode(formatNumber.format(value.length) + " مجموعات");
    if (key === "image") return document.createTextNode(String(value).startsWith("data:") ? "صورة محلية" : String(value));
    return document.createTextNode(String(value));
  }
  function auditRow(entry) {
    const row = make("details","admin-row");
    const heading = make("summary","",[actions[entry.action],entities[entry.entity],entry.label].filter(Boolean).join(" · "));
    const stamp = make("p","field-hint",time.format(new Date(entry.at)) + " · " + (entry.actor || "النظام"));
    stamp.dir = "auto";
    const list = make("ul");
    for (const [key,label] of Object.entries(labels)) {
      if (!Object.hasOwn(entry.changes,key)) continue;
      const {from,to} = entry.changes[key], change = make("li");
      change.append(make("strong","",label + " "),"من ",valueFor(key,from)," إلى ",valueFor(key,to));
      list.append(change);
    }
    row.append(heading,stamp,list);
    return row;
  }
  async function refreshAudit(append = false) {
    if (!CFStaffAccess.has("menu_audit")) return;
    const request = ++versions.audit;
    const status = byId("menu-audit-status"), more = byId("more-menu-audit");
    status.textContent = "جارٍ تحميل السجل…";
    more.disabled = true;
    try {
      const rows = await auditPage(append ? cursor : null);
      if (request !== versions.audit) return;
      const page = rows.slice(0,30);
      const target = byId("menu-audit-rows");
      if (append) target.append(...page.map(auditRow));
      else target.replaceChildren(...page.map(auditRow));
      cursor = page.at(-1)?.id ?? null;
      more.hidden = rows.length <= 30;
      status.textContent = !append && !page.length ? "ما فيه تعديلات مسجلة من وقت تفعيل السجل." : "";
    } catch { if (request === versions.audit) status.textContent = "تعذّر تحميل سجل التعديلات. اضغط تحديث."; }
    finally { if (request === versions.audit) more.disabled = false; }
  }
  byId("refresh-availability").onclick = refreshAvailability;
  byId("refresh-menu-performance").onclick = refreshPerformance;
  byId("menu-performance-days").onchange = refreshPerformance;
  byId("refresh-menu-audit").onclick = () => refreshAudit();
  byId("more-menu-audit").onclick = () => refreshAudit(true);
  window.CFManagementAdmin = {
    select(panel) {
      if (panel === "availability-panel") refreshAvailability();
      if (panel === "menu-performance-panel") refreshPerformance();
      if (panel === "menu-audit-panel") refreshAudit();
    },
    setRole(value) {
      role = value;
      for (const key of Object.keys(versions)) versions[key]++;
      cursor = null;
      for (const id of ["availability-products","menu-performance-rows","menu-audit-rows"]) byId(id).replaceChildren();
      byId("more-menu-audit").hidden = true;
    }
  };
})();
