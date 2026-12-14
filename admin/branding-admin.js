"use strict";
window.initBrandingAdmin = ({optimize, previewImage, requireOwner}) => {
  const form = document.getElementById("menu-branding-form");
  const fields = form.querySelector("fieldset");
  const preview = document.getElementById("menu-branding-preview");
  const feedback = document.getElementById("menu-branding-status");
  const retry = document.getElementById("menu-branding-retry");
  const {defaults, defaultColor, defaultBackgroundColor, color, imageFields, load, save, render} = CFBranding;
  const files = {};
  const urls = {};
  let owner = false;
  let generation = 0;
  let loaded = false;
  let saving = false;
  let settings = {};

  function status(message, failed = false) {
    feedback.textContent = message;
    feedback.className = failed ? "error" : "success";
    feedback.hidden = !message;
  }

  function clearFile(name) {
    if (urls[name]) URL.revokeObjectURL(urls[name]);
    delete urls[name];
    delete files[name];
    form.elements[name].value = "";
  }

  function draw() {
    const draft = {...settings};
    for (const name of Object.keys(defaults)) draft[name] = form.elements[name].value.trim();
    draft.primaryColor = color(form.elements.primaryColor.value);
    draft.backgroundColor = color(form.elements.backgroundColor.value, defaultBackgroundColor);
    render(preview, draft, urls);
    const panel = document.getElementById("tracking-brand-preview");
    if (panel) {
      CFBranding.theme(panel,draft);
      panel.style.backgroundColor = "var(--green)";
      panel.style.color = "var(--on-green)";
      const image = document.getElementById("tracking-brand-preview-logo");
      const logo = urls.trackingLogo || CF.imageUrl(draft.trackingLogo) || urls.headerLogo || CF.imageUrl(draft.headerLogo);
      image.hidden = !logo;
      if (logo) image.src = logo;
      document.getElementById("tracking-brand-preview-name").textContent = draft.headerName.replace(/\s+/g, " ") || "تتبّع طلبك";
    }
  }

  function populate() {
    for (const name of Object.keys(defaults)) form.elements[name].value = settings[name] ?? defaults[name];
    form.elements.primaryColor.value = color(settings.primaryColor);
    form.elements.backgroundColor.value = color(settings.backgroundColor, defaultBackgroundColor);
    draw();
  }

  async function open() {
    if (!owner || loaded || retry.disabled) return;
    const scope = generation;
    retry.hidden = true;
    retry.disabled = true;
    try {
      const values = await load();
      if (scope !== generation) return;
      settings = values;
      populate();
      loaded = true;
      fields.disabled = false;
    } catch {
      if (scope !== generation) return;
      status("تعذّر تحميل هوية المنيو.", true);
      retry.hidden = false;
    } finally {
      if (scope === generation) retry.disabled = false;
    }
  }
  retry.addEventListener("click", open);

  for (const name of imageFields) {
    form.elements[name].addEventListener("change", () => {
      const file = form.elements[name].files[0];
      if (!file) return;
      if (urls[name]) URL.revokeObjectURL(urls[name]);
      files[name] = file;
      urls[name] = URL.createObjectURL(file);
      draw();
      status("");
    });
    form.querySelector(`[data-brand-reset="${name}"]`)?.addEventListener("click", () => {
      clearFile(name);
      delete settings[name];
      draw();
      status("");
    });
  }
  for (const name of Object.keys(defaults)) form.elements[name].addEventListener("input", draw);
  form.elements.primaryColor.addEventListener("input", draw);
  form.elements.backgroundColor.addEventListener("input", draw);
  form.querySelector("[data-brand-background-reset]").addEventListener("click", () => {
    form.elements.backgroundColor.value = defaultBackgroundColor;
    draw();
    status("");
  });

  form.addEventListener("submit", async event => {
    event.preventDefault();
    if (!owner || !loaded || saving) return;
    const scope = generation;
    const assets = [];
    let writing = false;
    saving = fields.disabled = true;
    status("");
    try {
      if (!CF.preview) await requireOwner();
      const values = {...settings};
      for (const name of Object.keys(defaults)) {
        const value = form.elements[name].value.trim();
        if (value === defaults[name]) delete values[name];
        else values[name] = value;
      }
      if (color(form.elements.primaryColor.value) === defaultColor) delete values.primaryColor;
      else values.primaryColor = color(form.elements.primaryColor.value);
      const background = color(form.elements.backgroundColor.value, defaultBackgroundColor);
      if (background === defaultBackgroundColor) delete values.backgroundColor;
      else values.backgroundColor = background;
      const queue = await Promise.all(Object.entries(files).map(async ([name, file]) => [name, await optimize(file)]));
      for (const [name, blob] of queue) {
        if (scope !== generation) return;
        if (CF.preview) values[name] = await previewImage(blob);
        else {
          const path = crypto.randomUUID() + ".webp";
          const {error} = await CF.client.storage.from(CF.imageBucket).upload(path, blob, {contentType: "image/webp", cacheControl: "31536000"});
          if (error) throw error;
          assets.push(path);
          values[name] = "storage:" + path;
        }
      }
      if (scope !== generation) return;
      writing = true;
      await save(values);
      if (scope !== generation) return;
      settings = values;
      for (const name of imageFields) clearFile(name);
      populate();
      status("تم حفظ هوية المنيو وتحديثها للزوار.");
    } catch (error) {
      if (scope === generation) status(window.CFStaffAccess?.isPackageError(error) ? "باقتك الحالية لا تسمح بتعديل هوية المنيو." : "تعذّر حفظ هوية المنيو. حاول مجددًا.", true);
    } finally {
      if (!writing && assets.length) {
        try { await CF.client.storage.from(CF.imageBucket).remove(assets); }
        catch { /* The saved branding does not reference these files. */ }
      }
      if (scope === generation) saving = fields.disabled = false;
    }
  });

  return {
    open,
    setOwner(enabled) {
      if (enabled === owner) return;
      owner = enabled;
      generation++;
      loaded = saving = retry.disabled = false;
      retry.hidden = fields.disabled = true;
      for (const name of imageFields) clearFile(name);
      settings = {};
      populate();
      status("");
    }
  };
};
