import { useState } from "react";
import { Link, Outlet, useNavigate } from "react-router-dom";
import { toast } from "sonner";
import { Building2, Clock, Loader2, LogOut, MessageCircle, PauseCircle, ShieldAlert, Sparkles } from "lucide-react";
import { Button } from "@/components/ui/button";
import { supabase } from "@/integrations/supabase/client";
import { cn } from "@/lib/utils";
import { MarcaSimbolo } from "@/components/Marca";
import ConversacionSoporte from "@/components/ConversacionSoporte";
import { useEstadoOrganizacion } from "@/hooks/useEstadoOrganizacion";
import { useOrganizacion } from "@/hooks/useOrganizacion";
import { useSesionSoporte } from "@/hooks/useSoporte";
import { puedeContratar, textoDiasDemo, textoDiasPrueba, textosBloqueo, vistaEstado, type MotivoBloqueo } from "@/lib/estadoOrganizacion";

/**
 * Si la organización elegida no está habilitada (prueba vencida, suspendida o de baja) muestra una
 * pantalla con la explicación en vez de la app vacía. Envuelve todas las pantallas con sesión.
 */
export default function OrganizacionGate() {
  const { data, isLoading } = useEstadoOrganizacion();
  if (isLoading) {
    return <div className="flex min-h-screen items-center justify-center"><Loader2 className="h-6 w-6 animate-spin text-muted-foreground" /></div>;
  }
  const vista = vistaEstado(data);
  if (vista.tipo === "bloqueada") return <PantallaBloqueo motivo={vista.motivo} nombre={vista.nombre} />;
  return <Outlet />;
}

const ICONO: Record<MotivoBloqueo, typeof Clock> = { prueba_vencida: Clock, demo_vencida: Clock, suspendida: PauseCircle, baja: ShieldAlert };

function PantallaBloqueo({ motivo, nombre }: { motivo: MotivoBloqueo; nombre: string }) {
  const navigate = useNavigate();
  const org = useOrganizacion();
  const { userId } = useSesionSoporte();
  const [chat, setChat] = useState(false);
  const demo = motivo === "demo_vencida";
  const contrata = !demo && puedeContratar(org.actual?.rol);
  const { titulo, detalle } = textosBloqueo(motivo, nombre, contrata);
  const otras = org.lista.filter((o) => o.id !== org.actual?.id);
  const Icono = ICONO[motivo];

  const salir = async () => { await supabase.auth.signOut(); navigate("/login"); };
  const cambiar = (id: string) => org.cambiar(id).catch((e: unknown) => toast.error(e instanceof Error && e.message ? e.message : "No se pudo cambiar de organización"));

  return (
    <div className="flex min-h-[100dvh] flex-col items-center justify-center bg-muted/30 p-4">
      <div className={cn("w-full rounded-2xl border bg-card p-6 shadow-sm sm:p-8", chat ? "max-w-2xl" : "max-w-md")}>
        <div className="flex items-center gap-2 text-sm font-semibold text-muted-foreground"><MarcaSimbolo className="h-6 w-6" />TotalRH</div>
        <div className="mt-6 flex h-12 w-12 items-center justify-center rounded-full bg-amber-100 text-amber-700 dark:bg-amber-950 dark:text-amber-300">
          <Icono className="h-6 w-6" />
        </div>
        <h1 className="mt-4 text-xl font-bold">{titulo}</h1>
        <p className="mt-2 text-sm text-muted-foreground">{detalle}</p>

        {demo && (
          <div className="mt-6 space-y-2">
            <Button className="w-full" asChild><Link to="/crear-empresa"><Building2 className="mr-2 h-4 w-4" />Crear mi empresa gratis</Link></Button>
            <Button variant="outline" className="w-full" asChild><Link to="/">Ir a la página de inicio</Link></Button>
          </div>
        )}

        {contrata && !chat && (
          <Button className="mt-6 w-full" onClick={() => setChat(true)}>
            <MessageCircle className="mr-2 h-4 w-4" />{motivo === "prueba_vencida" ? "Quiero contratar" : "Escribir a soporte"}
          </Button>
        )}
        {contrata && chat && userId && (
          <div className="mt-6 flex h-[50dvh] flex-col overflow-hidden rounded-xl border bg-muted/30">
            <ConversacionSoporte
              usuarioId={userId}
              yo={userId}
              pantalla={`bloqueo:${motivo}`}
              vacio={
                <div className="mx-auto mt-6 max-w-sm space-y-2 text-center text-sm text-muted-foreground">
                  <p className="font-medium text-foreground">Contanos qué necesitás</p>
                  <p>Por ejemplo: cuántos empleados tienen y desde cuándo quieren usarlo. Te respondemos acá.</p>
                </div>
              }
            />
          </div>
        )}

        {otras.length > 0 && (
          <div className="mt-6 space-y-2">
            <p className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">Tus otras organizaciones</p>
            {otras.map((o) => (
              <Button key={o.id} variant="outline" className="w-full justify-start" disabled={org.cambiando} onClick={() => cambiar(o.id)}>
                <Building2 className="mr-2 h-4 w-4" />Entrar a {o.nombre}
              </Button>
            ))}
          </div>
        )}

        <Button variant="ghost" className="mt-4 w-full text-muted-foreground" onClick={salir}><LogOut className="mr-2 h-4 w-4" />Cerrar sesión</Button>
      </div>
    </div>
  );
}

