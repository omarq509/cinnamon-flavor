"use strict";
(() => {
  const statusLabels = {new: "جديد", preparing: "قيد التجهيز", delivered: "تم التسليم"};
  const modes = {table: "محلي", car: "من السيارة"};
  const paymentLabels = {cash:"نقدي", card:"شبكة"};
  function orderMode(order) {
    if (order.source === "cashier") return "من الكاشير";
    if (order.mode === "table" && order.table_number) return "الطاولة " + CF.formatNumber.format(order.table_number);
    return modes[order.mode];
  }
  function normalize(value) {
    return String(value ?? "").toLowerCase()
      .replace(/[٠-٩]/g, char => String("٠١٢٣٤٥٦٧٨٩".indexOf(char)))
      .replace(/[۰-۹]/g, char => String("۰۱۲۳۴۵۶۷۸۹".indexOf(char)))
      .replace(/[أإآ]/g, "ا").replace(/ى/g, "ي").replace(/[\u064B-\u065F\u0670\u0640]/g, "")
      .replace(/[^a-z0-9\u0621-\u063A\u0641-\u064A]/g, "");
  }
  function itemText(item) {
    return [item.name, item.crop_name, ...(item.selections || []).flatMap(choice => [choice.group_name, choice.name])].filter(Boolean).join(" ");
  }
  function bucketKey(order, groupBy) {
    if (groupBy === "status") return order.status;
    if (groupBy === "mode") return order.mode;
    const local = new Date(new Date(order.created_at).getTime() + 10800000).toISOString();
    return groupBy === "hour" ? local.slice(11, 13) : local.slice(0, 10);
  }
  function bucketLabel(key, groupBy) {
    if (groupBy === "status") return statusLabels[key];
    if (groupBy === "mode") return modes[key];
    if (groupBy === "hour") return key + ":00";
    return key;
  }
  function validateFilter(filter) {
    for (const field of ["q", "item"]) if (String(filter[field] || "").length > 100) throw Error("البحث حتى ١٠٠ حرف.");
    if (filter.from && !Number.isFinite(Date.parse(filter.from))) throw Error("راجع بداية الفترة.");
    if (filter.to && !Number.isFinite(Date.parse(filter.to))) throw Error("راجع نهاية الفترة.");
    if (filter.from && filter.to && Date.parse(filter.from) > Date.parse(filter.to)) throw Error("بداية الفترة بعد نهايتها.");
    for (const field of ["min_total", "max_total"]) {
      if (filter[field] != null && (!Number.isSafeInteger(filter[field]) || filter[field] < 0)) throw Error("راجع نطاق الإجمالي.");
    }
    if (filter.min_total != null && filter.max_total != null && filter.min_total > filter.max_total) throw Error("الحد الأدنى أكبر من الأعلى.");
    if (filter.status && !["active", ...Object.keys(statusLabels)].includes(filter.status)) throw Error("راجع الحالة.");
    if (filter.mode && !Object.hasOwn(modes, filter.mode)) throw Error("راجع طريقة الاستلام.");
    if (!["date_desc", "date_asc", "total_desc", "total_asc"].includes(filter.sort)) throw Error("راجع ترتيب النتائج.");
    if (!["day", "hour", "status", "mode"].includes(filter.group_by)) throw Error("راجع تجميع الرسم.");
    return filter;
  }
  function search(orders, filter, page = 1, pageSize = 20) {
    validateFilter(filter);
    const term = normalize(filter.q), item = normalize(filter.item);
    const matched = orders.filter(order => {
      const text = normalize([order.number, order.phone, order.plate, order.car_model].join(" "));
      const itemMatches = order.items.some(row => normalize(itemText(row)).includes(item));
      return (!term || text.includes(term)) && (!item || itemMatches)
        && (!filter.status || (filter.status === "active" ? order.status !== "delivered" : order.status === filter.status))
        && (!filter.mode || order.mode === filter.mode)
        && (!filter.from || Date.parse(order.created_at) >= Date.parse(filter.from))
        && (!filter.to || Date.parse(order.created_at) <= Date.parse(filter.to))
        && (filter.min_total == null || order.total_halalas >= filter.min_total)
        && (filter.max_total == null || order.total_halalas <= filter.max_total);
    });
    const byTotal = filter.sort.startsWith("total");
    const sign = filter.sort.endsWith("asc") ? 1 : -1;
    matched.sort((a, b) => sign * ((byTotal ? a.total_halalas - b.total_halalas : Date.parse(a.created_at) - Date.parse(b.created_at)) || a.number - b.number));
    const summary = {count: matched.length, total_halalas: 0, units: 0, new: 0, preparing: 0, delivered: 0};
    const buckets = new Map();
    const phones = new Set();
    for (const order of matched) {
      if (order.phone) phones.add(order.phone);
      summary.total_halalas += order.total_halalas;
      summary.units += order.items.reduce((sum, row) => sum + row.quantity, 0);
      summary[order.status]++;
      const key = bucketKey(order, filter.group_by);
      const value = buckets.get(key) || {key, count: 0, total_halalas: 0, uniquePhones: new Set()};
      if (order.phone) value.uniquePhones.add(order.phone);
      value.count++; value.total_halalas += order.total_halalas; buckets.set(key, value);
    }
    summary.phones = phones.size;
    return {summary, new_count: orders.filter(order => order.status === "new").length, rows: matched.slice((page - 1) * pageSize, page * pageSize),
      buckets: [...buckets.values()].map(({uniquePhones, ...bucket}) => ({...bucket, phones: uniquePhones.size})).sort((a, b) => a.key.localeCompare(b.key)),
      latest_number: orders.reduce((maximum, order) => Math.max(maximum, order.number), 0)};
  }
  window.CFOrderCore = {orderMode, paymentLabels, normalize, itemText, search, validateFilter, bucketLabel, statusLabels, modes};
})();
