import { SupabaseClient } from "https://esm.sh/@supabase/supabase-js@2";
import { escaparHtml } from "./alta-empresa-rules.ts";
import { ORG_DEMO } from "./organizacion-rules.ts";

export const REPLY_TO = "info@skystudio.ar";
export const APP_URL = "https://totalrh.com.ar";

export const ROLES: { rol: string; key: string; detalle: string }[] = [
  { rol: "Administrador", key: "admin", detalle: "Acceso total: configuración, usuarios y todos los módulos." },
  { rol: "RRHH", key: "rrhh", detalle: "Legajos, memorándums, asistencia, vacaciones y liquidación." },
  { rol: "Gerente", key: "gerente", detalle: "Tableros, reportes y aprobaciones de su equipo." },
  { rol: "Contador", key: "contador", detalle: "Liquidación de sueldos, reportes y legajos (sin memorándums)." },
  { rol: "Empleado", key: "empleado", detalle: "Autogestión móvil: fichado por QR, recibos y solicitudes." },
  { rol: "Terminal de fichado", key: "registro_asistencia", detalle: "Pantalla de sucursal que muestra el QR dinámico." },
];

function randomPassword() {
  const chars = "ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnpqrstuvwxyz23456789";
  const bytes = crypto.getRandomValues(new Uint8Array(10));
  return Array.from(bytes, (b) => chars[b % chars.length]).join("") + "!7";
}

export interface Credencial { rol: string; detalle: string; email: string; password: string }

/** Soporte ya convirtió la demo de este interesado en una empresa cliente: no se le tocan las cuentas. */
export class DemoYaEsCliente extends Error {}

interface CuentaDemo { id: string; user_id: string; empleado_id: string | null; rol: string; organizacion_id: string }

const falla = (paso: string, error: { message?: string } | null | undefined) => new Error(`${paso}: ${error?.message ?? "sin detalle"}`);

/** Borra una cuenta de prueba de las viejas, que compartían "Grupo Demo", con lo que cargó. */
export async function borrarCuentaGrupoDemo(admin: SupabaseClient, c: CuentaDemo) {
  if (c.empleado_id) {
    for (const t of ["fichadas", "qr_sesiones", "tokens_consumidos", "tokens_asistencia", "solicitudes_vacaciones", "solicitudes_permiso"]) {
      const col = t === "qr_sesiones" ? "consumido_por" : "empleado_id";
      await admin.from(t).delete().eq(col, c.empleado_id).eq("organizacion_id", ORG_DEMO);
    }
    await admin.from("empleados").delete().eq("id", c.empleado_id).eq("organizacion_id", ORG_DEMO);
  }
  const { error } = await admin.auth.admin.deleteUser(c.user_id);
  if (error && error.status !== 404) throw falla("borrar la cuenta", error);
  await admin.from("demo_cuentas").delete().eq("id", c.id);
}

async function crearCuenta(admin: SupabaseClient, email: string, password: string): Promise<string> {
  const datos = { email, password, email_confirm: true, user_metadata: { demo: true } };
  const { data, error } = await admin.auth.admin.createUser(datos);
  if (data?.user) return data.user.id;
  // Quedó de una creación cortada a mitad de camino: se borra y se crea de nuevo, sin roles viejos
  const { data: lista } = await admin.auth.admin.listUsers({ page: 1, perPage: 1000 });
  const vieja = lista?.users.find((u) => u.email === email);
  if (!vieja) throw falla(`crear ${email}`, error);
  await admin.auth.admin.deleteUser(vieja.id);
  const otra = await admin.auth.admin.createUser(datos);
  if (!otra.data?.user) throw falla(`crear ${email}`, otra.error);
  return otra.data.user.id;
}

/**
 * Prepara la demo de un interesado: su propia organización, una cuenta por rol y los datos de ejemplo.
 * Si ya la tenía, le renueva el plazo y las contraseñas, y conserva lo que haya cargado.
 */
