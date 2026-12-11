import { useQuery } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";
import type { EstadoOrganizacion } from "@/lib/estadoOrganizacion";

/**
 * Estado de la organización elegida (prueba, contratada, suspendida). Si la función todavía no existe
 * en la base o falla, devuelve null y la app sigue como siempre: el bloqueo real lo hace la base.
 */
export function useEstadoOrganizacion() {
  return useQuery({
    queryKey: ["estado-organizacion"],
    staleTime: 5 * 60_000,
    refetchOnWindowFocus: true,
    queryFn: async (): Promise<EstadoOrganizacion | null> => {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const { data, error } = await (supabase.rpc as any)("mi_organizacion_estado");
      if (error) return null;
      const fila = Array.isArray(data) ? data[0] : data;
      return (fila as EstadoOrganizacion | undefined) ?? null;
    },
  });
}
