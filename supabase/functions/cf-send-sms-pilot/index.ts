import { Webhook } from "npm:standardwebhooks@1.0.0";

function hookError(status: number, message: string) {
  return Response.json(
    { error: { http_code: status, message } },
    { status, headers: { "Cache-Control": "no-store" } },
  );
}

Deno.serve(async (request: Request) => {
  if (request.method !== "POST") {
    return hookError(405, "Method not allowed");
  }

  const signingSecret = Deno.env.get("CF_SMS_HOOK_SECRET")?.replace(/^v1,whsec_/, "");
  const providerToken = Deno.env.get("CF_SMS_TAQNYAT_TOKEN");
  const sender = Deno.env.get("CF_SMS_TAQNYAT_SENDER");
  const pilotPhone = Deno.env.get("CF_SMS_PILOT_PHONE")?.replace(/^\+/, "");
  if (!signingSecret || !providerToken || !sender || !/^9665\d{8}$/.test(pilotPhone ?? "")) {
    return hookError(503, "SMS pilot is not configured");
  }

  let payload: {user?: {phone?: string}; sms?: {otp?: string}};
  try {
    const body = await request.text();
    payload = new Webhook(signingSecret).verify(body, Object.fromEntries(request.headers)) as typeof payload;
  } catch {
    return hookError(401, "Invalid webhook");
  }

  const phone = payload?.user?.phone?.replace(/^\+/, "");
  const otp = payload?.sms?.otp;
  if (phone !== pilotPhone || !otp || !/^\d{6}$/.test(otp)) {
    return hookError(403, "Phone verification is limited to the pilot number");
  }

  try {
    const response = await fetch("https://api.taqnyat.sa/v1/messages", {
      method: "POST",
      headers: { Authorization: "Bearer " + providerToken, "Content-Type": "application/json" },
      body: JSON.stringify({
        recipients: [phone],
        sender,
        body: "رمز تأكيد رقم جوالك في سينامون فليفر: " + otp,
      }),
      redirect: "error",
      signal: AbortSignal.timeout(3500),
    });
    if (response.status === 201) {
      const result = await response.json();
      const noRejections = result.rejected === "[]" || (Array.isArray(result.rejected) && result.rejected.length === 0);
      if (result.messageId && noRejections) {
        return new Response(null, { status: 200, headers: { "Cache-Control": "no-store" } });
      }
    }
  } catch {
    // Supabase receives a generic error. Credentials, recipient and OTP are not logged.
  }
  return hookError(502, "Could not submit the SMS to the provider");
});
