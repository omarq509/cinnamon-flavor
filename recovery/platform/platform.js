"use strict";
(() => {
  const $ = id => document.getElementById(id);
  const fmt = new Intl.NumberFormat("ar-SA");
  const sar = new Intl.NumberFormat("ar-SA", {style: "currency", currency: "SAR"});
  const ymd = new Intl.DateTimeFormat("sv-SE", {timeZone: "Asia/Riyadh"});
  const stamp = new Intl.DateTimeFormat("ar-SA-u-ca-gregory", {timeZone: "Asia/Riyadh", dateStyle: "medium", timeStyle: "short"});
  const short = new Intl.DateTimeFormat("ar-SA-u-ca-gregory", {timeZone: "UTC", day: "numeric", month: "short"});
  const names = {overview: "نظرة عامة", stores: "المنشآت", access: "الصلاحيات", history: "سجل النشاط", requests: "الطلبات", feedback: "الشكاوى والاقتراحات"};
  const inboxPlans = {menu:"الأساسية", orders:"المتقدمة", complete:"الاحترافية", custom:"المخصصة"};
  const plans = {menu: "الباقة الأولى · المنيو", orders: "الباقة الثانية · المنيو والطلبات", complete: "الباقة الثالثة · الكاملة", custom: "الباقة الخاصة"};
  const packageFeatures = {
    orders: ["استقبال الطلبات", "يقدر الزبون يطلب من المنيو."],
    tables: ["رموز QR للطاولات", "يُربط الطلب بالفرع ورقم الطاولة."],
    car: ["طلبات السيارة", "يظهر الاستلام من السيارة للزبون المؤهل."],
    loyalty: ["برنامج الولاء", "تُتاح النقاط والاستبدال للمقهى."]
  };
  const dashboardTools = {
    "orders-panel": "الطلبات", "invoices-panel": "المعلومات والفواتير", "customers-panel": "الزبائن",
    "products-panel": "المنتجات", "categories-panel": "الأقسام", "options-panel": "خيارات المنتجات",
    "availability-panel": "توفر الأصناف", "loyalty-panel": "برنامج الولاء",
    "cafe-contacts-panel": "معلومات المقهى", "feedback-panel": "اقتراحات وشكاوى",
    "showcase-panel": "العروض", "website-settings-panel": "الإعدادات", "menu-sources-panel": "رموز QR للمنيو",
    "menu-weekly-panel": "التقرير الأسبوعي", "menu-performance-panel": "أداء الأصناف",
    "menu-audit-panel": "سجل التعديلات", "staff-panel": "الموظفين"
  };
  const packageDefaults = {
    menu: {branch_limit: 1, orders: false, tables: false, car: false, loyalty: false},
    orders: {branch_limit: 1, orders: true, tables: false, car: false, loyalty: false},
    complete: {branch_limit: 3, orders: true, tables: true, car: true, loyalty: true}
  };
  const kinds = {cafe: "مقهى", restaurant: "مطعم"};
  const states = {draft: "مسودة", live: "منشور"};
  const roles = {staff: "موظف", owner: "مالك"};
  const autoDomainsAvailable = document.querySelector('meta[name="menulak-auto-domains"]')?.content === "true";
  const domainRequests = new Set();
  const domainFailures = new Map();
  const domainMessages = {
    ML_DOMAIN_CONFLICT: "النطاق مربوط بخدمة أو سجل آخر في Cloudflare. راجع الربط قبل إعادة المحاولة.",
    ML_DOMAIN_PENDING: "تجهيز HTTPS أخذ وقتًا أطول. أعد المحاولة بعد قليل.",
    ML_DOMAIN_CONFIG: "تعذّر الاتصال بـ Cloudflare بحساب التفعيل. راجع إعدادات الخدمة.",
    ML_DOMAIN_DRAFT: "غيّر حالة المنشأة إلى مسودة قبل تجهيز الرابط.",
    ML_DOMAIN_STORE: "تعذّر العثور على إعدادات هذه المنشأة.",
    ML_DOMAIN_SLUG: "هذا معرّف محجوز لاستخدام المنصة.",
    ML_FORBIDDEN: "تجهيز الرابط متاح لمدير المنصة."
  };
  let domainPoll;
  const demoCatalog = [
    {"name":"إسبريسو","category":"قهوة ساخنة","price":"9","options":"سنقل أو دبل","note":"قهوة مركّزة بطعم غني."},
    {"name":"أمريكانو","category":"قهوة ساخنة","price":"11","options":"صغير أو كبير","note":""},
    {"name":"فلات وايت","category":"قهوة ساخنة","price":"15","options":"حليب كامل أو شوفان","note":""},
    {"name":"كابتشينو","category":"قهوة ساخنة","price":"14","options":"حليب كامل أو شوفان","note":""},
    {"name":"لاتيه ساخن","category":"قهوة ساخنة","price":"15","options":"فانيلا أو كراميل","note":""},
    {"name":"آيس سبانش لاتيه","category":"مشروبات باردة","price":"19","options":"حلاوة عادية أو خفيفة","note":"إسبريسو بارد مع الحليب المكثف."},
    {"name":"آيس أمريكانو","category":"مشروبات باردة","price":"13","options":"صغير أو كبير","note":""},
    {"name":"آيس ماتشا","category":"مشروبات باردة","price":"22","options":"حليب كامل أو شوفان","note":""},
    {"name":"كولد برو","category":"مشروبات باردة","price":"18","options":"","note":"قهوة منقوعة على البارد."},
    {"name":"V60 ساخن","category":"قهوة مقطّرة","price":"18","options":"محصول برازيلي أو إثيوبي","note":""},
    {"name":"كيكة التمر","category":"حلى","price":"17","options":"","note":"تُقدّم مع صوص التوفي."},
    {"name":"كوكيز الشوكولاتة","category":"حلى","price":"10","options":"","note":""},
    {"name":"كيكة الليمون","category":"حلى","price":"16","options":"","note":""}
  ];
  const logoTypes = ["image/png", "image/jpeg", "image/webp"];
  const maximumLogoSourceSize = 12.5 * 1024 * 1024;
  const maximumLogoLength = 72000;
  const rights = {
    catalog: ["تعديل الأصناف", "إضافة الأصناف وتعديل الأسعار والخيارات."],
    branding: ["الهوية والمعلومات", "تعديل الشعار والألوان وبيانات التواصل."],
    reports: ["عرض التقارير", "عرض الطلبات والمبيعات واستهلاك الرسائل."],
    activity: ["عرض سجل النشاط", "الاطلاع على سجل التغييرات لهذه المنشأة."]
  };
  const displayFeatures = {
    prices: ["عرض الأسعار", "يظهر سعر الصنف في المنيو العام."],
    options: ["عرض خيارات الأصناف", "تظهر الأحجام والإضافات المكتوبة لكل صنف."],
    notes: ["عرض ملاحظات الأصناف", "تظهر ملاحظات الأصناف أسفل أسمائها."],
    contact: ["عرض معلومات المنشأة", "تظهر المعلومات وبيانات التواصل أعلى المنيو."],
    logo: ["عرض الشعار", "يظهر الشعار في رأس المنيو."]
  };
  const liveFeatures = {
    orders: ["استقبال الطلبات", "تشغيل طلبات المنيو الإلكتروني في سينامون فليفر."],
    car: ["طلبات السيارة", "إتاحة الاستلام من السيارة حسب أهلية الزبون."],
    loyalty: ["برنامج الولاء", "تشغيل برنامج نقاط سينامون فليفر."]
  };
  const events = {
    created: "إنشاء منشأة", identity: "تحديث بيانات المنشأة أو النشر", branding: "تحديث الهوية والمعلومات",
    dashboard_tools: "تحديث أدوات لوحة المقهى", plan: "تطبيق باقة المنشأة", catalog: "تحديث الأصناف", features: "تحديث خصائص المنشأة", grant_member: "منح أو تعديل صلاحيات مستخدم",
    revoke_member: "إلغاء وصول مستخدم", sms: "تسجيل استهلاك الرسائل", delete_store: "حذف منشأة"
  };
  const errors = {
    invalid_credentials: "البريد أو كلمة المرور غير صحيحة.", email_not_confirmed: "أكّد بريدك من رسالة التفعيل.",
    over_email_send_rate_limit: "تعذّر إرسال التفعيل الآن. حاول لاحقًا.", weak_password: "اختر كلمة مرور أقوى.",
    ML_TEMPLATE_STOCK_EMPTY: "كل نسخ القالب محجوزة. أضف نسخًا قبل إنشاء منشأة جديدة.",
    ML_TEMPLATE_COUNT: "أدخل عددًا من 1 إلى 100.",
    ML_FORBIDDEN: "حسابك لا يملك الصلاحية لهذا الإجراء.", ML_INVALID_PERIOD: "اختر فترة صحيحة لا تتجاوز ٣٦٦ يومًا.",
    ML_INVALID_STORE: "راجع اسم المنشأة ومعرّفها والبيانات المدخلة.", ML_INVALID_CATALOG: "راجع بيانات الأصناف والأسعار.",
    ML_PRIMARY_OWNER: "عيّن مالكًا جديدًا قبل إزالة المالك الحالي.",
    ML_REQUEST_NOT_FOUND: "ما لقينا هذا الطلب. حدّث القائمة وحاول مرة ثانية.",
    ML_REQUEST_ALREADY_PROCESSED: "سبق إنشاء منشأة لهذا الطلب. حدّث القائمة لفتحها.",
    ML_OWNER_NOT_FOUND: "البريد غير مرتبط بحساب مفعّل. خلّ المستخدم ينشئ حسابه ويؤكد بريده أولًا.",
    ML_INVALID_PERMISSIONS: "راجع الصلاحيات المختارة.", ML_INVALID_USAGE: "تأكد من العدد والتاريخ.",
    ML_CUSTOM_PLAN_REQUIRED: "طبّق الباقة الخاصة قبل ضبط مربعات لوحة المقهى.",
    ML_INVALID_DASHBOARD_TOOLS: "تعذّر التحقق من أدوات لوحة المقهى.",
    ML_FEATURE_NOT_INCLUDED: "الميزة غير مشمولة في باقة المنشأة.",
    ML_BRANCH_LIMIT: "وصلت إلى الحد المسموح للفروع في الباقة.",
    ML_BRANCH_LIMIT_EXISTING: "أرشف الفروع الزائدة قبل اختيار هذه الباقة.",
    ML_BRANCH_NAME: "أدخل اسم فرع من 1 إلى 80 حرفًا.",
    ML_BRANCH_SHARED_HOST_REQUIRED: "تجهيز منيو مستقل للفروع متاح للمنشآت المرتبطة بالقالب المشترك.",
    ML_BRANCH_CATALOG_UNAVAILABLE: "تعذّر تجهيز نسخة الأصناف. راجع بيانات المنيو الرئيسي.",
    ML_BRANCH_BACKEND: "جهّز رابط وبيانات المنشأة أولًا.",
    ML_INVALID_BRANCH: "تعذّر تعديل هذا الفرع.",
    ML_INVALID_TABLE: "اختَر فرعًا وأدخل رقم طاولة من 1 إلى 999.",
    ML_TABLES_DISABLED: "رموز الطاولات غير مشمولة في الباقة.",
    "23505": "هذا الاسم مستخدم بالفعل في المنشأة.",
    ML_INVALID_FEATURES: "تعذّر التحقق من الخصائص المحددة.", ML_MEMBER_NOT_FOUND: "هذا الحساب لم يعد مرتبطًا بالمنشأة.",
    ML_DELETE_CONFIRM: "اكتب معرّف المنشأة كما هو لتأكيد الحذف.",
    ML_LOGO_INVALID: "تعذّر فتح الصورة. اختر ملف PNG أو JPG أو WebP صالحًا.",
    ML_LOGO_SIZE: "الحد الأقصى لحجم الصورة 12.5 ميغابايت.",
    ML_LEGACY_STORE: "نشر سينامون وتغيير نوعه يُدار من لوحة المقهى.", "23505": "معرّف الرابط مستخدم بالفعل."
  };
  let client, session, signingUp = false, busy = false, dataVersion = 0, accessStore = "";
  let data = {admin: false, stores: [], activity: []};
  let period = relativePeriod(30);

  function n(tag, text = null, classes = "") {
    const element = document.createElement(tag);
    if (text !== null) element.textContent = text;
    if (classes) element.className = classes;
    return element;
  }
  function group(tag, classes, ...children) {
    const element = n(tag, null, classes);
    element.append(...children);
    return element;
  }
  function button(text, action, classes = "", type = "button") {
    const element = n("button", text, "button " + classes);
    element.type = type;
    if (action) element.addEventListener("click", action);
    return element;
  }
  function link(text, url, classes = "") {
    const element = n("a", text, "button " + classes);
    element.href = url;
    element.target = "_blank";
    element.rel = "noopener";
    return element;
  }
  function note(element, text = "", bad = false) {
    element.hidden = !text;
    element.textContent = text;
    element.classList.toggle("error", bad);
  }
  function errorText(error) {
    return errors[error.code] || errors[error.message] || "تعذّر إتمام الإجراء. حاول مرة أخرى.";
  }
  function safeUrl(text) {
    try {
      const url = new URL(text);
      return url.protocol === "https:" && !url.username && !url.password ? url.href : null;
    } catch { return null; }
  }
  function uploadedLogo(value) {
    return typeof value === "string" && value.length <= maximumLogoLength &&
      /^data:image\/webp;base64,[A-Za-z0-9+/]+={0,2}$/.test(value);
  }
  function logoSource(value) { return uploadedLogo(value) ? value : safeUrl(value); }

  async function compressLogo(file) {
    if (file.size > maximumLogoSourceSize) throw Error("ML_LOGO_SIZE");
    if (file.type && !logoTypes.includes(file.type)) throw Error("ML_LOGO_INVALID");
    const handle = URL.createObjectURL(file);
    try {
      const image = new Image();
      image.src = handle;
      await image.decode();
      if (!image.naturalWidth || !image.naturalHeight) throw Error("ML_LOGO_INVALID");
      for (const [edge, quality] of [[512, .83], [384, .77], [256, .73], [192, .7]]) {
        const scale = Math.min(1, edge / Math.max(image.naturalWidth, image.naturalHeight));
        const canvas = n("canvas");
        canvas.width = Math.max(1, Math.round(image.naturalWidth * scale));
        canvas.height = Math.max(1, Math.round(image.naturalHeight * scale));
        canvas.getContext("2d").drawImage(image, 0, 0, canvas.width, canvas.height);
        const logo = canvas.toDataURL("image/webp", quality);
        if (uploadedLogo(logo)) return logo;
      }
      throw Error("ML_LOGO_INVALID");
    } catch {
      throw Error("ML_LOGO_INVALID");
    } finally {
      URL.revokeObjectURL(handle);
    }
  }
  function numeric(value) { return value == null ? "—" : fmt.format(value); }
  function currency(halalas) { return halalas == null ? "—" : sar.format(halalas / 100); }
  function dateLabel(day) { return short.format(new Date(day + "T00:00:00Z")); }
  function relativePeriod(days) {
    const now = new Date();
    return {from: ymd.format(new Date(now.getTime() - (days - 1) * 86400000)), to: ymd.format(now)};
  }
  function openDialog(title, contents) {
    $("dialog-title").textContent = title;
    $("dialog-body").replaceChildren(contents);
    if (!$("dialog").open) $("dialog").showModal();
  }
  function closeDialog() { if (!busy && $("dialog").open) $("dialog").close(); }
  function exitDialog() { if ($("dialog").open) $("dialog").close(); }

  async function rpc(action, params) {
    const {data: result, error} = await client.rpc(action, params);
    if (error) throw error;
    return result;
  }
  async function reload() {
    const version = ++dataVersion;
    const next = await rpc("ml_console_snapshot", {p_from: period.from, p_to: period.to});
    if (next.admin) {
      try { next.templateStock = await rpc("ml_template_inventory", {p_add: null}); }
      catch { next.templateStock = null; }
    }
    if (version === dataVersion) data = next;
  }
  async function refreshView() {
    try {
      await reload();
      note($("status"));
      render();
    } catch (error) { note($("status"), errorText(error), true); }
  }
  function show(page, slug, tab) {
    note($("status"));
    const route = [page, slug, tab].filter(Boolean).join("/");
    if (location.hash !== "#" + route) history.pushState(null, "", "#" + route);
    render();
    window.scrollTo({top: 0, behavior: "instant"});
  }
  function route() {
    const [page, slug, tab] = location.hash.slice(1).split("/");
    return {page: names[page] ? page : "overview", slug, tab};
  }
  function isAllowed(store, permission) { return store.permissions.includes(permission); }
  function usesSharedMenu(store) { return (data.web_stores || []).includes(store.id); }
  function cafeDashboardLink(store) {
    return link("لوحة تحكم المقهى", adminLink(store));
  }
  function menuLink(store) {
    const known = safeUrl(store.public_url);
    if (known) return known;
    if (usesSharedMenu(store)) return "https://" + store.slug + ".menulak.site/" +
      (store.status === "live" && !isMenuClosed(store) ? "" : "?preview=1");
    const url = new URL("./", location.href);
    url.searchParams.set("store", store.slug);
    return url.href;
  }
  function adminLink(store) {
    const known = safeUrl(store.admin_url);
    if (known) return known;
    if (usesSharedMenu(store)) return "https://" + store.slug + ".menulak.site/admin/";
    const url = new URL("./", location.href);
    url.hash = "stores/" + store.slug;
    return url.href;
  }

  function table(headers, rows) {
    const grid = n("table");
    const titles = group("tr", "", ...headers.map(name => {
      const cell = n("th", name);
      cell.scope = "col";
      return cell;
    }));
    grid.append(group("thead", "", titles), group("tbody", "", ...rows.map(row =>
      group("tr", "", ...row.map(value => value instanceof Node ? group("td", "", value) : n("td", value))))));
    return group("div", "table-wrap", grid);
  }
  function input(label, name, value = "", options = {}) {
    const control = n(options.tag || "input");
    control.name = name;
    if (options.tag === "select") {
      for (const [key, text] of Object.entries(options.choices)) {
        const option = n("option", text);
        option.value = key;
        control.append(option);
      }
    }
    for (const [key, attr] of Object.entries(options)) {
      if (["tag", "choices"].includes(key)) continue;
      if (typeof attr === "boolean") control[key] = attr;
      else control.setAttribute(key, attr);
    }
    control.value = value;
    return group("label", "", document.createTextNode(label), control);
  }
  function picker(label, name, value, choices, disabled = false) {
    return input(label, name, value, {tag: "select", choices, disabled});
  }
  function formValue(form, name) { return form.elements.namedItem(name).value.trim(); }
  function switches(definitions, values, readOnly = false) {
    const list = n("div");
    for (const [key, [name, description]] of Object.entries(definitions)) {
      const control = n("input");
      control.type = "checkbox";
      control.name = key;
      control.checked = values[key] === true;
      control.disabled = readOnly;
      control.setAttribute("role", "switch");
      const title = group("span", "", n("strong", name), n("small", description));
      list.append(group("label", "toggle-row", title, control));
    }
    return list;
  }
  function flags(form, definitions) {
    return Object.fromEntries(Object.keys(definitions).map(key => [key, form.elements.namedItem(key).checked]));
  }
  function section(title, ...nodes) {
    return group("section", "panel", group("div", "section-head", n("h2", title)), ...nodes);
  }
  function heading(title, description, actions = []) {
    return group("div", "page-heading", group("div", "", n("h1", title),
      ...(description ? [n("p", description, "subtle")] : [])), group("div", "head-actions", ...actions));
  }
  function empty(text) { return n("p", text, "empty"); }
  function isMenuClosed(store) {
    return store.status === "live" && data.closing_schedules?.[store.id]?.closed === true;
  }
  function statusPill(store) {
    return isMenuClosed(store) ? n("span","مغلق تلقائيًا","pill draft") : n("span",states[store.status],"pill "+store.status);
  }

  function dateControls() {
    const form = group("form", "tools",
      input("من", "from", period.from, {type: "date", required: true}),
      input("إلى", "to", period.to, {type: "date", required: true}),
      button("عرض الفترة", null, "", "submit"),
      button("آخر ٧ أيام", () => changePeriod(relativePeriod(7))),
      button("آخر ٣٠ يومًا", () => changePeriod(relativePeriod(30)))
    );
    form.addEventListener("submit", event => {
      event.preventDefault();
      changePeriod({from: formValue(form, "from"), to: formValue(form, "to")});
    });
    return form;
  }
  function changePeriod(next) {
    const days = (Date.parse(next.to) - Date.parse(next.from)) / 86400000;
    if (!Number.isFinite(days) || days < 0 || days > 365) return note($("status"), errors.ML_INVALID_PERIOD, true);
    period = next;
    refreshView();
  }

  function combinedSeries(stores) {
    const days = new Map();
    for (const store of stores) {
      for (const row of store.series || []) {
        const total = days.get(row.day) || {day: row.day, web: null, cashier: null, delivered: null, halalas: null, sms: null};
        for (const field of ["web", "cashier", "delivered", "halalas", "sms"]) {
          if (row[field] != null) total[field] = (total[field] || 0) + Number(row[field]);
        }
        if (store.legacy) {
          for (const field of ["web", "cashier", "delivered", "halalas"]) total[field] ??= 0;
        }
        days.set(row.day, total);
      }
    }
    return [...days.values()].sort((a, b) => a.day.localeCompare(b.day));
  }
  function stats(series) {
    const sum = key => series.some(row => row[key] != null) ? series.reduce((total, row) => total + (row[key] || 0), 0) : null;
    const web = sum("web"), cashier = sum("cashier");
    return {web, cashier, orders: web == null ? null : web + cashier, delivered: sum("delivered"), sales: sum("halalas"),
      sms: sum("sms") ?? (series.length ? 0 : null)};
  }
  function metric(label, value, detail) {
    return group("div", "panel metric", n("span", label, "metric-label"), n("strong", value), n("small", detail));
  }
  function metrics(series) {
    const s = stats(series);
    return group("div", "grid-metrics",
      metric("إجمالي الطلبات", numeric(s.orders), s.orders == null ? "لا توجد قناة طلبات مرتبطة" : "الإلكتروني والكاشير"),
      metric("الطلبات المسلّمة", numeric(s.delivered), "بحسب تاريخ إنشاء الطلب"),
      metric("قيمة الطلبات المسلّمة", currency(s.sales), "خلال الفترة المحددة"),
      metric("الرسائل المسجّلة", numeric(s.sms), "خلال الفترة المحددة")
    );
  }
  function orderChart(series) {
    if (!series.some(row => row.web != null)) return section("حركة الطلبات", empty("ما فيه قناة طلبات مرتبطة لهذه المنشأة."));
    const step = Math.max(1, Math.ceil(series.length / 18));
    const buckets = [];
    for (let i = 0; i < series.length; i += step) {
      const slice = series.slice(i, i + step);
      buckets.push({count: slice.reduce((total, row) => total + row.web + row.cashier, 0), day: slice[0].day,
        last: slice[slice.length - 1].day});
    }
    const max = Math.max(1, ...buckets.map(bucket => bucket.count));
    const chart = n("div", null, "chart");
    chart.setAttribute("aria-hidden", "true");
    for (const bucket of buckets) {
      const bar = n("div", null, "chart-bar" + (bucket.count === max ? " highlight" : ""));
      bar.style.setProperty("--value", (bucket.count / max * 100) + "%");
      bar.title = dateLabel(bucket.day) + (bucket.day === bucket.last ? "" : " – " + dateLabel(bucket.last)) + " · " + numeric(bucket.count);
      chart.append(bar);
    }
    const details = group("details", "chart-data", n("summary", "عرض الأرقام اليومية"),
      table(["التاريخ", "المنيو", "الكاشير", "مسلّمة", "الرسائل المسجّلة"], [...series].reverse().map(row =>
        [dateLabel(row.day), numeric(row.web), numeric(row.cashier), numeric(row.delivered), numeric(row.sms ?? 0)])));
    return section("حركة الطلبات", chart,
      group("div", "chart-dates", n("span", dateLabel(period.from)), n("span", dateLabel(period.to))), details);
  }
  function orderSources(series) {
    const s = stats(series);
    return section("مصادر الطلبات",
      group("div", "list-item", n("span", "المنيو الإلكتروني"), n("strong", numeric(s.web))),
      group("div", "list-item", n("span", "الكاشير"), n("strong", numeric(s.cashier))),
      group("div", "list-item", n("span", "الإجمالي"), n("strong", numeric(s.orders))));
  }

  function viewOverview() {
    const series = combinedSeries(data.stores);
    const live = data.stores.filter(store => store.status === "live").length;
    const hero = group("div", "hero",
      group("div", "", n("h1", "نظرة عامة"),
        n("p", numeric(data.stores.length) + " منشأة · " + numeric(live) + " منشورة", "subtle")),
      group("div", "head-actions", button("عرض المنشآت", () => show("stores"))));
    const recent = data.stores.slice(-4).reverse().map(store => group("div", "list-item",
      group("div", "", n("strong", store.name), n("p", kinds[store.kind], "subtle")),
      group("div", "actions", statusPill(store), button("فتح", () => show("stores", store.slug)))));
    return group("div", "", hero, dateControls(), metrics(series),
      group("div", "dashboard-grid", orderChart(series), orderSources(series)),
      section("المنشآت", ...(recent.length ? recent : [empty("ما فيه منشآت مرتبطة بالحساب.")])));
  }

  function viewStores() {
    const results = n("div");
    const search = input("ابحث باسم المنشأة", "search", "", {type: "search", placeholder: "اسم المنشأة أو معرّفها"});
    search.classList.add("grow");
    const kind = picker("نوع المنشأة", "kind", "", {"": "الكل", ...kinds});
    const status = picker("حالة النشر", "status", "", {"": "الكل", ...states});
    const tools = group("div", "tools", search, kind, status);
    function list() {
      const phrase = search.lastElementChild.value.trim().toLowerCase();
      const filtered = data.stores.filter(store =>
        (!kind.lastElementChild.value || store.kind === kind.lastElementChild.value) &&
        (!status.lastElementChild.value || store.status === status.lastElementChild.value) &&
        [store.name, store.slug].some(text => text.toLowerCase().includes(phrase)));
      results.replaceChildren(filtered.length ? table(["المنشأة", "النوع", "النشر", "مرجع الباقة", "الطلبات", "إجمالي الرسائل", ""],
        filtered.map(store => {
          const s = stats(combinedSeries([store]));
          const actions = group("div", "actions", button("إدارة المنشأة", () => show("stores", store.slug)));
          if (store.legacy || usesSharedMenu(store)) actions.append(cafeDashboardLink(store));
          return [group("div", "", n("strong", store.name), n("small", store.slug)), kinds[store.kind], statusPill(store),
            plans[store.plan], numeric(data.sms_usage?.[store.id]?.total ?? s.sms), actions];
        })) : empty("ما فيه منشآت مطابقة."));
    }
    tools.addEventListener("input", list);
    list();
    return group("div", "", heading("المنشآت", "المقاهي والمطاعم وإعدادات المنيو."), group("div", "panel", tools, results));
  }

  function qrDialog(store, url = menuLink(store), title = "رمز منيو " + store.name, filename = store.slug + "-qr.png") {
    const qr = qrcode(0, "M");
    qr.addData(url);
    qr.make();
    const canvas = n("canvas", null, "qr");
    canvas.setAttribute("aria-label", "رمز QR للمنيو");
    const count = qr.getModuleCount(), size = 8, quiet = 4;
    canvas.width = canvas.height = (count + quiet * 2) * size;
    const ink = canvas.getContext("2d");
    ink.fillStyle = "#fff";
    ink.fillRect(0, 0, canvas.width, canvas.height);
    ink.fillStyle = "#142d26";
    for (let row = 0; row < count; row++) {
      for (let col = 0; col < count; col++) if (qr.isDark(row, col)) ink.fillRect((col + quiet) * size, (row + quiet) * size, size, size);
    }
    const download = link("تحميل الرمز PNG", canvas.toDataURL(), "primary");
    download.download = filename;
    download.removeAttribute("target");
    openDialog(title, group("div", "", canvas, download));
  }

  async function copy(url) {
    try {
      await navigator.clipboard.writeText(url);
      note($("status"), "تم نسخ الرابط.");
    } catch {
      const fallback = input("انسخ الرابط", "link", url, {dir: "ltr", readonly: true});
      openDialog("رابط المنشأة", fallback);
      fallback.lastElementChild.select();
    }
  }

  function bindSave(form, label, send, message = "تم حفظ التغييرات.") {
    const feedback = n("p", null, "notice");
    feedback.setAttribute("role", "status");
    feedback.hidden = true;
    const submit = button(label, null, "primary", "submit");
    form.append(feedback, group("div", "actions", submit));
    form.addEventListener("submit", async event => {
      event.preventDefault();
      if (busy) return;
      busy = submit.disabled = true;
      note(feedback);
      let saved = false;
      try {
        const after = await send(text => note(feedback,text));
        saved = true;
        await reload();
        exitDialog();
        if (typeof after === "function") after();
        else render();
        note($("status"), message);
      } catch (error) {
        note(feedback, saved ? "تم الحفظ، وتعذّر تحديث العرض. أعد تحميل الصفحة لعرض التغييرات." : errorText(error), true);
      } finally { busy = submit.disabled = false; }
    });
    return form;
  }
  function write(store, action, payload) {
    return rpc("ml_console_write", {p_store: store?.id ?? null, p_action: action, p_data: payload});
  }

  async function requestMenuDomain(storeId) {
    domainRequests.add(storeId);
    domainFailures.delete(storeId);
    try {
      const job = await rpc("ml_begin_menu_domain",{p_store:storeId});
      if (job.state !== "working" || !job.attempt) return;
      const hostname = job.slug + ".menulak.site";
      let verified = false;
      for (const delay of [0,1000,2500]) {
        if (delay) await new Promise(resolve => setTimeout(resolve,delay));
        try {
          const response = await fetch("https://" + hostname + "/.well-known/menulak-routing", {
            cache:"no-store",credentials:"omit",redirect:"error",signal:AbortSignal.timeout(3200)
          });
          if (response.ok) {
            const checked = await response.json();
            if (checked.hostname === hostname && checked.slug === job.slug) {
              verified = true;
              break;
            }
          }
        } catch {}
      }
      await rpc("ml_finish_menu_domain",{
        p_store:storeId,p_attempt:job.attempt,p_error:verified ? null : "ML_DOMAIN_PENDING"
      });
    } catch (error) {
      domainFailures.set(storeId,error.message);
    } finally {
      domainRequests.delete(storeId);
    }
  }

  function menuDomainJob(store) {
    if (!autoDomainsAvailable || !data.admin || !store || usesSharedMenu(store)) return null;
    if (domainRequests.has(store.id)) return {state:"working"};
    if (domainFailures.has(store.id)) return {state:"failed",error:domainFailures.get(store.id)};
    return data.domain_jobs?.[store.id] ?? null;
  }

  function menuDomainPanel(store, job) {
    const ready = usesSharedMenu(store);
    if (!ready && !job) return null;
    const label = ready ? "جاهز" : job.state === "working" ? "جاري تجهيز الرابط" :
      job.state === "failed" ? "تعذّر تجهيز الرابط" : "بانتظار التفعيل";
    const controls = group("div", "list-item", n("span","حالة الرابط"), n("strong",label));
    if (!job || job.state === "working") return controls;
    const explanation = job.state === "failed"
      ? domainMessages[job.error] || "تعذّر تجهيز الرابط. حاول مرة أخرى."
      : "ابدأ التفعيل من هنا لتجهيز نطاق المنشأة.";
    const action = button(job.state === "failed" ? "إعادة المحاولة" : "تفعيل الرابط", async () => {
      const request = requestMenuDomain(store.id);
      render();
      await request;
      await refreshView();
    });
    return group("div","",controls,n("p",explanation,"subtle"),group("div","actions",action));
  }

  function showTemplateStock() {
    const stock = data.templateStock;
    if (!stock) return;
    const form = group("form", "form",
      n("p", `المتاحة: ${fmt.format(stock.available)} · المحجوزة: ${fmt.format(stock.reserved)} · الإجمالي: ${fmt.format(stock.total)}`),
      input("عدد النسخ الإضافية", "quantity", "10", {type: "number", min: "1", max: "100", step: "1", required: true})
    );
    openDialog("مخزون قالب سينامون فليفر v1",
      bindSave(form, "إضافة نسخ", () => rpc("ml_template_inventory", {
        p_add: Number(formValue(form, "quantity"))
      }), "تمت إضافة نسخ القالب."));
  }

  function identityForm(store, request = null) {
    const awaitingDomain = autoDomainsAvailable && store?.status === "draft" && data.domain_jobs?.[store.id] && !usesSharedMenu(store);
    const form = group("form", "form", group("div", "form-grid",
      input("اسم المنشأة", "name", store?.name || request?.store_name || "", {required: true, maxlength: "120"}),
      input("معرّف الرابط", "slug", store?.slug || request?.slug || "", {required: true, readonly: Boolean(store), dir: "ltr",
        maxlength: "63", pattern: "[a-z0-9]+(-[a-z0-9]+)*", placeholder: "cafe-name"}),
      picker("النوع", "kind", store?.kind || request?.store_kind || "cafe", kinds, Boolean(store?.legacy)),
      ...(!store?.legacy ? [input("تاريخ إيقاف المنيو","menu_closes_on",
        data.closing_schedules?.[store?.id]?.date || "",{type:"date"})] : []),
      ...(store ? [picker("حالة النشر", "status", store.status, states, Boolean(store.legacy || awaitingDomain))] : [])
    ));
    const packageInput = store ? null : packageFields(request?.plan || "menu");
    if (packageInput) form.append(packageInput.element);
    if (!store?.legacy) form.append(n("p","يقفل المنيو مع بداية التاريخ المحدد بتوقيت السعودية. اترك الخانة فارغة للإتاحة دون موعد إيقاف.","subtle"));
    const assignment = data.templateStock?.assignments?.[store?.id];
    if (assignment) form.append(n("p", "نسخة القالب: cinnamon-" + String(assignment.slot).padStart(2, "0") + " · v1", "subtle"));
    if (!store) {
      if (data.templateStock) {
        form.append(n("p", `النسخ المتبقية: ${fmt.format(data.templateStock.available)}. تُحجز نسخة تلقائيًا عند الحفظ.`, "subtle"));
      }
      form.firstElementChild.append(input("بريد مالك المنشأة", "owner_email", request?.email || session?.user?.email || "",
        {type:"email",required:true,dir:"ltr"}));
      const slugField = form.elements.namedItem("slug");
      const example = n("bdi", (slugField.value || "cafe-name") + ".menulak.site");
      slugField.closest("label").after(group("p", "subtle", document.createTextNode("اسم النطاق بعد تفعيله "), example));
      slugField.addEventListener("input", () => {
        const slug = slugField.value.trim();
        slugField.setCustomValidity(["admin","www","cinnamon-flavor"].includes(slug) ? "هذا المعرّف محجوز للمنصة." : "");
        example.textContent = (slugField.validity.valid ? slug : "cafe-name") + ".menulak.site";
      });
      form.append(n("p",autoDomainsAvailable ? "تُحفظ المنشأة كمسودة ويبدأ تجهيز رابطها تلقائيًا." : "تُحفظ المنشأة كمسودة.","subtle"));
    }
    if (awaitingDomain) form.append(n("p","يتاح النشر بعد تجهيز رابط المنشأة.","subtle"));
    return bindSave(form, store ? "حفظ البيانات" : "إنشاء المنشأة", async showProgress => {
      const payload = Object.fromEntries(["name", "slug", "kind"].map(key => [key, formValue(form, key)]));
      const choice = packageInput?.read();
      payload.plan = choice?.plan || store.plan;
      payload.status=store ? formValue(form,"status") : "draft";
      if (!store?.legacy) payload.menu_closes_on=formValue(form,"menu_closes_on");
      if (!store) payload.owner_email = formValue(form, "owner_email");
      const storeId = store
        ? await write(store, "identity", payload)
        : await rpc(request ? "ml_create_store_from_request" : "ml_create_store_with_access", {
          p_data: payload, p_custom: choice.custom, ...(request ? {p_request:request.id} : {})
        });
      if (!store) {
        if (autoDomainsAvailable) {
          showProgress("جارٍ تجهيز رابط المنشأة…");
          await requestMenuDomain(storeId);
        }
        return () => show("stores", payload.slug);
      }
    }, store ? "تم حفظ بيانات المنشأة." : "تم إنشاء المنشأة.");
  }

  function logoUpload(initial) {
    let value = logoSource(initial) || "", selection = 0, pending = Promise.resolve(), failure = null;
    const field = n("input");
    field.type = "file";
    field.accept = logoTypes.join(",");
    field.hidden = true;
    const preview = n("img", null, "logo-preview");
    preview.alt = "معاينة شعار المنشأة";
    const feedback = n("p", null, "notice");
    feedback.setAttribute("role", "status");
    feedback.hidden = true;
    const choose = button("اختيار صورة", () => field.click());
    const remove = button("إزالة الشعار", () => {
      selection++;
      value = "";
      failure = null;
      pending = Promise.resolve();
      note(feedback);
      display();
    });
    const area = group("div", "logo-drop",
      preview,
      group("div", "logo-drop-info", n("strong", "شعار المنشأة"),
        n("p", "اسحب الصورة هنا أو اختر ملفًا من جهازك. PNG أو JPG أو WebP.", "subtle"),
        group("div", "actions", choose, remove)),
      field);
    const wrapper = group("div", "form", area, feedback);
    function display() {
      preview.hidden = !value;
      remove.hidden = !value;
      if (value) preview.src = value;
      else preview.removeAttribute("src");
    }
    function load(file) {
      if (!file) return;
      const current = ++selection;
      failure = null;
      note(feedback, "جارٍ تجهيز الصورة…");
      pending = compressLogo(file).then(logo => {
        if (current !== selection) return;
        value = logo;
        display();
        note(feedback, "الصورة جاهزة. اضغط حفظ الهوية لتطبيقها.");
      }).catch(error => {
        if (current !== selection) return;
        failure = error;
        note(feedback, errorText(error), true);
      });
    }
    field.addEventListener("change", () => {
      load(field.files[0]);
      field.value = "";
    });
    for (const name of ["dragover", "dragenter"]) area.addEventListener(name, event => {
      event.preventDefault();
      if (event.dataTransfer) event.dataTransfer.dropEffect = "copy";
      area.classList.add("dragging");
    });
    area.addEventListener("dragleave", event => {
      if (!(event.relatedTarget instanceof Node) || !area.contains(event.relatedTarget)) area.classList.remove("dragging");
    });
    area.addEventListener("drop", event => {
      event.preventDefault();
      area.classList.remove("dragging");
      load(event.dataTransfer?.files[0]);
    });
    display();
    return {wrapper, async current() {
      let selected;
      do {
        selected = pending;
        await selected;
      } while (selected !== pending);
      if (failure) throw failure;
      return value;
    }};
  }

  function brandForm(store) {
    const upload = logoUpload(store.appearance?.logo);
    const form = group("form", "form", upload.wrapper,
      input("لون المنيو", "color", store.appearance?.color || "#254234", {type: "color"}),
      input("معلومات المنشأة وبيانات التواصل", "contact", store.contact || "", {tag: "textarea", maxlength: "500"}));
    return bindSave(form, "حفظ الهوية", async () => {
      const logo = await upload.current();
      await write(store, "branding", {color: formValue(form, "color"), logo, contact: formValue(form, "contact")});
    }, "تم حفظ الهوية والمعلومات.");
  }

  function productRow(product, refreshCount) {
    const row = group("div", "catalog-item form",
      group("div", "form-grid",
        input("اسم الصنف", "name", product.name || "", {required: true, maxlength: "100"}),
        input("القسم", "category", product.category || "", {required: true, maxlength: "70"}),
        input("السعر بالريال", "price", product.price ?? "", {type: "number", required: true, min: "0", max: "99999.99", step: ".01"}),
        input("الخيارات", "options", product.options || "", {maxlength: "300"})),
      input("ملاحظة", "note", product.note || "", {maxlength: "250"}));
    row.append(button("إزالة من القائمة", () => { row.remove(); refreshCount(); }));
    return row;
  }
  function catalogForm(store) {
    const items = n("div", null, "form");
    const count = n("p", null, "subtle");
    const add = button("+ إضافة صنف", () => {
      items.append(productRow({}, refreshCount));
      refreshCount();
      items.lastElementChild.querySelector("input").focus();
    });
    const preset = button("تعبئة منيو تجريبي", () => {
      const current = new Set([...items.querySelectorAll('input[name="name"]')].map(field => field.value.trim()));
      const available = demoCatalog.filter(product => !current.has(product.name));
      const rows = available.slice(0, Math.max(0, demoCatalog.length - items.childElementCount));
      items.append(...rows.map(product => productRow(product, refreshCount)));
      refreshCount();
      note(presetFeedback, "أضيفت الأصناف إلى القائمة. اضغط حفظ قائمة الأصناف لتطبيقها.");
    });
    const presetFeedback = n("p", null, "notice");
    presetFeedback.hidden = true;
    presetFeedback.setAttribute("role", "status");
    function refreshCount() {
      count.textContent = numeric(items.childElementCount) + " صنف";
      add.disabled = items.childElementCount >= 300;
      preset.disabled = items.childElementCount >= demoCatalog.length;
    }
    items.append(...(store.catalog || []).map(product => productRow(product, refreshCount)));
    refreshCount();
    const form = group("form", "form", group("div", "section-head", count, group("div", "actions", preset, add)),
      presetFeedback, items);
    return bindSave(form, "حفظ قائمة الأصناف", async () => {
      const payload = [...items.children].map(row => Object.fromEntries(
        [...row.querySelectorAll("input")].map(field => [field.name, field.value.trim()])));
      await write(store, "catalog", {items: payload});
    }, "تم تحديث الأصناف.");
  }

  function packageFields(initialPlan, saved = null) {
    const select = picker("الباقة", "package_plan", initialPlan, plans);
    const chosen = select.lastElementChild;
    const limit = input("الحد الأقصى للفروع", "package_limit", saved?.branch_limit ?? 1,
      {type: "number", min: "1", max: "50", step: "1"});
    const limitControl = limit.lastElementChild;
    const checkboxes = switches(packageFeatures, {...saved, tables: saved?.tables_enabled});
    checkboxes.querySelectorAll("input").forEach(control => control.removeAttribute("role"));
    const boxes = Object.fromEntries([...checkboxes.querySelectorAll("input")].map(control => [control.name, control]));
    const preview = n("p", "", "subtle");
    const custom = group("div", "form", limit, checkboxes);

    function sync() {
      const isCustom = chosen.value === "custom";
      custom.hidden = !isCustom;
      limitControl.disabled = !isCustom;
      boxes.orders.disabled = !isCustom;
      for (const feature of ["tables", "car", "loyalty"]) {
        boxes[feature].disabled = !isCustom || !boxes.orders.checked;
      }
      const defaults = packageDefaults[chosen.value];
      preview.hidden = !defaults;
      if (defaults) {
        preview.textContent = "عدد الفروع " + fmt.format(defaults.branch_limit) + " · " +
          (Object.keys(packageFeatures).filter(key => defaults[key]).map(key => packageFeatures[key][0]).join("، ") || "عرض المنيو");
      }
    }
    chosen.addEventListener("change", sync);
    boxes.orders.addEventListener("change", sync);
    sync();

    return {
      element: group("div", "form", select, preview, custom),
      read() {
        const plan = chosen.value;
        return {plan, custom: plan === "custom" ? {
          branch_limit: Number(limitControl.value),
          orders: boxes.orders.checked,
          tables: !boxes.tables.disabled && boxes.tables.checked,
          car: !boxes.car.disabled && boxes.car.checked,
          loyalty: !boxes.loyalty.disabled && boxes.loyalty.checked
        } : null};
      }
    };
  }

  function routeLink(store, source) {
    const url = new URL(menuLink(store));
    if (source) url.searchParams.set("src", source);
    else url.searchParams.set("branch", "main");
    return url.href;
  }

  function dashboardToolsForm(store, settings) {
    const hidden = new Set(settings.locked);
    const form = group("form", "form");
    for (const [tool,label] of Object.entries(dashboardTools)) {
      const check = n("input");
      check.type = "checkbox";
      check.name = tool;
      check.checked = !hidden.has(tool);
      form.append(group("label","toggle-row",n("span",label),check));
    }
    const status = settings.requests.length
      ? n("p","طلبات ترقية من المقهى · " + settings.requests.map(tool => dashboardTools[tool]).join("، "),"notice")
      : null;
    return section("مربعات لوحة المقهى", n("p","المربع المحدد متاح. المربع غير المحدد يعرض رسالة الترقية عند فتحه.","subtle"),
      ...[status].filter(Boolean), bindSave(form, "حفظ صلاحيات المربعات", () => rpc("ml_set_dashboard_tools", {
        p_store: store.id,
        p_locked: Object.keys(dashboardTools).filter(tool => !form.elements.namedItem(tool).checked)
      }), "تم حفظ صلاحيات المربعات."));
  }

  function independentBranchUrl(store, branch, admin = false) {
    const url = new URL(admin ? adminLink(store) : menuLink(store));
    if (!branch.is_default) url.searchParams.set("branch", branch.id);
    return url.href;
  }

  function provisionBranch(store, branch) {
    const form = group("form", "form", picker("المنيو عند البداية", "catalog", "empty",
      {empty:"منيو فارغ", copy:"نسخ أصناف الفرع الرئيسي مرة واحدة"}));
    return bindSave(form, "تجهيز لوحة الفرع والمنيو", () => rpc("ml_open_independent_branch", {
      p_store:store.id, p_branch:branch.id, p_copy:formValue(form, "catalog") === "copy"
    }), "تم تجهيز منيو الفرع ولوحة التحكم.");
  }

  function branchReportSection(store) {
    const sectionBody = n("div", "subtle", "جارٍ تحميل مقارنة الفروع…");
    rpc("ml_independent_branch_report", {p_store:store.id,p_from:period.from,p_to:period.to}).then(rows => {
      if (!sectionBody.isConnected) return;
      const totals = rows.reduce((total,row) => ({
        orders:total.orders+Number(row.orders), delivered:total.delivered+Number(row.delivered), waiting:total.waiting+Number(row.waiting),
        halalas:total.halalas+Number(row.halalas)
      }), {orders:0,delivered:0,waiting:0,halalas:0});
      const chooser = picker("الفرع", "report_branch", "", {"":"كل الفروع", ...Object.fromEntries(rows.map(row=>[row.id,row.name]))});
      const results = n("div");
      const renderBranchRows = () => {
        const selected = chooser.lastElementChild.value;
        const renderRows = selected ? rows.filter(row=>row.id===selected) : [...rows, {...totals,name:"إجمالي المنشأة"}];
        const products = new Map();
        for (const row of renderRows) for (const item of row.products || []) {
          products.set(item.name,(products.get(item.name)||0)+Number(item.units));
        }
        const ranking = [...products].sort((a,b)=>b[1]-a[1]).slice(0,10);
        results.replaceChildren(table(["الفرع", "الطلبات", "قائمة الانتظار", "تم التسليم", "المبيعات"],
          renderRows.map(row=>[row.name,numeric(row.orders),numeric(row.waiting),numeric(row.delivered),currency(row.halalas)])));
        if (ranking.length) results.append(section("الأصناف الأكثر طلبًا",table(["الصنف","الكمية"],
          ranking.map(([name,units])=>[name,numeric(units)]))));
      };
      chooser.addEventListener("change",renderBranchRows);
      renderBranchRows();
      sectionBody.className = "form";
      sectionBody.replaceChildren(chooser,results);
    }).catch(error => { if (sectionBody.isConnected) sectionBody.textContent=errorText(error); });
    return section("تقارير الفروع",sectionBody);
  }

  function accessPanelForStore(store) {
    const outlet = n("div");
    outlet.textContent = "جارٍ تحميل الباقة والفروع…";
    Promise.all([
      rpc("ml_store_access", {p_store: store.id}),
      rpc("ml_dashboard_tools_admin", {p_store: store.id})
    ]).then(([result, tools]) => {
      if (!outlet.isConnected) return;
      const fields = packageFields(result.plan, result.access);
      const planForm = group("form", "form", fields.element);
      if (!result.access) planForm.append(n("p", "اختر الباقة واحفظها لتطبيق حدودها ومزاياها على المنشأة.", "subtle"));
      const branchForm = group("form", "form", input("اسم الفرع", "branch_name", "", {required: true, maxlength: "80"}));
      const activeCount = result.branches.filter(branch => branch.active).length;
      const branches = result.branches.map(branch => {
        const showLink = branch.active && (store.legacy || usesSharedMenu(store));
        const actions = showLink ? group("div", "actions",
          ...(branch.is_default || branch.independent ? [
            link("لوحة التحكم", independentBranchUrl(store, branch, true))
          ] : []),
          link("فتح منيو الفرع", branch.is_default || branch.independent ? independentBranchUrl(store, branch) : routeLink(store, branch.source_code)),
          button("رمز الفرع", () => qrDialog(store, branch.is_default || branch.independent ? independentBranchUrl(store,branch) : routeLink(store,branch.source_code), "رمز " + branch.name,
            store.slug + "-" + (branch.source_code || "main") + ".png"))) : null;
        const card = section(branch.name);
        if (actions) card.append(actions);
        if (branch.active && !branch.is_default && !branch.independent && !store.legacy && usesSharedMenu(store)) {
          card.append(provisionBranch(store,branch));
        }
        if (!branch.is_default) {
          const form = group("form", "form");
          card.append(bindSave(form, branch.active ? "أرشفة الفرع" : "إعادة تشغيل الفرع", () => rpc("ml_change_store_branch", {
            p_store: store.id, p_branch: branch.id, p_active: !branch.active
          }), branch.active ? "تمت أرشفة الفرع وإيقاف روابطه." : "تم تشغيل الفرع."));
        }
        if (branch.active && result.access?.tables_enabled) {
          const form = group("form", "form",
            input("رقم الطاولة", "table_number", "", {type: "number", min: "1", max: "999", required: true}));
          card.append(bindSave(form, "حفظ رمز الطاولة", () => rpc("ml_add_store_table", {
            p_store: store.id, p_branch: branch.id, p_number: Number(formValue(form, "table_number"))
          }), "رمز الطاولة جاهز."));
          if (showLink && branch.tables.length) card.append(table(["الطاولة", "رمز QR"], branch.tables.map(seat => [
            fmt.format(seat.table_number), button("عرض الرمز", () => qrDialog(store, routeLink(store, seat.source_code),
              branch.name + " · طاولة " + fmt.format(seat.table_number), store.slug + "-" + seat.source_code + ".png"))
          ])));
        }
        return card;
      });
      outlet.replaceChildren(group("div", "detail-content",
        section("الباقة", bindSave(planForm, "تطبيق الباقة", () => {
          const choice = fields.read();
          return rpc("ml_set_store_access", {p_store: store.id, p_plan: choice.plan, p_custom: choice.custom});
        }, "تم تطبيق الباقة.")),
        ...(result.plan === "custom" && result.access ? [dashboardToolsForm(store, tools)] : []),
        section("الفروع", n("p", fmt.format(activeCount) + " / " + fmt.format(result.access?.branch_limit ?? 1), "subtle"),
          ...(activeCount < (result.access?.branch_limit ?? 1) ? [
            bindSave(branchForm, "إضافة فرع", () => rpc("ml_add_store_branch", {
              p_store: store.id, p_name: formValue(branchForm, "branch_name")
            }), "تمت إضافة الفرع.")
          ] : [])),
        ...branches));
    }).catch(error => { if (outlet.isConnected) outlet.textContent = errorText(error); });
    return outlet;
  }

  function featureForm(store) {
    const definitions = store.legacy ? liveFeatures : displayFeatures;
    const options = store.legacy ? store.operations : store.features;
    const form = group("form", "form", switches(definitions, options, !data.admin));
    if (!data.admin) return form;
    return bindSave(form, "حفظ الخصائص", async () => {
      await write(store, "features", flags(form, definitions));
    }, "تم تحديث خصائص المنشأة.");
  }

  function checkoutVerificationForm(store, enabled) {
    const controls = {verify: ["تأكيد رقم الجوال عند الطلب", "إذا سبق تأكيد الرقم في نفس الجلسة، يكمل الزبون الطلب بدون رمز جديد."]};
    const form = group("form", "form", switches(controls, {verify: enabled}));
    return bindSave(form, "حفظ إعداد تأكيد الجوال", async () => {
      const verify = flags(form, controls).verify;
      const saved = await rpc("ml_set_checkout_phone_verification", {p_store: store.id, p_enabled: verify});
      if (saved !== verify) throw Error("ML_INVALID_FEATURES");
    }, "تم حفظ إعداد تأكيد الجوال.");
  }

  function smsUsageRows(store) {
    const usage = data.sms_usage?.[store.id];
    if (!usage) return [];
    return [
      group("div", "list-item", n("span", "الرسائل اليوم"), n("strong", numeric(usage.today))),
      group("div", "list-item", n("span", "إجمالي الرسائل المسجّلة"), n("strong", numeric(usage.total)))
    ];
  }

  function smsForm(store) {
    const form = group("form", "form",
      n("p", "تُسجّل الرسائل الجديدة تلقائيًا. يمكنك تصحيح إجمالي يوم سابق من تقرير توكيد.", "subtle"),
      group("div", "form-grid", input("تاريخ الاستهلاك", "day", period.to, {type: "date", required: true, max: ymd.format(new Date())}),
        input("عدد الرسائل", "used", "", {type: "number", required: true, min: "0", max: "1000000", step: "1"})));
    return bindSave(form, "حفظ العدد", async () => {
      await rpc("ml_record_sms_usage", {p_store: store.id, p_date: formValue(form, "day"),
        p_used: form.elements.namedItem("used").valueAsNumber});
    }, "تم حفظ استهلاك الرسائل لهذا اليوم.");
  }

  function activityList(items) {
    if (!items.length) return empty("ما فيه تغييرات مسجّلة في الفترة المحددة.");
    return group("div", "", ...items.map(item => group("article", "activity-item",
      n("strong", events[item.event] || item.event),
      n("p", [item.name, stamp.format(new Date(item.created_at)), item.actor].filter(Boolean).join(" · ")))));
  }

  function memberForm(store, member) {
    const initial = Object.fromEntries(Object.keys(rights).map(key => [key, member ? member.permissions.includes(key) : key === "catalog"]));
    const form = group("form", "form",
      input("بريد المستخدم المؤكّد", "email", member?.email || "", {type: "email", required: true, readonly: Boolean(member), dir: "ltr"}),
      switches(rights, initial));
    return bindSave(form, member ? "حفظ الصلاحيات" : "منح الصلاحيات", async () => {
      const selected = Object.entries(flags(form, rights)).filter(([, enabled]) => enabled).map(([permission]) => permission);
      await write(store, "grant_member", {email: formValue(form, "email"), role: "staff", permissions: selected});
    }, "تم حفظ الصلاحيات.");
  }
  function revokeDialog(store, member) {
    const form = group("form", "form", n("p", "إلغاء وصول " + member.email + " إلى " + store.name + "؟"));
    bindSave(form, "إلغاء وصول المستخدم", async () => {
      await write(store, "revoke_member", {id: member.id});
    }, "تم إلغاء وصول المستخدم.");
    form.querySelector('button[type="submit"]').className = "button danger";
    openDialog("إلغاء الوصول", form);
  }
  function deleteStoreDialog(store) {
    const confirmation = input("معرّف المنشأة للتأكيد", "slug", "", {required: true, dir: "ltr", autocomplete: "off"});
    const form = group("form", "form",
      n("p", "سيُحذف «" + store.name + "» نهائيًا مع منيوه وشعاره وصلاحياته واستهلاك الرسائل المسجّل له، ويتوقف رابط المنيو."),
      group("p", "subtle", document.createTextNode("للتأكيد، اكتب "), n("bdi", store.slug)),
      confirmation);
    bindSave(form, "حذف المنشأة نهائيًا", async () => {
      const slug = formValue(form, "slug");
      if (slug !== store.slug) throw Error("ML_DELETE_CONFIRM");
      await write(store, "delete_store", {slug});
      return () => show("stores");
    }, "تم حذف المنشأة نهائيًا.");
    const confirm = form.querySelector('button[type="submit"]');
    confirm.className = "button danger";
    confirm.disabled = true;
    confirmation.addEventListener("input", () => { confirm.disabled = formValue(form, "slug") !== store.slug; });
    openDialog("تأكيد حذف المنشأة", form);
    confirmation.lastElementChild.focus();
  }
  function accessPanel(store) {
    if (store.legacy) return section("صلاحيات سينامون فليفر",
      n("p", "حسابات موظفي هذا المقهى تُدار من قسم الموظفين في لوحة سينامون فليفر.", "subtle"),
      group("div", "actions", link("فتح لوحة سينامون فليفر", adminLink(store))));
    const list = store.members?.map(member => group("div", "member-row",
      group("div", "", n("strong", member.email), n("p",
        [roles[member.role], ...member.permissions.map(permission => rights[permission]?.[0]).filter(Boolean)].join(" · "), "subtle")),
      ...(member.role==="owner" ? [] : [group("div", "actions", button("تعديل", () => openDialog("تعديل صلاحيات المستخدم", memberForm(store, member))),
        button("إلغاء الوصول", () => revokeDialog(store, member), "danger"))]))) || [];
    return section("المستخدمون المرتبطون",
      group("div", "actions", button("تعيين المالك", () => {
          const form=group("form","form",
            n("p","لكل منشأة مالك واحد. تغيير المالك ينقل إدارة المنيو للحساب الجديد.", "subtle"),
            input("بريد المالك المؤكّد","email",store.members?.find(member=>member.role==="owner")?.email || "",
              {type:"email",required:true,dir:"ltr"}));
          bindSave(form,"حفظ المالك",async () => write(store,"set_owner",{email:formValue(form,"email")}),"تم حفظ مالك المنشأة.");
          openDialog("تعيين مالك المنشأة",form);
        }),
        button("+ إضافة مستخدم", () => openDialog("إضافة مستخدم للمنشأة", memberForm(store)), "primary"),
        button("نسخ رابط دخول المنشأة", () => copy(adminLink(store)))),
      ...(list.length ? list : [empty("ما فيه مستخدمون مرتبطون.")]));
  }

  function viewAccess() {
    if (!data.admin) return section("الصلاحيات", empty("تعديل صلاحيات الحسابات متاح لمدير المنصة."));
    const store = data.stores.find(item => item.id === accessStore) || data.stores[0];
    if (!store) return section("الصلاحيات", empty("أضف منشأة أولًا حتى تربط بها المستخدمين."));
    const choices = Object.fromEntries(data.stores.map(item => [item.id, item.name]));
    const field = picker("المنشأة", "scope", store.id, choices);
    field.addEventListener("change", event => { accessStore = event.target.value; render(); });
    return group("div", "", heading("الصلاحيات", "حدد وصول كل مستخدم بحسب مهامه داخل المنشأة."),
      group("div", "panel tools", field), accessPanel(store));
  }
  function viewHistory() {
    const output = n("div");
    const field = picker("المنشأة", "scope", "", {"": "كل المنشآت", ...Object.fromEntries(data.stores.map(store => [store.id, store.name]))});
    const kind = picker("نوع التغيير", "event", "", {"": "كل التغييرات", ...events});
    const controls = group("div", "tools", field, kind);
    function update() {
      output.replaceChildren(activityList(data.activity.filter(item =>
        (!field.lastElementChild.value || field.lastElementChild.value === item.store_id) &&
        (!kind.lastElementChild.value || kind.lastElementChild.value === item.event))));
    }
    controls.addEventListener("change", update);
    update();
    return group("div", "", heading("سجل النشاط", "آخر ١٥٠ تغييرًا ضمن الفترة المحددة."),
      section("التاريخ والفلاتر", dateControls(), controls), section("التغييرات المسجّلة", output));
  }

  function storeView(store, requested) {
    const domainJob = menuDomainJob(store);
    const schedule = data.closing_schedules?.[store.id];
    const closed = isMenuClosed(store);
    const tabs = [["details", "البيانات"]];
    if (data.admin || !store.legacy && isAllowed(store, "branding")) tabs.push(["features", "الخصائص والهوية"]);
    if (!store.legacy && isAllowed(store, "catalog")) tabs.push(["catalog", "الأصناف"]);
    if (isAllowed(store, "reports")) tabs.push(["reports", "التقارير"]);
    if (data.admin) tabs.push(["access-plan", "الباقة والفروع"], ["members", "الصلاحيات"]);
    if (isAllowed(store, "activity")) tabs.push(["activity", "السجل"]);
    const active = tabs.some(([id]) => id === requested) ? requested : "details";
    const nav = group("div", "tabs", ...tabs.map(([id, title]) => {
      const tab = button(title, () => show("stores", store.slug, id));
      tab.className = "tab";
      tab.setAttribute("aria-selected", id === active);
      tab.setAttribute("role", "tab");
      return tab;
    }));
    nav.setAttribute("role", "tablist");
    nav.setAttribute("aria-label", "تفاصيل المنشأة");
    const actions = [button("كل المنشآت", () => show("stores"))];
    if (store.legacy || usesSharedMenu(store)) actions.push(cafeDashboardLink(store));
    if (!domainJob && (store.status === "live" || isAllowed(store, "branding") || isAllowed(store, "catalog"))) {
      actions.push(link(closed ? "معاينة المنيو المغلق" : store.status === "live" ? "فتح المنيو" : "معاينة المسودة", menuLink(store)));
    }
    if (!domainJob && !closed && store.status === "live") actions.push(button("نسخ رابط المنيو", () => copy(menuLink(store))), button("رمز QR", () => qrDialog(store)));
    let content;
    switch (active) {
      case "access-plan": content = accessPanelForStore(store); break;
      case "features":
        content = group("div", "detail-content", section("خصائص المنشأة", featureForm(store)));
        if (data.admin && typeof data.checkout_phone_verification?.[store.id] === "boolean") {
          content.append(section("تأكيد الجوال", checkoutVerificationForm(store, data.checkout_phone_verification[store.id]),
            ...smsUsageRows(store)));
        }
        if (!store.legacy && isAllowed(store, "branding")) content.append(section("الهوية والمعلومات", brandForm(store)));
        break;
      case "catalog":
        content = section("إدارة الأصناف", usesSharedMenu(store)
          ? link("إدارة الأصناف من لوحة المقهى", adminLink(store))
          : catalogForm(store));
        break;
      case "reports": {
        const series = combinedSeries([store]);
        content = group("div", "detail-content", section("فترة التقرير", dateControls()), branchReportSection(store), metrics(series),
          group("div", "dashboard-grid", orderChart(series), orderSources(series)));
        if (store.customers != null) content.append(section("الزبائن",
          group("div", "list-item", n("span", "أرقام الجوال المختلفة"), n("strong", numeric(store.customers)))));
        const smsDays = [...series].reverse().filter(row => row.sms != null);
        content.append(section("استهلاك الرسائل",
          ...smsUsageRows(store),
          ...(data.admin ? [smsForm(store)] : []),
          smsDays.length ? table(["التاريخ", "الرسائل المسجّلة"], smsDays.map(row =>
            [dateLabel(row.day), numeric(row.sms)])) : empty("٠ رسائل مسجّلة خلال الفترة المحددة.")));
        break;
      }
      case "members": content = accessPanel(store); break;
      case "activity": content = section("سجل المنشأة", dateControls(), activityList(data.activity.filter(item => item.store_id === store.id))); break;
      default: {
        const domainPanel = menuDomainPanel(store,domainJob);
        content = section("بيانات المنشأة",
          group("div", "list-item", n("span", "حالة النشر"), statusPill(store)),
          ...(!store.legacy ? [group("div","list-item",n("span","تاريخ إيقاف المنيو"),n("bdi",schedule?.date || "غير محدد"))] : []),
          group("div", "list-item", n("span", "معرّف الرابط"), n("bdi", store.slug)),
          ...(domainPanel ? [domainPanel] : []),
          ...(usesSharedMenu(store) ? [group("div", "list-item", n("span", "اسم النطاق"), n("bdi", new URL(menuLink(store)).hostname))] : []),
          group("div", "list-item", n("span", "الباقة"), n("strong", plans[store.plan])),
          group("div", "list-item", n("span", "تاريخ الإضافة"), n("strong", stamp.format(new Date(store.created_at)))),
          group("div", "actions", ...(data.admin ? [button("تعديل بيانات المنشأة", () => openDialog("تعديل المنشأة", identityForm(store)), "primary")] : []),
            ...(usesSharedMenu(store) ? [button("نسخ رابط لوحة التحكم", () => copy(adminLink(store)))] : [])));
        if (data.admin && !store.legacy) {
          content.append(group("div", "danger-actions",
            button("حذف المنشأة", () => deleteStoreDialog(store), "danger")));
        }
      }
    }
    const assignment = data.templateStock?.assignments?.[store.id];
    const subtitle = assignment
      ? kinds[store.kind] + " · cinnamon-" + String(assignment.slot).padStart(2, "0") + " · v1"
      : kinds[store.kind];
    return group("div", "", heading(store.name, subtitle, actions), nav, content);
  }

  function inboxDetails(entry) {
    const isOrder = entry.kind === "order";
    const fields = [["الاسم",entry.name],["البريد الإلكتروني",n("bdi",entry.email)],
      ["تاريخ الاستلام",stamp.format(new Date(entry.created_at))]];
    if (isOrder) {
      fields.push(["اسم المنشأة",entry.store_name],["النوع",kinds[entry.store_kind]],["الباقة",inboxPlans[entry.plan]],
        ["مدة الاشتراك",entry.billing === "annual" ? "سنوي" : "شهري"],["الدومين",n("bdi",entry.slug + ".menulak.site")]);
    } else fields.push(["النوع",entry.category === "complaint" ? "شكوى" : "اقتراح"]);
    fields.push([isOrder ? "الملاحظة" : "الرسالة",entry.message || "—"]);
    const content = group("div","form inbox-details", ...fields.map(([label,value]) =>
      group("div","list-item",n("strong",label),typeof value === "string" ? n("span",value) : value)));
    if (isOrder) {
      const store = data.stores.find(item => item.id === entry.store_id);
      if (store) content.append(button("فتح المنشأة", () => { exitDialog(); show("stores",store.slug); },"primary"));
      else if (entry.processed_at) content.append(n("p","تمت معالجة هذا الطلب.","subtle"));
      else content.append(button("إنشاء المنشأة", () => {
        openDialog("إنشاء منشأة من الطلب",identityForm(null,entry));
      },"primary"));
    } else if (!entry.processed_at) {
      content.append(bindSave(n("form",null,"form"),"تمت المراجعة", async () => {
        const {error} = await client.from("ml_platform_inbox").update({processed_at:new Date().toISOString()})
          .eq("id",entry.id).is("processed_at",null);
        if (error) throw error;
      },"تم تسجيل مراجعة الرسالة."));
    }
    openDialog(isOrder ? "تفاصيل طلب الاشتراك" : "تفاصيل الرسالة",content);
  }

  function inboxView(kind) {
    const isOrder = kind === "order";
    const output = n("div");
    const processed = picker("الحالة","processed","new",{
      new:"الجديدة", done:isOrder ? "المنشآت التي أُنشئت" : "تمت مراجعتها"
    });
    const filter = processed.lastElementChild;
    const previous = button("السابق", () => load(page - 1));
    const next = button("التالي", () => load(page + 1));
    const controls = group("div","tools",processed,button("تحديث",() => load(page)));
    const pagination = group("div","actions",previous,next);
    pagination.hidden = true;
    const limit = 30;
    let page = 0, requestVersion = 0;
    async function load(index) {
      const version = ++requestVersion;
      page = Math.max(0,index);
      pagination.hidden = true;
      output.replaceChildren(empty("جارٍ التحميل…"));
      const query = client.from("ml_platform_inbox")
        .select("id,kind,name,email,store_name,store_kind,slug,plan,billing,category,message,created_at,processed_at,store_id")
        .eq("kind",kind).order("created_at",{ascending:false}).order("id",{ascending:false})
        .range(page * limit, (page + 1) * limit);
      if (filter.value === "new") query.is("processed_at",null);
      else query.not("processed_at","is",null);
      const {data: entries,error} = await query;
      if (version !== requestVersion) return;
      if (error) {
        output.replaceChildren(empty("تعذّر تحميل القائمة. جرّب التحديث."));
        return;
      }
      const headers = isOrder ? ["الاسم","اسم المنشأة","الباقة","الدومين","الملاحظة","التفاصيل"]
        : ["الاسم","نوع الرسالة","الرسالة","التاريخ","التفاصيل"];
      const rows = entries.slice(0,limit).map(entry => {
        const preview = n("span",entry.message || "—","inbox-note");
        const details = button("التفاصيل",() => inboxDetails(entry));
        return isOrder
          ? [entry.name,entry.store_name,inboxPlans[entry.plan],n("bdi",entry.slug + ".menulak.site"),preview,details]
          : [entry.name,entry.category === "complaint" ? "شكوى" : "اقتراح",preview,stamp.format(new Date(entry.created_at)),details];
      });
      output.replaceChildren(rows.length ? table(headers,rows) : empty(isOrder ? "ما فيه طلبات في هذه القائمة." : "ما فيه رسائل في هذه القائمة."));
      previous.disabled = page === 0;
      next.disabled = entries.length <= limit;
      pagination.hidden = previous.disabled && next.disabled;
    }
    filter.addEventListener("change",() => load(0));
    load(0);
    return group("div","",heading(isOrder ? "الطلبات" : "الشكاوى والاقتراحات"),
      section(isOrder ? "طلبات الاشتراك" : "الرسائل الواردة",controls,output,pagination));
  }

  function render() {
    clearTimeout(domainPoll);
    if (!session) return;
    const current = route();
    const {slug, tab} = current;
    const page = !data.admin && ["requests","feedback"].includes(current.page) ? "overview" : current.page;
    const store = data.stores.find(item => item.slug === slug);
    for (const item of $("navigation").querySelectorAll("[data-page]")) {
      if (item.dataset.page === page) item.setAttribute("aria-current", "page");
      else item.removeAttribute("aria-current");
    }
    $("nav-access").hidden = $("nav-requests").hidden = $("nav-feedback").hidden = !data.admin;
    $("add-store").hidden = !data.admin;
    const stockButton = $("template-stock");
    stockButton.hidden = !data.admin;
    stockButton.disabled = !data.templateStock;
    stockButton.textContent = data.templateStock
      ? "نسخ القالب المتبقية: " + fmt.format(data.templateStock.available)
      : "مخزون القالب غير متاح";
    $("account-role").textContent = data.admin ? "مدير المنصة" : "حساب منشأة";
    $("account-email").textContent = session.user?.email || "";
    $("breadcrumb").textContent = store ? "المنشآت / " + store.name : names[page];
    const pages = {overview:viewOverview,stores:viewStores,access:viewAccess,history:viewHistory,
      requests:() => inboxView("order"), feedback:() => inboxView("feedback")};
    $("view").replaceChildren(page === "stores" && store ? storeView(store, tab) : pages[page]());
    if (page === "stores" && menuDomainJob(store)?.state === "working") {
      domainPoll = setTimeout(refreshView,2500);
    }
  }

  async function publicMenu(slug) {
    $("public-menu").hidden = false;
    try {
      const store = await rpc("ml_public_menu", {p_slug: slug});
      if (!store) return note($("menu-status"), "هذا المنيو غير منشور أو الرابط غير صحيح.");
      const published = safeUrl(store.public_url);
      if (published) return location.replace(published);
      document.title = store.name + " | منيو لك";
      $("menu-brand").hidden = false;
      $("menu-name").textContent = store.name;
      $("menu-contact").textContent = store.contact;
      $("menu-contact").hidden = !store.contact;
      const color = store.appearance?.color;
      if (/^#[0-9a-f]{6}$/i.test(color)) {
        const brand = $("menu-brand");
        brand.style.setProperty("--menu-color", color);
        const rgb = color.slice(1).match(/../g).map(x => {
          const c = parseInt(x, 16) / 255;
          return c <= .04045 ? c / 12.92 : ((c + .055) / 1.055) ** 2.4;
        });
        brand.style.color = rgb[0] * .2126 + rgb[1] * .7152 + rgb[2] * .0722 >= .18 ? "#111" : "#fff";
      }
      const logo = logoSource(store.appearance?.logo);
      if (logo) {
        $("menu-logo").src = logo;
        $("menu-logo").alt = "شعار " + store.name;
        $("menu-logo").hidden = false;
      }
      const categories = new Map();
      for (const product of store.catalog) {
        if (!categories.has(product.category)) categories.set(product.category, []);
        const description = group("div", "", n("h3", product.name));
        for (const key of ["note", "options"]) if (product[key]) description.append(n("p", product[key], "subtle"));
        const row = group("article", "menu-product", description);
        if (product.price != null) row.append(n("strong", sar.format(product.price)));
        categories.get(product.category).push(row);
      }
      $("menu-catalog").replaceChildren(...[...categories].map(([title, products]) => {
        const panel = section(title, ...products);
        panel.classList.add("menu-section");
        return panel;
      }));
      if (!categories.size) note($("menu-status"), "لم تُضف الأصناف بعد.");
    } catch (error) { note($("menu-status"), errorText(error), true); }
  }

  async function openWorkspace(userSession) {
    session = userSession;
    const query = new URLSearchParams(location.search);
    if (query.has("manage") && !location.hash) history.replaceState(null, "", "#stores/" + encodeURIComponent(query.get("manage")));
    $("auth").hidden = true;
    $("app").hidden = false;
    note($("status"), "جارٍ تحميل بيانات المنصة…");
    await refreshView();
  }
  function authMode() {
    signingUp = !signingUp;
    $("login-title").textContent = signingUp ? "إنشاء حساب منشأة" : "تسجيل الدخول";
    $("login-submit").textContent = signingUp ? "إنشاء الحساب" : "دخول";
    $("auth-switch").textContent = signingUp ? "العودة لتسجيل الدخول" : "إنشاء حساب منشأة";
    $("login").elements.password.autocomplete = signingUp ? "new-password" : "current-password";
    $("login").elements.password.minLength = signingUp ? 8 : 0;
    $("login").elements.password.value = "";
    note($("login-message"));
  }

  $("close-dialog").addEventListener("click", closeDialog);
  $("dialog").addEventListener("cancel", event => { if (busy) event.preventDefault(); });
  $("navigation").addEventListener("click", event => {
    const item = event.target.closest("[data-page]");
    if (item) show(item.dataset.page);
  });
  $("template-stock").addEventListener("click", showTemplateStock);
  $("add-store").addEventListener("click", () => {
    if (!data.admin) return;
    if (data.templateStock?.available === 0) showTemplateStock();
    else openDialog("إضافة منشأة", identityForm(null));
  });
  window.addEventListener("popstate", render);
  $("auth-switch").addEventListener("click", authMode);
  $("login").addEventListener("submit", async event => {
    event.preventDefault();
    if (!client || $("login-submit").disabled) return;
    const form = event.currentTarget;
    $("login-submit").disabled = $("auth-switch").disabled = true;
    note($("login-message"));
    try {
      const account = {email: formValue(form, "email"), password: form.elements.password.value};
      if (signingUp) {
        const {error} = await client.auth.signUp(account);
        if (error) throw error;
        authMode();
        note($("login-message"), "أكّد البريد من رسالة التفعيل، وبعدها يربط مدير المنصة الحساب بمنشأتك.");
      } else {
        const {data: result, error} = await client.auth.signInWithPassword(account);
        if (error) throw error;
        form.reset();
        await openWorkspace(result.session);
      }
    } catch (error) { note($("login-message"), errorText(error), true); }
    finally { $("login-submit").disabled = $("auth-switch").disabled = false; }
  });
  $("sign-out").addEventListener("click", async () => {
    const {error} = await client.auth.signOut({scope: "local"});
    if (error) return note($("status"), errorText(error), true);
    session = null;
    ++dataVersion;
    data = {admin: false, stores: [], activity: []};
    exitDialog();
    $("view").replaceChildren();
    $("app").hidden = true;
    $("auth").hidden = false;
  });

  async function start() {
    const config = window.CF_CONFIG;
    const slug = new URLSearchParams(location.search).get("store");
    if (!config?.supabaseUrl || !config?.supabaseKey || !window.supabase) {
      $(slug ? "public-menu" : "auth").hidden = false;
      note($(slug ? "menu-status" : "login-message"), "تعذّر الاتصال بالمنصة.", true);
      return;
    }
    client = window.supabase.createClient(config.supabaseUrl, config.supabaseKey, {
      auth: {storageKey: "ml-platform-auth", detectSessionInUrl: false}
    });
    if (slug) return publicMenu(slug);
    const {data: result} = await client.auth.getSession();
    if (result?.session) await openWorkspace(result.session);
    else $("auth").hidden = false;
  }
  start().catch(() => {
    $("auth").hidden = false;
    note($("login-message"), "تعذّر تحميل جلسة المنصة.", true);
  });
})();
