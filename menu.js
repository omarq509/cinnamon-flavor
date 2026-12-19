"use strict";
(async () => {
  const {make,imageUrl,productPriceNode,offerPrice,loadMenu,initialMenu,formatNumber,client}=CF;
  const tabs=document.querySelector("#tabs"), grid=document.querySelector("#products"), heading=document.querySelector("#category-title"), count=document.querySelector("#count"), message=document.querySelector("#menu-message");
  const offerSection = document.querySelector("#offers-section");
  const offerGrid = document.querySelector("#offer-products");
  const offerCount = document.querySelector("#offers-count");
  let data,selected,checkout,productState,detailProductId;
  const productDetails = document.querySelector("#product-details-dialog");
  const whatsappLink = document.querySelector("#footer-whatsapp");
  const footerLinks = document.querySelector("#footer-cafe-links");
  let contactRevision = 0;
  let renderedContacts;
  async function refreshContacts() {
    if (document.hidden) return;
    const revision = ++contactRevision;
    try {
      const contacts = await CFSettings.contacts.load();
      if (revision !== contactRevision) return;
      const snapshot = JSON.stringify(contacts);
      if (snapshot === renderedContacts) return;
      let phone;
      try { phone = CFSettings.contacts.normalize("whatsapp_phone", contacts.whatsapp_phone); }
      catch { phone = null; }
      whatsappLink.hidden = !phone;
      if (phone) {
        const displayPhone = "+" + phone;
        whatsappLink.href = "https://wa.me/" + phone;
        whatsappLink.setAttribute("aria-label", "تواصل مع المقهى عبر واتساب " + displayPhone);
        document.querySelector("#footer-whatsapp-number").textContent = displayPhone;
      } else {
        whatsappLink.removeAttribute("href");
      }

      const links = CFSettings.contacts.links(contacts);
      footerLinks.replaceChildren(...links.map(({label, value, href, external}) => {
        const link = make("a", "footer-cafe-link", label);
        link.href = href;
        if (value) link.append(make("bdi", "", value));
        if (external) {
          link.target = "_blank";
          link.rel = "noopener noreferrer";
        }
        return link;
      }));
      footerLinks.hidden = links.length === 0;
      renderedContacts = snapshot;
    } catch {}
  }
  refreshContacts();
  CFMenuGrowth.trackSource().catch(() => {});
  window.addEventListener("focus", () => {
    CFMenuGrowth.trackSource().catch(() => {});
    refreshContacts();
  });
  document.addEventListener("visibilitychange", refreshContacts);
  window.addEventListener("online", refreshContacts);
  if (CF.preview) window.addEventListener("storage", event => {
    if (event.key === CFSettings.contacts.previewKey) refreshContacts();
  });
  const previewBanner = document.querySelector("#preview-banner");
  previewBanner.hidden = !CF.preview;
  const viewer=document.querySelector("#image-viewer"), largeImage=document.querySelector("#image-viewer-photo");
  let photoTrigger=null;
  function openPhoto(img,trigger) {
    if(viewer.open)return;
    photoTrigger=trigger;
    largeImage.src=img.currentSrc||img.src;
    largeImage.alt=img.alt;
    viewer.showModal();
    document.documentElement.classList.add("photo-viewer-open");
  }
  viewer.addEventListener("click",event=>{
    if(event.target!==largeImage)viewer.close();
  });
  viewer.addEventListener("close",()=>{
    document.documentElement.classList.remove("photo-viewer-open");
    largeImage.removeAttribute("src");
    largeImage.alt="";
    if(photoTrigger?.isConnected)photoTrigger.focus({preventScroll:true});
    photoTrigger=null;
  });
  function temporalState() {
    return data.products.map(product => [offerPrice(product), CF.isSoldOut(product), CF.campaignOffer(product)?.id]).join("|");
  }
  function offerRemainingText(product) {
    if (!product?.offer_limit || product.show_offer_remaining === false || CF.isSoldOut(product) || CF.campaignOffer(product)) return "";
    const price = offerPrice(product);
    const remaining = product.offer_remaining ?? product.offer_limit;
    if (price === null || remaining <= 0) return "";
    return "متبقي " + formatNumber.format(remaining) + (price === 0 ? " من العرض المجاني" : " من العرض");
  }
  function updateDetailRemaining() {
    if (!productDetails.open) return;
    const badge = productDetails.querySelector(".offer-remaining");
    const product = data.products.find(item => item.id === detailProductId);
    badge.textContent = offerRemainingText(product);
    badge.hidden = !badge.textContent;
    if (product) productDetails.querySelector(".detail-current-price").replaceChildren(productPriceNode(product));
  }
  function display() {
    productState = temporalState();
    checkout?.updateDock();
    updateDetailRemaining();
    const visibleCategories = new Set(data.categories.map(category => category.id));
    const offers = CFSettings.offers.enabled()
      ? data.products.filter(product => visibleCategories.has(product.category_id) && !CF.isSoldOut(product) && offerPrice(product) !== null)
      : [];
    offerSection.hidden = !offers.length;
    offerCount.textContent = formatNumber.format(offers.length) + " أصناف";
    offerGrid.replaceChildren(...offers.map(productCard));
    const c=data.categories.find(c=>c.id===selected) || data.categories[0];
    if (!c) { heading.textContent="المنيو"; grid.replaceChildren(make("p","empty","لا توجد أصناف متاحة حاليًا.")); count.textContent=""; tabs.replaceChildren(); return; }
    selected=c.id;
    tabs.replaceChildren(...data.categories.map(c=>{
      const b=make("button","tab"+(c.id===selected?" selected":""),c.name);
      b.type="button"; b.setAttribute("aria-pressed",String(c.id===selected));
      b.addEventListener("click",()=>{selected=c.id;display();tabs.querySelector(".selected")?.scrollIntoView({block:"nearest",inline:"nearest"});if(location.hash!=="#"+encodeURIComponent(c.id))history.replaceState(null,"","#"+encodeURIComponent(c.id));});
      return b;
    }));
    if(window.ml4iCatalog?.refresh){window.ml4iCatalog.refresh();return}
    heading.textContent=c.name;
    const products=data.products.filter(p=>p.category_id===selected);
    count.textContent=formatNumber.format(products.length)+" أصناف";
    grid.replaceChildren(...products.map(productCard));
    if(!products.length)grid.append(make("p","empty","لا توجد أصناف متاحة في هذا القسم حاليًا."));
  }
  function productCard(p) {
    const card=make("article","card"), url=imageUrl(p.image);
    if(url){
      const photo=make("button","product-photo");
      photo.type="button";
      photo.setAttribute("aria-label","تكبير صورة "+p.name);
      photo.setAttribute("aria-haspopup","dialog");
      const img=make("img","product-image");
      img.src=url;img.alt=p.name;img.loading="lazy";img.decoding="async";
      img.onerror=()=>{photo.remove();card.classList.add("no-photo");};
      const zoom=make("span","photo-zoom");
      zoom.setAttribute("aria-hidden","true");
      zoom.innerHTML='<svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M8 3H3v5M16 3h5v5M3 16v5h5M21 16v5h-5"/></svg>';
      photo.append(img,zoom);
      photo.addEventListener("click",()=>{ CFMenuManagement.activity(p.id, "view"); openPhoto(img,photo); });
      card.append(photo);
    }
    else card.classList.add("no-photo");
    const body=make("div","card-info");
    const text=make("div","product-copy");
    const title = make("h2");
    const open = make("button", "product-detail-link", p.name);
    open.type = "button";
    open.setAttribute("aria-haspopup", "dialog");
    open.addEventListener("click", () => showProductDetails(p.id));
    title.append(open);
    text.append(title);
    if(typeof p.note==="string" && p.note.trim())text.append(make("p","product-note",p.note.trim()));
    const options = CFOptions.groupsFor(p, data.groups || []);
    if (options.length) {
      const list = make("ul", "product-crops");
      list.append(...options.map(group => make("li", "", group.name + " · " + group.choices.filter(choice => choice.visible).map(choice => choice.name).join("، "))));
      text.append(list);
    }
    const actions = make("div", "product-actions");
    actions.append(productPriceNode(p));
    const remaining = offerRemainingText(p);
    if (remaining) actions.append(make("small", "field-hint offer-remaining", remaining));
    const add = checkout?.productAction(p, options);
    if (CF.isSoldOut(p)) actions.append(make("span", "badge off", "غير متوفر"));
    else if (add) actions.append(add);
    body.append(text, actions);
    card.append(body);
    return card;
  }
  function showProductDetails(id) {
    const product = data.products.find(item => item.id === id);
    if (!product || productDetails.open) return;
    CFMenuManagement.activity(id, "view");
    detailProductId = id;
    document.querySelector("#product-details-title").textContent = product.name;
    const body = document.querySelector("#product-details-body");
    body.replaceChildren();
    const url = imageUrl(product.image);
    if (url) {
      const img = make("img", "product-detail-image");
      img.src = url;
      img.alt = product.name;
      body.append(img);
    }
    if (product.note) body.append(make("p", "product-note", product.note));
    const groups = CFOptions.groupsFor(product, data.groups || []);
    for (const group of groups) body.append(make("p", "field-hint", group.name + " · " + group.choices.filter(choice => choice.visible).map(choice => choice.name).join("، ")));
    const footer = make("div", "order-total");
    const price = make("div", "detail-current-price");
    price.append(productPriceNode(product));
    footer.append(price);
    if (CF.isSoldOut(product)) footer.append(make("span", "badge off", "غير متوفر"));
    else {
      const action = checkout?.productAction(product, groups);
      if (action) {
        action.addEventListener("click", () => productDetails.close(), {capture:true});
        footer.append(action);
      }
    }
    body.append(footer, make("p", "field-hint offer-remaining"));
    productDetails.showModal();
    updateDetailRemaining();
  }
  try {
    if(CF.preview) data = await loadMenu(false);
    else if(client){data=await loadMenu(false);try{localStorage.setItem("cf-menu-cache",JSON.stringify(data));}catch{}}
    else{data=initialMenu(); if(CF.connected)throw Error("تعذر تحميل الاتصال");}
  }catch{
    try{data=JSON.parse(localStorage.getItem("cf-menu-cache"))||initialMenu();}catch{data=initialMenu();}
    message.hidden=false;message.textContent="تعذّر تحديث القائمة حاليًا. الأسعار المعروضة من النسخة المتاحة على هذا الجهاز.";
  }
  try{selected=decodeURIComponent(location.hash.slice(1));}catch{}
  await Promise.allSettled([CFSettings.load(), CFSettings.offers.load(), CFSettings.englishNumbers.load()]);
  checkout = CFCheckout.bind({
    products: () => data.products,
    groups: () => data.groups || [],
    onStart: display,
    refreshMenu: async () => { data = await loadMenu(false); display(); }
  });
  CFSettings.subscribe(enabled => { checkout.setEnabled(enabled); display(); });
  CFSettings.watch();
  CFSettings.offers.subscribe(display);
  CFSettings.offers.watch();
  CFSettings.englishNumbers.subscribe(display);
  CFSettings.englishNumbers.watch();
  window.ml4iCatalog={data:()=>data,selected:()=>selected,card:productCard,original:()=>{const draw=window.ml4iCatalog.refresh;try{window.ml4iCatalog.refresh=null;display()}finally{window.ml4iCatalog.refresh=draw}}};
  window.dispatchEvent(new Event('ml4ready'));
  display();
  const refreshTimedItems = () => { if (!document.hidden && temporalState() !== productState) display(); };
  document.addEventListener("visibilitychange", refreshTimedItems);
  setInterval(refreshTimedItems, 1000);
  if(CF.preview){
    window.addEventListener("storage", async event => {
      if(event.key !== CF.previewMenuKey && event.key !== "cinnamon-orders-preview-v1" && event.key !== CFMenuGrowth.campaignsKey) return;
      data = await loadMenu(false);
      display();
    });
  }
  if(client){
    async function refresh(){
      if(document.hidden)return;
      try{const next=await loadMenu(false);if(JSON.stringify(next)!==JSON.stringify(data)){data=next;display();}try{localStorage.setItem("cf-menu-cache",JSON.stringify(data));}catch{}message.hidden=true;}
      catch{message.hidden=false;message.textContent="تعذّر تحديث القائمة حاليًا. الأسعار المعروضة من النسخة المتاحة على هذا الجهاز.";}
    }
    document.addEventListener("visibilitychange",refresh);
    window.addEventListener("focus",refresh);
    setInterval(refresh,15000);
  }
})();
