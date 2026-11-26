import "jsr:@supabase/functions-js/edge-runtime.d.ts";

const allowedOrigins = new Set(["https://vetrixy.com.br", "https://www.vetrixy.com.br"]);
const ownerEmail = "henriqueschuchtervet@gmail.com";
const publishedKeyFallback = "sb_publishable_-FsUsTM6bRmSS0GOWffLsA_AymjZGNM";
const validUuid = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const apiUrls = new Set(["https://api-sandbox.asaas.com/v3", "https://api.asaas.com/v3"]);

type JsonObject = Record<string, unknown>;

function cors(origin: string) {
  return {
    "access-control-allow-origin": origin,
    "access-control-allow-headers": "authorization, apikey, x-client-info, content-type",
    "access-control-allow-methods": "POST, OPTIONS",
    vary: "Origin",
  };
}

function json(data: unknown, status: number, origin: string) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { ...cors(origin), "content-type": "application/json; charset=utf-8", "cache-control": "no-store" },
  });
}

function backendHeaders() {
  const key = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "";
  return { apikey: key, authorization: "Bearer " + key, "content-type": "application/json" };
}

async function backend(path: string, init: RequestInit = {}) {
  const base = Deno.env.get("SUPABASE_URL") ?? "";
  const key = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "";
  if (!base || !key) throw new Error("backend_not_configured");
  return fetch(base + "/rest/v1/" + path, {
    ...init,
    headers: { ...backendHeaders(), ...(init.headers ?? {}) },
  });
}

async function rpc(name: string, args: JsonObject): Promise<unknown> {
  const response = await backend("rpc/" + name, { method: "POST", body: JSON.stringify(args) });
  if (!response.ok) throw new Error("database_unavailable");
  return response.json();
}

async function authorizedUser(request: Request): Promise<{ id: string; email: string } | null> {
  const base = Deno.env.get("SUPABASE_URL") ?? "";
  const authorization = request.headers.get("authorization") ?? "";
  if (!base || !/^Bearer\s+\S+$/i.test(authorization)) return null;
  const publicKey = Deno.env.get("SUPABASE_ANON_KEY") ?? publishedKeyFallback;
  const response = await fetch(base + "/auth/v1/user", {
    headers: { apikey: publicKey, authorization },
  });
  if (!response.ok) return null;
  const user = await response.json();
  if (typeof user.id !== "string") return null;

  const profileResponse = await backend("veterinarios?user_id=eq." + encodeURIComponent(user.id) + "&select=aprovado,is_admin&limit=1");
  if (!profileResponse.ok) return null;
  const profiles = await profileResponse.json();
  const profile = profiles[0] ?? {};
  const ownerFallback = String(user.email ?? "").toLowerCase() === ownerEmail;
  if (!profile.aprovado && !profile.is_admin && !ownerFallback) return null;
  return { id: user.id, email: String(user.email ?? "") };
}

async function loadCheckouts(): Promise<JsonObject[]> {
  const query = new URLSearchParams({
    select: "external_reference,amount,paid_at,service_status,service_marked_at,refund_status,refund_error_code,solicitacoes_atendimento!inner(id,created_at,tutor_nome,tutor_telefone,pet_nome,pet_especie,data_preferida,horario_preferido,tipo_atendimento,motivo)",
    status: "eq.paid",
    request_id: "not.is.null",
    order: "paid_at.desc",
    limit: "100",
  });
  const response = await backend("asaas_checkouts?" + query.toString());
  if (!response.ok) throw new Error("database_unavailable");
  return response.json();
}

function asaasConfig(): { key: string; base: string } | null {
  const key = Deno.env.get("ASAAS_API_KEY") ?? "";
  const base = Deno.env.get("ASAAS_API_BASE_URL") ??
    (key.startsWith("$aact_prod_") ? "https://api.asaas.com/v3" : "https://api-sandbox.asaas.com/v3");
  if (!key || !apiUrls.has(base)) return null;
  if ((base.includes("sandbox") && !key.startsWith("$aact_hmlg_")) ||
      (!base.includes("sandbox") && !key.startsWith("$aact_prod_"))) return null;
  return { key, base };
}

