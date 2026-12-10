"use strict";
(() => {
  const labels = {
    orders:"الطلبات وتحديث حالتها",
    invoices:"عرض الفواتير",
    availability:"تحديث توفر الأصناف",
    products:"إدارة المنتجات",
    categories:"إدارة الأقسام",
    options:"إدارة خيارات المنتجات",
    offers:"إدارة العروض والكوبونات",
    loyalty_view:"عرض رصيد النقاط",
    loyalty_adjust:"منح النقاط وخصمها",
    loyalty_settings:"تعديل إعدادات الولاء",
    customer_admin:"إضافة الزبائن وتعديلهم وحذفهم",
    cafe_contacts:"إدارة معلومات المقهى والمتجر",
    menu_settings:"إعدادات المنيو والهوية",
    feedback:"إدارة الاقتراحات والشكاوى",
    menu_sources:"إدارة رموز QR للمنيو",
    weekly_report:"عرض التقرير الأسبوعي",
    product_performance:"عرض أداء الأصناف",
    menu_audit:"عرض سجل التعديلات",
    statistics_reset:"تصفير الإحصائيات"
  };
  const all = Object.keys(labels);
  const panels = {
    "orders-panel":["orders"],"invoices-panel":["invoices"],"availability-panel":["availability"],
    "products-panel":["products"],"categories-panel":["categories"],"options-panel":["options"],
    "showcase-panel":["offers"],"customers-panel":["loyalty_view","loyalty_adjust","customer_admin"],"loyalty-panel":["loyalty_settings"],
    "cafe-contacts-panel":["cafe_contacts"],"website-settings-panel":["menu_settings","statistics_reset"],
    "feedback-panel":["feedback"],"menu-sources-panel":["menu_sources"],"menu-weekly-panel":["weekly_report"],
    "menu-performance-panel":["product_performance"],"menu-audit-panel":["menu_audit"]
  };
  let role, granted = [];
  function has(permission) { return role==="owner" || granted.includes(permission); }
  function openPanel(panel) { return !panels[panel] || panels[panel].some(has); }
  function set(identity) {
    role = identity?.role;
    granted = role==="staff" ? identity.permissions ?? ["orders","invoices","availability","loyalty_view","loyalty_adjust"] : [];
  }
  window.CFStaffAccess = {labels,all,has,openPanel,set,panelIsDelegated: panel => Object.hasOwn(panels,panel)};
})();
