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
    loyalty_settings:"تعديل إعدادات الولاء"
  };
  const all = Object.keys(labels);
  const panels = {
    "orders-panel":["orders"],"invoices-panel":["invoices"],"availability-panel":["availability"],
    "products-panel":["products"],"categories-panel":["categories"],"options-panel":["options"],
    "showcase-panel":["offers"],"customers-panel":["loyalty_view","loyalty_adjust"],"loyalty-panel":["loyalty_settings"]
  };
  let role, granted = [];
  function has(permission) { return role==="owner" || granted.includes(permission); }
  function openPanel(panel) { return !panels[panel] || panels[panel].some(has); }
  function set(identity) {
    role = identity?.role;
    granted = role==="staff" ? identity.permissions ?? ["orders","invoices","availability","loyalty_view","loyalty_adjust"] : [];
  }
  window.CFStaffAccess = {labels,all,has,openPanel,set};
})();