async function markNotAttended(reference: string, userId: string, origin: string) {
  const config = asaasConfig();
  if (!config) return json({ error: "A integração Asaas ainda não está configurada neste projeto." }, 503, origin);

  const rowQuery = new URLSearchParams({
    select: "external_reference,asaas_checkout_id,status,amount,service_status,refund_status,request_id,asaas_payment_id",
    external_reference: "eq." + reference,
    limit: "1",
  });
  const rowResponse = await backend("asaas_checkouts?" + rowQuery.toString());
  if (!rowResponse.ok) return json({ error: "Não foi possível localizar o pagamento." }, 503, origin);
  const rows = await rowResponse.json();
  const checkout = rows[0];
  if (!checkout || checkout.status !== "paid" || !checkout.request_id || !checkout.asaas_checkout_id) {
    return json({ error: "Este atendimento não tem um pagamento confirmado vinculado." }, 409, origin);
  }
  if (checkout.refund_status === "requested" || checkout.refund_status === "processing" ||
      checkout.refund_status === "refunded" || checkout.refund_status === "manual_review") {
    return json({ error: "O estorno já foi iniciado ou precisa de conferência manual." }, 409, origin);
  }
  if (checkout.service_status === "completed") {
    return json({ error: "O atendimento consta como concluído e não pode ser estornado por este fluxo." }, 409, origin);
  }

  const lookupQuery = new URLSearchParams({ checkoutSession: String(checkout.asaas_checkout_id), limit: "10" });
  let paymentResponse: Response;
  try {
    paymentResponse = await fetch(config.base + "/payments?" + lookupQuery.toString(), {
      headers: { access_token: config.key, accept: "application/json", "User-Agent": "Vetrixy/1.0 (vetrixy.com.br)" },
    });
  } catch {
    return json({ error: "Não foi possível confirmar a cobrança na Asaas. Nenhum estorno foi enviado." }, 503, origin);
  }
  if (!paymentResponse.ok) {
    console.error("Asaas payment lookup failed", { status: paymentResponse.status });
    return json({ error: "Não foi possível confirmar a cobrança na Asaas. Nenhum estorno foi enviado." }, 503, origin);
  }

  const paymentList = await paymentResponse.json().catch(() => ({}));
  const payments = Array.isArray(paymentList.data) ? paymentList.data : [];
  if (payments.length !== 1) {
    return json({ error: "A cobrança não pôde ser identificada com segurança. Nenhum estorno foi enviado." }, 409, origin);
  }
  const payment = payments[0] as JsonObject;
  const paymentId = typeof payment.id === "string" ? payment.id : "";
  const paymentStatus = typeof payment.status === "string" ? payment.status : "";
  const paymentValue = Number(payment.value);
  if (!paymentId || Math.abs(paymentValue - 49.9) > 0.01) {
    return json({ error: "O valor ou identificador da cobrança exige conferência manual." }, 409, origin);
  }

  const existingRefunds = Array.isArray(payment.refunds) ? payment.refunds : [];
  if (existingRefunds.length || ["REFUNDED", "PARTIALLY_REFUNDED"].includes(paymentStatus)) {
    const review = await rpc("mark_asaas_checkout_manual_review", {
      p_reference: reference,
      p_user_id: userId,
      p_payment_id: paymentId,
    }).catch(() => null);
    if (review === "review_required") {
      return json({ refundStatus: "manual_review", error: "A cobrança já tem um estorno registrado. Não enviei outra devolução; ela ficou para conferência." }, 409, origin);
    }
    return json({ error: "A cobrança já possui movimentação de estorno. Não enviei outra devolução." }, 409, origin);
  }
  if (!["CONFIRMED", "RECEIVED"].includes(paymentStatus)) {
    return json({ error: "A Asaas ainda não permite estornar esta cobrança. Nenhuma devolução foi enviada." }, 409, origin);
  }

  const claim = await rpc("mark_asaas_checkout_not_attended", {
    p_reference: reference,
    p_user_id: userId,
    p_payment_id: paymentId,
  }).catch(() => null);
  if (claim !== "claimed") {
    return json({ error: "O estado deste atendimento mudou ou outro estorno já foi iniciado. Atualize a lista." }, 409, origin);
  }

  let refundResponse: Response;
  try {
    refundResponse = await fetch(config.base + "/payments/" + encodeURIComponent(paymentId) + "/refund", {
      method: "POST",
      headers: {
        access_token: config.key,
        accept: "application/json",
        "content-type": "application/json",
        "User-Agent": "Vetrixy/1.0 (vetrixy.com.br)",
      },
      body: JSON.stringify({ description: "Estorno integral: atendimento Vetrixy não realizado." }),
    });
  } catch {
    console.error("Asaas refund request outcome is unknown", { paymentId });
    return json({ refundStatus: "processing", message: "A solicitação ficou em confirmação. Atualize a lista antes de qualquer nova tentativa." }, 202, origin);
  }

  if (!refundResponse.ok) {
    if ([400, 401, 403].includes(refundResponse.status)) {
      await rpc("set_asaas_refund_state", {
        p_reference: reference,
        p_status: "failed",
        p_error_code: "asaas_http_" + refundResponse.status,
      }).catch(() => null);
      console.error("Asaas refund request rejected", { status: refundResponse.status });
      return json({ refundStatus: "failed", error: "A Asaas recusou o estorno. Verifique saldo e permissão da chave; depois será possível tentar novamente." }, 502, origin);
    }
    console.error("Asaas refund request outcome is uncertain", { status: refundResponse.status });
    return json({ refundStatus: "processing", message: "A solicitação ficou em confirmação. Atualize a lista antes de qualquer nova tentativa." }, 202, origin);
  }

  await rpc("set_asaas_refund_state", { p_reference: reference, p_status: "requested", p_error_code: null }).catch(() => null);
  return json({ refundStatus: "requested", message: "Estorno integral solicitado à Asaas; a confirmação será atualizada pelo webhook." }, 200, origin);
}

Deno.serve(async request => {
  const origin = request.headers.get("origin") ?? "";
  if (request.method === "OPTIONS") {
    if (!allowedOrigins.has(origin)) return new Response(null, { status: 403 });
    return new Response(null, { status: 204, headers: cors(origin) });
  }
  if (!allowedOrigins.has(origin)) return new Response("Forbidden", { status: 403 });
  if (request.method !== "POST") return json({ error: "Método não permitido." }, 405, origin);

  const user = await authorizedUser(request);
  if (!user) return json({ error: "Acesso reservado a veterinários aprovados." }, 403, origin);

  let body: JsonObject;
  try { body = await request.json(); } catch { return json({ error: "Pedido inválido." }, 400, origin); }

  try {
    if (body.action === "list") {
      return json({ items: await loadCheckouts() }, 200, origin);
    }
    if (body.action === "mark_not_attended") {
      const reference = typeof body.reference === "string" ? body.reference : "";
      if (!validUuid.test(reference)) return json({ error: "Identificador inválido." }, 400, origin);
      return await markNotAttended(reference, user.id, origin);
    }
    return json({ error: "Ação inválida." }, 400, origin);
  } catch (error) {
    console.error("Vetrixy refund workflow failed", error instanceof Error ? error.message : "unknown");
    return json({ error: "Não foi possível concluir a operação." }, 503, origin);
  }
});

