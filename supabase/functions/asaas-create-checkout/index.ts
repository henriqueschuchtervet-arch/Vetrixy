import "jsr:@supabase/functions-js/edge-runtime.d.ts";

const allowedOrigins = new Set(["https://vetrixy.com.br", "https://www.vetrixy.com.br"]);
const PRICE = 49.90;
const REQUIRED_TERMS_VERSION = "asaas-prepayment-2026-11-26-v1+termo-2026-11-v3";
const API_URLS = new Set([
  "https://api-sandbox.asaas.com/v3",
  "https://api.asaas.com/v3",
]);

function cors(origin: string) {
  return {
    "access-control-allow-origin": origin,
    "access-control-allow-headers": "authorization, apikey, content-type",
    "access-control-allow-methods": "POST, OPTIONS",
    "vary": "Origin",
  };
}

function json(data: unknown, status: number, origin: string) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { ...cors(origin), "content-type": "application/json; charset=utf-8", "cache-control": "no-store" },
  });
}

function safeEqual(a: string, b: string): boolean {
  const x = new TextEncoder().encode(a), y = new TextEncoder().encode(b);
  if (x.length !== y.length) return false;
  let diff = 0;
  for (let i = 0; i < x.length; i++) diff |= x[i] ^ y[i];
  return diff === 0;
}

function getServiceHeaders(prefer?: string) {
  const key = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "";
  return {
    apikey: key,
    authorization: `Bearer ${key}`,
    "content-type": "application/json",
    ...(prefer ? { prefer } : {}),
  };
}

async function db(path: string, init: RequestInit = {}) {
  const base = Deno.env.get("SUPABASE_URL");
  const key = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  if (!base || !key) throw new Error("backend_not_configured");
  return fetch(`${base}/rest/v1/${path}`, {
    ...init,
    headers: { ...getServiceHeaders(), ...(init.headers ?? {}) },
  });
}

async function ipFingerprint(ip: string): Promise<string> {
  const salt = Deno.env.get("ASAAS_RATE_LIMIT_SALT") ?? Deno.env.get("ASAAS_API_KEY") ?? "";
  if (salt.length < 32) throw new Error("rate_limit_not_configured");
  const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(salt), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const digest = new Uint8Array(await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(ip)));
  return Array.from(digest, byte => byte.toString(16).padStart(2, "0")).join("");
}

function clientIp(request: Request): string {
  const cloudflare = request.headers.get("cf-connecting-ip")?.trim();
  if (cloudflare) return cloudflare;
  const forwarded = request.headers.get("x-forwarded-for")?.split(",").map(x => x.trim()).filter(Boolean);
  if (forwarded?.length) return forwarded[forwarded.length - 1];
  return "unknown";
}

