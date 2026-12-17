"use strict";
(() => {
  const config = window.CF_CONFIG || {};
  const tenant = config.tenant || null;
  const schema = tenant?.schema || "public";
  const imageBucket = tenant?.imageBucket || "cf-menu-images";
  const storageKey = key => tenant ? key + ":" + tenant.slug + (tenant.branchId ? ":" + tenant.branchId : "") : key;
  function branchUrl(path, branch = tenant?.branchId) {
    const url = new URL(path,location.href);
    if (branch) url.searchParams.set("branch", branch);
    else url.searchParams.delete("branch");
    return url.href;
  }
  const preview = config.preview === true && ["localhost", "127.0.0.1", "::1"].includes(location.hostname);
  const previewMenuKey = "cinnamon-menu-preview-v1";
  const connected = !preview && /^https:\/\/[a-z0-9-]+\.supabase\.co\/?$/i.test(config.supabaseUrl || "") && !!config.supabaseKey;
  const client = connected && window.supabase ? window.supabase.createClient(config.supabaseUrl, config.supabaseKey, {
    db: { schema },
    auth: { storageKey: tenant ? "cf-menu-auth:" + tenant.slug : "cf-menu-auth", persistSession: true, autoRefreshToken: true, detectSessionInUrl: false }
  }) : null;
  const isAdmin = location.pathname.includes("/admin/") || location.pathname.endsWith("/admin");
  const root = isAdmin ? "../" : "./";
  const numberStyles = ["ar-SA-u-nu-arab", "ar-SA-u-nu-latn"].map(locale => ({
    number: new Intl.NumberFormat(locale),
    price: new Intl.NumberFormat(locale, {maximumFractionDigits:2}),
    percent: new Intl.NumberFormat(locale, {style:"percent",maximumFractionDigits:2})
  }));
  let currentStyle = numberStyles[0];
  function setEnglishNumbers(enabled) {
    currentStyle = numberStyles[!isAdmin && enabled ? 1 : 0];
  }
  const formatNumber = {format: value => currentStyle.number.format(value)};
  const formatPrice = {format: value => currentStyle.price.format(value)};
  function make(tag, className, content) {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (content !== undefined) node.textContent = content;
    return node;
  }
  function imageUrl(image) {
    if (typeof image !== "string") return null;
    if (/^local:[a-z0-9-]+\.webp$/.test(image)) return root + "assets/images/" + image.slice(6);
    if (preview && /^data:image\/webp;base64,/.test(image)) return image;
    if (client && tenant?.parentImageBucket && /^parent-storage:[a-f0-9-]+\.webp$/.test(image)) {
      return client.storage.from(tenant.parentImageBucket).getPublicUrl(image.slice(15)).data.publicUrl;
    }
    if (client && /^storage:[a-f0-9-]+\.webp$/.test(image)) return client.storage.from(imageBucket).getPublicUrl(image.slice(8)).data.publicUrl;
    return null;
  }
  function priceNode(price) {
    const node = make("span", "price");
    node.setAttribute("aria-label", formatPrice.format(price) + " ريال سعودي");
    const image = make("img");
    image.src = root + "assets/saudi-riyal.svg"; image.alt = "";
    node.append(make("span", "", formatPrice.format(price)), image);
    return node;
  }
  function configuredOfferPrice(product) {
    if (product.offer_price == null) return null;
    const price = Number(product.offer_price);
    return price >= 0 && price < Number(product.price) ? price : null;
  }
  function isSoldOut(product, now = Date.now()) {
    return !!product.sold_out_until && Date.parse(product.sold_out_until) > now;
  }
  function individualOfferPrice(product, now) {
    const price = configuredOfferPrice(product);
    if (price === null) return null;
    const local = new Date(now + 10800000);
    const time = local.toISOString().slice(11,19);
    if (product.offer_start && product.offer_end) {
      const start = product.offer_start.length === 5 ? product.offer_start + ":00" : product.offer_start;
      const end = product.offer_end.length === 5 ? product.offer_end + ":00" : product.offer_end;
      const overnight = start > end;
      if (overnight && time < end) local.setUTCDate(local.getUTCDate() - 1);
      if (!(overnight ? time >= start || time < end : time >= start && time < end)) return null;
    }
    const day = local.toISOString().slice(0,10);
    if (product.offer_from && day < product.offer_from || product.offer_through && day > product.offer_through) return null;
    if (product.offer_days?.length && !product.offer_days.includes(local.getUTCDay() || 7)) return null;
    return price;
  }
  function campaignOffer(product, now = Date.now()) {
    const campaign = product.campaign;
    if (!campaign || individualOfferPrice(product, now) !== null) return null;
    const day = new Date(now + 10800000).toISOString().slice(0,10);
    const price = campaignPrice(product.price, campaign.discount_bps);
    return day >= campaign.starts_on && day <= campaign.ends_on && price < Number(product.price) ? campaign : null;
  }
  function campaignPrice(price, bps) {
    return Math.round(Math.round(Number(price) * 100) * (10000 - bps) / 10000) / 100;
  }
  function offerPrice(product, now = Date.now()) {
    const individual = individualOfferPrice(product, now);
    if (individual !== null) return product.offer_limit && product.offer_remaining === 0 ? null : individual;
    const campaign = campaignOffer(product, now);
    return campaign ? campaignPrice(product.price, campaign.discount_bps) : null;
  }
  function effectivePrice(product) {
    return offerPrice(product) ?? Number(product.price);
  }
  function discountRate(original, discounted) {
    const originalHalalas = Math.round(Number(original) * 100);
    return 100 * (originalHalalas - Math.round(Number(discounted) * 100)) / originalHalalas;
  }
  function productPriceNode(product) {
    const discounted = offerPrice(product);
    if (discounted === null) return priceNode(product.price);
    const prices = make("span", "offer-prices");
    const current = make("span", "offer-current");
    current.append(make("span", "sr-only", "السعر بعد العرض"), priceNode(discounted));
    const before = make("del", "offer-original");
    before.append(make("span", "sr-only", "السعر قبل العرض"), priceNode(product.price));
    const rate = discountRate(product.price, discounted) / 100;
    const percent = currentStyle.percent;
    const label = rate < 0.0001 ? "خصم أقل من " + percent.format(0.0001) : "خصم " + percent.format(rate);
    prices.append(current, before, make("span", "offer-badge", label));
    const campaign = campaignOffer(product);
    if (campaign) prices.append(make("span", "offer-badge", campaign.name));
    return prices;
  }
  const digits = value => value.replace(/[٠-٩]/g, char => "٠١٢٣٤٥٦٧٨٩".indexOf(char))
    .replace(/[۰-۹]/g, char => "۰۱۲۳۴۵۶۷۸۹".indexOf(char));

  function normalizePhone(value) {
    const cleaned = digits(value).replace(/[\s()-]/g, "");
    return cleaned.replace(/^(?:\+966|00966|966)(5[0-9]{8})$/, "0$1");
  }

  function getError(error) {
    return error?.message || "تعذّر الاتصال. حاول مرة أخرى.";
  }
  async function loadMenu(owner = false) {
    if (preview) {
      const data = readPreviewMenu();
      if (window.CFMenuGrowth) {
        const remaining=CFMenuGrowth.previewRemaining(data.products);
        for (const p of data.products) if (p.offer_limit) p.offer_remaining=remaining[p.id];
      }
      if (owner) return data;
      const categories = data.categories.filter(category => category.visible);
      const allowed = new Set(categories.map(category => category.id));
      const products = data.products.filter(product => product.visible && allowed.has(product.category_id));
      const campaigns = window.CFMenuGrowth?.previewCampaigns(products) ?? {};
      for (const product of products) if (campaigns[product.id]) product.campaign = campaigns[product.id];
      return {
        categories,
        products,
        groups: data.groups.filter(group => group.visible)
      };
    }
    if (!client) throw Error("لم يتم إعداد الاتصال بـ Supabase.");
    let cats = client.from("cf_menu_categories").select("*").order("position").order("id");
    let products = client.from("cf_menu_products").select("*").order("position").order("id");
    let groups = client.from("cf_option_groups").select("*").order("position").order("id");
    if (!owner) {
      cats = cats.eq("visible", true);
      products = products.eq("visible", true);
      groups = groups.eq("visible", true);
    }
    const [a, b, c, inventory, campaigns] = await Promise.all([cats, products, groups,
      window.CFMenuGrowth ? client.rpc("cf_offer_remaining") : null,
      !owner && window.CFMenuGrowth ? client.rpc("cf_active_menu_campaigns") : null]);
    for (const result of [a, b, c, inventory, campaigns]) if (result?.error) throw result.error;
    for (const p of b.data) {
      if (p.offer_limit) p.offer_remaining = inventory?.data?.[p.id] ?? p.offer_limit;
      if (campaigns?.data?.[p.id]) p.campaign = campaigns.data[p.id];
    }
    return {categories: a.data, products: b.data, groups: c.data};
  }
  const initialCrops = [
    {id:"08a83311-842c-4566-b83c-8d15c9712896", name:"محصول إثيوبي", visible:true},
    {id:"ec6b3e2f-3096-4bbf-80ac-8edca4d64af1", name:"محصول يمني", visible:true}
  ];
  function initialMenu() {
    return migrateOptions({
      crops: initialCrops,
      categories: window.MENU_DATA.map((c,i)=>({id:c.id,name:c.name,position:i,visible:true})),
      products: window.MENU_DATA.flatMap(c=>c.items.map((p,i)=>({id:c.id+"-"+i,category_id:c.id,name:p.name,price:p.price,note:p.note||null,image:p.image?"local:"+p.image:null,position:i,visible:true,crop_ids:p.name==="قهوة V60"?initialCrops.map(crop=>crop.id):[]})))
    });
  }
  function migrateOptions(data) {
    const groupId = "d9065695-8ccd-4508-a60c-72e80bfae845";
    if (!data.groups) {
      const crops = data.crops || initialCrops;
      const links = [...new Map(data.products.filter(product => product.crop_ids?.length)
        .map(product => [[...product.crop_ids].sort().join(","), product.crop_ids])).entries()];
      data.groups = links.map(([key, ids], index) => ({
        id: index === 0 ? groupId : crypto.randomUUID(), name: index ? "المحاصيل " + (index + 1) : "المحاصيل",
        mode: "single", required: true, min_select: 1, max_select: 1, position: index, visible: true,
        legacy_key: key,
        choices: crops.filter(crop => ids.includes(crop.id)).map(crop => ({
          id: crypto.randomUUID(), name: crop.name, visible: crop.visible, extra_halalas: 0
        }))
      }));
      for (const product of data.products) {
        const key = [...(product.crop_ids || [])].sort().join(",");
        product.option_group_ids = data.groups.filter(group => group.legacy_key === key).map(group => group.id);
      }
    }
    for (const product of data.products) product.option_group_ids ??= [];
    return data;
  }
  function readPreviewMenu() {
    const saved = localStorage.getItem(previewMenuKey);
    const data = JSON.parse(saved || "null") || initialMenu();
    const before = JSON.stringify(data);
    migrateOptions(data);
    if (!saved || JSON.stringify(data) !== before) localStorage.setItem(previewMenuKey, JSON.stringify(data));
    data.categories.sort((a,b) => a.position - b.position);
    data.products.sort((a,b) => a.position - b.position);
    data.groups.sort((a,b) => a.position - b.position);
    return data;
  }
  function changePreviewMenu(collection, id, values) {
    const data = readPreviewMenu();
    const rows = data[collection];
    const index = rows.findIndex(row => row.id === id);
    if (id && index < 0) throw Error("لم يعد العنصر موجودًا.");
    const old = id ? rows[index] : null;
    const next = values ? {...old, ...values, id: id || crypto.randomUUID()} : null;
    if (!next) rows.splice(index, 1);
    else if (id) rows[index] = next;
    else rows.push(next);
    localStorage.setItem(previewMenuKey, JSON.stringify(data));
    window.CFMenuManagement?.recordPreviewChange(collection, old, next);
  }

  window.CF = {branchUrl,tenant,schema,imageBucket,storageKey,normalizePhone,client,connected,preview,previewMenuKey,changePreviewMenu,make,imageUrl,priceNode,productPriceNode,offerPrice,configuredOfferPrice,campaignOffer,campaignPrice,isSoldOut,effectivePrice,discountRate,loadMenu,initialMenu,formatNumber,formatPrice,setEnglishNumbers,getError};
})();
