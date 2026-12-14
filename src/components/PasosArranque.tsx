import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Link } from "react-router-dom";
import { CheckCircle2, ChevronRight, Circle, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Progress } from "@/components/ui/progress";
import { supabase } from "@/integrations/supabase/client";
import { useEstadoOrganizacion } from "@/hooks/useEstadoOrganizacion";
import { useUserRole } from "@/hooks/useUserRole";
import { pasosArranque, type DatosArranque } from "@/lib/pasosArranque";
import { cn } from "@/lib/utils";

async function leerDatos(): Promise<DatosArranque> {
  const { data: { user } } = await supabase.auth.getUser();
  const cuenta = { count: "exact" as const, head: true };
  const [sucursales, empleados, cuentas, solicitudes, horarios, fichadas] = await Promise.all([
    supabase.from("sucursales").select("latitud, longitud"),
    supabase.from("empleados").select("id", cuenta),
    supabase.from("empleados").select("id", cuenta).not("user_id", "is", null).neq("user_id", user?.id ?? ""),
    supabase.from("solicitudes_alta").select("id", cuenta),
    supabase.from("asignaciones_turno").select("id", cuenta),
    supabase.from("fichadas").select("id", cuenta),
  ]);
  const error = [sucursales, empleados, cuentas, solicitudes, horarios, fichadas].find((r) => r.error)?.error;
  if (error) throw error;
  return {
    sucursales: sucursales.data ?? [],
    empleados: empleados.count ?? 0,
    cuentas: (cuentas.count ?? 0) + (solicitudes.count ?? 0),
    horarios: horarios.count ?? 0,
    fichadas: fichadas.count ?? 0,
  };
}

/** Guía de los primeros días: sólo para quien administra una empresa en período de prueba. */
export default function PasosArranque() {
  const { data: rol } = useUserRole();
  const { data: org } = useEstadoOrganizacion();
  const [oculto, setOculto] = useState(false);
  const llave = `pasos-arranque-oculto:${org?.id}`;
  const visible = (rol === "admin" || rol === "rrhh") && org?.estado === "prueba" && !org.demo && org.habilitada && !oculto && !localStorage.getItem(llave);
  const { data } = useQuery({ queryKey: ["pasos-arranque", org?.id], enabled: !!visible, queryFn: leerDatos });
  if (!visible || !data) return null;

  const pasos = pasosArranque(data);
  const hechos = pasos.filter((p) => p.hecho).length;
  if (hechos === pasos.length) return null;
  const siguiente = pasos.find((p) => !p.hecho);

  return (
    <section aria-labelledby="pasos-arranque" className="rounded-2xl border bg-card p-4 sm:p-5">
      <div className="flex items-start gap-3">
        <div className="min-w-0 flex-1">
          <h2 id="pasos-arranque" className="font-semibold">Dejá TotalRH listo para tu empresa</h2>
          <p className="mt-0.5 text-sm text-muted-foreground">{hechos} de {pasos.length} pasos listos</p>
        </div>
        <Button variant="ghost" size="icon" className="-mr-2 -mt-2 h-9 w-9 shrink-0" aria-label="Ocultar los primeros pasos"
          onClick={() => { localStorage.setItem(llave, "1"); setOculto(true); }}>
          <X className="h-4 w-4" />
        </Button>
      </div>
      <Progress value={(hechos / pasos.length) * 100} className="mt-3 h-1.5" aria-label={`${hechos} de ${pasos.length} pasos listos`} />
      <ul className="mt-3 space-y-1">
        {pasos.map((p) => (
          <li key={p.titulo}>
            <Link to={p.a} className={cn("flex items-center gap-3 rounded-xl px-3 py-2.5 transition-colors hover:bg-muted", p === siguiente && "bg-primary/5")}>
              {p.hecho ? <CheckCircle2 className="h-5 w-5 shrink-0 text-success" /> : <Circle className="h-5 w-5 shrink-0 text-muted-foreground" />}
              <span className="min-w-0 flex-1">
                <span className={cn("block text-sm font-medium", p.hecho && "text-muted-foreground")}>{p.titulo}<span className="sr-only">{p.hecho ? " (listo)" : " (pendiente)"}</span></span>
                {!p.hecho && <span className="block text-xs text-muted-foreground">{p.detalle}</span>}
              </span>
              {!p.hecho && <ChevronRight className="h-4 w-4 shrink-0 text-muted-foreground" />}
            </Link>
          </li>
        ))}
      </ul>
    </section>
  );
}
