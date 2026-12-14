"use strict";
(() => {
  const icons = {"orders-panel":"<path d=\"M8 5H5v16h14V5h-3M8 3h8v4H8zM8 11h8m-8 5h8\"/>","invoices-panel":"<path d=\"M6 3h8l4 4v14H6zM14 3v5h4M9 12h6m-6 4h6\"/>","customers-panel":"<circle cx=\"9\" cy=\"8\" r=\"3\"/><path d=\"M3 20v-2a4 4 0 0 1 4-4h4a4 4 0 0 1 4 4v2m2-15a3 3 0 0 1 0 6m4 9v-2a4 4 0 0 0-3-4\"/>","products-panel":"<path d=\"M3 7l9-4 9 4v10l-9 4-9-4zm0 0 9 4 9-4m-9 4v10M7.5 5l9 4\"/>","categories-panel":"<rect x=\"3\" y=\"4\" width=\"7\" height=\"7\" rx=\"1\"/><rect x=\"14\" y=\"4\" width=\"7\" height=\"7\" rx=\"1\"/><rect x=\"3\" y=\"14\" width=\"7\" height=\"7\" rx=\"1\"/><rect x=\"14\" y=\"14\" width=\"7\" height=\"7\" rx=\"1\"/>","options-panel":"<path d=\"M4 6h16M4 12h16M4 18h16\"/><circle cx=\"9\" cy=\"6\" r=\"2\"/><circle cx=\"15\" cy=\"12\" r=\"2\"/><circle cx=\"10\" cy=\"18\" r=\"2\"/>","availability-panel":"<path d=\"M4 7h16v13H4zm3-4h10l3 4M8 13l3 3 5-5\"/>","loyalty-panel":"<path d=\"m12 3 2.9 5.9 6.5 1-4.7 4.6 1.1 6.5-5.8-3.1-5.8 3.1 1.1-6.5-4.7-4.6 6.5-1z\"/>","cafe-contacts-panel":"<rect x=\"3\" y=\"4\" width=\"18\" height=\"16\" rx=\"3\"/><circle cx=\"9\" cy=\"10\" r=\"2\"/><path d=\"M6 16a3 3 0 0 1 6 0m3-6h3m-3 4h3\"/>","feedback-panel":"<path d=\"M4 4h16v12H9l-5 4zm4 5h8m-8 3h5\"/>","showcase-panel":"<path d=\"M4 11l8-8h7a2 2 0 0 1 2 2v7l-8 8a2 2 0 0 1-3 0l-6-6a2 2 0 0 1 0-3z\"/><circle cx=\"16.5\" cy=\"7.5\" r=\"1\"/>","website-settings-panel":"<path d=\"m9 3-.6 3-2 .9-2.6-.9-1.6 2.7 2.1 2.1v2.4l-2.1 2.1 1.6 2.7 2.6-.9 2 .9.6 3h3.2l.6-3 2-.9 2.6.9 1.6-2.7-2.1-2.1v-2.4l2.1-2.1-1.6-2.7-2.6.9-2-.9-.6-3z\" transform=\"translate(1.4 0)\"/><circle cx=\"12\" cy=\"12\" r=\"3\"/>","menu-sources-panel":"<path d=\"M8 4H5a1 1 0 0 0-1 1v3m12-4h3a1 1 0 0 1 1 1v3M4 16v3a1 1 0 0 0 1 1h3m12-4v3a1 1 0 0 1-1 1h-3M9 9h2v2H9zm5 0h1m-6 6h1m4-3h1v3h-1\"/>","menu-weekly-panel":"<path d=\"M13 3H6a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V10zM13 3v6a1 1 0 0 0 1 1h6M8 17v-2m4 2v-4m4 4v-5\"/>","menu-performance-panel":"<path d=\"M3 11h11v3a5 5 0 0 1-5 5H8a5 5 0 0 1-5-5zm11 1h1a2 2 0 1 1 0 4h-1M2 20h13m3 0v-3m3 3v-7M6 8c2-1-2-2 0-4m4 4c2-1-2-2 0-4\"/>","menu-audit-panel":"<path d=\"M15 21H6a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h12a2 2 0 0 1 2 2v6M2 7h4m-4 5h4m-4 5h4m3-10h7m-7 4h5\"/><circle cx=\"17\" cy=\"17\" r=\"4\"/><path d=\"M17 15v2h2\"/>","table-qr-page":"<rect x=\"6\" y=\"6\" width=\"12\" height=\"12\" rx=\"2\"/><path d=\"M10 3h4m-4 18h4M3 10v4m18-4v4\"/>","staff-panel":"<circle cx=\"9\" cy=\"7\" r=\"3\"/><path d=\"M3 20v-2a5 5 0 0 1 5-5h2a5 5 0 0 1 5 5v2m2-16a3 3 0 0 1 0 6m1 4a4 4 0 0 1 3 4v2\"/>"};
  const modules = [
    {id:"table-qr-page", name:"الطاولات", group:"الطلبات والطاولات", title:"رموز الطاولات", q:"طاولة qr باركود الكراسي",
      description:"أنشئ رمز QR لكل طاولة. إذا طلب الضيف من الرمز، يظهر الطلب برقم الطاولة في لوحة الطلبات.",
      type:"tables", details:["أضف عدة طاولات دفعة واحدة.", "نزّل رمز كل طاولة لحاله للطباعة."]},
    {id:"orders-panel", name:"الطلبات", group:"الطلبات والطاولات", title:"قائمة الطلبات", q:"استلام تسليم قيد التجهيز سيارة محلي",
      description:"تابع الطلبات الجديدة من المنيو وافتح تفاصيل كل طلب، ثم حدّث حالته أثناء التجهيز والتسليم.",
      columns:["الطلب","الاستلام","الحالة"], rows:[["104","الطاولة 12","جديد"],["103","الطاولة 7","قيد التجهيز"],["102","محلي","تم التسليم"]],
      details:["رقم الطاولة يظهر إذا جاء الطلب من رمزها.", "شوف الأصناف وخياراتها قبل التجهيز."]},
    {id:"invoices-panel", name:"المعلومات والفواتير", group:"الطلبات والطاولات", title:"تفاصيل الطلب", q:"فاتورة بيانات اجمالي",
      description:"افتح تفاصيل الفاتورة وشوف الأصناف والكميات والإجمالي وبيانات الاستلام.",
      rows:[["طلب 104","الطاولة 12"],["المشروب","قهوة اليوم"],["الاستلام","داخل المقهى"]],
      details:["راجع البيانات من شاشة الفواتير.", "تقدر تطبع الفاتورة من تفاصيلها."]},
    {id:"customers-panel", name:"الزبائن", group:"إدارة العملاء", title:"الأسماء وسجل الطلبات", q:"إدارة الأسماء عملاء زبون جوال",
      description:"راجع أسماء الزبائن وسجل طلباتهم. تقدر تبحث بالجوال وتراجع الرصيد حسب الصلاحية.",
      columns:["الاسم","الطلبات","الولاء"], rows:[["سارة","3","متاح"],["خالد","5","متاح"]],
      details:["أضف أو عدّل بيانات الزبون من اللوحة.", "راجع سجل الطلبات والرصيد من بطاقة الزبون."]},
    {id:"products-panel", name:"المنتجات", group:"إدارة المنيو", title:"أصناف المنيو", q:"صنف اصناف اسعار صور منتج",
      description:"أضف الأصناف والصور وعدّل الأسماء والأسعار والملاحظات اللي تظهر للضيف.",
      rows:[["آيس لاتيه","مشروبات باردة"],["قهوة اليوم","مشروبات ساخنة"],["سينابون","الحلى"]],
      details:["رتّب الأصناف وحدد القسم المناسب.", "أضف ملاحظة توضيحية تحت اسم الصنف."]},
    {id:"categories-panel", name:"الأقسام", group:"إدارة المنيو", title:"ترتيب الأقسام", q:"تبويبات اقسام قائمة",
      description:"قسّم المنيو ورتّب ظهور الأقسام عشان الضيف يوصل للصنف بسهولة.",
      rows:[["المشروبات الساخنة","01"],["المشروبات الباردة","02"],["الحلى","03"]],
      details:["أنشئ قسمًا وعدّل اسمه وترتيبه.", "تحكم في ظهور القسم على المنيو."]},
    {id:"options-panel", name:"خيارات المنتجات", group:"إدارة المنيو", title:"خيارات آيس لاتيه", q:"اضافات حجم حليب اجباري اختياري",
      description:"أضف خيارات مثل نوع الحليب أو الحجم، وحدد هل الاختيار مطلوب وهل يغير السعر.",
      rows:[["الحجم","اختيار مطلوب"],["نوع الحليب","اختيار اختياري"],["إضافة شوت","إضافة اختيارية"]],
      details:["اربط مجموعة خيارات بأكثر من صنف.", "حدد عدد الخيارات المسموح بها."]},
    {id:"availability-panel", name:"توفر الأصناف", group:"إدارة المنيو", title:"حالة الأصناف", q:"نفد مؤقت نفاد غير متوفر ايقاف",
      description:"إذا نفد صنف، غيّر حالته من اللوحة. يقدر الضيف يشوف أنه غير متوفر وما يضيفه للطلب.",
      rows:[["قهوة اليوم","متوفر"],["آيس لاتيه","غير متوفر"],["سينابون","متوفر"]],
      details:["أوقف توفر الصنف بشكل مؤقت أو حتى تعيده.", "رجّع الصنف من نفس الشاشة عند توفره."]},
    {id:"loyalty-panel", name:"برنامج الولاء", group:"إدارة العملاء", title:"نقاط الولاء", q:"نقاط رصيد خصم استبدال حسابي",
      description:"فعّل نقاط الولاء وحدد طريقة الكسب وقيمة الاستبدال. العميل يقدر يشوف رصيده في حسابي.",
      type:"wallet", details:["النقاط تُحتسب بعد تسليم الطلب حسب الإعداد.", "تقدر تطفي البرنامج من اللوحة عند الحاجة."]},
    {id:"cafe-contacts-panel", name:"معلومات المقهى", group:"إدارة المنيو", title:"معلومات تظهر في المنيو", q:"معلومات الموقع روابط واتساب موقع خرائط",
      description:"عدّل وسائل التواصل وروابط المقهى اللي تظهر في المنيو.",
      rows:[["واتساب","رابط التواصل"],["خرائط Google","موقع المقهى"],["التقييم","رابط المراجعات"]],
      details:["اجمع وسائل التواصل في مكان واضح للضيف.", "حدّث الروابط من اللوحة عند تغييرها."]},
    {id:"feedback-panel", name:"اقتراحات وشكاوى", group:"إدارة العملاء", title:"رسائل الزبائن", q:"اقتراحات تقييم ملاحظات شكاوي",
      description:"استقبل اقتراحات الزبائن وشكاواهم، وفرز الرسائل حسب نوعها وحالة متابعتها.",
      rows:[["اقتراح","جديدة"],["شكوى","قيد المتابعة"],["اقتراح","تمت المعالجة"]],
      details:["افتح الرسالة لقراءة التفاصيل.", "حدّث حالتها بعد المتابعة."]},
    {id:"showcase-panel", name:"العروض", group:"العروض والولاء", title:"العروض والكوبونات", q:"خصومات سعر كوبون قسيمة جدولة",
      description:"جدول عروض الأصناف وأنشئ كوبونات. تقدر تظهر خانة الكوبون للعميل أو تخفيها حسب إعداد المنيو.",
      rows:[["عرض قهوة اليوم","مجدول"],["كوبون الترحيب","نشط"],["خانة الكوبون في السلة","ظاهرة"]],
      details:["حدد الأصناف المشمولة وفترة العرض.", "شغّل الكوبون أو أوقفه من اللوحة."]},
    {id:"website-settings-panel", name:"الإعدادات", group:"إدارة المنيو", title:"إعدادات المنيو", q:"لون الوان هوية استقبال عرض فقط شعار",
      description:"غيّر هوية المنيو ولونه وتحكّم في استقبال الطلبات من الإعدادات.",
      rows:[["اللون الأساسي","أخضر سينامون"],["استقبال الطلبات","مفعّل"],["عرض المنيو","متاح"]],
      details:["عاين اللون قبل حفظه.", "أوقف الطلبات مع إبقاء قائمة الأصناف متاحة للعرض."]},
    {id:"menu-sources-panel", name:"رموز QR للمنيو", group:"الطلبات والطاولات", title:"رموز حسب مكان العرض", q:"باركود كاونتر تحميل زيارات",
      description:"جهّز رموزًا للكاونتر أو أماكن العرض المختلفة وتابع الزيارات والطلبات المرتبطة بها.",
      rows:[["الكاونتر","رمز نشط"],["باب المقهى","رمز نشط"],["الطاولة 2","رمز نشط"]],
      details:["انسخ الرابط أو نزّل الرمز للطباعة.", "اعرف الطلبات المرتبطة بكل مصدر في تقرير الرموز."]},
    {id:"menu-weekly-panel", name:"التقرير الأسبوعي", group:"التقارير", title:"الطلبات خلال الأسبوع", q:"تحليلات تقرير اسبوعي احصائيات مبيعات",
      description:"شوف حركة الطلبات خلال الأسبوع وقارنها بالأسبوع السابق. تعرف على الأصناف الأكثر طلبًا وأداء العروض.",
      type:"chart", details:["تنقّل بين الأسابيع لمراجعة النتائج.", "شوف الأرقام بالتفصيل في الجدول."]},
    {id:"menu-performance-panel", name:"أداء الأصناف", group:"التقارير", title:"أداء المنتجات", q:"مشاهدات سلة تحليل",
      description:"اعرف الأصناف اللي يشوفها الضيوف، واللي يضيفونها للسلة، واللي يطلبونها فعليًا.",
      columns:["الصنف","مشاهدات","طلبات"], rows:[["قهوة اليوم","24","9"],["آيس لاتيه","19","6"],["سينابون","14","4"]],
      details:["قارن المشاهدات وإضافات السلة والطلبات.", "راجع نتائج الأصناف حسب الفترة المعروضة."]},
    {id:"menu-audit-panel", name:"سجل التعديلات", group:"التقارير", title:"التغييرات الأخيرة", q:"تاريخ تعديل تتبع سجل النشاط",
      description:"راجع التغييرات المسجلة على المنيو، مثل تعديل صنف أو سعر أو ترتيب قسم.",
      rows:[["تعديل سعر صنف","اليوم"],["إضافة خيار حليب","اليوم"],["ترتيب قسم الحلى","أمس"]],
      details:["افتح السجل لمعرفة ما تغيّر.", "راجع وقت التعديل وبياناته المسجلة."]},
    {id:"staff-panel", name:"الموظفين", group:"إدارة الفريق", title:"الموظفون والصلاحيات", q:"موظف صلاحيات فريق مالك",
      description:"أضف موظفين وحدد الصلاحيات حسب دور كل شخص في المقهى.",
      columns:["الحساب","الدور","الصلاحيات"], rows:[["مالك المقهى","مالك","إدارة"],["موظف الاستلام","موظف","الطلبات"],["مسؤول المنيو","موظف","الأصناف"]],
      details:["خصص الصلاحيات حسب المهام المسموح بها.", "راجع الموظفين من صفحة واحدة."]}
  ];

  const el = (tag, text, cls) => {
    const node = document.createElement(tag);
    if (text != null) node.textContent = text;
    if (cls) node.className = cls;
    return node;
  };
  const get = id => document.getElementById(id);
  const grid = get("feature-grid");
  const visual = get("preview-visual");
  const cards = new Map();
  const search = get("feature-search");
  let active = modules[0];
  function drawIcon(id) {
    const span = el("span",null,"tile-icon");
    span.setAttribute("aria-hidden","true");
    span.innerHTML = '<svg viewBox="0 0 24 24">' + (icons[id] || icons["products-panel"]) + '</svg>';
    return span;
  }
  const badge = text => el("span",text,"sample-tag");
  function cardFrame(title, label, cls="") {
    const card = el("article",null,"mini-card "+cls);
    card.append(el("strong",title));
    if (label) card.append(el("small",label));
    return card;
  }
  function orderBoard({rows}) {
    const board=el("div",null,"order-board");
    for (const [number,where,status] of rows) {
      const lane=el("div",null,"order-lane");
      const heading=el("span",status,"order-stage");
      const ticket=cardFrame("#"+number,where,"order-ticket");
      lane.append(heading,ticket);
      board.append(lane);
    }
    return board;
  }
  function invoiceSlip(module) {
    const slip=el("div",null,"invoice-slip");
    const head=el("div",null,"invoice-slip-head");
    head.append(drawIcon(module.id),el("strong","فاتورة طلب 104"),el("small","الطاولة 12"));
    const item=el("div",null,"invoice-line");
    item.append(el("span","قهوة اليوم"),el("strong","× 1"));
    slip.append(head,item,badge("الاستلام داخل المقهى"));
    return slip;
  }
  function profileCards(module, isStaff=false) {
    const stack=el("div",null,"profile-stack");
    for (const [name,amount,tag] of module.rows) {
      const row=el("article",null,"profile-card");
      const avatar=el("span",isStaff ? null : name.slice(0,1),"profile-avatar");
      if(isStaff) avatar.append(drawIcon(module.id));
      avatar.setAttribute("aria-hidden","true");
      const content=el("div",null,"profile-content");
      content.append(el("strong",name),el("small",isStaff ? amount : amount+" طلبات"));
      row.append(avatar,content,badge(isStaff?tag:"الولاء "+tag));
      stack.append(row);
    }
    return stack;
  }
  const productShapes = [
    '<path d="M7 3h10l-1 17H8L7 3Zm1 7h8m-5-7 3-2"/>',
    '<path d="M4 8h12v5a4 4 0 0 1-4 4H8a4 4 0 0 1-4-4zM16 9h2a2 2 0 1 1 0 4h-2M3 20h17M8 3v2m4-2v2"/>',
    '<path d="M4 12c0-5 4-8 9-8 4 0 7 3 7 7v4c0 3-3 5-7 5H8c-3 0-4-3-4-8Z"/><path d="M16 9c-3-3-7 0-7 3 0 4 6 4 6 1 0-1-1-2-2-2"/>'
  ];
  function productCards({rows}) {
    const grid=el("div",null,"mini-product-grid");
    rows.forEach(([name,section],i)=>{
      const item=cardFrame(name,section,"mini-product");
      const drawing=el("span",null,"mini-product-art");
      drawing.setAttribute("aria-hidden","true");
      drawing.innerHTML='<svg viewBox="0 0 24 24">'+productShapes[i]+'</svg>';
      item.prepend(drawing);
      grid.append(item);
    });
    return grid;
  }
  function categoryFolders({rows}) {
    const grid=el("div",null,"mini-folder-grid");
    rows.forEach(([name,order])=>{
      const folder=cardFrame(name,null,"mini-folder");
      folder.prepend(el("span",order,"folder-index"));
      grid.append(folder);
    });
    return grid;
  }
  function optionChoices() {
    const form=el("div",null,"sample-options");
    const sizes=el("fieldset");
    sizes.append(el("legend","الحجم"));
    for (const [value,label] of [["regular","عادي"],["large","كبير"]]) {
      const row=el("label");
      const input=el("input");
      input.type="radio";input.name="sample-size";input.value=value;input.checked=value==="regular";
      row.append(input,document.createTextNode(label));
      sizes.append(row);
    }
    const extras=el("fieldset");
    extras.append(el("legend","إضافات اختيارية"));
    const row=el("label"), tick=el("input");
    tick.type="checkbox";row.append(tick,document.createTextNode("إضافة شوت"));
    extras.append(row);
    form.append(sizes,extras);
    return form;
  }
  function switches(rows) {
    const stack=el("div",null,"mini-switches");
    for (const [title,status] of rows) {
      const pill=el("div",null,"mini-switch-row");
      const toggle=el("span",null,"demo-switch");
      toggle.dataset.on=["متوفر","مفعّل","ظاهرة","متاح"].includes(status);
      toggle.setAttribute("aria-hidden","true");
      pill.append(el("strong",title),el("small",status),toggle);
      stack.append(pill);
    }
    return stack;
  }
  function contactTiles(module) {
    const grid=el("div",null,"mini-link-grid");
    for (const [name,action] of module.rows) {
      const item=cardFrame(name,action,"mini-link");
      item.prepend(drawIcon(module.id));
      grid.append(item);
    }
    return grid;
  }
  function feedbackMessages({rows}) {
    const stack=el("div",null,"message-stack");
    const examples=["ياليت تضيفون حليب الشوفان.","تأخر الطلب على الطاولة.","طريقة الطلب من الرمز كانت واضحة."];
    rows.forEach(([name,status],index)=>{
      const message=cardFrame(name,examples[index],"sample-message");
      message.append(badge(status));
      stack.append(message);
    });
    return stack;
  }
  function promoCards({rows}) {
    const group=el("div",null,"promo-grid");
    for (const [name,state] of rows.slice(0,2)) {
      const item=cardFrame(name,null,"sample-promo");
      item.append(badge(state));
      group.append(item);
    }
    const box=el("div",null,"promo-preview");
    box.append(group,switches([rows[2]]));
    return box;
  }
  function settingsControls({rows}) {
    const box=el("div",null,"settings-preview");
    const color=el("div",null,"sample-color");
    const swatch=el("span",null,"color-swatch");
    swatch.setAttribute("aria-hidden","true");
    color.append(swatch,el("strong",rows[0][0]),el("small",rows[0][1]));
    box.append(color,switches(rows.slice(1)));
    return box;
  }
  function qrCards(module) {
    const grid=el("div",null,"mini-qr-grid");
    for (const [name,status] of module.rows) {
      const item=cardFrame(name,status,"mini-qr");
      item.prepend(drawIcon(module.id));
      grid.append(item);
    }
    return grid;
  }
  function productBars({rows}) {
    const chart=el("div",null,"product-bars");
    for (const [name,views,orders] of rows) {
      const row=el("div",null,"product-bar-row");
      const meter=el("span",null,"bar-track");
      const fill=el("i");fill.style.setProperty("--product-bar", Math.round(100*Number(views)/24)+"%");
      meter.setAttribute("aria-hidden","true");meter.append(fill);
      row.append(el("strong",name),el("small",views+" مشاهدة · "+orders+" طلبات"),meter);
      chart.append(row);
    }
    return chart;
  }
  function activityTimeline({rows}) {
    const timeline=el("ol",null,"sample-timeline");
    for (const [change,when] of rows) {
      const item=el("li");
      item.append(el("strong",change),el("small",when));
      timeline.append(item);
    }
    return timeline;
  }
  function tablePlan() {
    const plan = el("div",null,"sample-plan");
    for (const number of [1,2,3]) {
      const card = el("div",null,"sample-table-card");
      const desk = el("div",null,"sample-desk");
      desk.append(drawIcon("menu-sources-panel"));
      card.append(el("span","طاولة "+number),desk);
      plan.append(card);
    }
    return plan;
  }
  function weeklyChart() {
    const chart = el("div",null,"sample-chart");
    chart.setAttribute("aria-label","مثال رسم أسبوعي للطلبات");
    const days=["أحد","اثن","ثلث","أرب","خمي","جمع","سبت"];
    for (const [index,amount] of [35,55,49,76,66,91,68].entries()) {
      const day=el("div",null,"sample-day");
      const bar=el("i");bar.style.setProperty("--bar-height",amount+"%");
      const track=el("span");track.append(bar);
      day.append(track,el("span",days[index]));
      chart.append(day);
    }
    return chart;
  }
  function wallet() {
    const box=el("div",null,"sample-wallet");
    box.append(drawIcon("loyalty-panel"),el("strong","240 نقطة"),el("span","مثال لرصيد عميل"));
    return box;
  }
  const visualByPanel = {
    "table-qr-page":tablePlan, "orders-panel":orderBoard, "invoices-panel":invoiceSlip,
    "customers-panel":profileCards, "products-panel":productCards, "categories-panel":categoryFolders,
    "options-panel":optionChoices, "availability-panel":module=>switches(module.rows), "loyalty-panel":wallet,
    "cafe-contacts-panel":contactTiles, "feedback-panel":feedbackMessages, "showcase-panel":promoCards,
    "website-settings-panel":settingsControls, "menu-sources-panel":qrCards, "menu-weekly-panel":weeklyChart,
    "menu-performance-panel":productBars, "menu-audit-panel":activityTimeline, "staff-panel":module=>profileCards(module,true)
  };
  function select(module, move=false) {
    active=module;
    cards.forEach((button,key)=>button.setAttribute("aria-pressed",String(key===module.id)));
    get("preview-icon").replaceChildren(drawIcon(module.id));
    get("preview-group").textContent=module.group;
    get("preview-title").textContent=module.name;
    get("preview-description").textContent=module.description;
    get("preview-window-title").textContent=module.title;
    visual.replaceChildren(visualByPanel[module.id](module));
    get("preview-details").replaceChildren(...module.details.map(detail=>el("li",detail)));
    if(move && matchMedia("(max-width: 760px)").matches) get("feature-preview").focus();
  }
  for (const module of modules) {
    const card=el("button",null,"feature-card");
    card.type="button";
    card.setAttribute("aria-pressed","false");
    card.setAttribute("aria-controls","feature-preview");
    card.append(drawIcon(module.id),el("strong",module.name));
    card.addEventListener("click",()=>select(module,true));
    cards.set(module.id,card);
    grid.append(card);
  }
  const normalize = s => s.normalize("NFKD").replace(/[\u064b-\u065f\u0670ـ]/g,"").replace(/[أإآ]/g,"ا").replace(/ة/g,"ه").replace(/ى/g,"ي").toLowerCase();
  function filter() {
    const words=normalize(search.value.trim()).split(/\s+/).filter(Boolean);
    const matches=modules.filter(m=>words.every(word=>normalize([m.name,m.group,m.q,m.description].join(" ")).includes(word)));
    const visible=new Set(matches.map(m=>m.id));
    cards.forEach((card,id)=>card.hidden=!visible.has(id));
    get("feature-empty").hidden=matches.length>0;
    get("feature-preview").hidden=matches.length===0;
    get("feature-count").textContent="المزايا المطابقة: "+matches.length;
    if(matches.length && !visible.has(active.id)) select(matches[0]);
  }
  search.addEventListener("input",filter);
  select(active);
  filter();
  const api = "https://shocujuravtryqqqtrkv.supabase.co";
  const publicKey = "sb_publishable_cipckEPT2Ld8s7tf7abP7A_vcHF5ron";
  async function submitJson(path, payload) {
    const response = await fetch(api + path, {
      method:"POST", headers:{apikey:publicKey,"Content-Type":"application/json",Prefer:"return=minimal"},
      body:JSON.stringify(payload)
    });
    if (!response.ok) {
      const error = await response.json().catch(()=>({}));
      throw Object.assign(new Error("Submission failed"), {code:error.error_code || error.code, status:response.status});
    }
  }

  const orderDialog = get("order-dialog");
  const feedbackDialog = get("feedback-dialog");
  const orderForm = get("order-form");
  const feedbackForm = get("feedback-form");
  const existing = orderForm.elements.existing;
  const slug = orderForm.elements.slug;
  const password = orderForm.elements.password;
  const confirmation = orderForm.elements.confirm;
  let signedUpEmail = "";
  const reservedSlugs = new Set(["admin","www","cinnamon-flavor"]);

  existing.addEventListener("change", () => {
    orderForm.querySelector("fieldset").hidden = existing.checked;
    password.disabled = confirmation.disabled = existing.checked;
  });
  slug.addEventListener("input", () => {
    slug.value = slug.value.toLowerCase();
    slug.setCustomValidity(reservedSlugs.has(slug.value) ? "هذا الرابط محجوز للمنصة. اختر رابطًا آخر." : "");
  });
  for (const field of [password,confirmation]) field.addEventListener("input", () => confirmation.setCustomValidity(""));

  document.querySelectorAll("[data-order]").forEach(button => button.addEventListener("click", () => {
    if (!orderForm.hidden && button.dataset.order) orderForm.elements.plan.value = button.dataset.order;
    orderDialog.showModal();
  }));
  get("open-feedback").addEventListener("click", () => feedbackDialog.showModal());

  function connectRequest(form, dialog, kind) {
    const submit = form.querySelector("button[type=submit]");
    const close = dialog.querySelector("[data-close]");
    const status = dialog.querySelector(".request-status");
    let requestId, sending = false;
    close.addEventListener("click", () => dialog.close());
    dialog.addEventListener("cancel", event => { if (sending) event.preventDefault(); });
    dialog.addEventListener("close", () => {
      if (!form.hidden) return;
      form.reset();
      if (kind === "order") existing.dispatchEvent(new Event("change"));
      form.hidden = false;
      status.hidden = true;
      requestId = undefined;
    });
    form.addEventListener("submit", async event => {
      event.preventDefault();
      if (sending) return;
      const fields = new FormData(form);
      const email = fields.get("email").trim().toLowerCase();
      const needsAccount = kind === "order" && !existing.checked;
      if (needsAccount && password.value !== confirmation.value) {
        confirmation.setCustomValidity("كلمتا المرور غير متطابقتين.");
        confirmation.reportValidity();
        return;
      }
      const payload = {
        id:(requestId ??= crypto.randomUUID()), kind, email,
        name:fields.get("name").trim(), message:fields.get("message").trim()
      };
      if (kind === "order") {
        for (const key of ["store_name","store_kind","slug","plan","billing"]) payload[key] = fields.get(key).trim();
      } else payload.category = fields.get("category");
      sending = submit.disabled = close.disabled = true;
      status.hidden = true;
      try {
        if (needsAccount && signedUpEmail !== email) {
          await submitJson("/auth/v1/signup", {email,password:password.value});
          signedUpEmail = email;
        }
        try {
          await submitJson("/rest/v1/ml_platform_inbox", payload);
        } catch (error) {
          if (error.code !== "23505") throw error;
        }
        form.hidden = true;
        if (kind === "order") password.value = confirmation.value = "";
        status.removeAttribute("data-error");
        status.textContent = kind === "feedback" ? "وصلتنا رسالتك." : needsAccount
          ? "وصلنا طلب اشتراكك. أكّد بريدك من رسالة التفعيل عشان نقدر نربط المنشأة بحسابك."
          : "وصلنا طلب اشتراكك. بنراجعه ونربط المنشأة بحسابك بعد الموافقة.";
        close.disabled = false;
        close.focus();
      } catch (error) {
        status.setAttribute("data-error","");
        status.textContent = error.status === 429
          ? "تم إرسال طلبات كثيرة. جرّب مرة ثانية بعد قليل."
          : "تعذّر إرسال الطلب. تأكد من البيانات وكلمة المرور، ثم حاول مرة ثانية.";
      } finally {
        sending = submit.disabled = close.disabled = false;
        status.hidden = false;
      }
    });
  }
  connectRequest(orderForm, orderDialog, "order");
  connectRequest(feedbackForm, feedbackDialog, "feedback");
})();
