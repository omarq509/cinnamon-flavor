"use strict";
(() => {
  const {make,loadMenu,imageUrl,productPriceNode,formatNumber,preview,client,isSoldOut} = CF;
  const service=CFMenuGrowth;
  const byId=id=>document.getElementById(id);
  const date=new Intl.DateTimeFormat("ar-SA-u-ca-gregory",{dateStyle:"medium",timeZone:"Asia/Riyadh"});
  const showDate=value=>date.format(new Date(value+"T12:00:00+03:00"));
  let owner=false, roleVersion=0, sourceRequest=0, weekRequest=0, weekOffset=0;
  let menu, draft, imageTools, busy=false;
  const submit=byId("draft-edit-form").querySelector("button[type=submit]");
  function status(id,text="") { byId(id).textContent=text; }
  function action(label,fn) {
    const b=make("button","btn btn-secondary",label); b.type="button"; b.onclick=fn; return b;
  }
  function choices(input, rows, selected) {
    input.replaceChildren(...rows.map(row=>{
      const item=make("option","",row.name); item.value=row.id; return item;
    }));
    if (rows.some(row=>row.id===selected)) input.value=selected;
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
  async function refreshSources() {
    if (!owner) return;
    const request=++sourceRequest;
    status("sources-status","جارٍ تحميل المصادر…");
    try {
      const rows=await service.sources(Number(byId("source-days").value));
      if (!owner||request!==sourceRequest) return;
      byId("sources-list").replaceChildren(...rows.map(row=>{
        const card=make("article","admin-row"), content=make("div","row-main");
        content.append(make("h3","",row.name),make("p","field-hint",(row.visits===null?"":formatNumber.format(row.visits)+" زيارة · ")+formatNumber.format(row.orders)+" طلب"));
        card.append(content);
        if (row.code) {
          const link=make("a","btn btn-secondary","فتح الرابط");link.href=sourceLink(row.code);link.target="_blank";link.rel="noopener";
          const copy=action("نسخ الرابط",async()=>{
            try { await navigator.clipboard.writeText(sourceLink(row.code)); status("sources-status","تم نسخ الرابط."); }
            catch { status("sources-status",sourceLink(row.code)); }
          });
          const buttons=make("div","row-buttons");buttons.append(action("رمز QR",()=>showCode(row)),copy,link);card.append(buttons);
        }
        return card;
      }));
      status("sources-status");
    } catch { if (request===sourceRequest) status("sources-status","تعذّر تحميل المصادر."); }
  }
  byId("source-days").onchange=refreshSources;
  byId("source-form").onsubmit=async event=>{
    event.preventDefault(); if(!owner)return;
    const save=event.target.querySelector("button[type=submit]");save.disabled=true;
    try { await service.saveSource(byId("source-code").value.trim(),byId("source-name").value.trim()); event.target.reset();await refreshSources(); }
    catch { status("sources-status","تعذّر حفظ المصدر. راجع الاسم ورمز الرابط."); }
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

  function patched(kind,row) {
    const entry=draft.changes.find(change=>change.kind===kind&&change.id===row.id);
    return {...row,...entry?.values};
  }
  function fillEditor() {
    const kind=byId("draft-kind").value;
    const isProduct=kind==="products";
    const form=byId("draft-edit-form");
    const row=menu[kind].find(item=>item.id===byId("draft-row").value);
    form.hidden=!row;
    if(!row)return;
    const value=patched(kind,row);
    byId("draft-name").maxLength=isProduct?100:80;
    byId("draft-name").value=value.name;
    byId("draft-position").value=value.position;
    byId("draft-visible").checked=value.visible;
    byId("draft-product-fields").hidden=byId("draft-product-fields").disabled=!isProduct;
    byId("draft-price").required=isProduct;
    if(isProduct){
      byId("draft-price").value=value.price;
      byId("draft-note").value=value.note||"";
      byId("draft-image").value="";
      byId("draft-remove-image").checked=false;
      choices(byId("draft-category"),menu.categories.map(c=>patched("categories",c)),value.category_id);
    }
  }
  function renderDraft() {
    if(!menu||!draft)return;
    const kind=byId("draft-kind").value;
    choices(byId("draft-row"),menu[kind].map(row=>patched(kind,row)),byId("draft-row").value);
    fillEditor();
    byId("draft-publish").disabled=busy||!draft.changes.length;
    byId("draft-discard").disabled=busy||!draft.changes.length;
    submit.disabled=busy;
    status("draft-status",draft.changes.length?formatNumber.format(draft.changes.length)+" عناصر في المسودة.":"لا توجد تعديلات محفوظة.");
  }
  async function openDraft() {
    if(!owner)return;
    const version=roleVersion;
    status("draft-status","جارٍ تحميل المسودة…");
    try {
      const [published,saved]=await Promise.all([loadMenu(true),service.getDraft()]);
      if(version!==roleVersion)return;
      menu=published;draft=saved;renderDraft();
    } catch { if(version===roleVersion)status("draft-status","تعذّر تحميل المسودة."); }
  }
  function setBusy(value) {
    busy=value;submit.disabled=value;
    byId("draft-publish").disabled=value||!draft?.changes.length;byId("draft-discard").disabled=value||!draft?.changes.length;
    byId("draft-kind").disabled=byId("draft-row").disabled=value;
  }
  function draftError(error) {
    return error?.message?.includes("CF_DRAFT_CONFLICT") ? "عُدّلت المسودة أو المنيو من مكان آخر. أعد فتح التبويب وراجع التغييرات قبل النشر." : error?.message?.includes("cf_product_offer_price_valid") ? "أحد الأسعار الجديدة أقل من سعر عرض قائم. عدّل سعر العرض أولًا." : "تعذّر حفظ التعديل. راجع البيانات وحاول مجددًا.";
  }
  byId("draft-kind").onchange=()=>{if(menu&&draft)renderDraft();};
  byId("draft-row").onchange=()=>{if(menu&&draft)fillEditor();};
  byId("draft-edit-form").onsubmit=async event=>{
    event.preventDefault(); if(!owner||busy||!draft)return;
    const kind=byId("draft-kind").value,row=menu[kind].find(p=>p.id===byId("draft-row").value);
    if(!row)return;
    const version=roleVersion;
    setBusy(true);
    let uploaded=null, committed=false;
    try {
      const values={name:byId("draft-name").value.trim(),position:byId("draft-position").valueAsNumber,visible:byId("draft-visible").checked};
      if(kind==="products") {
        const file=byId("draft-image").files[0];
        let image=byId("draft-remove-image").checked?null:patched(kind,row).image;
        if(file) {
          const blob=await imageTools.optimize(file);
          if(preview) image=await imageTools.previewImage(blob);
          else {
            const path=crypto.randomUUID()+".webp";
            const {error}=await client.storage.from("cf-menu-images").upload(path,blob,{contentType:"image/webp",cacheControl:"31536000"});
            if(error)throw error;
            uploaded=path;image="storage:"+path;
          }
        }
        Object.assign(values,{price:byId("draft-price").valueAsNumber,category_id:byId("draft-category").value,note:byId("draft-note").value.trim()||null,image:image??null});
        if(row.offer_price!==null&&row.offer_price!==undefined&&values.price<=Number(row.offer_price))throw Error("cf_product_offer_price_valid");
      }
      if(version!==roleVersion)return;
      const old=draft.changes.find(x=>x.kind===kind&&x.id===row.id);
      const base=Object.fromEntries(Object.keys(values).map(k=>[k,old && Object.hasOwn(old.base,k) ? old.base[k] : row[k]??null]));
      const patch=Object.fromEntries(Object.entries(values).filter(([k,v])=>JSON.stringify(v)!==JSON.stringify(base[k])));
      const updates=draft.changes.filter(x=>x.kind!==kind||x.id!==row.id);
      if(Object.keys(patch).length)updates.push({kind,id:row.id,base,values:patch});
      const saved=await service.saveDraft(draft.revision,updates);
      committed=true;
      if(version!==roleVersion)return;
      draft=saved;
      renderDraft();
    } catch(error){if(version===roleVersion)status("draft-status",draftError(error));}
    finally {
      if(uploaded&&!committed)try{await client.storage.from("cf-menu-images").remove([uploaded]);}catch{}
      if(version===roleVersion)setBusy(false);
    }
  };
  byId("draft-discard").onclick=async()=>{
    if(!owner||!draft?.changes.length||!confirm("إلغاء تعديلات المسودة؟"))return;
    setBusy(true);
    try{draft=await service.saveDraft(draft.revision,[]);renderDraft();}
    catch(error){status("draft-status",draftError(error));}
    finally{setBusy(false);}
  };
  byId("draft-publish").onclick=async()=>{
    if(!owner||!draft?.changes.length||busy)return;
    setBusy(true);
    try{
      const count=await service.publishDraft(draft.revision);
      await openDraft();
      status("draft-status","تم نشر تعديلات "+formatNumber.format(count)+" عناصر.");
      window.dispatchEvent(new Event("cf-menu-published"));
    }catch(error){status("draft-status",draftError(error));}
    finally{setBusy(false);}
  };
  byId("draft-preview-button").onclick=()=>{
    if(!owner||!menu||!draft)return;
    const content=byId("draft-preview-content");
    const products=menu.products.map(p=>patched("products",p)).filter(p=>p.visible).sort((a,b)=>a.position-b.position);
    const categories=menu.categories.map(c=>patched("categories",c)).filter(c=>c.visible).sort((a,b)=>a.position-b.position);
    const header=make("div","draft-preview-heading","سينامون فليفر");
    content.replaceChildren(header,...categories.map(category=>{
      const section=make("section","draft-preview-section");section.append(make("h3","",category.name));
      for(const product of products.filter(p=>p.category_id===category.id)){
        const item=make("article","draft-preview-card"),url=imageUrl(product.image);
        if(url){const img=make("img");img.src=url;img.alt="";item.append(img);}
        const text=make("div");text.append(make("strong","",product.name));
        if(product.note)text.append(make("small","",product.note));
        text.append(productPriceNode(product));
        if(isSoldOut(product))text.append(make("span","badge off","نفد مؤقتًا"));
        item.append(text);section.append(item);
      }
      return section;
    }));
    byId("draft-preview").showModal();
  };
  window.CFAdminGrowth={setOwner(value){owner=value;roleVersion++;sourceRequest++;weekRequest++;menu=null;draft=null;setBusy(false);
    for(const id of ["sources-list","weekly-report","draft-preview-content"])byId(id).replaceChildren();},
    setImageTools(tools){imageTools=tools;},
    select(panel){if(panel==="menu-draft-panel")openDraft();if(panel==="menu-sources-panel")refreshSources();if(panel==="menu-weekly-panel")refreshWeekly();}};
})();
