"use strict";
(() => {
  const byId = id => document.getElementById(id);

  function bind() {
    const container = byId("car-area-map");
    const fields = byId("car-location-fields");
    const undo = byId("car-area-undo");
    const clear = byId("car-area-clear");
    const recenter = byId("car-area-center");
    const status = byId("car-area-status");
    const mapError = byId("car-area-error");
    let map, layers, center;
    let points = [], saved = "[]";

    function report(message = "") {
      mapError.textContent = message;
      mapError.hidden = !message;
    }

    function draw() {
      undo.disabled = clear.disabled = !points.length;
      if (!points.length) status.textContent = "اضغط على الخريطة لإضافة أول نقطة.";
      else {
        const count = CF.formatNumber.format(points.length) + " نقاط";
        if (points.length < 3) status.textContent = count + " · أضف ثلاث نقاط على الأقل";
        else status.textContent = count + (JSON.stringify(points) === saved ? " · حدود محفوظة" : " · احفظ لتفعيل الحدود");
      }
      if (!layers) return;
      layers.clearLayers();
      const locations = points.map(([lng, lat]) => [lat, lng]);
      const shapeOptions = {color:"#975b28", weight:3, fillOpacity:.18, interactive:false};
      if (locations.length >= 3) L.polygon(locations, shapeOptions).addTo(layers);
      if (locations.length === 2) L.polyline(locations, shapeOptions).addTo(layers);
      L.circleMarker(center, {radius:7, color:"#234734", fillColor:"#234734", fillOpacity:1, interactive:false})
        .addTo(layers).bindTooltip("الفرع", {permanent:true, direction:"bottom", className:"area-vertex-label"});
      locations.forEach((location, index) => {
        L.circleMarker(location, {radius:5, color:"#975b28", fillColor:"#fff", fillOpacity:1, interactive:false})
          .addTo(layers).bindTooltip(CF.formatNumber.format(index + 1), {permanent:true, direction:"top", className:"area-vertex-label"});
      });
    }

    function addPoint({lat, lng}) {
      if (fields.disabled) return;
      const next = [Number(lng.toFixed(6)), Number(lat.toFixed(6))];
      if (points.length >= 32) {
        report("وصلت إلى ٣٢ نقطة. تراجع عن آخر نقطة إذا احتجت تعديل الحدود.");
        return;
      }
      if (points.some(([x,y]) => x === next[0] && y === next[1])) {
        report("هذه النقطة مضافة. اختر مكانًا آخر على الخريطة.");
        return;
      }
      points.push(next);
      report();
      draw();
    }

    function showArea() {
      if (points.length >= 2) {
        map.fitBounds(points.map(([lng,lat]) => [lat,lng]), {padding:[24,24], maxZoom:20});
      } else {
        map.setView(center, 19);
      }
    }

    function refresh() {
      if (!center || !container.offsetWidth) return;
      if (map) {
        map.invalidateSize({pan:false});
        return;
      }
      if (!window.L) {
        report("تعذّر فتح الخريطة. حدّث الصفحة وحاول مجددًا.");
        return;
      }
      map = L.map(container, {maxZoom:20}).setView(center, 19);
      const osmCredit = '<a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener">© OpenStreetMap contributors</a>';
      const geoapifyCredit = '<a href="https://www.geoapify.com/" target="_blank" rel="noopener">Geoapify</a>';
      const tiles = L.tileLayer("https://maghsaltak-pearl.vercel.app/api/maps/tile/{z}/{x}/{y}.png", {
        minZoom:11, maxZoom:20, attribution:geoapifyCredit + " | " + osmCredit
      }).addTo(map);
      tiles.once("tileerror", () => {
        map.removeLayer(tiles);
        L.tileLayer("https://tile.openstreetmap.org/{z}/{x}/{y}.png", {
          maxZoom:20, maxNativeZoom:19, attribution:osmCredit
        }).addTo(map).once("tileerror", () => report("تعذّر تحميل الخريطة. تحقق من الاتصال وأعد فتح الصفحة."));
      });
      layers = L.layerGroup().addTo(map);
      map.on("click", event => addPoint(event.latlng));
      draw();
      showArea();
    }

    undo.addEventListener("click", () => { points.pop(); report(); draw(); });
    clear.addEventListener("click", () => { points = []; report(); draw(); });
    recenter.addEventListener("click", () => { if (map) map.setView(center, 19); });
    byId("car-area-add-center").addEventListener("click", () => { if (map) addPoint(map.getCenter()); });
    window.addEventListener("resize", refresh);

    return {
      refresh,
      set(settings) {
        center = [Number(settings.car_branch_latitude), Number(settings.car_branch_longitude)];
        points = settings.car_pickup_area?.coordinates[0].slice(0, -1) ?? [];
        saved = JSON.stringify(points);
        report();
        draw();
        if (map && container.offsetWidth) showArea();
        refresh();
      },
      value() {
        if (points.length && points.length < 3) throw Error("أضف ثلاث نقاط على الأقل لرسم منطقة الاستلام.");
        return points.length ? {type:"Polygon", coordinates:[[...points, points[0]]]} : null;
      }
    };
  }

  window.CFCarArea = {bind};
})();
