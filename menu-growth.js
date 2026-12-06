"use strict";
(() => {
  const {client,preview} = CF;
  const siteDay = now => new Date(now+10800000).toISOString().slice(0,10);
  const sourceKey = "cf-menu-source-session";
  const defaultSources = [{code:"tables",name:"الطاولات"},{code:"instagram",name:"إنستغرام"},{code:"counter",name:"الكاونتر"}];
  function stored(key,fallback) {
    try { return JSON.parse(localStorage.getItem(key)) ?? fallback; } catch { return fallback; }
  }
  function persist(key,value) { localStorage.setItem(key,JSON.stringify(value)); }
  async function rpc(name,args) {
    if (!client) throw Error("الاتصال غير متاح.");
    const {data,error} = await client.rpc(name,args);
    if (error) throw error;
    return data;
  }
  let attributed = null, visitDay;
  function source() {
    const requested=new URLSearchParams(location.search).get("src");
    if (requested && /^[a-z0-9][a-z0-9-]{0,39}$/.test(requested)) {
      if (!preview || stored("cf-menu-sources-preview",defaultSources).some(row=>row.code===requested)) return requested;
    }
    try { return attributed || sessionStorage.getItem(sourceKey); } catch { return attributed; }
  }
  async function trackSource() {
    if (!preview && !client) return;
    const requested = new URLSearchParams(location.search).get("src");
    let code = requested;
    try { if (!code) code = sessionStorage.getItem(sourceKey); } catch {}
    if (!code || !/^[a-z0-9][a-z0-9-]{0,39}$/.test(code)) return;
    const day = siteDay(Date.now());
    if (visitDay === day && attributed === code) return;
    let visitor = stored("cf-menu-source-visitor",null);
    if (!visitor || !/^[a-f0-9-]{36}$/.test(visitor)) {
      visitor = crypto.randomUUID();
      try { persist("cf-menu-source-visitor",visitor); } catch {}
    }
    let valid;
    if (preview) {
      valid = stored("cf-menu-sources-preview",defaultSources).some(row=>row.code===code);
      if (valid) {
        const rows=stored("cf-menu-visits-preview",[]);
        if (!rows.some(r=>r.code===code&&r.day===day&&r.visitor===visitor)) persist("cf-menu-visits-preview",[...rows,{code,day,visitor}]);
      }
    } else valid = await rpc("cf_record_menu_source",{p_source:code,p_visitor:visitor});
    if (valid) {
      attributed = code;
      visitDay = day;
      try { sessionStorage.setItem(sourceKey,code); } catch {}
    }
  }
  function offerStamp(product, now = Date.now()) {
    let day = siteDay(now);
    const time = new Date(now+10800000).toISOString().slice(11,16);
    if (!product.offer_start && !product.offer_days?.length) day = product.offer_from || "0001-01-01";
    else if (product.offer_start > product.offer_end && time < product.offer_end.slice(0,5)) day = siteDay(now-86400000);
    return JSON.stringify([day,product.offer_price,product.offer_start,product.offer_end,product.offer_days,product.offer_from,product.offer_through]);
  }
  function previewRemaining(products) {
    const orders=CFOrders.previewOrders();
    return Object.fromEntries(products.filter(p=>p.offer_limit).map(p=>{
      const stamp=offerStamp(p);
      const used=orders.flatMap(o=>o.items).reduce((sum,i)=>sum+(i.product_id===p.id&&i.offer_stamp===stamp?i.offer_units||0:0),0);
      return [p.id,Math.max(p.offer_limit-used,0)];
    }));
  }
  async function sources(days) {
    if (!preview) return rpc("cf_menu_sources_report",{p_days:days});
    const since=siteDay(Date.now()-(days-1)*86400000);
    const visits=stored("cf-menu-visits-preview",[]).filter(r=>r.day>=since);
    const orders=CFOrders.previewOrders().filter(o=>o.source!=="cashier"&&siteDay(Date.parse(o.created_at))>=since);
    return [...stored("cf-menu-sources-preview",defaultSources).map(s=>({...s,visits:visits.filter(v=>v.code===s.code).length,orders:orders.filter(o=>o.menu_source===s.code).length})),
      {code:null,name:"مباشر أو دون مصدر",visits:null,orders:orders.filter(o=>!o.menu_source).length}];
  }
  async function saveSource(code,name) {
    if (!preview) return rpc("cf_save_menu_source",{p_code:code,p_name:name});
    const rows=stored("cf-menu-sources-preview",defaultSources);
    persist("cf-menu-sources-preview",[...rows.filter(r=>r.code!==code),{code,name}]);
  }
  async function weekly(offset) {
    if (!preview) return rpc("cf_weekly_menu_report",{p_offset:offset});
    const today=new Date(Date.parse(siteDay(Date.now())+"T00:00:00+03:00"));
    const start=Number(today)-(new Date(Number(today)+10800000).getUTCDay()+offset*7)*86400000;
    const days=Array.from({length:7},(_,i)=>({day:siteDay(start+i*86400000),orders:0,prior_orders:0}));
    const products=new Map(),offers=new Map();
    for (const order of CFOrders.previewOrders()) {
      const index=Math.floor((Date.parse(order.created_at)-start)/86400000);
      if (index < -7 || index >= 7 || order.source==="cashier") continue;
      const older=index<0;
      days[older?index+7:index][older?"prior_orders":"orders"]++;
      const seen=new Set(),seenOffers=new Set();
      for (const item of order.items) {
        const id=item.product_id || item.name;
        if (!older) {
          const product=products.get(id)||{name:item.name,units:0,orders:0};
          product.units+=item.quantity;
          if (!seen.has(id)) product.orders++;
          products.set(id,product); seen.add(id);
        }
        if (item.offer_units>0) {
          const key=JSON.stringify([id,item.offer_revision??null,item.base_halalas]);
          const offer=offers.get(key)||{name:item.name,offer_price_halalas:item.base_halalas,units:0,orders:0,prior_orders:0};
          if (!older) offer.units+=item.offer_units;
          if (!seenOffers.has(key)) offer[older?"prior_orders":"orders"]++;
          offers.set(key,offer); seenOffers.add(key);
        }
      }
    }
    return {start:days[0].day,end:days[6].day,days,orders:days.reduce((n,d)=>n+d.orders,0),prior_orders:days.reduce((n,d)=>n+d.prior_orders,0),
      products:[...products.values()].sort((a,b)=>b.units-a.units).slice(0,10),offers:[...offers.values()].sort((a,b)=>b.orders-a.orders)};
  }
  const draftKey="cf-menu-draft-preview";
  async function getDraft() {
    return preview ? stored(draftKey,{revision:0,changes:[]}) : rpc("cf_get_menu_draft");
  }
  async function saveDraft(revision,changes) {
    if (!preview) return rpc("cf_save_menu_draft",{p_revision:revision,p_changes:changes});
    if ((await getDraft()).revision!==revision) throw Error("CF_DRAFT_CONFLICT");
    const result={revision:revision+1,changes};
    persist(draftKey,result);
    return result;
  }
  async function publishDraft(revision) {
    if (!preview) return rpc("cf_publish_menu_draft",{p_revision:revision});
    const draft=await getDraft();
    if (draft.revision!==revision) throw Error("CF_DRAFT_CONFLICT");
    const menu=await CF.loadMenu(true);
    for (const entry of draft.changes) {
      const row=menu[entry.kind].find(p=>p.id===entry.id);
      if (!row || Object.keys(entry.values).some(k=>JSON.stringify(row[k]??null)!==JSON.stringify(entry.base[k]))) throw Error("CF_DRAFT_CONFLICT");
    }
    for (const entry of draft.changes) CF.changePreviewMenu(entry.kind,entry.id,entry.values);
    await saveDraft(revision,[]);
    return draft.changes.length;
  }
  window.CFMenuGrowth={rpc,source,trackSource,offerStamp,previewRemaining,sources,saveSource,weekly,getDraft,saveDraft,publishDraft};
})();
