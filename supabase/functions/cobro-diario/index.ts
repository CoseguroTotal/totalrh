// Cobro, una vez por día (cron de Lovable, como demo-cleanup).
//
// 1. Sincroniza cada débito con Mercado Pago (por si se perdió algún aviso) y, si cambió el tramo o el
//    precio, actualiza el monto en Mercado Pago y avisa por email. Rige desde el próximo cobro.
// 2. Avisos de gracia (días 1, 7 y 13 sin pago) y de prueba por terminar (7, 3 y 1 días antes).
//    Cada aviso se anota en cobro_eventos, así una corrida repetida no lo manda dos veces.
import { authenticateCronRequest } from "../_shared/cron-auth.ts";
import { adminClient, getConfig, soloEnDemo } from "../_shared/demo-security.ts";
import { APP_URL, REPLY_TO } from "../_shared/demo-accounts.ts";
import type { Email } from "../_shared/alta-empresa-rules.ts";
import { esEmailSoporte } from "../_shared/soporte.ts";
import { cobroDb } from "../_shared/cobro-db.ts";
import { ajustarMonto, clienteMp, type MpCliente, sincronizarSuscripcion, type Suscripcion } from "../_shared/cobro-mp.ts";
import {
  AVISOS_GRACIA, AVISOS_PRUEBA, DIAS_GRACIA, diaDeGracia, diasDePrueba, emailCambioMonto, emailGracia, emailPrueba,
  precioDe,
} from "../_shared/cobro-rules.ts";

/** Lo que no llegue a hacerse en este tiempo queda para la corrida siguiente. */
const TIEMPO_MAX_MS = 100_000;
const DIA_MS = 86_400_000;

