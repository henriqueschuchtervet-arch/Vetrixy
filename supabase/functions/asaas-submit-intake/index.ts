import "jsr:@supabase/functions-js/edge-runtime.d.ts";

const allowedOrigins = new Set(["https://vetrixy.com.br", "https://www.vetrixy.com.br"]);
const uuidV4 = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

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

function field(value: unknown, maximum: number): string {
  return typeof value === "string" ? value.trim().slice(0, maximum) : "";
}

Deno.serve(async request => {
  const origin = request.headers.get("origin") ?? "";
  if (request.method === "OPTIONS") {
    if (!allowedOrigins.has(origin)) return new Response(null, { status: 403 });
    return new Response(null, { status: 204, headers: cors(origin) });
  }
  if (!allowedOrigins.has(origin)) return new Response("Forbidden", { status: 403 });
  if (request.method !== "POST") return json({ error: "Método não permitido." }, 405, origin);

  let body: Record<string, unknown>;
  try { body = await request.json(); } catch { return json({ error: "Pedido inválido." }, 400, origin); }
  const reference = typeof body.reference === "string" ? body.reference : "";
  const input = body.intake && typeof body.intake === "object" ? body.intake as Record<string, unknown> : {};
  if (!uuidV4.test(reference)) return json({ error: "Identificador inválido." }, 400, origin);

  const intake = {
    tutor_nome: field(input.tutor_nome, 160),
    tutor_telefone: field(input.tutor_telefone, 30),
    pet_nome: field(input.pet_nome, 120) || "Não informado",
    pet_especie: field(input.pet_especie, 120) || "Não informada",
    pet_raca: field(input.pet_raca, 160),
    pet_idade: field(input.pet_idade, 80),
    pet_peso: field(input.pet_peso, 80),
    motivo: field(input.motivo, 5000),
    data_preferida: field(input.data_preferida, 40),
    horario_preferido: field(input.horario_preferido, 20),
    tipo_atendimento: field(input.tipo_atendimento, 120),
  };
  if (intake.tutor_nome.length < 2 || intake.tutor_telefone.replace(/\D/g, "").length < 8 || intake.motivo.length < 3) {
    return json({ error: "Confira nome, WhatsApp e descrição do motivo da consulta." }, 400, origin);
  }

  const base = Deno.env.get("SUPABASE_URL") ?? "";
  const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "";
  if (!base || !serviceKey) return json({ error: "Serviço temporariamente indisponível." }, 503, origin);

  const response = await fetch(base + "/rest/v1/rpc/submit_asaas_paid_intake", {
    method: "POST",
    headers: {
      apikey: serviceKey,
      authorization: "Bearer " + serviceKey,
      "content-type": "application/json",
    },
    body: JSON.stringify({ p_reference: reference, p_intake: intake }),
  });
  if (!response.ok) {
    console.error("Paid intake could not be saved", { status: response.status });
    return json({ error: "Não foi possível salvar a triagem. O pagamento foi confirmado; tente enviar novamente." }, 503, origin);
  }
  const requestId = await response.json();
  return json({ requestId }, 200, origin);
});

