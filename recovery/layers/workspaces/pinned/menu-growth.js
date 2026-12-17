"use strict";
(() => {
  const {client,preview} = CF;
  const siteDay = now => new Date(now+10800000).toISOString().slice(0,10);
  const sourceKey = CF.tenant?.branchId ? CF.storageKey("cf-menu-source-session") : "cf-menu-source-session";
  const defaultSources = [{code:"tables",name:"الطاولات",kind:"table"},{code:"instagram",name:"إنستغرام",kind:"other"},{code:"counter",name:"الكاونتر",kind:"counter"}];
  const campaignsKey = "cf-menu-campaigns-preview";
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
  let attributed = null;
  function tableNumber(code) {
    const match = typeof code === "string" && /^seat-([1-9][0-9]{0,2})-[0-9a-f]{16}$/.exec(code);
    return match ? Number(match[1]) : null;
  }

  async function confirmedTable() {
    if (!tableNumber(source())) return null;
    try { await trackSource(); } catch { return null; }
    return tableNumber(attributed);
  }

  async function addTables(count) {
    if (!Number.isInteger(count) || count < 1 || count > 100) throw Error("CF_TABLE_QR_COUNT");
    if (!preview) return rpc("cf_add_table_qr", {p_count: count});
    const key = "cf-menu-sources-preview";
    const rows = stored(key, defaultSources);
    const last = Math.max(0, ...rows.map(row => tableNumber(row.code) || 0));
    if (last + count > 999) throw Error("CF_TABLE_QR_LIMIT");
    const additions = Array.from({length: count}, (_, index) => {
      const number = last + index + 1;
      return {name: "طاولة " + number, kind: "table",
        code: "seat-" + number + "-" + crypto.randomUUID().replaceAll("-", "").slice(0,16)};
    });
    persist(key, [...rows, ...additions]);
    return count;
  }

  function previewSourceActive(code) {
    return stored("cf-menu-sources-preview",defaultSources).some(row=>row.code===code && row.active!==false);
  }
  function source() {
    const params = new URLSearchParams(location.search);
    const requested = params.get("src");
    if (!requested && params.get("branch") === "main") return null;
    let code = requested;
    if (!code) {
      try { code = attributed || sessionStorage.getItem(sourceKey); }
      catch { code = attributed; }
    }
    if (!code || !/^[a-z0-9][a-z0-9-]{0,39}$/.test(code)) return null;
    return !preview || previewSourceActive(code) ? code : null;
  }
  async function trackSource() {
    if (!preview && !client) return;
    const params = new URLSearchParams(location.search);
    const requested = params.get("src");
    if (!requested && params.get("branch") === "main") {
      attributed = null;
      try { sessionStorage.removeItem(sourceKey); } catch {}
      return;
    }
    let code = requested;
    try { if (!code) code = sessionStorage.getItem(sourceKey); } catch {}
    if (!code || !/^[a-z0-9][a-z0-9-]{0,39}$/.test(code)) return;
    const day = siteDay(Date.now());
    let visitor = stored("cf-menu-source-visitor",null);
    if (!visitor || !/^[a-f0-9-]{36}$/.test(visitor)) {
      visitor = crypto.randomUUID();
      try { persist("cf-menu-source-visitor",visitor); } catch {}
    }
    let valid;
    if (preview) {
      valid = previewSourceActive(code);
      if (valid) {
        const rows=stored("cf-menu-visits-preview",[]);
        const matches = row => row.code === code && row.day === day && row.visitor === visitor;
        if (!rows.some(row => matches(row) && CFSettings.statistics.includes(row.recorded_at))) {
          persist("cf-menu-visits-preview", [...rows.filter(row => !matches(row)), {code,day,visitor,recorded_at:new Date().toISOString()}]);
        }
      }
    } else valid = await rpc("cf_record_menu_source",{p_source:code,p_visitor:visitor});
    if (valid) {
      attributed = code;
      try { sessionStorage.setItem(sourceKey,code); } catch {}
    } else {
      attributed = null;
      try { sessionStorage.removeItem(sourceKey); } catch {}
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
    const resetAt = CFSettings.statistics.previewReset();
    const visitHistory=stored("cf-menu-visits-preview",[]);
    const orderHistory=CFOrders.previewOrders();
    const visits=visitHistory.filter(r=>r.day>=since && CFSettings.statistics.includes(r.recorded_at, resetAt));
    const orders=orderHistory.filter(o=>o.source!=="cashier" && siteDay(Date.parse(o.created_at))>=since &&
      CFSettings.statistics.includes(o.created_at, resetAt));
    return [...stored("cf-menu-sources-preview",defaultSources).map(s=>({...s,
      has_history:visitHistory.some(v=>v.code===s.code)||orderHistory.some(o=>o.menu_source===s.code),
      visits:visits.filter(v=>v.code===s.code).length,orders:orders.filter(o=>o.menu_source===s.code).length})),
      {code:null,name:"مباشر أو دون مصدر",visits:null,orders:orders.filter(o=>!o.menu_source).length}];
  }
  async function createSource(kind,name) {
    if (!preview) return rpc("cf_create_menu_source",{p_kind:kind,p_name:name});
    const code = kind + "-" + crypto.randomUUID().replaceAll("-", "");
    persist("cf-menu-sources-preview",[...stored("cf-menu-sources-preview",defaultSources),{code,name,kind}]);
    return code;
  }
  async function changeSource(code,restore) {
    if (!preview) return rpc("cf_change_menu_source",{p_code:code,p_restore:restore});
    const key="cf-menu-sources-preview", rows=stored(key,defaultSources);
    if (!rows.some(row=>row.code===code)) throw Error("CF_MENU_SOURCE");
    const hasHistory=stored("cf-menu-visits-preview",[]).some(v=>v.code===code)
      || CFOrders.previewOrders().some(order=>order.menu_source===code);
    if (!restore && !hasHistory) {
      persist(key,rows.filter(row=>row.code!==code));
      return "deleted";
    }
    persist(key,rows.map(row=>row.code===code?{...row,active:restore}:row));
    return restore?"restored":"archived";
  }
  async function campaigns() {
    return preview ? stored(campaignsKey,[]) : rpc("cf_menu_campaigns_admin");
  }
  async function createCampaign(values) {
    if (!preview) return rpc("cf_create_menu_campaign",{
      p_name:values.name,p_scope:values.scope,p_products:values.product_ids,p_category:values.category_id,
      p_discount_bps:values.discount_bps,p_start:values.starts_on,p_end:values.ends_on
    });
    const id = crypto.randomUUID();
    persist(campaignsKey,[{...values,id,enabled:true,created_at:new Date().toISOString()},...stored(campaignsKey,[])]);
    return id;
  }
  async function setCampaign(id,enabled) {
    if (!preview) return rpc("cf_set_menu_campaign",{p_id:id,p_enabled:enabled});
    persist(campaignsKey,stored(campaignsKey,[]).map(row=>row.id===id?{...row,enabled}:row));
  }
  async function deleteCampaign(id) {
    if (!preview) return rpc("cf_delete_menu_campaign",{p_id:id});
    persist(campaignsKey,stored(campaignsKey,[]).filter(row=>row.id!==id));
  }
  function campaignMatches(product,campaign) {
    return campaign.scope==="all" || campaign.category_id===product.category_id || campaign.product_ids.includes(product.id);
  }
  function previewCampaigns(products) {
    const priority = {products:0,category:1,all:2};
    const day = siteDay(Date.now());
    const active = stored(campaignsKey,[]).filter(row=>row.enabled && row.starts_on<=day && row.ends_on>=day)
      .sort((a,b)=>priority[a.scope]-priority[b.scope] || b.created_at.localeCompare(a.created_at) || b.id.localeCompare(a.id));
    return Object.fromEntries(products.flatMap(product=>{
      const campaign = active.find(row=>campaignMatches(product,row));
      return campaign ? [[product.id,campaign]] : [];
    }));
  }
  async function weekly(offset) {
    if (!preview) return rpc("cf_weekly_menu_report",{p_offset:offset});
    const today=new Date(Date.parse(siteDay(Date.now())+"T00:00:00+03:00"));
    const start=Number(today)-(new Date(Number(today)+10800000).getUTCDay()+offset*7)*86400000;
    const days=Array.from({length:7},(_,i)=>({day:siteDay(start+i*86400000),orders:0,prior_orders:0}));
    const products=new Map(),offers=new Map();
    const resetAt = CFSettings.statistics.previewReset();
    for (const order of CFOrders.previewOrders()) {
      const index=Math.floor((Date.parse(order.created_at)-start)/86400000);
      if (index < -7 || index >= 7 || order.source==="cashier" || !CFSettings.statistics.includes(order.created_at, resetAt)) continue;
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
  window.CFMenuGrowth={rpc,source,trackSource,tableNumber,confirmedTable,addTables,offerStamp,previewRemaining,sources,createSource,changeSource,weekly,campaigns,createCampaign,setCampaign,deleteCampaign,campaignMatches,previewCampaigns,campaignsKey,siteDay};
})();
