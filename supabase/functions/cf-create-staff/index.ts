const corsHeaders = {
  "Access-Control-Allow-Origin": "https://omarq509.github.io",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
const jsonHeaders = {...corsHeaders, "Cache-Control": "no-store"};

Deno.serve(async (request: Request) => {
  const respond = (status: number, body: string | {created:boolean}) =>
    Response.json(typeof body === "string" ? {code:body} : body, {status, headers:jsonHeaders});

  if (request.method === "OPTIONS") return new Response(null,{status:204,headers:corsHeaders});
  if (request.method !== "POST") return respond(405,"METHOD_NOT_ALLOWED");

  const authorization = request.headers.get("Authorization");
  if (!authorization || !/^Bearer\s+[^\s]+$/i.test(authorization)) return respond(401,"SIGN_IN_REQUIRED");

  try {
    const url = Deno.env.get("SUPABASE_URL");
    const anonKey = Deno.env.get("SUPABASE_ANON_KEY");
    const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
    if (!url || !anonKey || !serviceKey) return respond(503,"SERVICE_UNAVAILABLE");

    const session = await fetch(url + "/rest/v1/rpc/cf_order_identity",{
      method:"POST",
      headers:{apikey:anonKey,Authorization:authorization,"Content-Type":"application/json"},
      body:"{}",
    });
    if (session.status === 401) return respond(401,"SIGN_IN_REQUIRED");
    if (session.status === 403) return respond(403,"OWNER_REQUIRED");
    if (!session.ok) return respond(503,"SERVICE_UNAVAILABLE");
    const caller = await session.json();
    if (caller?.role !== "owner" || typeof caller.id !== "string") return respond(403,"OWNER_REQUIRED");

    const body = await request.json().catch(() => null);
    const email = typeof body?.email === "string" ? body.email.trim().toLowerCase() : "";
    const password = typeof body?.password === "string" ? body.password : "";
    if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email) || email.length>254) return respond(400,"INVALID_EMAIL");
    if (!password) return respond(400,"INVALID_PASSWORD");

    const access = await fetch(url + "/rest/v1/rpc/ml_dashboard_member", {
      method: "POST",
      headers: {apikey: anonKey, Authorization: authorization, "Content-Type": "application/json"},
      body: JSON.stringify({p_slug: "cinnamon-flavor"}),
    });
    if (!access.ok) return respond(503,"SERVICE_UNAVAILABLE");
    const dashboard = await access.json();
    if (!Array.isArray(dashboard?.locked)) return respond(503,"SERVICE_UNAVAILABLE");
    if (dashboard.locked.includes("staff-panel")) return respond(403,"ML_DASHBOARD_TOOL_LOCKED");

    const result = await fetch(url + "/auth/v1/admin/users",{
      method:"POST",
      headers:{apikey:serviceKey,Authorization:"Bearer " + serviceKey,"Content-Type":"application/json"},
      body:JSON.stringify({email,password,email_confirm:true,app_metadata:{cf_staff_provisioned_by:caller.id}}),
    });
    if (result.ok) return respond(201,{created:true});

    const failure = await result.json().catch(() => null);
    const code = failure?.error_code || failure?.code;
    if (["email_exists","user_already_exists"].includes(code)) {
      const registered = await fetch(url + "/rest/v1/rpc/cf_change_staff_directory",{
        method:"POST",
        headers:{apikey:anonKey,Authorization:authorization,"Content-Type":"application/json"},
        body:JSON.stringify({p_email:email,p_action:"register"}),
      });
      if (registered.ok) return respond(200,{created:false});
      const problem = await registered.json().catch(() => null);
      if (problem?.message==="CF_STAFF_OWNER") return respond(409,"OWNER_ACCOUNT");
      if (problem?.message==="CF_STAFF_ACCOUNT") return respond(409,"ACCOUNT_UNAVAILABLE");
      if (problem?.message==="CF_FORBIDDEN") return respond(403,"OWNER_REQUIRED");
      return respond(503,"CREATE_FAILED");
    }
    if (code === "weak_password") return respond(400,"INVALID_PASSWORD");
    if (code === "email_address_invalid") return respond(400,"INVALID_EMAIL");
    if (result.status === 429) return respond(429,"RATE_LIMITED");
    return respond(503,"CREATE_FAILED");
  } catch {
    return respond(503,"SERVICE_UNAVAILABLE");
  }
});
