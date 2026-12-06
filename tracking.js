"use strict";
(() => {
  const byId = id => document.getElementById(id);
  const token = location.hash.slice(1);
  const content = document.querySelector(".tracking-content");
  const states = {
    new: ["تم استلام طلبك", "راح تظهر الخطوة التالية هنا أول ما يبدأ تجهيز الطلب."],
    preparing: ["طلبك قيد التجهيز", "نعمل على تجهيز طلبك. تقدر تتابع حالته من هذه الصفحة."],
    delivered: ["تم تسليم طلبك", "شكرًا لطلبك من سينامون فليفر."]
  };
  const steps = byId("tracking-steps");
  const number = byId("tracking-number");
  const review = byId("tracking-review-panel");
  const reviewLink = byId("tracking-review-link");
  const refreshButton = byId("tracking-refresh");
  const copy = byId("tracking-copy");
  let order = null;
  let busy = false;
  let reviewBusy = false;
  let stopPolling = () => {};

  function state(key, title, description = "") {
    content.dataset.state = key;
    byId("tracking-status").textContent = title;
    byId("tracking-description").textContent = description;
  }
  function showError(message = "") {
    byId("tracking-error").textContent = message;
    byId("tracking-error").hidden = !message;
  }
  function renderNumber() {
    if (order) number.textContent = "طلب رقم " + CF.formatNumber.format(order.number);
  }
  async function refreshReview() {
    if (order?.status !== "delivered" || reviewBusy || document.hidden) return;
    reviewBusy = true;
    try {
      const url = await CFSettings.contacts.loadReview();
      if (url) reviewLink.href = url;
      else reviewLink.removeAttribute("href");
      review.hidden = !url;
    } catch {
      // Keep the last valid link during a temporary connection problem.
    } finally { reviewBusy = false; }
  }
  function renderOrder(next) {
    const message = states[next.status];
    if (!Object.hasOwn(states, next.status)) throw Error("Invalid tracking status");
    const changed = order?.status !== next.status;
    order = next;
    number.hidden = steps.hidden = false;
    copy.hidden = !navigator.clipboard;
    renderNumber();
    if (changed) {
      state(next.status, ...message);
      const current = Object.keys(states).indexOf(next.status);
      [...steps.children].forEach((step, index) => {
        step.classList.toggle("done", index < current);
        step.classList.toggle("current", index === current);
        if (index === current) step.setAttribute("aria-current", "step");
        else step.removeAttribute("aria-current");
      });
    }
    if (next.status === "delivered") {
      refreshButton.hidden = true;
      stopPolling();
      refreshReview();
    }
  }

  async function refresh() {
    if (busy || document.hidden) return;
    if (order?.status === "delivered") { await refreshReview(); return; }
    busy = refreshButton.disabled = true;
    try {
      const next = await CFOrders.track(token);
      showError();
      if (next) renderOrder(next);
      else {
        order = null;
        number.hidden = copy.hidden = steps.hidden = true;
        state("missing", "لم نجد هذا الطلب", "تأكد أنك فتحت رابط التتبّع من شاشة تأكيد الطلب.");
      }
    } catch {
      if (!order) state("offline", "تعذّر تحميل حالة الطلب");
      showError("تحقق من اتصالك وجرّب تحديث الحالة.");
    } finally { busy = refreshButton.disabled = false; }
  }

  copy.addEventListener("click", async () => {
    const message = byId("tracking-copy-message");
    try {
      await navigator.clipboard.writeText(location.href);
      message.textContent = "تم نسخ رابط التتبّع.";
    } catch {
      message.textContent = "انسخ الرابط من شريط العنوان.";
    }
    message.hidden = false;
  });
  if (!CFOrders.validTrackingToken(token)) {
    state("invalid", "رابط التتبّع غير متاح", "افتح الرابط من شاشة تأكيد طلبك.");
    return;
  }

  refreshButton.hidden = false;
  refreshButton.addEventListener("click", refresh);
  CFSettings.englishNumbers.subscribe(renderNumber);
  CFSettings.englishNumbers.load().catch(() => {});
  CFSettings.englishNumbers.watch();
  window.addEventListener("focus", refresh);
  window.addEventListener("online", refresh);
  document.addEventListener("visibilitychange", refresh);
  if (CF.preview) {
    stopPolling = CFOrders.watch(refresh);
    window.addEventListener("storage", event => {
      if (event.key === CFSettings.contacts.previewKey) refreshReview();
    });
  } else {
    const timer = setInterval(refresh, 5000);
    stopPolling = () => clearInterval(timer);
  }
  refresh();
})();
