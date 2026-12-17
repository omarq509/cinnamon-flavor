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
      if (previous) {
        if (previous.phone!==phone || previous.points!==points || previous.reason!==reason) throw Error("CF_LOYALTY_DEDUCTION_INVALID");
        return balance;
      }
      if (!/^05[0-9]{8}$/.test(phone) || !Number.isSafeInteger(points) || points<1 || (reason?.length ?? 0)>250)
        throw Error("CF_LOYALTY_DEDUCTION_INVALID");
      if (points>balance) throw Object.assign(Error("CF_LOYALTY_INSUFFICIENT"),{details:String(balance)});
      rows.unshift({id,phone,points,reason,created_at:new Date().toISOString()});
      localStorage.setItem(deductionsKey,JSON.stringify(rows));
      window.dispatchEvent(new Event("cf-orders-changed"));
      return balance-points;
    });
    const {data,error} = await client.rpc("cf_deduct_customer_points",{p_id:id,p_phone:phone,p_points:points,p_reason:reason});
    if (error) throw error;
    return data;
  }

  async function customerPointDeductions(phone, page) {
    const offset = (page-1)*10;
    if (preview) {
      if (!(window.CFStaffAccess?.has("loyalty_view") || window.CFStaffAccess?.has("loyalty_adjust") || (!window.CFStaffAccess && identity.role==="owner"))) throw Error("CF_FORBIDDEN");
      const rows = previewDeductions().filter(entry=>entry.phone===phone);
      return {rows:rows.slice(offset,offset+10),count:rows.length};
    }
    const {data,error,count} = await client.from("cf_loyalty_deductions")
      .select("id,points,reason,created_at",{count:"exact"}).eq("phone",phone)
      .order("created_at",{ascending:false}).order("id").range(offset,offset+9);
    if (error) throw error;
    return {rows:data,count};
  }

  async function awardLoyalty(number) {
    if (!preview) return cashierRPC("cf_award_loyalty", {p_number: number});
    return lockedWrite(async () => {
      if (!(await CFLoyalty.load()).enabled) throw Error("CF_LOYALTY_DISABLED");
      const rows = localOrders(), order = rows.find(row => row.number === number);
      if (!order?.phone || order.status !== "delivered" || order.total_halalas <= 0) throw Error("CF_LOYALTY_INELIGIBLE");
      if (!order.loyalty_earned) {
        const earned = window.CFPremium ? CFPremium.previewEarned(order) : CFLoyalty.earned(order.total_halalas);
        if (earned<=0) throw Error("CF_LOYALTY_INELIGIBLE");
        order.loyalty_earned = earned;
        saveOrders(rows);
      }
      return order.loyalty_earned;
    });
  }

  function placePreview(details, items, total, requestId, redemption, coupon) {
    return lockedWrite(async () => {
      const orders = localOrders();
      const existing = orders.find(order => order.request_id === requestId);
      if (existing) {
        if (existing.phone !== details.phone || (existing.source || "web") !== (details.source || "web")
          || (existing.payment_method ?? null) !== (details.payment_method ?? null)
          || (details.cashier_shift_id && existing.cashier_shift_id !== details.cashier_shift_id)) throw Error("CF_ORDER_DETAILS");
        if (existing.cashier_shift_id && !previewShifts().some(row => row.id === existing.cashier_shift_id && row.cashier_user_id === identity.role))
          throw Error("CF_SHIFT_REQUIRED");
        return {number: existing.number, token: existing.tracking_token};
      }
      if (details.source === "cashier") {
        const shifts = previewShifts().filter(row => row.cashier_user_id === identity.role);
        const shift = details.cashier_shift_id
          ? shifts.find(row => row.id === details.cashier_shift_id)
          : shifts.find(row => !row.closed_at);
        if (!shift && (details.cashier_shift_id || await CFSettings.shifts.load())) throw Error("CF_SHIFT_REQUIRED");
        if (shift?.closed_at) throw Error("CF_SHIFT_CLOSED");
        details.cashier_shift_id = shift?.id ?? null;
      }
      if (details.mode === "car" && !await canOrderFromCar(details.phone)) throw Error("CF_CAR_NOT_ELIGIBLE");
      const menu = await CF.loadMenu();
      const pointsRate = window.CFPremium ? await CFPremium.pointsPerRiyal() : 10;
      const allocated=new Map();
      const priced = items.map(item => {
        const product = menu.products.find(product => product.id === item.product_id);
        if (!product) throw Error("CF_ORDER_UNAVAILABLE");
        if (CF.isSoldOut(product)) throw Error("CF_ORDER_SOLD_OUT");
        try {
          const used=allocated.get(product.id)||0;
          const price=CFOptions.quoteLine(product,(item.selections||[]).map(choice=>choice.id),menu.groups,item.quantity,used);
          allocated.set(product.id,used+price.offer_units);
          const stamp=CFMenuGrowth.offerStamp(product);
          const campaign=CF.campaignOffer(product);
          return {product_id:product.id,...price,loyalty_points_per_riyal:product.loyalty_points_per_riyal ?? pointsRate,offer_stamp:product.offer_limit&&!campaign?stamp:null,
            offer_revision:price.offer_units?(campaign?.id??JSON.stringify(JSON.parse(stamp).slice(1))):null};
        } catch { throw Error("CF_ORDER_UNAVAILABLE"); }
      });
      const calculated = priced.reduce((sum, item) => sum + CFOptions.lineTotal(item), 0);
      if (calculated !== total) throw Error("CF_ORDER_PRICE_CHANGED");
      if (details.phone) {
        const today = CFMenuGrowth.siteDay(Date.now());
        for (const product of menu.products.filter(p => p.daily_limit)) {
          const inCart = priced.filter(i => i.product_id === product.id).reduce((n,i) => n+i.quantity,0);
          if (!inCart) continue;
          const already = orders.filter(o => o.phone === details.phone && o.status !== "cancelled" &&
            CFMenuGrowth.siteDay(Date.parse(o.created_at)) === today)
            .flatMap(o => o.items).filter(i => i.product_id === product.id)
            .reduce((n,i) => n+i.quantity,0);
          if (already+inCart > product.daily_limit) throw Error("CF_DAILY_PRODUCT_LIMIT");
        }
      }
      const couponDiscount = coupon ? await CFPremium.quoteCoupon(coupon.code, priced) : 0;
      if (coupon && (!couponDiscount || couponDiscount !== coupon.discount)) throw Error("CF_COUPON_CHANGED");
      const payable = total - couponDiscount;
      let requestedPoints = 0, requestedDiscount = 0;
      if (redemption) {
        const settings = await CFLoyalty.load();
        if (!settings.enabled) throw Error("CF_LOYALTY_DISABLED");
        if (settings.rate !== redemption.rate) throw Error("CF_LOYALTY_RATE_CHANGED");
        if (!details.customer_name?.trim() || !/^05[0-9]{8}$/.test(details.phone) ||
            !Number.isInteger(redemption.discount) || redemption.discount < 1 || redemption.discount > payable) {
          throw Error("CF_ORDER_DETAILS");
        }
        requestedDiscount = redemption.discount;
        requestedPoints = CFLoyalty.cost(requestedDiscount, settings.rate);
      }
      const number = orders.reduce((max, order) => Math.max(max, order.number), 0) + 1;
      const token = crypto.randomUUID(), now = new Date().toISOString();
      orders.unshift({...details, menu_source:details.source==="cashier"?null:CFMenuGrowth.source(), request_id: requestId, tracking_token: token, number,
        created_at: now, status: "new", version: 1, items: priced, total_halalas: payable,
        coupon_code:coupon?.code || null, coupon_discount_halalas:couponDiscount, ...window.CFPremium?.previewBonus(Date.parse(now)),
        loyalty_spent: 0, loyalty_discount_halalas: 0,
        loyalty_requested_points: requestedPoints, loyalty_requested_discount_halalas: requestedDiscount,
        history: [{status: "new", at: now, actor: details.source === "cashier" ? "الكاشير" : "الزبون"}]});
      saveOrders(orders);
      return {number, token};
    });
  }

  function orderItems(items) {
    return items.map(({product_id, selections, quantity}) => ({
      product_id, option_ids: (selections || []).map(choice => choice.id), quantity
    }));
  }

  async function place(details, items, total, requestId, redemption, coupon, verified = false) {
    if (!details.customer_name?.trim()) throw Error("CF_ORDER_DETAILS");
    if (preview) {
      if (!CFSettings.enabled()) throw Error("CF_ORDER_DISABLED");
      return placePreview(details, items, total, requestId, redemption, coupon);
    }
    if (!client) throw Error("تعذّر الاتصال بخدمة الطلبات. حاول مرة أخرى.");
    const args = {
      p_request_id: requestId, p_mode: details.mode, p_phone: details.phone,
      p_plate: details.plate, p_car_model: details.car_model,
      p_items: orderItems(items), p_total_halalas: total, p_source:CFMenuGrowth.source()
    };
    const orderClient = verified || (redemption && CFLoyalty.shopperEnabled()) ? CFLoyalty.shopperClient() : client;
    const {data, error} = await orderClient.rpc("cf_place_premium_menu_order", {
      ...args, p_name:details.customer_name, p_coupon:coupon?.code || null, p_coupon_discount:coupon?.discount || 0,
      p_points_discount:redemption?.discount || 0, p_rate:redemption?.rate ?? null
    });
    if (error) throw error;
    return data;
  }

  async function placeCashier(details, items, total, requestId) {
    if (preview) {
      const order = await placePreview({...details, mode:"table", source:"cashier", plate:null, car_model:null}, items, total, requestId);
      return order.number;
    }
    return cashierRPC("cf_place_cashier_order", {
      p_request_id: requestId, p_phone: details.phone, p_items: orderItems(items),
      p_total_halalas: total, p_payment_method: details.payment_method, p_shift_id:details.cashier_shift_id
    });
  }

  function trackingUrl(token) {
    return CF.branchUrl("./track.html#" + encodeURIComponent(token));
  }

  function validTrackingToken(token) {
    return typeof token === "string" && tokenPattern.test(token);
  }

  async function track(token) {
    if (!validTrackingToken(token)) return null;
    if (preview) {
      const order = localOrders().find(order => order.tracking_token === token);
      return order ? {number: order.number, status: order.status, ready_at: order.ready_at, mode: order.mode, table_number: order.table_number} : null;
    }
    if (!client) throw Error("تعذر الاتصال بخدمة التتبّع.");
    const {data, error} = await client.rpc("cf_track_order", {p_token: token});
    if (error) throw error;
    return data;
  }

  async function search(filter, page = 1) {
    CFOrderCore.validateFilter(filter);
    if (preview) {
      const resetAt = CFSettings.statistics.previewReset();
      const orders = localOrders().filter(order=> window.CFStaffAccess?.has("orders") !== false || order.status==="delivered");
      const current = orders.filter(order => CFSettings.statistics.includes(order.created_at, resetAt));
      const result = CFOrderCore.search(filter.include_previous ? orders : current, filter, page);
      return {...result, new_count: current.filter(order => order.status === "new").length,
        previous_open_count: orders.filter(order => order.status !== "delivered" &&
          !CFSettings.statistics.includes(order.created_at, resetAt)).length,
        statistics_reset_at: resetAt};
    }
    const {data, error} = await client.rpc("cf_search_orders", {p_filter: filter, p_page: page, p_page_size: 20});
    if (error) throw error;
    if (data?.rows?.length) {
      const {data: branches} = await client.from("cf_orders").select("number,branch_name,ready_at")
        .in("number", data.rows.map(order => order.number));
      if (branches) {
        const details = new Map(branches.map(order => [order.number, order]));
        data.rows.forEach(order => {
          const row = details.get(order.number);
          if (row) Object.assign(order, {branch_name: row.branch_name, ready_at: row.ready_at});
        });
      }
    }
    return data;
  }

  async function loyaltyBalances(numbers) {
    if (!numbers.length) return {};
    if (preview) {
      const wanted = new Set(numbers);
      return Object.fromEntries(localOrders().filter(order => order.phone && wanted.has(order.number))
        .map(order => [order.number, previewLoyaltyBalance(order.phone)]));
    }
    const {data, error} = await client.rpc("cf_order_loyalty_balances", {p_numbers: numbers});
    if (error) throw error;
    return data;
  }

  async function get(number) {
    if (preview) return localOrders().find(order => order.number === number);
    const {data, error} = await client.from("cf_orders").select("number,created_at,mode,phone,plate,car_model,table_number,status,items,total_halalas,version,history,source,payment_method,customer_name,loyalty_earned,loyalty_spent,loyalty_discount_halalas,loyalty_requested_points,loyalty_requested_discount_halalas,coupon_code,coupon_discount_halalas").eq("number", number).maybeSingle();
    if (error) throw error;
    return data;
  }

  async function session() {
    if (preview) {
      if (identity.role==="staff") {
        const stored = localStorage.getItem("cf-preview-selected-staff-permissions");
        if (stored) return {...identity,permissions:JSON.parse(stored)};
      }
      return identity;
    }
    const {data, error} = await client.rpc("cf_order_identity");
    if (error || !data?.role) throw Error("هذا الحساب لا يملك صلاحية الدخول.");
    identity = data;
    return identity;
  }

  function setPreviewRole(role) {
    identity = {role, label: role === "owner" ? "المدير · معاينة" : "موظف · معاينة"};
  }

  async function markReady(order) {
    if (preview) return lockedWrite(async () => {
      const orders = localOrders(), current = orders.find(item => item.number === order.number);
      if (!current || current.status !== "preparing" || current.version !== order.version || current.ready_at) {
        throw Error("CF_ORDER_CONFLICT");
      }
      current.ready_at = new Date().toISOString();
      current.version++;
      saveOrders(orders);
    });
    const {error} = await client.rpc("cf_mark_order_ready", {p_number: order.number, p_version: order.version});
    if (error) throw error;
  }

  async function advance(order, applyPoints) {
    const next = transitions[order.status];
    if (!next) return;
    if (preview) return lockedWrite(async () => {
      const orders = localOrders(), current = orders.find(item => item.number === order.number);
      if (!current || current.status !== order.status || (current.version || 1) !== (order.version || 1)) {
        throw Error("CF_ORDER_CONFLICT");
      }
      if (next === "delivered" && current.loyalty_requested_points > 0) {
        if (typeof applyPoints !== "boolean") throw Error("CF_LOYALTY_DECISION");
        if (applyPoints) {
          const settings = await CFLoyalty.load();
          if (!settings.enabled) throw Error("CF_LOYALTY_DISABLED");
          const balance = previewNamedLoyaltyBalance(current.phone, current.customer_name);
          if (balance === null) throw Error("CF_LOYALTY_NAME");
          if (balance < current.loyalty_requested_points) throw Error("CF_LOYALTY_INSUFFICIENT");
          current.loyalty_spent = current.loyalty_requested_points;
          current.loyalty_discount_halalas = current.loyalty_requested_discount_halalas;
          current.total_halalas -= current.loyalty_discount_halalas;
        }
      }
      if (next==="delivered" && current.loyalty_bonus_key && current.phone && current.total_halalas>0) {
        const ordinal = 1 + orders.filter(row=>row.status==="delivered" && row.phone===current.phone &&
          row.loyalty_bonus_key===current.loyalty_bonus_key && row.total_halalas>0).length;
        if (ordinal % current.loyalty_bonus_every!==0) current.loyalty_multiplier = 1;
      }
      current.status = next; current.version = (current.version || 1) + 1;
      current.history ||= [{status: "new", at: current.created_at, actor: "الزبون"}];
      current.history.push({status: next, at: new Date().toISOString(), actor: identity.label});
      saveOrders(orders);
      return current.total_halalas;
    });
    const args = {p_number: order.number, p_version: order.version || 1};
    const {data, error} = typeof applyPoints === "boolean"
      ? await client.rpc("cf_complete_order_with_loyalty", {...args, p_apply_points: applyPoints})
      : await client.rpc("cf_advance_order", {...args, p_status: order.status});
    if (error) throw error;
    return data ?? order.total_halalas;
  }

  async function addSampleOrders() {
    if (!preview || identity.role !== "owner") return;
    await lockedWrite(async () => {
      const menu = await CF.loadMenu();
      const orders = localOrders();
      const now = Date.now();
      let number = orders.reduce((maximum, order) => Math.max(maximum, order.number), 0);
      const products = menu.products.slice(0, 8);
      if (!products.length) throw Error("أضف منتجات متاحة أولًا.");
      for (let i = 0; i < 42; i++) {
        const product = products[i % products.length];
        const selections = CFOptions.groupsFor(product, menu.groups).flatMap(group => group.required ?
          group.choices.filter(choice => choice.visible).slice(0, Math.max(1, group.min_select)).map(choice => choice.id) : []);
        const item = {...CFOptions.priceLine(product, selections, menu.groups), product_id: product.id, quantity: 1 + i % 3};
        const created = new Date(now - Math.floor(i / 3) * 86400000 - (i % 3) * 3600000).toISOString();
        const status = ["new", "preparing", "delivered"][i % 3];
        const history = [{status: "new", at: created, actor: "تجربة"}];
        if (status !== "new") history.push({status: "preparing", at: new Date(Date.parse(created) + 60000).toISOString(), actor: "موظف تجريبي"});
        if (status === "delivered") history.push({status: "delivered", at: new Date(Date.parse(created) + 120000).toISOString(), actor: "موظف تجريبي"});
        orders.push({number: ++number, request_id: crypto.randomUUID(), tracking_token: crypto.randomUUID(),
          created_at: created, phone: "05000000" + String(i % 12).padStart(2, "0"),
          mode: i % 2 ? "car" : "table", plate: i % 2 ? "ت ج ر " + (1000 + i) : null,
          car_model: i % 2 ? "سيارة تجريبية" : null, status, history, version: history.length,
          items: [item], total_halalas: item.quantity * item.unit_halalas});
      }
      orders.sort((a, b) => b.number - a.number);
      saveOrders(orders);
    });
  }

  function watch(refresh) {
    if (preview) {
      const onStorage = event => { if ((event.key === storageKey || event.key === deductionsKey)) refresh(); };
      window.addEventListener("storage", onStorage);
      window.addEventListener("cf-orders-changed", refresh);
      return () => {
        window.removeEventListener("storage", onStorage);
        window.removeEventListener("cf-orders-changed", refresh);
      };
    }
    const channel = client.channel("cf-owner-orders")
      .on("postgres_changes", {event: "*", schema: CF.schema, table: "cf_orders"}, refresh)
      .subscribe();
    const timer = setInterval(refresh, 10000);
    window.addEventListener("focus", refresh);
    return () => {
      clearInterval(timer);
      window.removeEventListener("focus", refresh);
      client.removeChannel(channel);
    };
  }

  window.CFOrders = {markReady,awardLoyalty, deductCustomerPoints, customerPointDeductions, loyaltyBalances, previewLoyaltyBalance, previewNamedLoyaltyBalance, cashierShifts, openCashierShift, closeCashierShift, placeCashier, canOrderFromCar, searchCustomers, saveCustomer, deleteCustomer, customerOrders, addSampleOrders, place, search, get, session, setPreviewRole, advance, watch, track, trackingUrl,
    previewOrders: localOrders, previewIdentity: () => identity, validTrackingToken, statusLabels, transitions};
})();
