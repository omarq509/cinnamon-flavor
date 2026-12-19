"use strict";
(() => {
  const config = window.CF_CONFIG || {};
  const preview = config.preview === true && ["localhost", "127.0.0.1", "::1"].includes(location.hostname);
  const previewMenuKey = "cinnamon-menu-preview-v1";
  const connected = !preview && /^https:\/\/[a-z0-9-]+\.supabase\.co\/?$/i.test(config.supabaseUrl || "") && !!config.supabaseKey;
  const client = connected && window.supabase ? window.supabase.createClient(config.supabaseUrl, config.supabaseKey, {
    auth: { storageKey: "cf-menu-auth", persistSession: true, autoRefreshToken: true, detectSessionInUrl: false }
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
    if (client && /^storage:[a-f0-9-]+\.webp$/.test(image)) return client.storage.from("cf-menu-images").getPublicUrl(image.slice(8)).data.publicUrl;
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

  window.CF = {normalizePhone,client,connected,preview,previewMenuKey,changePreviewMenu,make,imageUrl,priceNode,productPriceNode,offerPrice,configuredOfferPrice,campaignOffer,campaignPrice,isSoldOut,effectivePrice,discountRate,loadMenu,initialMenu,formatNumber,formatPrice,setEnglishNumbers,getError};
})();

;(()=>{async function activate(){
 const cfg=window.CF_CONFIG,slug=location.hostname.split('.')[0],cf=window.CF;
 if(!cf||!cfg||location.hostname!==slug+'.menulak.site'||(cfg.tenant?cfg.tenant.slug!==slug:slug!=='cinnamon-flavor'))return;
 const r=await fetch(cfg.supabaseUrl+'/rest/v1/rpc/ml4i_runtime',{method:'POST',headers:{apikey:cfg.supabaseKey,'Content-Type':'application/json'},body:JSON.stringify({p_slug:slug}),credentials:'omit',cache:'no-store'});
 if(!r.ok)return;
 const state=await r.json();
 if(state?.slug!==slug||state.engine!=='rc3')return;
 const $=s=>document.querySelector(s),make=(tag,txt)=>{const el=document.createElement(tag);el.textContent=txt;return el};
 const root=document.documentElement;root.dataset.menulak='4-RC3';root.dataset.mlTheme=state.theme;
 const style=make('style',`
 .ml4tools{display:flex;align-items:center;gap:10px;margin:14px auto;flex-wrap:wrap;font:inherit}
 .ml4tools input,.ml4tools select,.ml4link{font:inherit;padding:10px 14px;border:1px solid #8886;border-radius:14px;color:inherit;background:transparent;text-decoration:none}
 .ml4tools input{flex:1;min-width:130px}
 [data-ml-theme=luxury] body:not(:has(#dashboard)){background:#f6f3ea;color:#18382e}
 [data-ml-theme=luxury] #products{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(220px,100%),1fr));gap:16px}
 [data-ml-theme=luxury] #products .card{border-radius:22px;background:#fff;color:#18382e;box-shadow:0 6px 22px #17382a12;overflow:hidden;flex-direction:column}
 [data-ml-theme=luxury] #products .product-photo{width:100%;aspect-ratio:5/3;height:auto}
 [data-ml-theme=cinnamon] #products .card{border-radius:16px;border:1px solid #99886c44}
 #ml4progress{width:100%;accent-color:#22664e;height:10px}
 `);document.head.append(style);
 const dash=$('#dashboard');
 if(dash){
  const bar=make('div','');bar.className='ml4tools';
  const add=(label,url)=>{const a=make('a',label);a.href=url;a.className='ml4link';bar.append(a)};
  add('عرض المنيو', '/'+location.search);
  if(slug==='omar-cafe'&&!cfg.tenant?.branchId){let version=0;const ownerLink=async()=>{const n=++version;bar.querySelector('a[href="/appearance.html"]')?.remove();if(dash.hidden)return;const {data}=await cf.client.rpc('p4h_access',{p_branch:null});if(n===version&&['primary_owner','owner'].includes(data?.staff?.role)&&data.features?.customization&&data.staff.permissions.includes('menu_settings'))add('تخصيص المظهر','/appearance.html')};new MutationObserver(ownerLink).observe(dash,{attributes:true,attributeFilter:['hidden']});ownerLink()}
  const q=make('input','');q.placeholder='بحث في أقسام اللوحة';q.type='search';
  const results=make('div','');q.oninput=()=>{results.replaceChildren();if(!q.value.trim())return;
   for(const b of [...dash.querySelectorAll('nav button, [data-panel], [role=tab]')].filter(b=>b.offsetWidth&&!b.disabled&&b.textContent.includes(q.value.trim())).slice(0,6)){
    const a=make('button',b.textContent.trim());a.type='button';a.className='ml4link';a.onclick=()=>{results.replaceChildren();q.value='';b.click()};results.append(a)
   }};
  bar.append(q,results);dash.prepend(bar);return
 }
 const status=$('#tracking-status');
 if(status){
  const p=make('progress','');p.id='ml4progress';p.max=4;p.setAttribute('aria-label','حالة الطلب');
  const show=()=>{const stage=status.closest('.tracking-content')?.dataset.state;const step=({new:1,preparing:2,ready:3,delivered:4})[stage];p.hidden=!step;p.value=step||0};
  status.after(p);show();new MutationObserver(show).observe(status,{childList:true,subtree:true,characterData:true});return
 }
 const grid=$('#products');if(!grid)return;
 const bar=make('div',''),input=make('input',''),sort=make('select','');bar.className='ml4tools';
 input.placeholder='ابحث في القسم';input.type='search';sort.setAttribute('aria-label','ترتيب الأصناف');
 for(const [k,v] of Object.entries({catalog:'ترتيب المنشأة',name:'الاسم',low:'الأقل سعرًا',high:'الأعلى سعرًا'}))sort.add(new Option(v,k));
 const msg=make('small','');bar.append(input,sort,msg);grid.before(bar);
 const frame=()=>false; const orderMenuProducts=d=>{
  const order=frame()?new URLSearchParams(location.search).get('sort'):d.custom?.order
  if(!['name','low','high'].includes(order))return
  const collator=new Intl.Collator('ar',{numeric:true})
  const groups=new Map()
  for(const p of d.products){
   if(!groups.has(p.c))groups.set(p.c,[])
   groups.get(p.c).push(p)
  }
  for(const rows of groups.values())rows.sort((a,b)=>order==='name'?collator.compare(a.name,b.name):order==='low'?a.p-b.p:b.p-a.p)
  d.products=[...groups.values()].flat()
 }

 // Derived from the pinned Omar Worker, synchronized with SQL menu_effective_price.
// Prices are in riyals at this boundary.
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
    const time = local.toISOString().slice(11,23)+'000';
    const normalizeTime=s=>(s.length===5?s+':00':s).split('.')[0]+'.'+(s.split('.')[1]||'').padEnd(6,'0');
    if (product.offer_start && product.offer_end) {
      const start = normalizeTime(product.offer_start);
      const end = normalizeTime(product.offer_end);
      const overnight = start > end;
      if (overnight && time < end) local.setUTCDate(local.getUTCDate() - 1);
      if (start!==end && !(overnight ? time >= start || time < end : time >= start && time < end)) return null;
    }
    const day = local.toISOString().slice(0,10);
    if (product.offer_from && day < product.offer_from || product.offer_through && day > product.offer_through) return null;
    if (product.offer_days!=null && !product.offer_days.includes(local.getUTCDay() || 7)) return null;
    return price;
  }
  function campaignOffer(product, now = Date.now()) {
    const campaign = product.campaign;
    if (!campaign || individualOfferPrice(product, now) !== null) return null;
    const day = new Date(now + 10800000).toISOString().slice(0,10);
    if(!Number.isInteger(campaign.discount_bps)||campaign.discount_bps<=0||campaign.discount_bps>10000)return null;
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
const money=n=>{
 const match=typeof n==='string'||typeof n==='number'?String(n).match(/^(\d+)(?:\.(\d{1,2})0*)?$/):null;
 if(!match)throw Error('price');
 const v=Number(match[1])*100+Number((match[2]||'').padEnd(2,'0'));
 if(!Number.isSafeInteger(v)||v>2147483647)throw Error('price');
 return v;
};
function normalize(rows,now=Date.now()){
 const {categories,products,groups,overrides,stock,remaining,campaigns,bucket,url}=rows;
 const rules=new Map(overrides.map(r=>[r.product+'/'+r.grp,r.choices]));
 const byCategory=new Map(categories.filter(c=>!c.ml_archived&&c.visible).map(c=>[c.id,[]]));
 for(const p of products){
  const list=byCategory.get(p.category_id);
  if(!list||p.ml_archived||!p.visible)continue;
  const left=stock[p.id]?.remaining??null;
  const balance=remaining[p.id]??p.offer_limit;
  if(left!=null&&(!Number.isSafeInteger(left)||left<0))throw Error('invalid stock');
  if(p.offer_limit!=null&&(!Number.isSafeInteger(p.offer_limit)||p.offer_limit<1||
     !Number.isSafeInteger(balance)||balance<0||balance>p.offer_limit))throw Error('invalid offer inventory');
  const special=offerPrice({...p,offer_remaining:balance,campaign:campaigns[p.id]},now);
  const options=groups.filter(g=>g.visible&&p.option_group_ids?.includes(g.id)).map(g=>{
   const choices=rules.get(p.id+'/'+g.id)??g.choices;
   return {id:g.id,title:g.name,min:g.required?Math.max(1,g.min_select):g.min_select,max:g.max_select,required:g.required,
    choices:choices.filter(c=>c.visible).map(c=>({id:c.id,name:c.name,selected:c.selected===true||c.default===true,paused:c.paused===true,extra_halalas:c.extra_halalas}))};
  });
  const photo=/^storage:[a-f0-9-]+\.webp$/.test(p.image)?url+'/storage/v1/object/public/'+bucket+'/'+p.image.slice(8):
    /^local:[a-z0-9-]+\.webp$/.test(p.image)?'/assets/images/'+p.image.slice(6):null;
  list.push({key:p.id,c:p.category_id,name:p.name,desc:p.note||'',name_en:p.name_en||'',photo,p:money(special??p.price),was:special===null?null:money(p.price),
   showOffer:p.show_offer_remaining===true,offerLimit:p.offer_limit,offerLeft:special!==null&&p.offer_limit&&individualOfferPrice(p,now)!==null?(remaining[p.id]??p.offer_limit):null,left,
   paused:isSoldOut(p,now)||left===0||options.some(g=>g.required&&g.choices.filter(c=>!c.paused).length<g.min),groups:options});
 }
 return categories.flatMap(c=>(byCategory.get(c.id)||[]).map(p=>({...p,section:c.name})));
}

 const tabs=$('#tabs'),title=$('#category-title'),count=$('#count');
 input.placeholder='ابحث في المنيو';
 const attach=()=>{
  const ctx=window.ml4iCatalog;
  if(!ctx||!tabs||!title||!count)return;
  function render(){
   const data=ctx.data(),selected=ctx.selected(),query=input.value.trim().toLowerCase();
   const category=data.categories.find(x=>x.id===selected);
   if(!category)return;
   const raw=new Map(data.products.map(p=>[p.id,p]));
   const rows=normalize({...data,groups:data.groups||[],overrides:[],stock:{},remaining:Object.fromEntries(data.products.map(p=>[p.id,p.offer_remaining])),campaigns:Object.fromEntries(data.products.map(p=>[p.id,p.campaign])),bucket:cfg.tenant?.imageBucket||'cf-menu-images',url:cfg.supabaseUrl});
   const view={custom:{order:sort.value},products:rows.filter(p=>query?[p.name,p.name_en,p.desc,p.section].join(' ').toLowerCase().includes(query):p.c===selected)};
   orderMenuProducts(view);
   const cards=view.products.map(p=>{const card=ctx.card(raw.get(p.key));card.dataset.mlProduct=p.key;return card});
   if(!cards.length)cards.push(make('p',query?'لا توجد نتائج':'لا توجد أصناف في هذا القسم'));
   grid.replaceChildren(...cards);title.textContent=query?'نتائج البحث':category.name;
   count.textContent=cf.formatNumber.format(view.products.length)+' أصناف';
   grid.dataset.engine='rc3'
  }
  const refresh=()=>{try{render()}catch{delete grid.dataset.engine;ctx.original()}};
  input.oninput=sort.onchange=refresh;tabs.addEventListener('click',()=>{input.value=''},true);
  ctx.refresh=refresh;refresh()
 };
 if(window.ml4iCatalog)attach();else window.addEventListener('ml4ready',attach,{once:true})

}
 if(document.readyState==='loading')document.addEventListener('DOMContentLoaded',()=>activate().catch(()=>{}));else activate().catch(()=>{})
})();
