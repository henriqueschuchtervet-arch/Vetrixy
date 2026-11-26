import "jsr:@supabase/functions-js/edge-runtime.d.ts";

const encoder = new TextEncoder();

function constantTimeEqual(a: string, b: string): boolean {
  const x = encoder.encode(a), y = encoder.encode(b);
  if (x.length !== y.length) return false;
  let diff = 0;
  for (let i = 0; i < x.length; i++) diff |= x[i] ^ y[i];
  return diff === 0;
}

Deno.serve(async request => {
  if (request.method !== "POST") return new Response("Method not allowed", { status: 405 });
  const expected = Deno.env.get("ASAAS_WEBHOOK_AUTH_TOKEN") ?? "";
  if (!expected) return new Response("Webhook not configured", { status: 503 });
  if (!constantTimeEqual(request.headers.get("asaas-access-token") ?? "", expected)) {
    return new Response("Unauthorized", { status: 401 });
  }

  const raw = await request.text();
  if (raw.length > 256 * 1024) return new Response("Payload too large", { status: 413 });
  let event: Record<string, unknown>;
  try { event = JSON.parse(raw); } catch { return new Response("Invalid JSON", { status: 400 }); }

  const eventId = typeof event.id === "string" ? event.id : "";
  const eventType = typeof event.event === "string" ? event.event : "";
  if (!eventId || !eventType) return new Response("Invalid event", { status: 400 });

  const base = Deno.env.get("SUPABASE_URL") ?? "";
  const key = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "";
  if (!base || !key) return new Response("Backend not configured", { status: 503 });

  const refundEvents = new Set([
    "PAYMENT_REFUND_IN_PROGRESS",
    "PAYMENT_REFUNDED",
    "PAYMENT_PARTIALLY_REFUNDED",
    "PAYMENT_REFUND_DENIED",
  ]);
  let rpcName = "";
  let rpcBody: Record<string, unknown>;
  if (refundEvents.has(eventType)) {
    const payment = event.payment && typeof event.payment === "object" ? event.payment as Record<string, unknown> : {};
    const paymentId = typeof payment.id === "string" ? payment.id : "";
    if (!paymentId) return new Response("Invalid payment event", { status: 400 });
    rpcName = "process_asaas_payment_refund_event";
    rpcBody = { p_event_id: eventId, p_event_type: eventType, p_payment_id: paymentId };
  } else if (eventType.startsWith("CHECKOUT_")) {
    const checkout = event.checkout && typeof event.checkout === "object" ? event.checkout as Record<string, unknown> : {};
    const checkoutId = typeof checkout.id === "string" ? checkout.id : "";
    if (!checkoutId) return new Response("Invalid checkout event", { status: 400 });
    rpcName = "process_asaas_checkout_event";
    rpcBody = { p_event_id: eventId, p_event_type: eventType, p_checkout_id: checkoutId };
  } else {
    return new Response("OK", { status: 200 });
  }

  const result = await fetch(base + "/rest/v1/rpc/" + rpcName, {
    method: "POST",
    headers: {
      apikey: key,
      authorization: `Bearer ${key}`,
      "content-type": "application/json",
    },
    body: JSON.stringify(rpcBody),
  });
  if (!result.ok) {
    console.error("Asaas webhook persistence failed", { status: result.status });
    return new Response("Webhook processing unavailable", { status: 503 });
  }
  const outcome = await result.json();
  if (outcome === "checkout_not_found" || outcome === "payment_not_found") return new Response("Payment record not ready", { status: 503 });
  return new Response("OK", { status: 200 });
});