/** Franja arriba de cada pantalla: días de prueba (a quien puede contratar) y aviso a soporte en una organización bloqueada. */
export function FranjaOrganizacion() {
  const { data } = useEstadoOrganizacion();
  const org = useOrganizacion();
  const vista = vistaEstado(data);

  if (vista.tipo === "soporte_en_bloqueada") {
    return (
      <div className="flex items-center justify-center gap-2 bg-destructive px-3 py-1.5 text-center text-xs font-medium text-destructive-foreground">
        <ShieldAlert className="h-3.5 w-3.5 shrink-0" />Entrás como soporte: {vista.nombre} está {vista.motivo === "prueba_vencida" ? "con la prueba vencida" : vista.motivo === "demo_vencida" ? "con la demo vencida" : vista.motivo === "baja" ? "de baja" : "suspendida"} y sus usuarios no pueden entrar.
      </div>
    );
  }
  if (vista.tipo === "demo" && puedeContratar(org.actual?.rol)) {
    return (
      <div className="flex flex-wrap items-center justify-center gap-x-3 gap-y-1 bg-primary/10 px-3 py-1.5 text-center text-xs font-medium text-primary">
        <span className="flex items-center gap-1.5"><Sparkles className="h-3.5 w-3.5 shrink-0" />{textoDiasDemo(vista.dias)}</span>
        <Link to="/crear-empresa" className="rounded-full bg-primary px-2.5 py-0.5 font-semibold text-primary-foreground hover:bg-primary/90">Crear mi empresa gratis</Link>
      </div>
    );
  }
  if (vista.tipo !== "prueba" || !puedeContratar(org.actual?.rol)) return null;
  return (
    <div className={cn(
      "flex flex-wrap items-center justify-center gap-x-3 gap-y-1 px-3 py-1.5 text-center text-xs font-medium",
      vista.urgente ? "bg-amber-100 text-amber-900 dark:bg-amber-950 dark:text-amber-200" : "bg-primary/10 text-primary"
    )}>
      <span className="flex items-center gap-1.5"><Sparkles className="h-3.5 w-3.5" />{textoDiasPrueba(vista.dias)}</span>
      {vista.urgente && (
        <Link to="/ayuda?desde=contratar" className="rounded-full bg-amber-600 px-2.5 py-0.5 font-semibold text-white hover:bg-amber-700">Quiero contratar</Link>
      )}
    </div>
  );
}
