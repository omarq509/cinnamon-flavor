"use strict";
(() => {
  const {client, preview} = CF;
  const keys = {feedback:"cf-feedback-preview", coupons:"cf-coupons-preview", bonus:"cf-loyalty-bonus-preview"};
  const today = (at = Date.now()) => new Intl.DateTimeFormat("sv-SE", {timeZone:"Asia/Riyadh",year:"numeric",month:"2-digit",day:"2-digit"}).format(at);
  function read(key, fallback) { return JSON.parse(localStorage.getItem(keys[key]) ?? "null") ?? fallback; }
  function write(key, value) { localStorage.setItem(keys[key], JSON.stringify(value)); }
  function unwrap(result) { if (result.error) throw result.error; return result.data; }

  async function submitFeedback(row) {
    if (!preview) return unwrap(await client.from("cf_customer_feedback").insert(row));
    const rows = read("feedback",[]);
    if (rows.some(entry => entry.id === row.id)) return;
    write("feedback", [{...row,status:"new",created_at:new Date().toISOString()}, ...rows]);
  }

  async function feedback(kind, status, page) {
    if (preview) {
      const rows = read("feedback",[]).filter(row => (!kind || row.kind===kind) && (!status || row.status===status));
      return {rows:rows.slice(page*20,page*20+20),count:rows.length};
    }
    let query = client.from("cf_customer_feedback").select("*",{count:"exact"}).order("created_at",{ascending:false}).order("id").range(page*20,page*20+19);
    if (kind) query = query.eq("kind",kind);
    if (status) query = query.eq("status",status);
    const result = await query;
    return {rows:unwrap(result),count:result.count};
  }

  async function updateFeedback(id, status) {
    if (!preview) return unwrap(await client.from("cf_customer_feedback").update({status}).eq("id",id).select("id").single());
    write("feedback", read("feedback",[]).map(row => row.id===id ? {...row,status} : row));
  }

  async function counts() {
    if (preview) return {
      complaints:read("feedback",[]).filter(row => row.kind==="complaint" && row.status!=="resolved").length,
      orders:JSON.parse(localStorage.getItem("cinnamon-orders-preview-v1")||"[]").filter(row=>row.status==="new").length
    };
    const [a,b] = await Promise.all([
      client.from("cf_customer_feedback").select("id",{count:"exact",head:true}).eq("kind","complaint").neq("status","resolved"),
      client.from("cf_orders").select("number",{count:"exact",head:true}).eq("status","new")
    ]);
    if (a.error || b.error) throw a.error || b.error;
    return {complaints:a.count,orders:b.count};
  }

  async function coupons() {
    if (preview) {
      const orders = JSON.parse(localStorage.getItem("cinnamon-orders-preview-v1")||"[]");
      return read("coupons",[]).map(row => {
        const used = orders.filter(order=>order.coupon_code===row.code);
        return {...row,orders:used.length,discount_halalas:used.reduce((sum,order)=>sum+order.coupon_discount_halalas,0)};
      });
    }
    const [a,b] = await Promise.all([client.from("cf_menu_coupons").select("*").order("starts_on",{ascending:false}),client.rpc("cf_coupon_report")]);
    const reports = new Map(unwrap(b).map(row=>[row.code,row]));
    return unwrap(a).map(row => ({...row,...reports.get(row.code)}));
  }

  async function saveCoupon(row) {
    if (!preview) return unwrap(await client.from("cf_menu_coupons").insert(row));
    const rows = read("coupons",[]);
    if (rows.some(entry=>entry.code===row.code)) throw Object.assign(Error("Duplicate"),{code:"23505"});
    write("coupons",[row,...rows]);
  }

  async function toggleCoupon(code, enabled) {
    if (!preview) return unwrap(await client.from("cf_menu_coupons").update({enabled}).eq("code",code).select("code").single());
    write("coupons",read("coupons",[]).map(row=>row.code===code ? {...row,enabled} : row));
  }

  async function quoteCoupon(code, lines) {
    const items = lines.map(item=>({product_id:item.product_id,line_halalas:CFOptions.lineTotal(item)}));
    if (!preview) return unwrap(await client.rpc("cf_quote_menu_coupon",{p_code:code,p_lines:items}));
    const day = today();
    const row = read("coupons",[]).find(row=>row.code===code && row.enabled && row.starts_on<=day && row.ends_on>=day);
    if (!row) throw Error("CF_COUPON_INVALID");
    const eligible = items.reduce((sum,item)=>sum+(row.product_ids.length && !row.product_ids.includes(item.product_id) ? 0 : item.line_halalas),0);
    if (!eligible) throw Error("CF_COUPON_ITEMS");
    return Math.round(eligible*row.discount_bps/10000);
  }

  const noBonus = {loyalty_bonus_multiplier:1,loyalty_bonus_start:null,loyalty_bonus_end:null};
  async function bonus() {
    if (preview) return read("bonus",noBonus);
    return unwrap(await client.from("cf_site_settings").select(Object.keys(noBonus).join(",")).eq("id",true).single());
  }
  async function saveBonus(row) {
    if (preview) return write("bonus",row);
    return unwrap(await client.from("cf_site_settings").update(row).eq("id",true).select("id").single());
  }
  function previewMultiplier(at) {
    const row = read("bonus",noBonus), day = today(at);
    return CFLoyalty.settings().enabled && row.loyalty_bonus_start && row.loyalty_bonus_start<=day && day<=row.loyalty_bonus_end ? row.loyalty_bonus_multiplier : 1;
  }

  window.CFPremium = {today, submitFeedback, feedback, updateFeedback, counts, coupons, saveCoupon, toggleCoupon, quoteCoupon, bonus, saveBonus, previewMultiplier};
})();
