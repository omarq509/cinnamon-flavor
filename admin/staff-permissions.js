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
  const permissionPanels = Object.fromEntries(Object.entries(panels)
    .flatMap(([panel, permissions]) => permissions.map(permission => [permission, panel])));
  let role, granted = [], locked = new Set(), ready = false, generation = 0;
  const slug = () => CF.tenant?.profileSlug || CF.tenant?.slug || "cinnamon-flavor";

  function set(identity) {
    generation++;
    role = identity?.role;
    granted = role === "staff" ? identity.permissions ?? ["orders","invoices","availability","loyalty_view","loyalty_adjust"] : [];
    locked = new Set();
    ready = CF.preview;
  }

  function roleHas(permission) { return role === "owner" || granted.includes(permission); }
  function roleCanOpen(panel) { return !panels[panel] || panels[panel].some(roleHas); }
  function isLocked(panel) { return locked.has(panel); }
  function has(permission) {
    return ready && roleHas(permission) && !isLocked(permissionPanels[permission])
      && (!["loyalty_view","loyalty_adjust"].includes(permission) || !isLocked("loyalty-panel"));
  }
  function openPanel(panel) { return ready && roleCanOpen(panel) && !isLocked(panel); }

  async function load() {
    if (CF.preview) return true;
    const ticket = generation;
    try {
      const {data,error} = await CF.client.schema("public").rpc("ml_dashboard_member", {p_slug: slug()});
      if (ticket !== generation) return false;
      if (error || !Array.isArray(data?.locked)) throw error || Error("ML_DASHBOARD_ACCESS_UNAVAILABLE");
      ready = true;
      locked = new Set(data.locked);
      if (role === "staff" && Array.isArray(data.permissions)) granted = data.permissions;
      document.dispatchEvent(new Event("cf:dashboard-access"));
      return true;
    } catch {
      if (ticket === generation) {
        ready = false;
        document.dispatchEvent(new Event("cf:dashboard-access"));
      }
      return false;
    }
  }

  async function requestUpgrade(panel) {
    const {error} = await CF.client.schema("public").rpc("ml_request_dashboard_upgrade", {p_slug: slug(), p_tool: panel});
    if (error) throw error;
  }

  function isPackageError(error) {
    return /ML_FEATURE_NOT_INCLUDED|ML_DASHBOARD_TOOL_LOCKED/.test(error?.message || "");
  }

  function onPanel(panel, handler) {
    document.addEventListener("cf:manager-view", event => { if (event.detail === panel) handler(); });
  }

  window.CFStaffAccess = {labels, all, onPanel, has, openPanel, set, load, roleCanOpen, isLocked, requestUpgrade, isPackageError,
    panelIsDelegated: panel => Object.hasOwn(panels, panel)};
})();
