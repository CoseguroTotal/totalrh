// Avisos (webhooks) de Mercado Pago. No usa sesión (verify_jwt = false en supabase/config.toml):
// lo protege la firma x-signature, que se valida con MP_WEBHOOK_SECRET. Aun firmado, no se confía en el
// contenido: atenderAviso vuelve a consultar el estado real en la API de Mercado Pago.
//
// Respuestas: 200 si quedó atendido (o no es para nosotros), 401 con firma inválida,
// 500 si algo falló, para que Mercado Pago reintente.
import { adminClient, soloEnDemo } from "../_shared/demo-security.ts";
import { cobroDb } from "../_shared/cobro-db.ts";
import { atenderAviso, clienteMp } from "../_shared/cobro-mp.ts";
import { firmaValida, leerAviso } from "../_shared/cobro-rules.ts";

const responder = (status: number, texto: string) => new Response(texto, { status, headers: { "Content-Type": "text/plain" } });

Deno.serve(async (req) => {
  if (req.method !== "POST") return responder(405, "Método no permitido");
  const fueraDeDemo = soloEnDemo();
  if (fueraDeDemo) return fueraDeDemo;

  const secreto = Deno.env.get("MP_WEBHOOK_SECRET") ?? "";
  if (!secreto) {
    console.error("cobro-webhook: falta MP_WEBHOOK_SECRET");
    return responder(500, "Sin configurar");
  }
  const texto = await req.text();
  if (texto.length > 20_000) return responder(413, "Demasiado grande");
  let body: unknown = null;
  try { body = texto ? JSON.parse(texto) : {}; } catch { return responder(400, "JSON inválido"); }

  const url = new URL(req.url);
  const requestId = req.headers.get("x-request-id");
  const dataBody = (body as { data?: { id?: unknown } } | null)?.data?.id;
  const dataId = url.searchParams.get("data.id") ?? (dataBody == null ? null : String(dataBody));
  if (!(await firmaValida(secreto, req.headers.get("x-signature"), requestId, dataId))) {
    console.warn("cobro-webhook: firma inválida", requestId);
    return responder(401, "Firma inválida");
  }

  const aviso = leerAviso(body, url.searchParams, requestId);
  if (!aviso) return responder(200, "Ignorado");
  try {
    const resultado = await atenderAviso(cobroDb(adminClient()), clienteMp(Deno.env.get("MP_ACCESS_TOKEN") ?? ""), aviso);
    console.log("cobro-webhook:", aviso.evento, resultado);
    return responder(200, "OK");
  } catch (e) {
    console.error("cobro-webhook error:", aviso.evento, e);
    return responder(500, "Error");
  }
});