Deno.serve(async request => {
  const origin = request.headers.get("origin") ?? "";
  if (request.method === "OPTIONS") {
    if (!allowedOrigins.has(origin)) return new Response(null, { status: 403 });
    return new Response(null, { status: 204, headers: cors(origin) });
  }
  if (!allowedOrigins.has(origin)) return new Response("Forbidden", { status: 403 });
  if (request.method !== "POST") return json({ error: "Método não permitido." }, 405, origin);

  const apiKey = Deno.env.get("ASAAS_API_KEY") ?? "";
  const apiBase = Deno.env.get("ASAAS_API_BASE_URL") ??
    (apiKey.startsWith("$aact_prod_") ? "https://api.asaas.com/v3" : "https://api-sandbox.asaas.com/v3");
  const supabaseUrl = Deno.env.get("SUPABASE_URL") ?? "";
  const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "";
  if (!apiKey || !supabaseUrl || !serviceKey || !API_URLS.has(apiBase)) {
    return json({ error: "Integração de pagamento ainda não configurada." }, 503, origin);
  }
  if ((apiBase.includes("sandbox") && !apiKey.startsWith("$aact_hmlg_")) ||
      (!apiBase.includes("sandbox") && !apiKey.startsWith("$aact_prod_"))) {
    return json({ error: "Ambiente e chave Asaas não correspondem." }, 503, origin);
  }

  let reference = "";
  let termsVersion = "";
  try {
    const body = await request.json();
    reference = typeof body.reference === "string" ? body.reference : "";
    termsVersion = typeof body.termsVersion === "string" ? body.termsVersion : "";
    if (body.acceptTerms !== true || termsVersion !== REQUIRED_TERMS_VERSION) {
      return json({ error: "Leia e aceite as condições de pagamento e estorno antes de continuar." }, 400, origin);
    }
  } catch {
    return json({ error: "Pedido inválido." }, 400, origin);
  }
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(reference)) {
    return json({ error: "Identificador inválido." }, 400, origin);
  }

  try {
    const existingResponse = await db(`asaas_checkouts?external_reference=eq.${reference}&select=checkout_url,status,terms_version`);
    if (!existingResponse.ok) throw new Error("database_unavailable");
    const existing = await existingResponse.json();
    if (existing.length) {
      const checkout = existing[0];
      if (checkout.terms_version !== REQUIRED_TERMS_VERSION) {
        return json({ error: "Esta tentativa foi criada com condições anteriores. Inicie um novo agendamento e aceite as condições atualizadas." }, 409, origin);
      }
      if (checkout.status === "pending" && checkout.checkout_url) {
        return json({ checkoutUrl: checkout.checkout_url, reference }, 200, origin);
      }
      if (checkout.status === "paid") return json({ error: "Este pagamento já foi confirmado." }, 409, origin);
      return json({ error: "Esta tentativa não pode ser reutilizada. Gere uma nova tentativa." }, 409, origin);
    }

    const ipHash = await ipFingerprint(clientIp(request));
    const rateResponse = await db("rpc/reserve_asaas_checkout_attempt", {
      method: "POST",
      body: JSON.stringify({ p_ip_hash: ipHash }),
    });
    if (!rateResponse.ok) throw new Error("rate_limit_unavailable");
    if (!(await rateResponse.json())) {
      return json({ error: "Muitas tentativas em pouco tempo. Aguarde e tente novamente." }, 429, origin);
    }

    const insertResponse = await db("asaas_checkouts", {
      method: "POST",
      headers: { prefer: "return=representation" },
      body: JSON.stringify({
        external_reference: reference,
        amount: PRICE,
        status: "creating",
        terms_version: REQUIRED_TERMS_VERSION,
        terms_accepted_at: new Date().toISOString(),
      }),
    });
    if (!insertResponse.ok) throw new Error("database_unavailable");
    const inserted = await insertResponse.json();
    if (!inserted.length) return json({ error: "Esta tentativa já foi iniciada. Recarregue a página." }, 409, origin);

    const response = await fetch(`${apiBase}/checkouts`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "User-Agent": "Vetrixy/1.0 (vetrixy.com.br)",
        access_token: apiKey,
      },
      body: JSON.stringify({
        billingTypes: ["PIX", "CREDIT_CARD"],
        chargeTypes: ["DETACHED"],
        minutesToExpire: 60,
        externalReference: reference,
        callback: {
          successUrl: `https://vetrixy.com.br/asaas-retorno.html?reference=${encodeURIComponent(reference)}`,
          cancelUrl: `https://vetrixy.com.br/asaas-retorno.html?reference=${encodeURIComponent(reference)}`,
          expiredUrl: `https://vetrixy.com.br/asaas-retorno.html?reference=${encodeURIComponent(reference)}`,
        },
        items: [{ name: "Teletriagem veterinária", description: "Solicitação de teletriagem veterinária", quantity: 1, value: PRICE }],
      }),
    });
    const result = await response.json().catch(() => ({}));
    if (!response.ok || typeof result.id !== "string") {
      await db(`asaas_checkouts?external_reference=eq.${reference}`, {
        method: "PATCH",
        body: JSON.stringify({ status: "failed", updated_at: new Date().toISOString() }),
      });
      console.error("Asaas checkout creation failed", { status: response.status, code: result.errors?.[0]?.code ?? "unknown" });
      return json({ error: "A Asaas não conseguiu criar o pagamento. Tente novamente." }, 502, origin);
    }

    const checkoutUrl = `https://asaas.com/checkoutSession/show?id=${encodeURIComponent(result.id)}`;
    const updateResponse = await db(`asaas_checkouts?external_reference=eq.${reference}`, {
      method: "PATCH",
      body: JSON.stringify({
        asaas_checkout_id: result.id,
        checkout_url: checkoutUrl,
        status: "pending",
        updated_at: new Date().toISOString(),
      }),
    });
    if (!updateResponse.ok) throw new Error("database_unavailable");
    return json({ checkoutUrl, reference }, 200, origin);
  } catch (error) {
    console.error("Asaas checkout error", error instanceof Error ? error.message : "unknown");
    return json({ error: "Não foi possível iniciar o pagamento agora." }, 503, origin);
  }
});

