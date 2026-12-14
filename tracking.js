"use strict";
(() => {
  const byId = id => document.getElementById(id);
  const token = location.hash.slice(1);
  const content = document.querySelector(".tracking-content");
  const states = {
    new: ["طلبك في قائمة الانتظار", "راح تظهر الخطوة التالية عند بدء التجهيز."],
    preparing: ["طلبك قيد التجهيز", "نعمل على تجهيز طلبك. تقدر تتابع حالته هنا."],
    ready: ["طلبك جاهز للاستلام", ""],
    delivered: ["تم تسليم طلبك", "شكرًا لطلبك."]
  };
  const steps = byId("tracking-steps");
  const number = byId("tracking-number");
  const review = byId("tracking-review-panel");
  const reviewLink = byId("tracking-review-link");
  const brew = byId("tracking-brew");
  const menuUrl = CF.branchUrl("./");
  const soundButton = byId("tracking-sound");
  const soundKey = "ml-ready-" + token;
  let played = false, sound = null;
  let cafeName = CF.tenant?.name || "سينامون فليفر";
  for (const link of document.querySelectorAll("[data-tracking-menu]")) link.href = menuUrl;
  function updateIdentity(settings = {}) {
    cafeName = settings.headerName?.trim().replace(/\s+/g, " ") || CF.tenant?.name || "سينامون فليفر";
    byId("tracking-brand-name").textContent = cafeName;
    document.title = "تتبّع طلبك | " + cafeName;
    const image = byId("tracking-logo");
    const source = CF.imageUrl(settings.trackingLogo || settings.headerLogo);
    image.hidden = !source;
    byId("tracking-brand-mark").hidden = Boolean(source);
    if (source) image.src = source;
    if (source) byId("tracking-icon").href = source;
    CFBranding.theme(document, settings);
  }

  function playReady() {
    if (!sound || sound.state !== "running" || played) return;
    try { if (sessionStorage.getItem(soundKey)) return; } catch {}
    const bell = sound.createOscillator(), level = sound.createGain(), now = sound.currentTime;
    bell.type = "sine";
    bell.frequency.setValueAtTime(660, now);
    bell.frequency.setValueAtTime(880, now + .16);
    level.gain.setValueAtTime(.12, now);
    level.gain.exponentialRampToValueAtTime(.001, now + .48);
    bell.connect(level).connect(sound.destination);
    bell.start(now);
    bell.stop(now + .5);
    played = true;
    try { sessionStorage.setItem(soundKey, "1"); } catch {}
  }

  updateIdentity();
  CFBranding.load().then(updateIdentity).catch(() => {});
  soundButton.addEventListener("click", async () => {
    if (sound?.state === "running") {
      await sound.suspend();
      soundButton.setAttribute("aria-pressed","false");
      soundButton.textContent = "تفعيل صوت التنبيه";
      return;
    }
    try {
      const Audio = window.AudioContext || window.webkitAudioContext;
      if (!Audio) throw Error("Audio unavailable");
      sound ??= new Audio();
      await sound.resume();
      soundButton.setAttribute("aria-pressed","true");
      soundButton.textContent = "إيقاف صوت التنبيه";
      if (order?.status === "preparing" && order.ready_at) playReady();
    } catch { soundButton.textContent = "تعذّر تفعيل الصوت"; }
  });
  const refreshButton = byId("tracking-refresh");
  const copy = byId("tracking-copy");
  let order = null;
  let busy = false;
  let reviewBusy = false;
  let stopPolling = () => {};

  function state(key, title, description = "") {
    content.dataset.state = key;
    brew.dataset.stage = key;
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
      if (url) {
        reviewLink.href = url;
        reviewLink.removeAttribute("tabindex");
      } else {
        reviewLink.removeAttribute("href");
        reviewLink.tabIndex = -1;
      }
      reviewLink.setAttribute("aria-disabled", String(!url));
      byId("tracking-review-note").hidden = !!url;
    } catch {
      // Keep the last valid link during a temporary connection problem.
    } finally { reviewBusy = false; }
  }
  function renderOrder(next) {
    const effective = item => item?.status === "preparing" && item.ready_at ? "ready" : item?.status;
    const stage = effective(next), previous = effective(order);
    if (!Object.hasOwn(states, stage)) throw Error("Invalid tracking status");
    order = next;
    number.hidden = steps.hidden = false;
    copy.hidden = !navigator.clipboard;
    renderNumber();
    const branch = next.branch_name || CF.tenant?.branchName;
    const label = byId("tracking-branch");
    label.textContent = branch || "";
    label.hidden = !branch;
    if (previous !== stage || stage === "new") {
      let [title, description] = states[stage];
      if (stage === "new" && Number.isInteger(next.ahead) && next.ahead > 0) {
        description = "طلبات تنتظر التجهيز قبلك " + CF.formatNumber.format(next.ahead);
      }
      if (stage === "ready") {
        description = next.mode === "car" ? "انتظر طلبك عند نقطة الاستلام من السيارة."
          : next.table_number ? "يوصل طلبك إلى الطاولة " + CF.formatNumber.format(next.table_number) + "."
          : "تقدر تستلم طلبك من الكاونتر.";
        playReady();
      }
      state(stage, title, description);
      const current = Object.keys(states).indexOf(stage);
      [...steps.children].forEach((step, index) => {
        step.classList.toggle("done", index < current);
        step.classList.toggle("current", index === current);
        if (index === current) step.setAttribute("aria-current", "step");
        else step.removeAttribute("aria-current");
      });
    }
    if (next.status === "delivered") {
      refreshButton.hidden = soundButton.hidden = true;
      review.hidden = false;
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

  byId("tracking-share").addEventListener("click", async () => {
    const feedback = byId("tracking-share-message");
    try {
      if (navigator.share) {
        await navigator.share({title: "منيو " + cafeName, url: menuUrl});
        return;
      }
    } catch (error) {
      if (error.name === "AbortError") return;
    }
    try {
      await navigator.clipboard.writeText(menuUrl);
      feedback.textContent = "تم نسخ رابط المنيو للمشاركة.";
    } catch {
      const link = document.createElement("a");
      link.href = menuUrl;
      link.textContent = menuUrl;
      feedback.replaceChildren("رابط المنيو للمشاركة: ", link);
    }
    feedback.hidden = false;
  });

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
  soundButton.hidden = !(window.AudioContext || window.webkitAudioContext);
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
