"use strict";
(() => {
  const {client, preview} = CF;
  const storageKey = "cinnamon-orders-preview-v1";
  const deductionsKey = "cinnamon-loyalty-deductions-preview";
  const customerKey = "cinnamon-customers-preview";
  const shiftKey = "cinnamon-cashier-shifts-preview";
  const tokenPattern = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;
  let identity = {role: "owner", label: "المدير · معاينة"};
  const statusLabels = {new: "جديد", preparing: "قيد التجهيز", delivered: "تم التسليم"};
  const transitions = {new: "preparing", preparing: "delivered"};

  function localOrders() {
    return JSON.parse(localStorage.getItem(storageKey) || "[]");
  }

  function lockedWrite(action) {
    if (navigator.locks) return navigator.locks.request("cinnamon-preview-orders-write", action);
    return Promise.resolve().then(action);
  }
  function saveOrders(orders) {
    localStorage.setItem(storageKey, JSON.stringify(orders));
    window.dispatchEvent(new Event("cf-orders-changed"));
  }
  function previewCustomers() {
    return JSON.parse(localStorage.getItem(customerKey) || "[]");
  }

  async function canOrderFromCar(phone) {
    if (preview) {
      if (!await CFSettings.carOrders.load()) return false;
      const minimum = await CFSettings.carMinimum.load();
      return previewCustomers().some(row => row.phone === phone && row.car_enabled_manually)
        || localOrders().filter(order => order.phone === phone && order.mode === "table" && order.status === "delivered").length >= minimum;
    }
    const {data, error} = await client.rpc("cf_can_order_from_car", {p_phone: phone});
    if (error) throw error;
    return data === true;
  }

  async function saveCustomer(phone, manuallyEnabled, isNew, name) {
    if (preview) return lockedWrite(() => {
      const rows = previewCustomers();
      const old = rows.find(row => row.phone === phone);
      if (old && isNew) throw Error("CF_CUSTOMER_EXISTS");
      if (old) old.car_enabled_manually = manuallyEnabled;
      else rows.push({phone, name, car_enabled_manually: manuallyEnabled, registered_at: new Date().toISOString()});
      localStorage.setItem(customerKey, JSON.stringify(rows));
    });
    const fields = {p_phone:phone,p_car_enabled_manually:manuallyEnabled};
    const {error} = isNew && name ? await client.rpc("cf_register_named_customer",{...fields,p_name:name})
      : await client.rpc("cf_save_customer",{...fields,p_new:isNew});
    if (error) throw error;
  }

  async function deleteCustomer(phone) {
    if (!preview) {
      const {error} = await client.rpc("cf_delete_customer", {p_phone: phone});
      if (error) throw error;
      return;
    }
    return lockedWrite(() => {
      if (identity.role !== "owner") throw Error("CF_FORBIDDEN");
      const orders = localOrders();
      if (orders.some(order => order.phone === phone && order.status !== "delivered")) {
        throw Error("CF_CUSTOMER_ACTIVE_ORDERS");
      }
      const customers = previewCustomers().filter(row => row.phone !== phone);
      const deductions = previewDeductions().filter(row => row.phone !== phone);
      const erasedAt = new Date().toISOString();
      localStorage.setItem(customerKey, JSON.stringify(customers));
      localStorage.setItem(deductionsKey, JSON.stringify(deductions));
      CFPremium.deletePreviewFeedback(phone);
      saveOrders(orders.map(order => order.phone === phone
        ? {...order, phone: null, customer_name: null, plate: null, car_model: null, customer_erased_at: erasedAt}
        : order));
    });
  }

  async function searchCustomers(query, page, sort = "first") {
    if (preview) {
      const rows = new Map();
      const resetAt = CFSettings.statistics.previewReset();
      const inPeriod = value => CFSettings.statistics.includes(value, resetAt);
      for (const customer of previewCustomers()) rows.set(customer.phone, {order_count: 0, completed_local: 0, lifetime_local: 0, delivered_halalas: 0, loyalty_balance: 0, ...customer});
      for (const order of localOrders()) {
        if (!order.phone) continue;
        const row = rows.get(order.phone) || {phone: order.phone, order_count: 0, completed_local: 0, lifetime_local: 0, delivered_halalas: 0, loyalty_balance: 0, car_enabled_manually: false};
        row.loyalty_balance += (order.loyalty_earned || 0) - (order.loyalty_spent || 0);
        const local = order.mode === "table" && order.status === "delivered";
        if (local) row.lifetime_local++;
        if (inPeriod(order.created_at)) {
          row.order_count++;
          if (order.status === "delivered") row.delivered_halalas += order.total_halalas;
          if (local) row.completed_local++;
          if (!row.first_order || order.created_at < row.first_order) row.first_order = order.created_at;
          if (!row.last_order || order.created_at > row.last_order) row.last_order = order.created_at;
        }
        if (order.customer_name && (!row.name_order || order.created_at > row.name_order)) {
          row.name = order.customer_name;
          row.name_order = order.created_at;
        }
        rows.set(order.phone, row);
      }
      for (const entry of previewDeductions()) {
        const customer = rows.get(entry.phone);
        if (customer) customer.loyalty_balance -= entry.points;
      }
      const minimum = await CFSettings.carMinimum.load();
      const sortField = {points: "loyalty_balance", orders: "order_count", sales: "delivered_halalas"}[sort];
      const matching = [...rows.values()].filter(row => row.phone.includes(query)).sort((a, b) => (sortField ? b[sortField] - a[sortField] : 0)
        || Number(!a.first_order) - Number(!b.first_order)
        || (a.first_order || "").localeCompare(b.first_order || "")
        || (a.registered_at || "").localeCompare(b.registered_at || "")
        || a.phone.localeCompare(b.phone));
      return {count: matching.length, statistics_reset_at: resetAt,
        active_count: matching.filter(row => row.order_count || inPeriod(row.registered_at)).length,
        rows: matching.slice((page - 1) * 25, page * 25).map(row => ({
          ...row, car_eligible: row.car_enabled_manually || row.lifetime_local >= minimum
        }))};
    }
    const {data, error} = await client.rpc("cf_search_customers_sorted", {p_query: query, p_page: page, p_sort: sort});
    if (error) throw error;
    return data;
  }

  async function customerOrders(phone, page) {
    const offset = (page - 1) * 20;
    if (preview) {
      const orders = localOrders().filter(order => order.phone === phone && (window.CFStaffAccess?.has("orders") !== false || order.status==="delivered")).sort((a, b) => b.number - a.number);
      return {rows: orders.slice(offset, offset + 20), count: orders.length};
    }
    const {data, count, error} = await client.from("cf_orders")
      .select("number,created_at,mode,status,total_halalas,source,loyalty_earned,loyalty_spent,loyalty_discount_halalas", {count:"exact"}).eq("phone", phone)
      .order("created_at", {ascending:false}).order("number", {ascending:false}).range(offset, offset + 19);
    if (error) throw error;
    return {rows: data, count};
  }

  function previewShifts() {
    return JSON.parse(localStorage.getItem(shiftKey) || "[]");
  }
  function previewShiftSales(id) {
    const sales = {cash_sales_halalas:0,card_sales_halalas:0,sale_count:0};
    for (const order of localOrders().filter(row => row.cashier_shift_id === id)) {
      sales.sale_count++;
      if (order.payment_method === "cash") sales.cash_sales_halalas += order.total_halalas;
      else if (order.payment_method === "card") sales.card_sales_halalas += order.total_halalas;
    }
    return sales;
  }

  async function cashierRPC(name, args) {
    const {data, error} = await client.rpc(name, args);
    if (error) throw error;
    return data;
  }

  async function cashierShifts(page = 1) {
    if (!preview) return cashierRPC("cf_cashier_shifts_status", {p_history_page:page});
    const rows = previewShifts();
    const active = rows.find(row => row.cashier_user_id === identity.role && !row.closed_at);
    const history = rows.filter(row => row.closed_at && (identity.role === "owner" || row.cashier_user_id === identity.role))
      .sort((a,b) => b.closed_at.localeCompare(a.closed_at));
    return {enabled:await CFSettings.shifts.load(), active:active ? {...active,...previewShiftSales(active.id)} : null,
      history:history.slice((page - 1)*30,page*30), history_count:history.length};
  }

  async function openCashierShift(id, amount) {
    if (!preview) return cashierRPC("cf_open_cashier_shift", {p_shift_id:id, p_opening_cash_halalas:amount});
    return lockedWrite(async () => {
      const rows = previewShifts();
      const saved = rows.find(row => row.id === id);
      if (saved) {
        if (saved.cashier_user_id !== identity.role || saved.opening_cash_halalas !== amount) throw Error("CF_SHIFT_CONFLICT");
        return id;
      }
      if (!await CFSettings.shifts.load()) throw Error("CF_SHIFT_DISABLED");
      if (rows.some(row => row.cashier_user_id === identity.role && !row.closed_at)) throw Error("CF_SHIFT_ALREADY_OPEN");
      rows.push({id, cashier_user_id:identity.role, cashier_label:identity.label, opening_cash_halalas:amount,
        opened_at:new Date().toISOString(), closed_at:null});
      localStorage.setItem(shiftKey, JSON.stringify(rows));
      return id;
    });
  }

  async function closeCashierShift(id, amount) {
    if (!preview) return cashierRPC("cf_close_cashier_shift", {p_shift_id:id, p_counted_cash_halalas:amount});
    return lockedWrite(() => {
      const rows = previewShifts();
      const shift = rows.find(row => row.id === id && row.cashier_user_id === identity.role);
      if (!shift) throw Error("CF_SHIFT_REQUIRED");
      if (shift.closed_at) {
        if (shift.counted_cash_halalas !== amount) throw Error("CF_SHIFT_CLOSED");
        return;
      }
      Object.assign(shift, previewShiftSales(id), {closed_at:new Date().toISOString(),counted_cash_halalas:amount});
      localStorage.setItem(shiftKey, JSON.stringify(rows));
    });
  }

  function previewNamedLoyaltyBalance(phone, name) {
    const completed = localOrders().filter(order => order.phone === phone && order.status === "delivered" && order.customer_name)
      .sort((a, b) => a.number - b.number);
    const normalize = value => value.replace(/[ـً-ْٰ]/g, "").trim().replace(/\s+/g, " ").toLowerCase();
    const balance = previewLoyaltyBalance(phone);
    if (!completed.length) return balance === 0 ? 0 : null;
    return normalize(completed[0].customer_name) === normalize(name) ? balance : null;
  }

  function previewDeductions() {
    return JSON.parse(localStorage.getItem(deductionsKey) || "[]");
  }

  function previewLoyaltyBalance(phone) {
    const balance = localOrders().filter(order => order.phone === phone)
      .reduce((total, order) => total + (order.loyalty_earned || 0) - (order.loyalty_spent || 0), 0);
    return previewDeductions().filter(row=>row.phone===phone).reduce((total,row)=>total-row.points,balance);
  }

  async function deductCustomerPoints({id, phone, points, reason}) {
    if (preview) return lockedWrite(()=>{
      if (!(window.CFStaffAccess?.has("loyalty_adjust") || (!window.CFStaffAccess && identity.role==="owner"))) throw Error("CF_FORBIDDEN");
      const rows = previewDeductions(), balance = previewLoyaltyBalance(phone);
      const previous = rows.find(row=>row.id===id);
      if (previous