"use strict";
(() => {
  const {client, preview, make, formatNumber} = CF;
  const panel = document.getElementById("presence-panel");
  const status = document.getElementById("presence-status");
  const list = document.getElementById("presence-list");
  const refreshButton = document.getElementById("presence-refresh");
  const time = new Intl.DateTimeFormat("ar-SA", {
    hour: "numeric", minute: "2-digit", second: "2-digit", timeZone: "Asia/Riyadh"
  });
  let session = null;
  let timer;

  function heartbeat(active) {
    if (preview || document.hidden || active.ping) return active.ping;
    active.ping = Promise.resolve(client.rpc("cf_record_admin_presence"))
      .catch(() => null)
      .finally(() => { active.ping = null; });
    return active.ping;
  }

  function render(accounts) {
    status.textContent = accounts.length
      ? "الحسابات المتصلة الآن · " + formatNumber.format(accounts.length)
      : "ما فيه حسابات متصلة الآن.";
    list.replaceChildren(...accounts.map(account => {
      const row = make("li", "admin-row presence-row");
      const identity = make("div", "row-main");
      const email = make("bdi", "presence-account", account.email || "حساب بدون بريد");
      const role = make("span", "badge", account.account_role === "owner" ? "مالك" : "موظف");
      const seen = make("time", "subtle", "آخر ظهور " + time.format(new Date(account.seen_at)));
      seen.dateTime = account.seen_at;
      identity.append(email, role);
      row.append(identity, seen);
      return row;
    }));
  }

  async function refresh() {
    const active = session;
    if (active?.user.role !== "owner" || active.loading || panel.hidden || document.hidden) return;
    active.loading = refreshButton.disabled = true;
    try {
      await active.ping;
      if (session !== active || panel.hidden) return;
      const result = preview
        ? {data: [{email: "حساب المالك التجريبي", account_role: "owner", seen_at: new Date().toISOString()}]}
        : await client.rpc("cf_list_admin_presence");
      if (session !== active || panel.hidden) return;
      if (result.error) throw result.error;
      render(result.data);
    } catch {
      if (session === active && !panel.hidden) {
        list.replaceChildren();
        status.textContent = "تعذّر تحديث قائمة المتصلين. حاول مرة ثانية.";
      }
    } finally {
      active.loading = false;
      if (session === active) refreshButton.disabled = false;
    }
  }

  function tick() {
    if (!session || document.hidden) return;
    heartbeat(session);
    refresh();
  }

  function stop() {
    clearInterval(timer);
    session = null;
    list.replaceChildren();
    status.textContent = "جارٍ تحميل المتصلين…";
    refreshButton.disabled = false;
  }

  document.querySelector('[data-manager-view="presence-panel"]').addEventListener("click", refresh);
  refreshButton.addEventListener("click", refresh);
  document.addEventListener("visibilitychange", tick);
  window.addEventListener("online", tick);

  window.CFPresenceAdmin = {
    stop,
    start(user) {
      stop();
      session = {user};
      tick();
      timer = setInterval(tick, 30_000);
    }
  };
})();
