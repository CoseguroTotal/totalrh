import { serve } from "https://deno.land/std@0.168.0/http/server.ts";
import { adminClient, corsHeaders, json, sha256, soloEnDemo } from "../_shared/demo-security.ts";
import { borrarOrganizacionCompleta, cancelarDebitoOrganizacion } from "../_shared/organizacion-borrar.ts";
import { ORG_DEMO, puedeBorrarOrganizacion, TEXTO_NO_BORRAR } from "../_shared/organizacion-rules.ts";

const SUPERADMIN = "mcponce.torres@gmail.com";
const CONFIG_KEYS = ["demo_codigo_minutos", "demo_max_intentos_codigo", "demo_max_solicitudes_ip_hora", "demo_max_fallos_ip_hora", "demo_bloqueo_minutos", "demo_acceso_dias"];

function generarCodigo() {
  const chars = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
  return Array.from(crypto.getRandomValues(new Uint8Array(8)), (b) => chars[b % chars.length]).join("");
}

serve(async (req) => {
  if (req.method === "OPTIONS") return new Response(null, { headers: corsHeaders });
  const fueraDeDemo = soloEnDemo();
  if (fueraDeDemo) return fueraDeDemo;
  try {
    const admin = adminClient();
    const token = req.headers.get("Authorization")?.replace("Bearer ", "");
    if (!token) return json({ error: "No autorizado" }, 401);
    const { data: u } = await admin.auth.getUser(token);
    if (u.user?.email?.toLowerCase() !== SUPERADMIN) return json({ error: "No autorizado" }, 403);

    const body = await req.json().catch(() => ({}));
    switch (body.action) {
      case "guardar_config": {
        const patch: Record<string, number> = {};
        for (const k of CONFIG_KEYS) {
          const v = Number(body.config?.[k]);
          if (!Number.isInteger(v) || v < 1 || v > 10000) return json({ error: `Valor inválido: ${k}` }, 400);
          patch[k] = v;
        }
        // La configuración de la demo es la de "Grupo Demo"
        const { error } = await admin.from("configuracion_grupo").update(patch).eq("organizacion_id", ORG_DEMO);
        if (error) throw error;
        return json({ success: true });
      }
      case "generar_maestro": {
        const dias = Math.min(365, Math.max(1, Number(body.dias) || 30));
        const codigo = generarCodigo();
        await admin.from("demo_codigo_maestro").update({ activo: false }).eq("activo", true);
        await admin.from("demo_codigo_maestro").insert({
          codigo_hash: await sha256(codigo), expira_at: new Date(Date.now() + dias * 86400000).toISOString(),
        });
        return json({ success: true, codigo });
      }
      case "desactivar_maestro": {
        await admin.from("demo_codigo_maestro").update({ activo: false }).eq("activo", true);
        return json({ success: true });
      }
      case "desbloquear": {
        const clave = String(body.clave ?? "");
        if (!clave) return json({ error: "Falta la clave" }, 400);
        await admin.from("demo_bloqueos").delete().eq("clave", clave);
        return json({ success: true });
      }
      case "borrar_organizacion": {
        // Panel de soporte: borra la organización entera, con sus archivos y las cuentas que sólo están en ella
        const id = String(body.org ?? "");
        if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id)) return json({ error: "Organización inválida" }, 400);
        const { data: org, error } = await admin.from("organizaciones").select("id, nombre, estado").eq("id", id).maybeSingle();
        if (error) throw error;
        if (!org) return json({ error: "La organización ya no existe" }, 404);
        const permiso = puedeBorrarOrganizacion(org, String(body.confirmacion ?? ""));
        if (!permiso.ok) return json({ error: TEXTO_NO_BORRAR[permiso.motivo] }, 400);
        const cuentas = await borrarOrganizacionCompleta(admin, id);
        console.log("demo-admin: soporte borró una organización", id, "cuentas", cuentas);
        return json({ success: true, cuentas });
      }
      case "cancelar_debito": {
        // Panel de soporte: cancela el débito de Mercado Pago (antes de suspender o dar de baja a mano)
        const id = String(body.org ?? "");
        if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id)) return json({ error: "Organización inválida" }, 400);
        const estado = await cancelarDebitoOrganizacion(admin, id);
        console.log("demo-admin: soporte canceló el débito", id, estado);
        return json({ success: true, estado });
      }
      default:
        return json({ error: "Acción desconocida" }, 400);
    }
  } catch (error) {
    console.error("demo-admin error:", error);
    return json({ error: error instanceof Error ? error.message : "Error desconocido" }, 500);
  }
});
