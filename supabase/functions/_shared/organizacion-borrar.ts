// Borrado de una organización entera. Lo usan demo-cleanup (demos vencidas) y demo-admin (panel de soporte).
import type { adminClient } from "./demo-security.ts";
import { cobroDb } from "./cobro-db.ts";
import { clienteMp, darDeBaja } from "./cobro-mp.ts";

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

/** Cancela el débito de Mercado Pago, si tiene: borrada la organización, seguiría cobrando. */
export async function cancelarDebitoOrganizacion(admin: Admin, org: string) {
  const token = Deno.env.get("MP_ACCESS_TOKEN");
  return darDeBaja(cobroDb(admin), token ? clienteMp(token) : null, org);
}

/**
 * Primero el débito (si falla no se borra nada), después los archivos (necesitan las filas para
 * encontrarlos), las filas, las cuentas y la organización.
 */
export async function borrarOrganizacionCompleta(admin: Admin, org: string): Promise<number> {
  await cancelarDebitoOrganizacion(admin, org);
  await borrarArchivosOrganizacion(admin, org);
  const { data, error } = await admin.rpc("borrar_organizacion", { _org: org });
  if (error) throw new Error(error.message);
  return Number(data ?? 0);
}