export async function provisionarCuentas(admin: SupabaseClient, leadId: string, dias: number) {
  const { data, error } = await admin.rpc("preparar_demo", { _lead: leadId, _dias: dias });
  if (error?.code === "DE001") throw new DemoYaEsCliente();
  const demo = (Array.isArray(data) ? data[0] : data) as { organizacion_id: string; expira: string } | null;
  if (error || !demo) throw falla("preparar la organización", error);
  const org = demo.organizacion_id;
  const expira = new Date(demo.expira).toISOString();

  const sufijo = leadId.replace(/-/g, "").slice(0, 6);
  const { data: filas } = await admin.from("demo_cuentas").select("*").eq("lead_id", leadId);
  const previas = (filas ?? []) as CuentaDemo[];
  for (const c of previas) if (c.organizacion_id === ORG_DEMO) await borrarCuentaGrupoDemo(admin, c);

  const creds: Credencial[] = [];
  for (const r of ROLES) {
    const email = `${r.key === "registro_asistencia" ? "terminal" : r.key}.${sufijo}@demototalrh.com`;
    const password = randomPassword();
    let userId = previas.find((c) => c.rol === r.key && c.organizacion_id === org)?.user_id;
    if (userId) {
      const { error: errClave } = await admin.auth.admin.updateUserById(userId, { password, ban_duration: "none" });
      if (errClave) userId = undefined;
    }
    userId ??= await crearCuenta(admin, email, password);

    const { error: errRol } = await admin.from("user_roles")
      .upsert({ organizacion_id: org, user_id: userId, role: r.key }, { onConflict: "organizacion_id,user_id" });
    if (errRol) throw falla(`rol ${r.key}`, errRol);
    const { error: errCuenta } = await admin.from("demo_cuentas").upsert(
      { organizacion_id: org, lead_id: leadId, rol: r.key, user_id: userId, email, empleado_id: null, expira_at: expira },
      { onConflict: "lead_id,rol" },
    );
    if (errCuenta) throw falla(`registrar ${r.key}`, errCuenta);
    creds.push({ rol: r.rol, detalle: r.detalle, email, password });
  }

  // Va después de las cuentas: los legajos, el Muro y las tareas de ejemplo son de esas personas.
  // Si ya están cargados no hace nada, así se conserva lo que el interesado probó.
  const { error: errDatos } = await admin.rpc("sembrar_datos_ejemplo", { _org: org });
  if (errDatos) throw falla("datos de ejemplo", errDatos);
  return { creds, expira };
}

export async function enviarCredenciales(remitente: string | null, to: string, nombre: string, creds: Credencial[], expira: string) {
  const key = Deno.env.get("RESEND_API_KEY");
  if (!key) throw new Error("RESEND_API_KEY no está configurada");
  const vence = new Date(expira).toLocaleString("es-AR", { timeZone: "America/Argentina/Buenos_Aires", dateStyle: "short", timeStyle: "short" });
  const filas = creds.map((c) => `
    <tr>
      <td style="padding:10px 12px;border-bottom:1px solid #eef2f3;font-size:13px;color:#28353a"><strong>${c.rol}</strong><br/><span style="color:#7d8f96;font-size:11px">${c.detalle}</span></td>
      <td style="padding:10px 12px;border-bottom:1px solid #eef2f3;font-size:12px;color:#28353a">${c.email}<br/><strong style="color:#26A69A;font-family:monospace">${c.password}</strong></td>
    </tr>`).join("");
  const html = `
  <div style="font-family:Arial,Helvetica,sans-serif;background:#f5f7f8;padding:32px">
    <div style="max-width:600px;margin:0 auto;background:#fff;border-radius:14px;overflow:hidden;border:1px solid #e3e8ea">
      <div style="background:linear-gradient(135deg,#26A69A,#4FC3F7);padding:24px 28px;color:#fff"><h1 style="margin:0;font-size:20px">TotalRH — Tus accesos a la demo</h1></div>
      <div style="padding:28px">
        <p style="font-size:15px;color:#28353a;margin:0 0 12px">Hola ${escaparHtml(nombre)},</p>
        <p style="font-size:14px;color:#28353a;margin:0 0 16px">Armamos una empresa de ejemplo para vos, con un usuario por cada perfil del sistema. Lo que cargues lo ves solo vos, y se borra cuando vence: el <strong>${vence}</strong>.</p>
        <table style="width:100%;border-collapse:collapse;border:1px solid #eef2f3">${filas}</table>
        <p style="font-size:13px;margin:18px 0 0"><a href="${APP_URL}/login" style="color:#26A69A">Ingresar a la demo</a></p>
        <p style="font-size:12px;color:#8b9ba1;margin:14px 0 0">El personal, los sueldos y las fichadas que vas a ver son ficticios. No compartas estas credenciales.</p>
      </div>
      <div style="background:#f5f7f8;padding:16px 28px;font-size:11px;color:#8b9ba1;text-align:center">TotalRH - Gestión de Personal. Sky Studio 2026 todos los derechos reservados.</div>
    </div>
  </div>`;
  const text = [`Hola ${nombre},`, "", `Tus accesos personales a la demo de TotalRH (vencen ${vence}):`,
    ...creds.map((c) => `- ${c.rol}: ${c.email} / ${c.password}`), "", `${APP_URL}/login`].join("\n");
  const res = await fetch("https://api.resend.com/emails", {
    method: "POST",
    headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json" },
    body: JSON.stringify({
      from: `TotalRH <${remitente || "no-reply@totalrh.com.ar"}>`, to: [to], reply_to: REPLY_TO,
      subject: "Tus usuarios de acceso a la demo de TotalRH", html, text,
    }),
  });
  const body = await res.text();
  if (!res.ok) throw new Error(`Resend [${res.status}]: ${body}`);
  try { return JSON.parse(body)?.id ?? null; } catch { return null; }
}
