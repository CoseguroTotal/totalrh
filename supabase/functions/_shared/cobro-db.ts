// CobroDb con Supabase (clave de servicio). Las tablas del cobro no tienen organizacion_id de clientes:
// suscripciones usa la organización como clave y los pagos se escriben sólo con cobro_registrar_pago.
import type { SupabaseClient } from "https://esm.sh/@supabase/supabase-js@2";
import type { CobroDb, Suscripcion } from "./cobro-mp.ts";
import type { OrgCobro, Tramo } from "./cobro-rules.ts";

const COLS_SUS = "organizacion_id, mp_preapproval_id, estado, tramo_id, monto, payer_email, proximo_cobro, actualizada";

function falla(error: { message: string } | null) {
  if (error) throw new Error(error.message);
}

export function cobroDb(admin: SupabaseClient): CobroDb {
  return {
    async organizacion(org) {
      const { data, error } = await admin.from("organizaciones")
        .select("id, nombre, estado, origen, prueba_hasta, pago_hasta").eq("id", org).maybeSingle();
      falla(error);
      return (data as OrgCobro | null) ?? null;
    },
    async tramo(org) {
      const { data, error } = await admin.rpc("tramo_de_organizacion", { _org: org });
      falla(error);
      return ((data as Tramo[] | null) ?? [])[0] ?? null;
    },
    async suscripcionDeOrg(org) {
      const { data, error } = await admin.from("suscripciones").select(COLS_SUS).eq("organizacion_id", org).maybeSingle();
      falla(error);
      return (data as Suscripcion | null) ?? null;
    },
    async suscripcionPorMp(id) {
      const { data, error } = await admin.from("suscripciones").select(COLS_SUS).eq("mp_preapproval_id", id).maybeSingle();
      falla(error);
      return (data as Suscripcion | null) ?? null;
    },
    async guardarSuscripcion(org, datos) {
      const { error } = await admin.from("suscripciones")
        .upsert({ organizacion_id: org, ...datos, actualizada: new Date().toISOString() }, { onConflict: "organizacion_id" });
      falla(error);
    },
    async activarPorSuscripcion(org) {
      const { error } = await admin.rpc("cobro_activar_por_suscripcion", { _org: org });
      falla(error);
    },
    async registrarPago(org, p) {
      const { data, error } = await admin.rpc("cobro_registrar_pago", {
        _org: org, _mp_pago_id: p.mp_pago_id, _monto: p.monto, _estado: p.estado, _fecha: p.fecha,
      });
      falla(error);
      return (data ?? {}) as Record<string, unknown>;
    },
    async abrirEvento(id, tipo, dataId) {
      const { data, error } = await admin.from("cobro_eventos")
        .upsert({ id, tipo, data_id: dataId }, { onConflict: "id", ignoreDuplicates: true }).select("id");
      falla(error);
      if (data?.length) return "nuevo";
      // Ya estaba: si quedó sin procesar (falló antes), se vuelve a intentar
      const { data: previo, error: err } = await admin.from("cobro_eventos").select("procesado").eq("id", id).maybeSingle();
      falla(err);
      return previo?.procesado ? "repetido" : "nuevo";
    },
    async cerrarEvento(id, resultado) {
      const { error } = await admin.from("cobro_eventos")
        .update({ procesado: new Date().toISOString(), resultado: resultado.slice(0, 300) }).eq("id", id);
      falla(error);
    },
  };
}
