const allowedOrigin = /^https:\/\/[a-z0-9]+(?:-[a-z0-9]+)*\.menulak\.site$/;

Deno.serve(async (request: Request) => {
  const origin = request.headers.get("Origin") || "";
  const headers = {"Access-Control-Allow-Origin": origin, "Vary": "Origin",
    "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
    "Access-Control-Allow-Methods": "POST, OPTIONS", "Cache-Control": "no-store"};
  const respond = (status: number, value: string | {created: boolean}) =>
    Response.json(typeof value === "string" ? {code: value} : value, {status, headers});

  if (!allowedOrigin.test(origin)) return new Response(null, {status: 403});
  if (request.method === "OPTIONS") return new Response(null, {status: 204, headers});
  if (request.method !== "POST") return respond(405, "METHOD_NOT_ALLOWED");
  const authorization = request.headers.get("Authorization") || "";
  if (!/^Bearer\s+\S+$/i.test(authorization)) return respond(401, "SIGN_IN_REQUIRED");

  const body = await request.json().catch(() => null);
  const slug = new URL(origin).hostname.slice(0, -".menulak.site".length);
  const email = typeof body?.email === "string" ? body.email.trim().toLowerCase() : "";
  const password = typeof body?.password === "string" ? body.password : "";
  if (body?.store !== slug) return respond(403, "OWNER_REQUIRED");
  const branch = body?.branch;
  if (branch != null && (typeof branch !== "string" || !/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(branch))) {
    return respond(400, "INVALID_BRANCH");
  }
  if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email) || email.length > 254) return respond(400, "INVALID_EMAIL");
  if (password.length < 8 || password.length > 72) return respond(400, "INVALID_PASSWORD");

  const url = Deno.env.get("SUPABASE_URL");
  const anonKey = Deno.env.get("SUPABASE_ANON_KEY");
  const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  if (!url || !anonKey || !serviceKey) return respond(503, "SERVICE_UNAVAILABLE");

  const rpc = (name: string, input: Record<string, string | null>, schema?: string) => fetch(url + "/rest/v1/rpc/" + name, {
    method: "POST",
    headers: {apikey: anonKey, Authorization: authorization, "Content-Type": "application/json",
      ...(schema ? {"Content-Profile": schema} : {})},
    body: JSON.stringify(input)
  });

  try {
    const lookup = branch ? await rpc("ml_branch_runtime", {p_slug:slug,p_branch:branch,p_source:null})
      : await rpc("ml_menu_runtime", {p_slug:slug});
    if (!lookup.ok) return respond(403, "OWNER_REQUIRED");
    const route = await lookup.json();
    const schema = route?.schema;
    const profile = branch ? route?.profileSlug : slug;
    if (typeof profile !== "string" || (branch && route?.branchId !== branch.toLowerCase())) return respond(403, "OWNER_REQUIRED");
    if (!/^(ml_menu_[0-9]+|mlm_[a-f0-9]{32})$/.test(schema || "")) return respond(403, "OWNER_REQUIRED");
    const identity = await rpc("cf_order_identity", {}, schema);
    if (identity.status === 401) return respond(401, "SIGN_IN_REQUIRED");
    if (!identity.ok || (await identity.json())?.role !== "owner") return respond(403, "OWNER_REQUIRED");

    const access = await rpc("ml_dashboard_member", {p_slug: profile});
    if (!access.ok) return respond(503, "SERVICE_UNAVAILABLE");
    const dashboard = await access.json();
    if (!Array.isArray(dashboard?.locked)) return respond(503, "SERVICE_UNAVAILABLE");
    if (dashboard.locked.includes("staff-panel")) return respond(403, "ML_DASHBOARD_TOOL_LOCKED");

    const authHeaders = {apikey: serviceKey, Authorization: "Bearer " + serviceKey, "Content-Type": "application/json"};
    const create = await fetch(url + "/auth/v1/admin/users", {
      method: "POST", headers: authHeaders, body: JSON.stringify({email, password, email_confirm: true})
    });
    const newAccount = await create.json().catch(() => null);
    if (!create.ok) {
      const code = newAccount?.error_code || newAccount?.code;
      if (code === "weak_password") return respond(400, "INVALID_PASSWORD");
      if (create.status === 429) return respond(429, "RATE_LIMITED");
      if (!["email_exists", "user_already_exists"].includes(code)) return respond(503, "CREATE_FAILED");
    }
    const registered = await rpc("ml_enable_cafe_staff", {p_slug: profile, p_email: email});
    if (registered.ok) return respond(create.ok ? 201 : 200, {created: create.ok});
    const failure = await registered.json().catch(() => null);
    if (create.ok && typeof newAccount?.id === "string" && /^[a-f0-9-]{36}$/.test(newAccount.id)) {
      await fetch(url + "/auth/v1/admin/users/" + newAccount.id, {method: "DELETE", headers: authHeaders});
    }
    if (failure?.message === "CF_STAFF_OWNER") return respond(409, "OWNER_ACCOUNT");
    if (failure?.message === "CF_STAFF_ACCOUNT") return respond(409, "ACCOUNT_UNAVAILABLE");
    if (failure?.message === "ML_DASHBOARD_TOOL_LOCKED") return respond(403, "ML_DASHBOARD_TOOL_LOCKED");
    if (failure?.message === "CF_FORBIDDEN") return respond(403, "OWNER_REQUIRED");
    return respond(503, "CREATE_FAILED");
  } catch {
    return respond(503, "SERVICE_UNAVAILABLE");
  }
});
