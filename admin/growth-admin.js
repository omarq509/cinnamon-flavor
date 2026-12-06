"use strict";
(() => {
  const {make,formatNumber} = CF;
  const service=CFMenuGrowth;
  const byId=id=>document.getElementById(id);
  const date=new Intl.DateTimeFormat("ar-SA-u-ca-gregory",{dateStyle:"medium",timeZone:"Asia/Riyadh"});
  const showDate=value=>date.format(new Date(value+"T12:00:00+03:00"));
  let owner=false, sourceRequest=0, weekRequest=0, weekOffset=0;
  const removeDialog = byId("source-remove-dialog");
  const removeConfirm = byId("source-remove-confirm");
  const removeCancel = byId("source-remove-cancel");
  const removeError = byId("source-remove-error");
  let removingSource = null;
  const sourceKinds = {table:"طاولة",counter:"كاونتر",other:"مصدر آخر"};
  function status(id,text="") { byId(id).textContent=text; }
  function action(label,fn) {
    const b=make("button","btn btn-secondary",label); b.type="button"; b.onclick=fn; return b;
  }
  function sourceLink(code) {
    const url=new URL("../",location.href);
    url.searchParams.set("src",code);
    return url.href;
  }
  function showCode(row) {
    const canvas=byId("source-qr-canvas"), qr=qrcode(0,"M");
    qr.addData(sourceLink(row.code)); qr.make();
    const size=qr.getModuleCount(), scale=Math.max(6,Math.floor(405/(size+8)));
    canvas.width=canvas.height=(size+8)*scale;
    const ctx=canvas.getContext("2d");
    ctx.fillStyle="#fff";ctx.fillRect(0,0,canvas.width,canvas.height);
    ctx.fillStyle="#000";
    for(let y=0;y<size;y++)for(let x=0;x<size;x++)if(qr.isDark(y,x))ctx.fillRect((x+4)*scale,(y+4)*scale,scale,scale);
    byId("source-qr-title").textContent=row.name;
    const download=byId("source-qr-download");download.href=canvas.toDataURL("image/png");download.download="menu-"+row.code+".png";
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
    status("sources-status","جارٍ تحميل المصادر…");
    try {
      const rows=await service.sources(Number(byId("source-days").value));
      if (!owner||request!==sourceRequest) return;
      const kind = byId("source-kind-filter").value;
      const archived = byId("source-state").value === "archived";
      const matching = rows.filter(row=>(row.active===false)===archived && (!kind || row.code && (row.kind??"other")===kind));
      byId("sources-list").replaceChildren(...matching.map(row=>{
        const card=make("article","admin-row"), content=make("div","row-main");
        content.append(make("h3","",row.name),make("p","field-hint",(row.visits===null?"":formatNumber.format(row.visits)+" زيارة · ")+formatNumber.format(row.orders)+" طلب"));
        card.append(content);
        if (row.code) {
          content.append(make("span","badge",sourceKinds[row.kind??"other"]));
          const buttons=make("div","row-buttons");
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
            if (!row.has_history) remove.className="btn btn-danger";
            buttons.append(action("رمز QR",()=>showCode(row)),copy,link,remove);
          }
          card.append(buttons);
        }
        return card;
      }));
      status("sources-status",matching.length ? "" : "ما فيه رموز مطابقة.");
    } catch { if (request===sourceRequest) status("sources-status","تعذّر تحميل المصادر."); }
  }
  byId("source-days").onchange=refreshSources;
  byId("source-kind-filter").onchange=refreshSources;
  byId("source-state").onchange=refreshSources;
  byId("source-kind").onchange=event=>{
    byId("source-name").placeholder = event.target.value==="table" ? "طاولة ١٢"
      : event.target.value==="counter" ? "كاونتر ٢" : "باب المقهى";
  };
  byId("source-form").onsubmit=async event=>{
    event.preventDefault(); if(!owner)return;
    const save=event.target.querySelector("button[type=submit]");save.disabled=true;
    try {
      const kind=byId("source-kind").value, name=byId("source-name").value.trim();
      if (!name) return status("sources-status","اكتب اسم الرمز.");
      const code=await service.createSource(kind,name);
      if (!owner) return;
      byId("source-name").value="";
      await refreshSources();
      if (owner) showCode({code,name});
    }
    catch { status("sources-status","تعذّر إنشاء الرمز. تحقق من الاسم وحاول مجددًا."); }
    finally { save.disabled=false; }
  };

  function table(title,headers,rows) {
    const section=make("section","weekly-section");section.append(make("h3","",title));
    if (!rows.length) {section.append(make("p","field-hint","لا توجد نتائج في هذه الفترة."));return section;}
    const wrap=make("div","records-table-wrap"),table=make("table","records-table"),head=make("thead"),body=make("tbody"),headRow=make("tr");
    for(const label of headers){ const th=make("th","",label);th.scope="col";headRow.append(th); }
    head.append(headRow);
    for(const cells of rows){ const row=make("tr"); for(const [i,value] of cells.entries()) {
      const cell=make(i?"td":"th","",typeof value==="number"?formatNumber.format(value):value);if(!i)cell.scope="row";row.append(cell);
    }body.append(row); }
    table.append(head,body);wrap.append(table);section.append(wrap);return section;
  }
  async function refreshWeekly() {
    if(!owner)return;
    const request=++weekRequest;status("weekly-status","جارٍ تحميل التقرير…");
    byId("weekly-newer").disabled=weekOffset===0;byId("weekly-older").disabled=weekOffset>=52;
    try {
      const r=await service.weekly(weekOffset);
      if(!owner||request!==weekRequest)return;
      const summary=make("div","metrics");
      for(const [value,label] of [[r.orders,"طلبات هذا الأسبوع"],[r.prior_orders,"طلبات الأسبوع السابق"]]) {
        const metric=make("div","metric");metric.append(make("strong","",formatNumber.format(value)),make("span","",label));summary.append(metric);
      }
      byId("weekly-report").replaceChildren(summary,
        table("الطلبات حسب اليوم",["التاريخ","هذا الأسبوع","نفس اليوم الأسبوع السابق"],r.days.map(d=>[showDate(d.day),d.orders,d.prior_orders])),
        table("الأكثر طلبًا",["الصنف","الوحدات","الطلبات"],r.products.map(p=>[p.name,p.units,p.orders])),
        table("استخدام العروض",["الصنف","سعر العرض (ريال)","طلبات استفادت","وحدات بالعرض","طلبات العرض الأسبوع السابق"],r.offers.map(p=>[p.name,p.offer_price_halalas==null?"—":p.offer_price_halalas/100,p.orders,p.units,p.prior_orders])));
      status("weekly-status",showDate(r.start)+" إلى "+showDate(r.end)+(weekOffset===0?" · الأسبوع الجاري حتى الآن":""));
    } catch { if(request===weekRequest)status("weekly-status","تعذّر تحميل التقرير."); }
  }
  byId("weekly-older").onclick=()=>{if(weekOffset<52){weekOffset++;refreshWeekly();}};
  byId("weekly-newer").onclick=()=>{if(weekOffset>0){weekOffset--;refreshWeekly();}};

  window.CFAdminGrowth={
    setOwner(value) {
      owner=value;
      sourceRequest++;
      weekRequest++;
      if (!owner && removeDialog.open) removeDialog.close();
      for (const id of ["sources-list","weekly-report"]) byId(id).replaceChildren();
    },
    select(panel) {
      if (panel==="menu-sources-panel") refreshSources();
      if (panel==="menu-weekly-panel") refreshWeekly();
    }
  };
})();
