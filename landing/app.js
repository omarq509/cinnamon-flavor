"use strict";
(() => {
  const byId = id => document.getElementById(id);
  const features = [
    {group:"operations", title:"رمز QR لكل طاولة", terms:"طاولات باركود كيو ار اسرع طباعة", icon:"qr",
      description:"أنشئ رموزًا لعدة طاولات دفعة واحدة، ونزّل رمز كل طاولة للطباعة. الزبون يفتح قائمة المقهى بمسح الرمز.", demo:"order"},
    {group:"operations", title:"الطلبات برقم الطاولة", terms:"محلي استلام متابعة كاشير طلبات ضيوف", icon:"orders",
      description:"الطلب اللي يجي من رمز الطاولة يظهر في لوحة الطلبات برقمها، وتتابع حالته إلى أن يتم تسليمه.", demo:"order"},
    {group:"growth", title:"برنامج الولاء والنقاط", terms:"رصيد عميل نقاطي مكافات مكافآت استبدال حفظ تجميع حسابي", icon:"star",
      description:"حدد كيف يكسب العميل النقاط وقيمة استبدالها. العميل يفتح حسابي ويشوف رصيده لما يكون حسابه مفعّلًا.", demo:"loyalty"},
    {group:"growth", title:"كوبونات الخصم", terms:"قسيمة كود قسائم تخفيض سعر", icon:"tag",
      description:"أنشئ كوبونًا، واختر مدته والأصناف اللي ينطبق عليها. تقدر تظهر خانة إدخال الكوبون في السلة أو تخفيها."},
    {group:"growth", title:"عروض مجدولة", terms:"تخفيض سعر قبل وبعد نسبة وقت جدول", icon:"clock",
      description:"اضبط سعر العرض وفترته وأيامه، وبيّن السعر قبل الخصم وبعده في المنيو."},
    {group:"customer", title:"منيو على هوية مقهاك", terms:"تصميم شعار لون ألوان صور فاتح داكن دارك", icon:"palette",
      description:"عدّل شعار المقهى وصوره واللون الأساسي من لوحة التحكم. والعميل يقدر يبدّل بين الوضع الفاتح والداكن في المنيو الداعم لها."},
    {group:"customer", title:"خيارات لكل صنف", terms:"إضافات حليب احجام أحجام نكهات اقسام أقسام منتجات سعر", icon:"sliders",
      description:"أضف أحجامًا أو أنواع حليب أو نكهات، وحدد وش اللي اختياري ووش اللي مطلوب وسعر كل خيار."},
    {group:"operations", title:"توفر الأصناف واستقبال الطلبات", terms:"نفد مخزون إيقاف ايقاف مؤقت منتج منتج غير متوفر عرض فقط", icon:"toggle",
      description:"أوقف صنفًا عند نفاده، أو حول المنيو إلى العرض فقط من لوحة التحكم إذا وقفت استقبال الطلبات."},
    {group:"operations", title:"تقارير أداء المنيو", terms:"تحليلات مبيعات احصائيات إحصائيات تقرير أسبوعي اكثر أكثر طلبا", icon:"chart",
      description:"تابع الطلبات في التقرير الأسبوعي، وشوف الأصناف الأكثر طلبًا والطلبات المرتبطة برموز QR."},
    {group:"operations", title:"صلاحيات الموظفين", terms:"مالك موظف حسابات فريق مدير ادارة إدارة", icon:"people",
      description:"حدد الصلاحيات لكل موظف حسب دوره، مثل متابعة الطلبات أو تعديل المنتجات والعروض."}
  ];
  const icons = {
    qr:'<rect x="3" y="3" width="6" height="6" rx="1"/><rect x="15" y="3" width="6" height="6" rx="1"/><rect x="3" y="15" width="6" height="6" rx="1"/><path d="M15 15h3v3h3v3m-6 0h2m4-6h-1"/>',
    orders:'<rect x="5" y="4" width="14" height="17" rx="2"/><path d="M9 4V2h6v2M9 10h6m-6 4h6m-6 4h3"/>',
    star:'<path d="m12 3 2.7 5.6 6.3.9-4.5 4.4 1 6.1-5.5-2.9-5.5 2.9 1-6.1L3 9.5l6.3-.9z"/>',
    tag:'<path d="M3 5h8l10 10-6 6L3 9z"/><circle cx="7" cy="8" r="1"/>',
    clock:'<circle cx="12" cy="12" r="9"/><path d="M12 7v5l4 2"/>',
    palette:'<path d="M12 3a9 9 0 0 0 0 18h2a2 2 0 0 0 1-3.8 1.8 1.8 0 0 1 1-3.2h2a3 3 0 0 0 3-3c0-4.4-4-8-9-8Z"/><path d="M7 11h.01m3-4h.01m5 1h.01"/>',
    sliders:'<path d="M4 7h16M4 12h16M4 17h16M8 5v4m8 1v4m-6 1v4"/>',
    toggle:'<rect x="3" y="7" width="18" height="10" rx="5"/><circle cx="15" cy="12" r="2"/>',
    chart:'<path d="M4 4v16h16M8 16v-4m4 4V8m4 8v-6m4 6V6"/>',
    people:'<circle cx="10" cy="8" r="3"/><path d="M4 20v-2a4 4 0 0 1 4-4h4a4 4 0 0 1 4 4v2M17 6a3 3 0 0 1 0 6m1 2a4 4 0 0 1 3 4v2"/>'
  };
  const make = (tag, text, className) => {
    const node = document.createElement(tag);
    if (text != null) node.textContent = text;
    if (className) node.className = className;
    return node;
  };
  const normalize = input => input.toLowerCase().normalize("NFKD")
    .replace(/[\u064b-\u065f\u0670ـ]/g,"").replace(/[أإآ]/g,"ا").replace(/ة/g,"ه").replace(/ى/g,"ي");
  const search = byId("feature-search");
  const filterButtons = [...document.querySelectorAll("[data-filter]")];
  const demoButtons = [...document.querySelectorAll("[data-demo]")];
  let filter = "all";
  function switchDemo(mode) {
    for (const button of demoButtons) button.setAttribute("aria-pressed", String(button.dataset.demo === mode));
    byId("order-demo").hidden = mode !== "order";
    byId("loyalty-demo").hidden = mode !== "loyalty";
  }
  function featureCard(feature) {
    const card = make("details", null, "feature");
    const heading = make("summary");
    const icon = make("span", null, "feature-icon");
    icon.setAttribute("aria-hidden","true");
    icon.innerHTML = '<svg viewBox="0 0 24 24">' + icons[feature.icon] + "</svg>";
    heading.append(icon,make("span",feature.title));
    const body = make("div",null,"feature-body");
    body.append(make("p",feature.description));
    if (feature.demo) {
      const link = make("a","جرّب الميزة");
      link.href="#demo";
      link.onclick = () => switchDemo(feature.demo);
      body.append(link);
    }
    card.append(heading,body);
    return card;
  }
  for (const feature of features) byId("feature-grid").append(feature.card = featureCard(feature));
  function render() {
    const terms = normalize(search.value.trim()).split(/\s+/).filter(Boolean);
    let count = 0;
    for (const feature of features) {
      const haystack = normalize([feature.title,feature.terms,feature.description].join(" "));
      const match = (filter === "all" || filter === feature.group) && terms.every(term => haystack.includes(term));
      feature.card.hidden = !match;
      if (match) count++;
    }
    byId("feature-count").textContent = count ? count + " مزايا" : "ما فيه نتائج";
    byId("feature-empty").hidden = count > 0;
  }
  function setFilter(value) {
    filter = value;
    for (const button of filterButtons) button.setAttribute("aria-pressed", String(button.dataset.filter === value));
    render();
  }
  for (const button of filterButtons) button.onclick = () => setFilter(button.dataset.filter);
  search.addEventListener("input",render);
  byId("reset-search").onclick = () => { search.value = ""; setFilter("all"); search.focus(); };
  for (const button of demoButtons) button.onclick = () => switchDemo(button.dataset.demo);
  let quantity = 1;
  let points = 240;
  function changeQuantity(delta) {
    quantity = Math.min(9,Math.max(1,quantity+delta));
    byId("demo-qty").value = quantity;
    byId("demo-total").textContent = quantity * 12 + " ريال";
    byId("qty-minus").disabled = quantity === 1;
    byId("qty-plus").disabled = quantity === 9;
    byId("demo-order-result").hidden = true;
  }
  byId("qty-plus").onclick = () => changeQuantity(1);
  byId("qty-minus").onclick = () => changeQuantity(-1);
  byId("demo-table").onchange = () => { byId("demo-order-result").hidden = true; };
  byId("demo-send").onclick = () => {
    const result = byId("demo-order-result");
    result.textContent = "ظهر في لوحة الطلبات التجريبية: الطاولة " + byId("demo-table").value + " · " + quantity + " × قهوة اليوم · " + quantity * 12 + " ريال.";
    result.hidden = false;
  };
  byId("demo-award").onclick = () => {
    points += 20;
    byId("demo-points").textContent = points + " نقطة";
    const result = byId("demo-loyalty-result");
    result.textContent = "أضفنا 20 نقطة كمثال بعد التسليم. معدل الكسب يحدده المقهى.";
    result.hidden = false;
  };
  for (const jump of document.querySelectorAll("[data-jump-filter]")) {
    jump.onclick = () => {
      search.value = "";
      setFilter(jump.dataset.jumpFilter);
      byId("features").scrollIntoView({block:"start"});
      search.focus({preventScroll:true});
    };
  }
  document.querySelector("[data-focus-search]").addEventListener("click", () => {
    search.focus({preventScroll:true});
  });
  const studioTicket = byId("studio-ticket");
  byId("studio-send").onclick = () => {
    const seat = byId("studio-seat").value;
    byId("studio-ticket-seat").textContent = "الطاولة " + seat;
    byId("studio-state").textContent = "طلب جديد";
    byId("studio-deliver").disabled = false;
    studioTicket.dataset.state = "new";
    byId("studio-empty").hidden = true;
    studioTicket.hidden = false;
    const motion = matchMedia("(prefers-reduced-motion: reduce)");
    if (!motion.matches && typeof studioTicket.animate === "function") {
      studioTicket.animate([{transform:"translateY(8px)",opacity:.5},{transform:"none",opacity:1}], {duration:270,easing:"ease-out"});
    }
    byId("studio-status").textContent = "استلم الموظف طلب الطاولة " + seat + ".";
  };
  byId("studio-deliver").onclick = () => {
    studioTicket.dataset.state = "delivered";
    byId("studio-state").textContent = "تم التسليم";
    byId("studio-deliver").disabled = true;
    byId("studio-status").textContent = "تم تسليم طلب " + byId("studio-ticket-seat").textContent + ".";
  };
  render();
})();
