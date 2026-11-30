import { useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";
import { olvidarOrgActual } from "@/lib/rutaOrg";
import { inicioSegunRol, organizacionesUnicas } from "@/lib/organizacion";

/**
 * Organización actual, las organizaciones del usuario y cómo cambiar de una a otra (multiempresa, tanda 7).
 *
 * El resto de la app no necesita saber en qué organización está: las reglas de la base ya devuelven
 * sólo los datos de la actual. Al cambiar, se vacía todo lo guardado en el navegador (caché de React
 * Query, ruta de archivos, canales en tiempo real) recargando la app en la pantalla de inicio.
 */
export function useOrganizacion() {
  const qc = useQueryClient();
  const [cambiando, setCambiando] = useState(false);
  const { data, isLoading } = useQuery({
    queryKey: ["mis-organizaciones"],
    queryFn: async () => {
      const { data, error } = await supabase.rpc("mis_organizaciones");
      if (error) throw error;
      return organizacionesUnicas(data ?? []);
    },
    staleTime: 5 * 60_000,
  });
  const lista = data ?? [];
  const actual = lista.find((o) => o.actual) ?? null;

  const cambiar = async (id: string) => {
    if (cambiando || id === actual?.id) return;
    const destino = lista.find((o) => o.id === id);
    if (!destino) throw new Error("No pertenecés a esa organización");
    setCambiando(true);
    try {
      const { error } = await supabase.rpc("cambiar_organizacion", { _organizacion_id: id });
      if (error) throw error;
    } catch (e) {
      setCambiando(false);
      throw e;
    }
    olvidarOrgActual();
    qc.clear();
    window.location.assign(inicioSegunRol(destino.rol));
  };

  return { lista, actual, varias: lista.length > 1, cambiar, cambiando, isLoading };
}
