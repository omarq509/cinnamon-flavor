const databaseUrl = Deno.env.get("SUPABASE_URL");
const publicKey = Deno.env.get("SUPABASE_ANON_KEY");
const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
const menuOrigin = /^https:\/\/([a-z0-9]+(?:-[a-z0-9]+)*)\.menulak\.site$/;
const publicKeys: Record<string, string> = JSON.parse(Deno.env.get("SUPABASE_PUBLISHABLE_KEYS") || "{}");

Deno.serve(async (request) => {
  const origin = request.headers.get("Origin") || "";
  const slug = origin.match(menuOrigin)?.[1];
  if (!slug || slug.length > 63) return new Response(null, {status: 403});

  const headers = {
    "Access-Control-Allow-Origin": origin,
    "Access-Control-Allow-Methods": "POST, OPTIONS",
    "Access-Control-Allow-Headers": "apikey, content-type",
    "Cache-Control": "no-store",
    "Vary": "Origin"
  };
  const reply = (status: number, code: string) => Response.json({code}, {status, headers});
  if (request.method === "OPTIONS") return new Response(null, {status: 204, headers});
  if (request.method !== "POST") return reply(405, "CF_PHONE_METHOD");
  if (!databaseUrl || !publicKey || !serviceKey) return reply(503, "CF_PHONE_UNAVAILABLE");
  const key = request.headers.get("apikey");
  if (!key || !(key === publicKey || Object.values(publicKeys).includes(key))) {
    return reply(401, "CF_PHONE_UNAUTHORIZED");
  }

  const body = await request.json().catch(() => null);
  const phone = body?.phone;
  if (typeof phone !== "string" || !/^\+9665[0-9]{8}$/.test(phone)) return reply(400, "CF_PHONE_INVALID");

  const serviceHeaders = {
    apikey: serviceKey,
    Authorization: "Bearer " + serviceKey,
    "Content-Type": "application/json"
  };
  const rpc = (name: string, data: Record<string, string>) =>
    fetch(databaseUrl + "/rest/v1/rpc/" + name, {method: "POST", headers: serviceHeaders, body: JSON.stringify(data)});

  try {
    const found = await rpc("ml_sms_origin_store", {p_slug: slug});
    if (!found.ok) return reply(503, "CF_PHONE_UNAVAILABLE");
    const storeId = await found.json();
    if (!storeId) return reply(403, "CF_PHONE_MENU_UNAVAILABLE");

    const sent = await fetch(databaseUrl + "/auth/v1/otp", {
      method: "POST",
      headers: {apikey: publicKey, "Content-Type": "application/json"},
      body: JSON.stringify({phone, channel: "sms", create_user: true})
    });
    if (!sent.ok) {
      if (sent.status === 429) return reply(429, "CF_PHONE_RATE_LIMIT");
      return reply(502, "CF_PHONE_SEND_FAILED");
    }

    // The Auth hook has already accepted the send. A counter failure must not prompt another SMS.
    try {
      const counted = await rpc("ml_count_sent_phone_code", {p_store: storeId});
      if (!counted.ok) console.error("SMS counter update failed", counted.status);
    } catch {
      console.error("SMS counter update could not reach the database");
    }
    return reply(200, "CF_PHONE_SENT");
  } catch {
    return reply(503, "CF_PHONE_UNAVAILABLE");
  }
});
