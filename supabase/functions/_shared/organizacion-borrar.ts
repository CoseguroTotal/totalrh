// Borrado de una organización entera. Lo usan demo-cleanup (demos vencidas) y demo-admin (panel de soporte).
import type { adminClient } from "./demo-security.ts";

type Admin = ReturnType<typeof adminClient>;

/** Los archivos se borran con la API de Storage; borrar_organizacion sólo quita sus filas. */
export async function borrarArchivosOrganizacion(admin: Admin, org: string) {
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
  throw new Error("Quedaron archivos sin borrar");
}

/** Primero los archivos (necesitan las filas para encontrarlos), después las filas, las cuentas y la organización. */
export async function borrarOrganizacionCompleta(admin: Admin, org: string): Promise<number> {
  await borrarArchivosOrganizacion(admin, org);
  const { data, error } = await admin.rpc("borrar_organizacion", { _org: org });
  if (error) throw new Error(error.message);
  return Number(data ?? 0);
}
