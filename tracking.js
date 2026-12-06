"use strict";
(() => {
  const byId = id => document.getElementById(id);
  const token = location.hash.slice(1);
  const states = ["new", "preparing", "delivered"];
  const steps = byId("tracking-steps");
  const status = byId("tracking-status");
  let lastState = null, orderNumber = null;
  const renderNumber = () => {
    if (orderNumber !== null) byId("tracking-number").textContent = "رقم الطلب " + CF.formatNumber.format(orderNumber);
  };
  let busy = false;

  function showError(message = "") {
    byId("tracking-error").textContent = message;
    byId("tracking-error").hidden = !message;
  }

  async function refresh() {
    if (busy || document.hidden || lastState === "delivered") return;
    busy = true;
    try {
      const order = await CFOrders.track(token);
      if (!order) {
        status.textContent = "لم نجد طلبًا بهذا الرابط.";
        return;
      }
      const index = states.indexOf(order.status);
      if (index < 0) throw Error("Invalid tracking status");
      showError();
      byId("tracking-number").hidden = false;
      orderNumber = order.number;
      renderNumber();
      steps.hidden = false;
      byId("tracking-copy").hidden = !navigator.clipboard;
      if (lastState !== order.status) {
        for (const [position, step] of [...steps.children].entries()) {
          step.classList.toggle("done", position < index);
          step.classList.toggle("current", position === index);
          if (position === index) step.setAttribute("aria-current", "step");
          else step.removeAttribute("aria-current");
        }
        status.textContent = steps.children[index].textContent;
        lastState = order.status;
      }
    } catch {
      if (!lastState) status.textContent = "حالة الطلب غير متاحة مؤقتًا.";
      showError("تعذّر تحديث حالة الطلب. ستتم المحاولة تلقائيًا.");
    } finally {
      busy = false;
    }
  }

  byId("tracking-copy").addEventListener("click", async () => {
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
    status.textContent = "افتح رابط التتبّع من شاشة تأكيد طلبك.";
    return;
  }
  CFSettings.englishNumbers.subscribe(renderNumber);
  CFSettings.englishNumbers.load().catch(() => {}).finally(refresh);
  CFSettings.englishNumbers.watch();
  window.addEventListener("focus", refresh);
  document.addEventListener("visibilitychange", refresh);
  if (CF.preview) CFOrders.watch(refresh);
  else {
    const timer = setInterval(() => {
      if (lastState === "delivered") clearInterval(timer);
      else refresh();
    }, 5000);
  }
})();
