import "jsr:@supabase/functions-js/edge-runtime.d.ts";

const allowedOrigins = new Set(["https://vetrixy.com.br", "https://www.vetrixy.com.br"]);
const serviceKey = () => Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "";

function cors(origin: string) {
  return {
    "access-control-allow-origin": origin,
    "access-control-allow-headers": "authorization, apikey, content-type",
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

Deno.serve(async request => {
  const origin = request.headers.get("origin") ?? "";
  if (request.method === "OPTIONS") {
    if (!allowedOrigins.has(origin)) return new Response(null, { status: 403 });
    return new Response(null, { status: 204, headers: cors(origin) });
  }
  if (!allowedOrigins.has(origin)) return new Response("Forbidden", { status: 403 });
  if (request.method !== "POST") return json({ error: "Método não permitido." }, 405, origin);

  let reference = "";
  try {
    const body = await request.json();
    reference = typeof body.reference === "string" ? body.reference : "";
  } catch {
    return json({ error: "Pedido inválido." }, 400, origin);
  }
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(reference)) {
    return json({ error: "Identificador inválido." }, 400, origin);
  }

  const base = Deno.env.get("SUPABASE_URL");
  const key = serviceKey();
  if (!base || !key) return json({ error: "Serviço temporariamente indisponível." }, 503, origin);
  const response = await fetch(`${base}/rest/v1/asaas_checkouts?external_reference=eq.${reference}&select=status`, {
    headers: { apikey: key, authorization: `Bearer ${key}` },
  });
  if (!response.ok) return json({ error: "Não foi possível consultar o pagamento." }, 503, origin);
  const rows = await response.json();
  if (!rows.length) return json({ error: "Tentativa não encontrada." }, 404, origin);
  return json({ status: rows[0].status }, 200, origin);
});

