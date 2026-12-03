"use strict";
(() => {
  const {client, preview} = CF;
  const storageKey = "cinnamon-orders-preview-v1";
  const latestTrackingKey = "cinnamon-latest-tracking-v1";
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
  async function checkCarLocation({latitude, longitude, accuracy}) {
    if (preview) {
      const branch = await CFSettings.carLocation.load();
      if (branch.car_pickup_area) {
        if (accuracy > 50) throw Error("CF_CAR_LOCATION_ACCURACY");
        const ring = branch.car_pickup_area.coordinates[0];
        let inside = false;
        for (let i = 1; i < ring.length; i++) {
          const [x1, y1] = ring[i - 1], [x2, y2] = ring[i];
          const cross = (x2 - x1) * (latitude - y1) - (y2 - y1) * (longitude - x1);
          if (Math.abs(cross) < 1e-12
            && longitude >= Math.min(x1, x2) && longitude <= Math.max(x1, x2)
            && latitude >= Math.min(y1, y2) && latitude <= Math.max(y1, y2)) return;
          if ((y1 > latitude) !== (y2 > latitude)
            && longitude < x1 + (x2 - x1) * (latitude - y1) / (y2 - y1)) inside = !inside;
        }
        if (!inside) throw Error("CF_CAR_LOCATION_OUTSIDE");
        return;
      }
      if (accuracy > branch.car_radius_m) throw Error("CF_CAR_LOCATION_ACCURACY");
      const radians = degrees => degrees * Math.PI / 180;
      const arc = Math.sin(radians(latitude - branch.car_branch_latitude) / 2) ** 2
        + Math.cos(radians(latitude)) * Math.cos(radians(branch.car_branch_latitude))
        * Math.sin(radians(longitude - branch.car_branch_longitude) / 2) ** 2;
      if (12742000 * Math.asin(Math.sqrt(Math.min(1, arc))) > branch.car_radius_m) {
        throw Error("CF_CAR_LOCATION_OUTSIDE");
      }
      return;
    }
    const {error} = await client.rpc("cf_check_car_location", {
      p_latitude: latitude, p_longitude: longitude, p_accuracy: accuracy
    });
    if (error) throw error;
  }

  async function place(details, items, total, requestId, location) {
    if (preview && window.CFSettings && !CFSettings.enabled()) throw Error("CF_ORDER_DISABLED");
    if (preview) return lockedWrite(async () => {
      const orders = localOrders();
      const existing = orders.find(order => order.request_id === requestId);
      if (existing?.tracking_token) return {number: existing.number, token: existing.tracking_token};
      if (details.mode === "car") await checkCarLocation(location);
      const menu = await CF.loadMenu();
      const priced = items.map(item => {
        const product = menu.products.find(product => product.id === item.product_id);
        if (!product) throw Error("CF_ORDER_UNAVAILABLE");
        try {
          return {product_id: product.id, quantity: item.quantity,
            ...CFOptions.priceLine(product, (item.selections || []).map(choice => choice.id), menu.groups)};
        } catch { throw Error("CF_ORDER_UNAVAILABLE"); }
      });
      const calculated = priced.reduce((sum, item) => sum + item.unit_halalas * item.quantity, 0);
      if (calculated !== total) throw Error("CF_ORDER_PRICE_CHANGED");
      const number = orders.reduce((max, order) => Math.max(max, order.number), 0) + 1;
      const token = crypto.randomUUID(), now = new Date().toISOString();
      orders.unshift({...details, request_id: requestId, tracking_token: token, number,
        created_at: now, status: "new", version: 1, items: priced, total_halalas: total,
        history: [{status: "new", at: now, actor: "الزبون"}]});
      saveOrders(orders);
      return {number, token};
    });
    if (!client) throw Error("تعذّر الاتصال بخدمة الطلبات. حاول مرة أخرى.");
    const params = {
      p_request_id: requestId, p_mode: details.mode, p_phone: details.phone,
      p_plate: details.plate, p_car_model: details.car_model,
      p_items: items.map(({product_id, selections, quantity}) => ({
        product_id, option_ids: (selections || []).map(choice => choice.id), quantity
      })), p_total_halalas: total
    };
    if (details.mode === "car") {
      Object.assign(params, {p_latitude: location.latitude, p_longitude: location.longitude, p_accuracy: location.accuracy});
    }
    const {data, error} = await client.rpc(details.mode === "car" ? "cf_place_order_at_location" : "cf_place_order", params);
    if (error) throw error;
    return data;
  }

  function trackingUrl(token) {
    return "./track.html#" + encodeURIComponent(token);
  }

  function rememberTracking(token) {
    try { localStorage.setItem(latestTrackingKey, token); } catch {}
  }

  function latestTracking() {
    try {
      const token = localStorage.getItem(latestTrackingKey);
      return validTrackingToken(token) ? token : null;
    } catch { return null; }
  }

  function validTrackingToken(token) {
    return typeof token === "string" && tokenPattern.test(token);
  }

  async function track(token) {
    if (!validTrackingToken(token)) return null;
    if (preview) {
      const order = localOrders().find(order => order.tracking_token === token);
      return order ? {number: order.number, status: order.status} : null;
    }
    if (!client) throw Error("تعذر الاتصال بخدمة التتبّع.");
    const {data, error} = await client.rpc("cf_track_order", {p_token: token});
    if (error) throw error;
    return data;
  }

  async function search(filter, page = 1) {
    CFOrderCore.validateFilter(filter);
    if (preview) return CFOrderCore.search(localOrders(), filter, page);
    const {data, error} = await client.rpc("cf_search_orders", {p_filter: filter, p_page: page, p_page_size: 20});
    if (error) throw error;
    return data;
  }

  async function get(number) {
    if (preview) return localOrders().find(order => order.number === number);
    const {data, error} = await client.from("cf_orders").select("number,created_at,mode,phone,plate,car_model,table_number,status,items,total_halalas,version,history").eq("number", number).maybeSingle();
    if (error) throw error;
    return data;
  }

  async function session() {
    if (preview) return identity;
    const {data, error} = await client.rpc("cf_order_identity");
    if (error || !data?.role) throw Error("هذا الحساب لا يملك صلاحية الدخول.");
    identity = data;
    return identity;
  }

  function setPreviewRole(role) {
    identity = {role, label: role === "owner" ? "المدير · معاينة" : "موظف · معاينة"};
  }

  async function advance(order) {
    const next = transitions[order.status];
    if (!next) return;
    if (preview) return lockedWrite(() => {
      const orders = localOrders(), current = orders.find(item => item.number === order.number);
      if (!current || current.status !== order.status || (current.version || 1) !== (order.version || 1)) {
        throw Error("CF_ORDER_CONFLICT");
      }
      current.status = next; current.version = (current.version || 1) + 1;
      current.history ||= [{status: "new", at: current.created_at, actor: "الزبون"}];
      current.history.push({status: next, at: new Date().toISOString(), actor: identity.label});
      saveOrders(orders);
    });
    const {error} = await client.rpc("cf_advance_order", {
      p_number: order.number, p_status: order.status, p_version: order.version || 1
    });
    if (error) throw error;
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
      const onStorage = event => { if (event.key === storageKey) refresh(); };
      window.addEventListener("storage", onStorage);
      window.addEventListener("cf-orders-changed", refresh);
      return () => {
        window.removeEventListener("storage", onStorage);
        window.removeEventListener("cf-orders-changed", refresh);
      };
    }
    const channel = client.channel("cf-owner-orders")
      .on("postgres_changes", {event: "*", schema: "public", table: "cf_orders"}, refresh)
      .subscribe();
    const timer = setInterval(refresh, 10000);
    window.addEventListener("focus", refresh);
    return () => {
      clearInterval(timer);
      window.removeEventListener("focus", refresh);
      client.removeChannel(channel);
    };
  }

  window.CFOrders = {addSampleOrders, checkCarLocation, place, search, get, session, setPreviewRole, advance, watch, track, trackingUrl, rememberTracking,
    latestTracking, validTrackingToken, statusLabels, transitions};
})();
