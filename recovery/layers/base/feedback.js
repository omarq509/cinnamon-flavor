"use strict";
(() => {
  const form = document.getElementById("feedback-form");
  const dialog = document.getElementById("feedback-dialog");
  const status = document.getElementById("feedback-message");
  const fields = form.querySelector("fieldset");
  const order = form.elements.order_number;
  const done = document.getElementById("feedback-done");
  let previous = "", id = null;

  function updateKind() {
    const complaint = form.elements.kind.value === "complaint";
    order.closest("label").hidden = !complaint;
    order.disabled = !complaint;
  }
  document.getElementById("feedback-open").onclick = () => {
    form.hidden = false;
    done.hidden = status.hidden = true;
    const remembered = CFQuickLoyalty.remembered();
    if (!form.elements.customer_name.value) form.elements.customer_name.value = remembered?.name || "";
    if (!form.elements.phone.value) form.elements.phone.value = remembered?.phone || "";
    updateKind();
    dialog.showModal();
  };
  for (const button of dialog.querySelectorAll("[data-feedback-close]")) button.onclick = () => dialog.close();
  dialog.addEventListener("cancel",event=>{ if (fields.disabled) event.preventDefault(); });
  form.elements.kind.onchange = updateKind;
  form.onsubmit = async event => {
    event.preventDefault();
    if (fields.disabled) return;
    const name = form.elements.customer_name.value.trim();
    const phone = CF.normalizePhone(form.elements.phone.value);
    const message = form.elements.message.value.trim();
    const kind = form.elements.kind.value;
    const number = kind === "complaint" && order.value ? order.valueAsNumber : null;
    const row = {kind,customer_name:name,phone,message};
    if (number !== null) row.order_number = number;
    status.className = "error";
    status.hidden = false;
    if (!name || !message || !/^05[0-9]{8}$/.test(phone) || (number !== null && !Number.isSafeInteger(number))) {
      status.textContent = "أدخل الاسم ورقم جوال سعودي ونص الرسالة.";
      return;
    }
    const signature = JSON.stringify(row);
    if (signature !== previous) { previous = signature; id = crypto.randomUUID(); }
    fields.disabled = true;
    status.hidden = true;
    try {
      await CFPremium.submitFeedback({...row,id}).catch(error => { if (error.code !== "23505") throw error; });
      form.reset();
      previous = "";
      form.hidden = true;
      done.hidden = false;
      status.className = "success";
      status.textContent = kind === "complaint" ? "تم استلام شكواك، وسيتم التعامل معها بإذن الله." : "وصلنا اقتراحك، شكرًا لمشاركتك.";
      status.hidden = false;
      done.focus();
    } catch {
      status.textContent = "تعذّر إرسال الرسالة. حاول مرة أخرى.";
      status.hidden = false;
    } finally { fields.disabled = false; }
  };
})();
