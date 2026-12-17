"use strict";
(() => {
  const {make, priceNode, formatNumber} = CF;
  const byId = id => document.getElementById(id);
  const dates = new Intl.DateTimeFormat("ar-SA-u-ca-gregory", {dateStyle:"medium",timeStyle:"short",timeZone:"Asia/Riyadh"});

  function message(id, text = "") {
    const element = byId(id);
    element.textContent = text;
    element.hidden = !text;
  }
  const expectedCash = shift => shift.opening_cash_halalas + shift.cash_sales_halalas;

  function amountCells(shift) {
    return [
      ["نقد البداية",shift.opening_cash_halalas], ["مبيعات نقدية",shift.cash_sales_halalas],
      ["مبيعات شبكة",shift.card_sales_halalas], ["النقد المتوقع",expectedCash(shift)]
    ].map(([label,value]) => {
      const cell = make("div"), amount = make("dd");
      amount.append(priceNode(value / 100));
      cell.append(make("dt","",label),amount);
      return cell;
    });
  }
  function showDifference(container, value) {
    const label = value === 0 ? "النقد مطابق" : value > 0 ? "فائض نقدي" : "عجز نقدي";
    container.replaceChildren(make("span","",label));
    if (value !== 0) container.append(priceNode(Math.abs(value) / 100));
    container.classList.toggle("short",value < 0);
    container.hidden = false;
  }

  function bind({onChange, saleBusy}) {
    const action = byId("cashier-shift-action");
    const form = byId("cashier-shift-form"), amount = byId("cashier-shift-amount");
    const submit = byId("cashier-shift-submit"), closer = byId("cashier-shift-dialog-close");
    const dialog = byId("cashier-shift-dialog"), historyDialog = byId("cashier-shift-history-dialog");
    let user = null, generation = 0, loadId = 0, known = false, working = false;
    let enabled = true;
    let historyPage = 1, historyCount = 0;
    let active = null, history = [], modalShift = null, openRequest = null, submittedAmount = null;

    function syncControls() {
      action.disabled = !known || working || saleBusy();
      action.hidden = known && !enabled && !active;
      closer.disabled = submit.disabled = amount.disabled = working;
    }

    function renderHistory() {
      const reports = history.map(shift => {
        const report = make("article","cashier-shift-report");
        const figures = make("dl","cashier-shift-totals");
        figures.append(...amountCells(shift));
        const detail = make("p","subtle",dates.format(new Date(shift.opened_at)) + " — " + dates.format(new Date(shift.closed_at)));
        const actual = make("p","cashier-shift-difference");
        actual.append(make("span","","النقد المعدود"),priceNode(shift.counted_cash_halalas / 100));
        const difference = make("p","cashier-shift-difference");
        showDifference(difference,shift.counted_cash_halalas - expectedCash(shift));
        report.append(make("h3","",shift.cashier_label),detail,figures,actual,difference);
        return report;
      });
      byId("cashier-shift-history-list").replaceChildren(...(reports.length ? reports : [make("p","empty","ما فيه ورديات مقفلة.")]));
      const pages = Math.max(1,Math.ceil(historyCount / 30));
      byId("cashier-shift-pages").hidden = pages <= 1;
      byId("cashier-shift-page").textContent = formatNumber.format(historyPage) + " / " + formatNumber.format(pages);
      byId("cashier-shift-prev").disabled = historyPage <= 1;
      byId("cashier-shift-next").disabled = historyPage >= pages;
    }

    function render() {
      action.textContent = active && known ? "إقفال الوردية" : "فتح وردية";
      byId("cashier-shift-status").textContent = !known ? "جارٍ التحقق من الوردية"
        : active ? "وردية مفتوحة · " + formatNumber.format(active.sale_count) + " عمليات بيع" + (enabled ? "" : " · الورديات الجديدة متوقفة")
        : enabled ? "ما فيه وردية مفتوحة لهذا الحساب." : "الورديات متوقفة · البيع متاح بدون وردية.";
      const totals = byId("cashier-shift-totals");
      totals.hidden = !active || !known;
      totals.replaceChildren(...(active && known ? amountCells(active) : []));
      syncControls();
      onChange();
      if (historyDialog.open) renderHistory();
    }

    async function refresh() {
      if (!user) return;
      const request = ++loadId;
      try {
        const data = await CFOrders.cashierShifts(historyPage);
        if (request !== loadId) return;
        enabled = data.enabled;
        active = data.active;
        history = data.history;
        historyCount = data.history_count;
        known = true;
        message("cashier-shift-error");
        render();
      } catch {
        if (request !== loadId) return;
        known = false;
        render();
        byId("cashier-shift-status").textContent = "تعذّر تحميل الوردية.";
        message("cashier-shift-error","حاول تحديث شاشة الكاشير.");
      }
    }

    function showCountDifference() {
      const target = byId("cashier-shift-difference");
      if (modalShift && amount.validity.valid && Number.isFinite(amount.valueAsNumber)) {
        showDifference(target,Math.round(amount.valueAsNumber * 100) - expectedCash(modalShift));
      } else target.hidden = true;
    }

    action.addEventListener("click", () => {
      if (!known || working || saleBusy() || (!active && !enabled)) return;
      modalShift = active;
      openRequest = submittedAmount = null;
      byId("cashier-shift-dialog-title").textContent = modalShift ? "إقفال الوردية" : "فتح وردية";
      byId("cashier-shift-amount-label").textContent = modalShift ? "النقد المعدود في الدرج بالريال" : "نقد بداية الوردية بالريال";
      submit.textContent = modalShift ? "حفظ وإقفال" : "فتح الوردية";
      const totals = byId("cashier-shift-close-totals");
      totals.hidden = !modalShift;
      totals.replaceChildren(...(modalShift ? amountCells(modalShift) : []));
      amount.value = "";
      message("cashier-shift-dialog-error");
      byId("cashier-shift-difference").hidden = true;
      dialog.showModal();
      amount.focus();
    });
    closer.addEventListener("click", () => { if (!working) dialog.close(); });
    dialog.addEventListener("cancel", event => { if (working) event.preventDefault(); });
    amount.addEventListener("input", showCountDifference);
    byId("cashier-shift-history").addEventListener("click", () => {
      historyDialog.showModal();
      renderHistory();
      refresh();
    });

    byId("cashier-shift-prev").addEventListener("click", () => { if (historyPage > 1) { historyPage--; refresh(); } });
    byId("cashier-shift-next").addEventListener("click", () => { if (historyPage*30 < historyCount) { historyPage++; refresh(); } });

    form.addEventListener("submit", async event => {
      event.preventDefault();
      if (!user || working || saleBusy()) return;
      const value = Math.round(amount.valueAsNumber * 100);
      if (!Number.isInteger(value) || value < 0 || value > 2147483647) return;
      const current = generation;
      const closing = modalShift;
      working = true;
      message("cashier-shift-dialog-error");
      message("cashier-shift-notice");
      syncControls();
      onChange();
      try {
        if (closing) await CFOrders.closeCashierShift(closing.id,value);
        else {
          if (submittedAmount !== value) { openRequest = crypto.randomUUID(); submittedAmount = value; }
          await CFOrders.openCashierShift(openRequest,value);
        }
        if (current !== generation) return;
        dialog.close();
        if (closing) historyPage = 1;
        await refresh();
        if (current === generation) message("cashier-shift-notice",closing ? "تم إقفال الوردية. التقرير في سجل الورديات." : "تم فتح الوردية.");
      } catch (error) {
        if (current !== generation) return;
        if (/CF_SHIFT_(ALREADY_OPEN|CLOSED|REQUIRED|DISABLED)/.test(error.message || "")) {
          dialog.close();
          await refresh();
          if (current === generation) message("cashier-shift-error","تغيّرت حالة الوردية. راجع الحالة الحالية.");
        } else message("cashier-shift-dialog-error","تعذّر تأكيد العملية. أعد المحاولة بالمبلغ نفسه.");
      } finally {
        if (current === generation) {
          working = false;
          syncControls();
          onChange();
        }
      }
    });

    return {
      activeId:() => known ? active?.id ?? null : null,
      canSave:() => known && (Boolean(active) || !enabled),
      needsShift:() => known && enabled && !active,
      working:() => working,
      refresh,
      syncControls,
      setUser(value) {
        user = value;
        generation++; loadId++;
        active = modalShift = null;
        history = [];
        historyPage = 1; historyCount = 0;
        known = working = false;
        enabled = true;
        if (dialog.open) dialog.close();
        if (historyDialog.open) historyDialog.close();
        message("cashier-shift-error");
        message("cashier-shift-notice");
        render();
      }
    };
  }

  window.CFCashierShifts = {bind};
})();
