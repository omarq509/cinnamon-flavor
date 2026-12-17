"use strict";
(() => {
  const {make,formatNumber} = CF;
  const service=CFMenuGrowth;
  const byId=id=>document.getElementById(id);
  const date=new Intl.DateTimeFormat("ar-SA-u-ca-gregory",{dateStyle:"medium",timeZone:"Asia/Riyadh"});
  const asDate = value => new Date(value+"T12:00:00+03:00");
  const showDate = value => date.format(asDate(value));
  const weekday = new Intl.DateTimeFormat("ar-SA", {weekday:"long",timeZone:"Asia/Riyadh"});
  let owner=false, sourceRequest=0, weekRequest=0, weekOffset=0;
  const removeDialog = byId("source-remove-dialog");
  const removeConfirm = byId("source-remove-confirm");
  const removeCancel = byId("source-remove-cancel");
  const removeError = byId("source-remove-error");
  let removingSource = null;
  const sourceKinds = {table:"طاولة",counter:"كاونتر",other:"مكان آخر"};
  function status(id,text="") { byId(id).textContent=text; }
  function action(label,fn) {
    const b=make("button","btn btn-secondary",label); b.type="button"; b.onclick=fn; return b;
  }
  function sourceLink(code) {
    const url=new URL(CF.branchUrl("../"));
    url.searchParams.set("src",code);
    return url.href;
  }
  function paintCode(canvas, code, pixels) {
    const qr=qrcode(0,"M");
    qr.addData(sourceLink(code)); qr.make();
    const size=qr.getModuleCount(), scale=Math.max(2,Math.floor(pixels/(size+8)));
    canvas.width=canvas.height=(size+8)*scale;
    const ctx=canvas.getContext("2d");
    ctx.fillStyle="#fff";ctx.fillRect(0,0,canvas.width,canvas.height);
    ctx.fillStyle="#000";
    for(let y=0;y<size;y++)for(let x=0;x<size;x++)if(qr.isDark(y,x))ctx.fillRect((x+4)*scale,(y+4)*scale,scale,scale);
  }
  function showCode(row) {
    const canvas = byId("source-qr-canvas");
    paintCode(canvas,row.code,460);
    byId("source-qr-title").textContent=row.name;
    const download=byId("source-qr-download");download.href=canvas.toDataURL("image/png");download.download=service.tableNumber(row.code) ? "table-" + service.tableNumber(row.code) + ".png" : "menu-"+row.code+".png";
    byId("source-qr-dialog").showModal();
  }
  function confirmRemoval(row) {
    removingSource = row;
    status("source-remove-title", row.has_history ? "أرشفة الرمز" : "حذف الرمز");
    status("source-remove-details", row.has_history
      ? "توقيف رمز «" + row.name + "» مع حفظ إحصائياته؟ تقدر تعيد تشغيله من الرموز المؤرشفة."
      : "حذف رمز «" + row.name + "»؟ إذا سُجلت له زيارات أو طلبات قبل الحذف، سيُؤرشف وتبقى إحصائياته.");
    removeConfirm.textContent = row.has_history ? "أرشفة الرمز" : "حذف الرمز";
    removeError.hidden = true;
    removeDialog.showModal();
  }
  removeCancel.onclick = () => removeDialog.close();
  removeDialog.addEventListener("cancel", event => { if (removeConfirm.disabled) event.preventDefault(); });
  byId("source-remove-form").onsubmit=async event=>{
    event.preventDefault();
    if (!owner || !removingSource || removeConfirm.disabled) return;
    const row=removingSource;
    removeConfirm.disabled=removeCancel.disabled=true;
    removeError.hidden=true;
    try {
      const result=await service.changeSource(row.code,false);
      if (!owner || !removeDialog.open) return;
      removeDialog.close();
      await refreshSources();
      if (owner) status("sources-status",result==="archived" ? "تمت أرشفة الرمز وحفظ إحصائياته." : "تم حذف الرمز.");
    } catch {
      if (removeDialog.open) {
        removeError.textContent="تعذّر إزالة الرمز. حاول مجددًا.";
        removeError.hidden=false;
      }
    } finally { removeConfirm.disabled=removeCancel.disabled=false; }
  };
  async function refreshSources() {
    if (!owner) return;
    const request=++sourceRequest;
    status("sources-status","جارٍ تحميل رموز المنيو…");
    try {
      const rows=await service.sources(Number(byId("source-days").value));
      if (!owner||request!==sourceRequest) return;
      const kind = byId("source-kind-filter").value;
      const archived = byId("source-state").value === "archived";
      const matching = rows.filter(row=>(row.active===false)===archived && (!kind || row.code && (row.kind??"other")===kind));
      byId("sources-list").replaceChildren(...matching.map(row=>{
        const card=make("article",archived?"admin-row qr-source-card is-archived":"admin-row qr-source-card");
        const content=make("div","row-main");
        const header=make("div","qr-source-heading");
        header.append(make("h3","",row.code ? row.name : "زيارات وطلبات دون رمز"));
        if (row.code) header.append(make("span","badge",sourceKinds[row.kind??"other"]));
        content.append(header);
        const stats=make("div","qr-source-stats");
        if (row.visits!==null) stats.append(make("span","",formatNumber.format(row.visits)+" زيارة"));
        stats.append(make("span","",formatNumber.format(row.orders)+" طلب"));
        content.append(stats);
        card.append(content);
        if (row.code) {
          const buttons=make("div","row-buttons qr-source-actions");
          if (archived) {
            const restore=action("إعادة تشغيل الرمز",async()=>{
              restore.disabled=true;
              try {
                await service.changeSource(row.code,true);
                await refreshSources();
                if (owner) status("sources-status","تمت إعادة تشغيل الرمز. تلقاه ضمن الرموز النشطة.");
              } catch { if (owner) status("sources-status","تعذّر إعادة تشغيل الرمز."); }
              finally { restore.disabled=false; }
            });
            buttons.append(restore);
          } else {
            const link=make("a","btn btn-secondary","فتح الرابط");link.href=sourceLink(row.code);link.target="_blank";link.rel="noopener";
            const copy=action("نسخ الرابط",async()=>{
              try { await navigator.clipboard.writeText(sourceLink(row.code)); status("sources-status","تم نسخ الرابط."); }
              catch { status("sources-status",sourceLink(row.code)); }
            });
            const remove=action(row.has_history ? "أرشفة الرمز" : "حذف الرمز",()=>confirmRemoval(row));
            if (row.has_history) remove.title="له سجل محفوظ، ويمكن أرشفته وإعادته لاحقًا.";
            else remove.className="btn btn-danger";
            const preview = action("معاينة الرمز",()=>showCode(row));
            preview.className = "btn btn-primary";
            buttons.append(preview,copy,link,remove);
          }
          card.append(buttons);
        }
        return card;
      }));
      status("sources-status",matching.length ? "" : "ما فيه رموز مطابقة.");
    } catch { if (request===sourceRequest) status("sources-status","تعذّر تحميل رموز المنيو."); }
  }
  byId("source-days").onchange=refreshSources;
  byId("source-kind-filter").onchange=refreshSources;
  byId("source-state").onchange=refreshSources;
  byId("source-kind").onchange=event=>{
    byId("source-name").placeholder = event.target.value==="counter" ? "كاونتر ٢" : "باب المقهى";
  };
  byId("source-form").onsubmit=async event=>{
    event.preventDefault(); if(!owner)return;
    const save=event.target.querySelector("button[type=submit]");
    const error=byId("source-create-status");
    save.disabled=true;
    error.hidden=true;
    try {
      const kind=byId("source-kind").value, name=byId("source-name").value.trim();
      if (!name) { error.textContent="اكتب اسم الرمز."; error.hidden=false; return; }
      const code=await service.createSource(kind,name);
      if (!owner) return;
      byId("source-name").value="";
      await refreshSources();
      if (owner) showCode({code,name});
    }
    catch { error.textContent="تعذّر إنشاء الرمز. تحقق من الاسم وحاول مجددًا."; error.hidden=false; }
    finally { save.disabled=false; }
  };

  const tablePage = byId("table-qr-page");
  const tableForm = byId("table-qr-form");
  const tableGrid = byId("table-qr-grid");
  const tablesPerPage = 48;
  let tableRequest = 0, tablePageIndex = 0;
  async function refreshTables(notice = "", showLast = false) {
    const request = ++tableRequest;
    status("table-qr-status", "جارٍ تحميل الطاولات…");
    try {
      const rows = await service.sources(7);
      if (!owner || tablePage.hidden || tableRequest !== request) return;
      const tables = rows.filter(row => row.active !== false && row.kind === "table" && service.tableNumber(row.code))
        .sort((a,b) => service.tableNumber(a.code) - service.tableNumber(b.code));
      const lastPage = Math.max(0, Math.ceil(tables.length / tablesPerPage) - 1);
      tablePageIndex = showLast ? lastPage : Math.min(tablePageIndex, lastPage);
      byId("table-qr-pagination").hidden = lastPage === 0;
      byId("table-qr-prev").disabled = tablePageIndex === 0;
      byId("table-qr-next").disabled = tablePageIndex >= lastPage;
      status("table-qr-page-number", formatNumber.format(tablePageIndex + 1) + " / " + formatNumber.format(lastPage + 1));
      const pageRows = tables.slice(tablePageIndex * tablesPerPage, (tablePageIndex + 1) * tablesPerPage);
      tableGrid.replaceChildren(...pageRows.map(row => {
        const name = "طاولة " + formatNumber.format(service.tableNumber(row.code));
        const table = make("article", "table-qr-card");
        const top = make("div", "qr-table-top");
        const canvas = make("canvas");
        canvas.setAttribute("aria-hidden", "true");
        paintCode(canvas,row.code,155);
        top.append(canvas);
        const label = make("h3", "", name);
        const preview = action("فتح وتنزيل الرمز", () => showCode({...row, name}));
        preview.setAttribute("aria-label","فتح وتنزيل رمز " + name);
        table.append(top,label,preview);
        return table;
      }));
      status("table-qr-status", notice || (tables.length ? formatNumber.format(tables.length) + " طاولة" : "أضف الطاولات لإنشاء رمز لكل واحدة."));
    } catch {
      if (owner && tableRequest === request) status("table-qr-status","تعذّر تحميل الطاولات.");
    }
  }

  function showTables(show) {
    ++tableRequest;
    byId("source-overview").hidden = show;
    tablePage.hidden = !show;
    if (show) {
      byId("table-qr-title").focus();
      refreshTables();
    } else {
      byId("table-qr-open").focus();
      refreshSources();
    }
  }
  byId("table-qr-open").onclick = async () => {
    const available = await CFStaffAccess.load();
    if (!owner) return;
    if (!available || CFStaffAccess.isLocked("table-qr-page")) {
      CFOrdersAdmin.showPackageNotice("table-qr-page", "الطاولات", available);
      return;
    }
    showTables(true);
  };
  byId("locked-table-qr").onclick = async () => {
    const available = await CFStaffAccess.load();
    if (!available || CFStaffAccess.isLocked("table-qr-page")) {
      CFOrdersAdmin.showPackageNotice("table-qr-page", "الطاولات", available);
    }
  };
  byId("table-qr-back").onclick = () => showTables(false);
  byId("table-qr-prev").onclick = () => { tablePageIndex--; refreshTables(); };
  byId("table-qr-next").onclick = () => { tablePageIndex++; refreshTables(); };
  tableForm.onsubmit = async event => {
    event.preventDefault();
    const submit = tableForm.querySelector("button");
    if (!owner || submit.disabled) return;
    submit.disabled = true;
    const quantity = tableForm.elements.quantity.valueAsNumber;
    status("table-qr-status", "جارٍ إنشاء الرموز…");
    try {
      const count = await service.addTables(quantity);
      if (!owner || tablePage.hidden) return;
      await refreshTables("تمت إضافة " + formatNumber.format(count) + " طاولة.", true);
    } catch (error) {
      status("table-qr-status", error.message?.includes("CF_TABLE_QR_LIMIT")
        ? "وصلت إلى الحد الأقصى لترقيم الطاولات (999)." : "تعذّر إنشاء الرموز. حاول مرة أخرى.");
    } finally { submit.disabled = false; }
  };

  function weeklySection(title) {
    const section = make("section","weekly-section");
    section.append(make("h3","",title));
    return section;
  }
  function addTable(parent,headers,rows) {
    if (!rows.length) {
      parent.append(make("p","field-hint","لا توجد نتائج في هذه الفترة."));
      return;
    }
    const wrap = make("div","records-table-wrap");
    const table = make("table","records-table weekly-table");
    const head = make("thead"), body = make("tbody"), header = make("tr");
    for (const label of headers) {
      const cell = make("th","",label);
      cell.scope = "col";
      header.append(cell);
    }
    head.append(header);
    for (const cells of rows) {
      const row = make("tr");
      for (const [index,value] of cells.entries()) {
        const cell = make(index ? "td" : "th");
        if (!index) cell.scope = "row";
        if (typeof value === "object" && value) {
          cell.append(document.createTextNode(value.name));
          if (value.category) cell.append(make("small","report-category",value.category));
        } else cell.textContent = typeof value === "number" ? formatNumber.format(value) : value;
        row.append(cell);
      }
      body.append(row);
    }
    table.append(head,body);
    wrap.append(table);
    parent.append(wrap);
  }
  function dailyReport(days,today) {
    const section = weeklySection("الطلبات حسب اليوم");
    const legend = make("div","weekly-legend");
    legend.append(make("span","weekly-key current","الأسبوع المعروض"),make("span","weekly-key prior","الأسبوع السابق"));
    const chart = make("div","weekly-chart");
    chart.setAttribute("aria-hidden","true");
    const max = Math.max(1,...days.flatMap(day=>[day.orders,day.prior_orders]));
    for (const day of days) {
      const line = make("div","weekly-chart-row");
      const dateLabel = make("div","weekly-chart-date",weekday.format(asDate(day.day)));
      dateLabel.append(make("small","",showDate(day.day)));
      const bars = make("div","weekly-bar-group");
      for (const [series,value] of [["current",day.day<=today ? day.orders : null],["prior",day.prior_orders]]) {
        const pair = make("div","weekly-bar-pair "+series);
        const rail = make("span","weekly-bar-rail");
        const bar = make("span","weekly-bar-fill");
        bar.style.width = ((value??0)/max*100)+"%";
        rail.append(bar);
        pair.append(rail,make("strong","",value===null ? "—" : formatNumber.format(value)));
        bars.append(pair);
      }
      line.append(dateLabel,bars);
      chart.append(line);
    }
    const exact = make("details","weekly-exact");
    exact.append(make("summary","","عرض الأرقام في جدول"));
    addTable(exact,["اليوم","الأسبوع المعروض","الأسبوع السابق"],days.map(day=>[
      showDate(day.day),day.day<=today ? day.orders : "—",day.prior_orders
    ]));
    section.append(legend,chart,exact);
    return section;
  }
  async function refreshWeekly() {
    if (!CFStaffAccess.has("weekly_report")) return;
    const request = ++weekRequest, offset = weekOffset;
    status("weekly-status","جارٍ تحميل التقرير…");
    byId("weekly-newer").disabled = offset===0;
    byId("weekly-older").disabled = offset>=52;
    try {
      const [r,menu] = await Promise.all([service.weekly(offset),CF.loadMenu(true).catch(()=>null)]);
      if (!CFStaffAccess.has("weekly_report") || request!==weekRequest) return;
      const categories = new Map(menu?.categories.map(category=>[category.id,category.name]));
      const productCategories = new Map(menu?.products.map(product=>[product.id,categories.get(product.category_id)]));
      const productName = product => ({name:product.name,category:productCategories.get(product.id)});
      const summary = make("div","weekly-summary");
      const offerUnits = r.offers.reduce((sum, offer)=>sum+Number(offer.units),0);
      for (const [label,value] of [[offset===0?"طلبات هذا الأسبوع حتى الآن":"طلبات الأسبوع المعروض",r.orders],
          ["طلبات الأسبوع السابق كاملًا",r.prior_orders],["الوحدات المباعة بالعروض",offerUnits]]) {
        const metric = make("div","weekly-metric");
        metric.append(make("span","",label),make("strong","",formatNumber.format(value)));
        summary.append(metric);
      }
      const products = weeklySection("الأصناف الأكثر طلبًا");
      addTable(products,["الصنف","الوحدات","الطلبات"],r.products.map(p=>[productName(p),p.units,p.orders]));
      const offers = weeklySection("أداء العروض");
      addTable(offers,["الصنف","سعر العرض","الطلبات","الوحدات","الأسبوع السابق"],r.offers.map(offer=>[
        productName(offer),offer.offer_price_halalas==null ? "—" : CF.formatPrice.format(offer.offer_price_halalas/100)+" ريال",
        offer.orders,offer.units,offer.prior_orders
      ]));
      const breakdown = make("div","weekly-breakdown");
      breakdown.append(products,offers);
      byId("weekly-report").replaceChildren(summary,dailyReport(r.days,service.siteDay(Date.now())),breakdown);
      status("weekly-status",showDate(r.start)+" إلى "+showDate(r.end));
    } catch {
      if (request===weekRequest) status("weekly-status","تعذّر تحميل التقرير.");
    }
  }
  byId("weekly-older").onclick=()=>{if(weekOffset<52){weekOffset++;refreshWeekly();}};
  byId("weekly-newer").onclick=()=>{if(weekOffset>0){weekOffset--;refreshWeekly();}};

  window.CFAdminGrowth={
    setOwner(value) {
      owner=value;
      sourceRequest++;
      weekRequest++;
      tableRequest++;
      tablePageIndex = 0;
      tablePage.hidden = true;
      byId("source-overview").hidden = false;
      tableGrid.replaceChildren();
      if (!owner && removeDialog.open) removeDialog.close();
      for (const id of ["sources-list","weekly-report"]) byId(id).replaceChildren();
    },
    select(panel) {
      if (panel==="menu-sources-panel") tablePage.hidden ? refreshSources() : refreshTables();
      if (panel==="menu-weekly-panel") refreshWeekly();
    }
  };
})();
