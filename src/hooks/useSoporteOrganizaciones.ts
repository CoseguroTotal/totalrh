import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";
import type { AltaReciente, OrganizacionSoporte } from "@/lib/soporteOrganizaciones";

type ErrorBase = { message: string; code?: string };
type Rpc = (fn: string, args?: Record<string, unknown>) => PromiseLike<{ data: unknown; error: ErrorBase | null }>;

// Las funciones del panel son nuevas: se llaman por nombre hasta que se regeneren los tipos
const rpc: Rpc = (fn, args) => (supabase.rpc as unknown as Rpc).call(supabase, fn, args);

const KEY = ["soporte-organizaciones"];

/** El error conserva el código de la base, para elegir el mensaje (soporteOrganizaciones.mensajeError). */
function fallo(e: ErrorBase): never {
  throw Object.assign(new Error(e.message), { code: e.code });
}

export function useOrganizacionesSoporte(habilitado: boolean) {
  return useQuery({
    queryKey: [...KEY, "lista"],
    enabled: habilitado,
    queryFn: async () => {
      const { data, error } = await rpc("soporte_organizaciones");
      if (error) fallo(error);
      return (data ?? []) as OrganizacionSoporte[];
    },
  });
}

export function useAltasRecientes(habilitado: boolean, dias = 7) {
  return useQuery({
    queryKey: [...KEY, "altas", dias],
    enabled: habilitado,
    queryFn: async () => {
      const { data, error } = await rpc("soporte_altas_recientes", { _dias: dias });
      if (error) fallo(error);
      return (data ?? []) as AltaReciente[];
    },
  });
}

export type CambioOrganizacion =
  | { org: string; accion: "extender"; dias: number }
  | { org: string; accion: "activar" | "reactivar" }
  | { org: string; accion: "suspender"; motivo: string };

export function useCambiarOrganizacion() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (c: CambioOrganizacion) => {
      const { data, error } = await rpc("soporte_cambiar_organizacion", {
        _org: c.org,
        _accion: c.accion,
        _dias: c.accion === "extender" ? c.dias : null,
        _motivo: c.accion === "suspender" ? c.motivo : null,
      });
      if (error) fallo(error);
      return data as string;
    },
    onSettled: () => qc.invalidateQueries({ queryKey: KEY }),
  });
}

/** Borrar va por la edge function: los archivos se borran con la API de Storage. */
export function useBorrarOrganizacion() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async ({ org, confirmacion }: { org: string; confirmacion: string }) => {
      const { data, error } = await supabase.functions.invoke("demo-admin", { body: { action: "borrar_organizacion", org, confirmacion } });
      if (error) {
        const ctx = (error as { context?: Response }).context;
        const texto = ctx?.json ? ((await ctx.json().catch(() => null)) as { error?: string } | null)?.error : null;
        // Los mensajes de la función ya están pensados para soporte (code 22023 = se muestran tal cual)
        throw Object.assign(new Error(texto || error.message), { code: texto ? "22023" : undefined });
      }
      return data as { success: boolean; cuentas: number };
    },
    onSettled: () => qc.invalidateQueries({ queryKey: KEY }),
  });
}
