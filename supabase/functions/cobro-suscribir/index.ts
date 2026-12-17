// Suscripción de la empresa (etapa 3, cobro). Sólo el admin de la organización.
//
// contratar:   crea el débito automático en Mercado Pago y devuelve el link para cargar la tarjeta.
// sincronizar: al volver de Mercado Pago, trae el estado sin esperar el aviso (webhook).
// baja:        cancela el débito. La empresa sigue hasta el fin del mes pagado más la gracia.
//
// Funciona aunque la organización esté bloqueada: es la salida del bloqueo. El monto lo calcula la base
// con los empleados reales; del navegador sólo se toma, opcionalmente, el email de la cuenta de Mercado Pago.
import { adminClient, corsHeaders, json, soloEnDemo } from "../_shared/demo-security.ts";
import { APP_URL } from "../_shared/demo-accounts.ts";
import { errorPublico } from "../_shared/errores.ts";
import { MENSAJE_SIN_ORG, orgDeUsuario, rolesEnOrg } from "../_shared/organizacion.ts";
import { cobroDb } from "../_shared/cobro-db.ts";
import { clienteMp, contratar, darDeBaja, ErrorCobro, sincronizarSuscripcion } from "../_shared/cobro-mp.ts";
import { EMAIL_VALIDO, esLinkMp, puedeContratar } from "../_shared/cobro-rules.ts";

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response(null, { headers: corsHeaders });
  if (req.method !== "POST") return json({ error: "Método no permitido" }, 405);
  const fueraDeDemo = soloEnDemo();
  if (fueraDeDemo) return fueraDeDemo;

  try {
    const admin = adminClient();
    const token = req.headers.get("Authorization")?.replace(/^Bearer /, "");
    if (!token) return json({ error: "No autorizado" }, 401);
    const { data: u } = await admin.auth.getUser(token);
    if (!u.user) return json({ error: "No autorizado" }, 401);

    const orgId = await orgDeUsuario(admin, u.user.id);
    if (!orgId) return json({ error: MENSAJE_SIN_ORG }, 403);
    if (!(await rolesEnOrg(admin, u.user.id, orgId)).has("admin")) {
      return json({ error: "Sólo el administrador de la empresa maneja la suscripción" }, 403);
    }

    const texto = await req.text();
    if (texto.length > 2000) return json({ error: "Pedido demasiado grande" }, 413);
    const body = (() => { try { return JSON.parse(texto || "{}"); } catch { return {}; } })();
    const db = cobroDb(admin);
    const org = await db.organizacion(orgId);
    if (!org) return json({ error: MENSAJE_SIN_ORG }, 403);
    const mp = clienteMp(Deno.env.get("MP_ACCESS_TOKEN") ?? "");

    switch (body.action) {
      case "contratar": {
        const permiso = puedeContratar(org);
        if (!permiso.ok) return json({ error: permiso.error }, 400);
        const email = String(body.email ?? "").trim() || (u.user.email ?? "");
        if (email.length > 254 || !EMAIL_VALIDO.test(email)) return json({ error: "El email de Mercado Pago no es válido" }, 400);
        const r = await contratar(db, mp, org, email, `${APP_URL}/suscripcion`);
        if (!esLinkMp(r.url)) throw new Error(`Link de Mercado Pago inesperado: ${r.url.slice(0, 80)}`);
        console.log("cobro-suscribir: contratar", orgId, r.monto, r.inicio);
        return json({ success: true, url: r.url, monto: r.monto, inicio: r.inicio });
      }
      case "sincronizar": {
        const s = await db.suscripcionDeOrg(orgId);
        if (s?.mp_preapproval_id && s.estado !== "cancelada") await sincronizarSuscripcion(db, mp, s.mp_preapproval_id);
        return json({ success: true });
      }
      case "baja": {
        const estado = await darDeBaja(db, mp, orgId);
        console.log("cobro-suscribir: baja", orgId, estado);
        return json({ success: true, estado });
      }
      default:
        return json({ error: "Acción desconocida" }, 400);
    }
  } catch (e) {
    if (e instanceof ErrorCobro) return json({ error: e.message }, e.status);
    console.error("cobro-suscribir error:", e);
    return json({ error: errorPublico(e, "No se pudo conectar con Mercado Pago. Probá de nuevo en un rato.") }, 500);
  }
});
