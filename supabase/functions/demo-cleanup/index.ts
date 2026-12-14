import { authenticateCronRequest } from "../_shared/cron-auth.ts";
import { borrarCuentaGrupoDemo } from "../_shared/demo-accounts.ts";
import { adminClient, soloEnDemo } from "../_shared/demo-security.ts";
import { ORG_DEMO } from "../_shared/organizacion-rules.ts";

/** Las demos que no lleguen a borrarse en este tiempo quedan para la corrida siguiente. */
const TIEMPO_MAX_MS = 100_000;

type Admin = ReturnType<typeof adminClient>;

/** Los archivos se borran con la API de Storage; borrar_organizacion sólo quita sus filas. */
async function borrarArchivos(admin: Admin, org: string) {
  for (let vuelta = 0; vuelta < 40; vuelta++) {
    const { data, error } = await admin.rpc("archivos_organizacion", { _org: org });
    if (error) throw new Error(error.message);
    const archivos = (data ?? []) as { bucket: string; archivo: string }[];
    if (!archivos.length) return;
    for (const bucket of new Set(archivos.map((a) => a.bucket))) {
      const { error: err } = await admin.storage.from(bucket).remove(archivos.filter((a) => a.bucket === bucket).map((a) => a.archivo));
      if (err) throw new Error(err.message);
    }
  }
}

Deno.serve(async (request) => {
  const authFailure = authenticateCronRequest(request);
  if (authFailure) return authFailure;
  const fueraDeDemo = soloEnDemo();
  if (fueraDeDemo) return fueraDeDemo;

  const admin = adminClient();
  const inicio = Date.now();
  const ahora = new Date().toISOString();

  // Demos vencidas: se borra la organización entera, con sus cuentas. Las que soporte pasó a cliente
  // ya no están en 'prueba', y las empresas que se registraron solas tienen otro origen.
  const { data: demos, error } = await admin.from("organizaciones").select("id")
    .eq("origen", "demo").eq("estado", "prueba").neq("id", ORG_DEMO).lt("prueba_hasta", ahora)
    .order("prueba_hasta").limit(200);
  if (error) console.error("cleanup demos", error);
  let organizaciones = 0, errores = 0;
  for (const { id } of demos ?? []) {
    if (Date.now() - inicio > TIEMPO_MAX_MS) break;
    try {
      await borrarArchivos(admin, id);
      const { error: err } = await admin.rpc("borrar_organizacion", { _org: id });
      if (err) throw new Error(err.message);
      organizaciones++;
    } catch (e) {
      errores++;
      console.error("cleanup organización", id, e);
    }
  }

  // Cuentas viejas, de cuando todos los interesados compartían "Grupo Demo"
  const { data: vencidas } = await admin.from("demo_cuentas").select("*").eq("organizacion_id", ORG_DEMO).lt("expira_at", ahora).limit(300);
  let borradas = 0;
  for (const c of vencidas ?? []) {
    try {
      await borrarCuentaGrupoDemo(admin, c);
      borradas++;
    } catch (e) {
      errores++;
      console.error("cleanup cuenta", c.id, e);
    }
  }

  // Limpieza de auditoría antigua (90 días) y bloqueos vencidos
  await admin.from("demo_intentos").delete().lt("created_at", new Date(Date.now() - 90 * 86400000).toISOString());
  await admin.from("demo_bloqueos").delete().lt("hasta", ahora);
  return Response.json({ success: errores === 0 && !error, organizaciones, borradas, errores });
});