Deno.serve(async (request) => {
  const authFailure = authenticateCronRequest(request);
  if (authFailure) return authFailure;
  const fueraDeDemo = soloEnDemo();
  if (fueraDeDemo) return fueraDeDemo;

  const admin = adminClient();
  const db = cobroDb(admin);
  const inicio = Date.now();
  const ahora = new Date();
  const enTiempo = () => Date.now() - inicio < TIEMPO_MAX_MS;
  const { email_remitente } = await getConfig(admin);
  const r = { sincronizadas: 0, montos: 0, avisos: 0, errores: 0 };

  /** Emails de los administradores de la organización (sin la cuenta de soporte); si no hay, el contacto. */
  async function destinatarios(org: string, contacto: string | null): Promise<string[]> {
    const { data, error } = await admin.from("user_roles").select("user_id").eq("organizacion_id", org).eq("role", "admin");
    if (error) throw error;
    const emails = new Set<string>();
    for (const { user_id } of data ?? []) {
      const { data: u } = await admin.auth.admin.getUserById(user_id);
      const e = u.user?.email?.toLowerCase();
      if (e && !esEmailSoporte(e)) emails.add(e);
    }
    if (!emails.size && contacto && !esEmailSoporte(contacto)) emails.add(contacto.toLowerCase());
    return [...emails].slice(0, 10);
  }

  async function enviar(para: string[], email: Email) {
    const key = Deno.env.get("RESEND_API_KEY");
    if (!key) throw new Error("RESEND_API_KEY no está configurada");
    if (!para.length) return;
    const res = await fetch("https://api.resend.com/emails", {
      method: "POST",
      headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json" },
      body: JSON.stringify({ from: `TotalRH <${email_remitente || "no-reply@totalrh.com.ar"}>`, to: para, reply_to: REPLY_TO, ...email }),
    });
    if (!res.ok) throw new Error(`Resend [${res.status}]: ${await res.text()}`);
  }

  /** Manda un aviso una sola vez: el id queda en cobro_eventos. */
  async function avisarUnaVez(id: string, org: string, contacto: string | null, email: Email) {
    if ((await db.abrirEvento(id, "aviso", org)) === "repetido") return;
    await enviar(await destinatarios(org, contacto), email);
    await db.cerrarEvento(id, "enviado");
    r.avisos++;
  }

  // ── 1. Débitos: sincronizar y ajustar el monto ──
  let mp: MpCliente | null = null;
  try {
    mp = clienteMp(Deno.env.get("MP_ACCESS_TOKEN") ?? "");
  } catch {
    console.warn("cobro-diario: sin MP_ACCESS_TOKEN, no se revisan los débitos");
  }
  if (mp) {
    const { data: subs, error } = await admin.from("suscripciones").select("organizacion_id, mp_preapproval_id, estado")
      .in("estado", ["pendiente", "autorizada", "pausada"]).not("mp_preapproval_id", "is", null)
      .order("actualizada").limit(500);
    if (error) { r.errores++; console.error("cobro-diario suscripciones", error); }
    for (const s of subs ?? []) {
      if (!enTiempo()) break;
      try {
        await sincronizarSuscripcion(db, mp, s.mp_preapproval_id!);
        r.sincronizadas++;
        const actual = await db.suscripcionDeOrg(s.organizacion_id) as Suscripcion | null;
        const cambio = actual ? await ajustarMonto(db, mp, actual) : null;
        if (cambio) {
          r.montos++;
          const org = await db.organizacion(s.organizacion_id);
          console.log("cobro-diario: monto", s.organizacion_id, cambio.antes, "→", cambio.ahora);
          await avisarUnaVez(`aviso:monto:${s.organizacion_id}:${cambio.ahora}:${ahora.toISOString().slice(0, 10)}`,
            s.organizacion_id, null, emailCambioMonto(org?.nombre ?? "tu empresa", cambio.antes, cambio.ahora, cambio.tramo, APP_URL));
        }
      } catch (e) {
        r.errores++;
        console.error("cobro-diario débito", s.organizacion_id, e);
      }
    }
  }

  // ── 2. Avisos de gracia ──
  const { data: enGracia, error: errGracia } = await admin.from("organizaciones").select("id, nombre, pago_hasta, contacto_email")
    .eq("estado", "activa").not("pago_hasta", "is", null)
    .lt("pago_hasta", ahora.toISOString()).gt("pago_hasta", new Date(ahora.getTime() - DIAS_GRACIA * DIA_MS).toISOString())
    .limit(500);
  if (errGracia) { r.errores++; console.error("cobro-diario gracia", errGracia); }
  for (const o of enGracia ?? []) {
    if (!enTiempo()) break;
    const dia = diaDeGracia(o.pago_hasta, ahora);
    if (!dia || !AVISOS_GRACIA.includes(dia)) continue;
    try {
      const s = await db.suscripcionDeOrg(o.id);
      const activo = s?.estado === "autorizada" || s?.estado === "pausada";
      await avisarUnaVez(`aviso:gracia:${o.id}:${o.pago_hasta}:${dia}`, o.id, o.contacto_email,
        emailGracia(o.nombre, dia, o.pago_hasta, APP_URL, activo));
    } catch (e) {
      r.errores++;
      console.error("cobro-diario aviso gracia", o.id, e);
    }
  }

  // ── 3. Pruebas por terminar (las demos tienen su propio circuito) ──
  const { data: pruebas, error: errPrueba } = await admin.from("organizaciones").select("id, nombre, prueba_hasta, contacto_email")
    .eq("estado", "prueba").or("origen.is.null,origen.neq.demo")
    .gt("prueba_hasta", ahora.toISOString()).lt("prueba_hasta", new Date(ahora.getTime() + 8 * DIA_MS).toISOString())
    .limit(500);
  if (errPrueba) { r.errores++; console.error("cobro-diario pruebas", errPrueba); }
  for (const o of pruebas ?? []) {
    if (!enTiempo()) break;
    const dias = diasDePrueba(o.prueba_hasta, ahora);
    if (!dias || !AVISOS_PRUEBA.includes(dias)) continue;
    try {
      // Sin precio para su tramo todavía no puede contratar: no se lo invita a hacerlo
      if (precioDe(await db.tramo(o.id)) <= 0) continue;
      await avisarUnaVez(`aviso:prueba:${o.id}:${o.prueba_hasta}:${dias}`, o.id, o.contacto_email,
        emailPrueba(o.nombre, dias, o.prueba_hasta, APP_URL));
    } catch (e) {
      r.errores++;
      console.error("cobro-diario aviso prueba", o.id, e);
    }
  }

  return Response.json({ success: r.errores === 0, ...r });
});
