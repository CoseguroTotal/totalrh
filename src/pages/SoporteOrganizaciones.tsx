import { useMemo, useState } from "react";
import { Link } from "react-router-dom";
import { toast } from "sonner";
import { Building2, CalendarPlus, CheckCircle2, Inbox, Loader2, PauseCircle, PlayCircle, Search, Trash2, UserPlus } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Checkbox } from "@/components/ui/checkbox";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { useSesionSoporte } from "@/hooks/useSoporte";
import {
  useAltasRecientes, useBorrarOrganizacion, useCambiarOrganizacion, useOrganizacionesSoporte,
} from "@/hooks/useSoporteOrganizaciones";
import {
  accionesDisponibles, diasHasta, estadoAlta, estadoVisible, esGrupoDemo, filtrarOrganizaciones, formatoCuit, haceCuanto,
  mensajeError, ORIGEN, resumen, type Accion, type AltaReciente, type Filtro, type OrganizacionSoporte, type Tono,
} from "@/lib/soporteOrganizaciones";
import { cn } from "@/lib/utils";

const TONO: Record<Tono, string> = {
  verde: "bg-emerald-100 text-emerald-800 dark:bg-emerald-900/40 dark:text-emerald-200",
  azul: "bg-sky-100 text-sky-800 dark:bg-sky-900/40 dark:text-sky-200",
  ambar: "bg-amber-100 text-amber-900 dark:bg-amber-900/40 dark:text-amber-200",
  rojo: "bg-red-100 text-red-800 dark:bg-red-900/40 dark:text-red-200",
  gris: "bg-muted text-muted-foreground",
};

const FILTROS: { id: Filtro; texto: string }[] = [
  { id: "todas", texto: "Todas" },
  { id: "prueba", texto: "En prueba" },
  { id: "vencidas", texto: "Vencidas" },
  { id: "activas", texto: "Contratadas" },
  { id: "suspendidas", texto: "Suspendidas" },
  { id: "demos", texto: "Demos" },
];

const BOTON: Record<Accion, { texto: string; icono: typeof CalendarPlus }> = {
  extender: { texto: "Extender", icono: CalendarPlus },
  activar: { texto: "Activar", icono: CheckCircle2 },
  suspender: { texto: "Suspender", icono: PauseCircle },
  reactivar: { texto: "Reactivar", icono: PlayCircle },
  borrar: { texto: "Borrar", icono: Trash2 },
};

const fecha = (iso: string) => new Date(iso).toLocaleDateString("es-AR", { day: "2-digit", month: "2-digit", year: "numeric" });
const plural = (n: number, uno: string, varios: string) => `${n} ${n === 1 ? uno : varios}`;

function Etiqueta({ tono, children }: { tono: Tono; children: React.ReactNode }) {
  return <span className={cn("inline-flex items-center whitespace-nowrap rounded-full px-2 py-0.5 text-xs font-medium", TONO[tono])}>{children}</span>;
}

/** Navegación entre las dos secciones de soporte. */
function PestanasSoporte({ actual }: { actual: "consultas" | "organizaciones" }) {
  const clase = (activa: boolean) => cn("rounded-full px-3 py-1.5 text-sm font-medium transition-colors",
    activa ? "bg-primary text-primary-foreground" : "text-muted-foreground hover:bg-muted hover:text-foreground");
  return (
    <nav className="flex gap-1" aria-label="Secciones de soporte">
      <Link to="/soporte" className={clase(actual === "consultas")} aria-current={actual === "consultas" ? "page" : undefined}>Consultas</Link>
      <Link to="/soporte/organizaciones" className={clase(actual === "organizaciones")} aria-current={actual === "organizaciones" ? "page" : undefined}>Organizaciones</Link>
    </nav>
  );
}

export default function SoporteOrganizaciones() {
  const { userId, esSoporte } = useSesionSoporte();
  const { data: lista = [], isLoading, error } = useOrganizacionesSoporte(esSoporte);
  const { data: altas = [] } = useAltasRecientes(esSoporte);
  const [filtro, setFiltro] = useState<Filtro>("todas");
  const [texto, setTexto] = useState("");
  const [dialogo, setDialogo] = useState<{ org: OrganizacionSoporte; accion: Accion } | null>(null);

  const cuentas = useMemo(() => resumen(lista), [lista]);
  const visibles = useMemo(() => filtrarOrganizaciones(lista, filtro, texto), [lista, filtro, texto]);

  if (!userId) return <div className="flex justify-center py-20"><Loader2 className="h-6 w-6 animate-spin text-muted-foreground" /></div>;
  if (!esSoporte) return <div className="rounded-xl border bg-card p-8 text-center text-sm text-muted-foreground">Esta sección es sólo para el soporte de TotalRH.</div>;

  return (
    <div className="mx-auto max-w-5xl space-y-5">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-2xl font-semibold">Organizaciones</h1>
          <p className="mt-1 text-sm text-muted-foreground">Las empresas que usan TotalRH: pruebas, demos y clientes.</p>
        </div>
        <PestanasSoporte actual="organizaciones" />
      </div>

      <AltasSemana altas={altas} />

      <div className="space-y-3">
        <div className="flex flex-wrap gap-1.5" role="group" aria-label="Filtrar organizaciones">
          {FILTROS.map((f) => (
            <button key={f.id} type="button" onClick={() => setFiltro(f.id)} aria-pressed={filtro === f.id}
              className={cn("rounded-full border px-3 py-1 text-sm transition-colors",
                filtro === f.id ? "border-primary bg-primary/10 font-medium text-primary" : "bg-card hover:bg-muted")}>
              {f.texto} <span className="text-muted-foreground">{cuentas[f.id]}</span>
            </button>
          ))}
        </div>
        <div className="relative">
          <Search className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
          <Input value={texto} onChange={(e) => setTexto(e.target.value)} placeholder="Buscar por nombre, contacto o CUIT" className="pl-9" aria-label="Buscar organización" />
        </div>
      </div>

      {isLoading ? (
        <Loader2 className="mx-auto mt-8 h-6 w-6 animate-spin text-muted-foreground" />
      ) : error ? (
        <p className="rounded-xl border border-destructive/40 bg-destructive/5 p-6 text-center text-sm">{mensajeError(error as { message?: string; code?: string })}</p>
      ) : visibles.length === 0 ? (
        <p className="flex flex-col items-center gap-2 rounded-xl border bg-card p-8 text-center text-sm text-muted-foreground">
          <Building2 className="h-6 w-6" />{texto || filtro !== "todas" ? "No hay organizaciones con ese filtro." : "Todavía no hay organizaciones."}
        </p>
      ) : (
        <ul className="space-y-2">
          {visibles.map((o) => <FilaOrganizacion key={o.id} org={o} onAccion={(accion) => setDialogo({ org: o, accion })} />)}
        </ul>
      )}

      {dialogo && <DialogoAccion org={dialogo.org} accion={dialogo.accion} onClose={() => setDialogo(null)} />}
    </div>
  );
}

function FilaOrganizacion({ org, onAccion }: { org: OrganizacionSoporte; onAccion: (a: Accion) => void }) {
  const estado = estadoVisible(org);
  const acciones = accionesDisponibles(org);
  const contacto = [org.contacto_nombre, org.contacto_email].filter(Boolean).join(" · ");
  return (
    <li className="rounded-xl border bg-card p-4 shadow-sm">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
        <div className="min-w-0 space-y-1">
          <div className="flex flex-wrap items-center gap-2">
            <h2 className="truncate font-semibold">{org.nombre}</h2>
            <Etiqueta tono={estado.tono}>{estado.texto}</Etiqueta>
          </div>
          <p className="text-xs text-muted-foreground">
            {esGrupoDemo(org) ? "Instalación de la demo: no se cambia desde acá" : ORIGEN[org.origen] ?? org.origen}
            {org.cuit && <> · CUIT {formatoCuit(org.cuit)}</>}
            {" · "}Alta {fecha(org.creada)}
          </p>
          {contacto && <p className="truncate text-sm">{contacto}</p>}
          <p className="text-sm text-muted-foreground">
            {plural(org.empleados, "empleado", "empleados")} · {plural(org.usuarios, "usuario", "usuarios")} · Último ingreso: {haceCuanto(org.ultimo_ingreso).toLowerCase()}
          </p>
          {org.suspendida_motivo && <p className="text-sm text-red-700 dark:text-red-300">Motivo: {org.suspendida_motivo}</p>}
        </div>
        {acciones.length > 0 && (
          <div className="flex shrink-0 flex-wrap gap-1.5 sm:max-w-[16rem] sm:justify-end">
            {acciones.map((a) => {
              const { texto, icono: Icono } = BOTON[a];
              return (
                <Button key={a} size="sm" variant={a === "borrar" ? "ghost" : "outline"} onClick={() => onAccion(a)}
                  className={cn("h-8", a === "borrar" && "text-destructive hover:bg-destructive/10 hover:text-destructive")}>
                  <Icono className="mr-1 h-3.5 w-3.5" />{texto}
                </Button>
              );
            })}
          </div>
        )}
      </div>
    </li>
  );
}

function AltasSemana({ altas }: { altas: AltaReciente[] }) {
  const [todas, setTodas] = useState(false);
  const mostradas = todas ? altas : altas.slice(0, 5);
  return (
    <section className="rounded-xl border bg-card p-4 shadow-sm">
      <div className="mb-2 flex items-center gap-2">
        <UserPlus className="h-4 w-4 text-primary" />
        <h2 className="font-semibold">Altas de la última semana</h2>
        <span className="text-sm text-muted-foreground">{altas.length}</span>
      </div>
      {altas.length === 0 ? (
        <p className="flex items-center gap-2 text-sm text-muted-foreground"><Inbox className="h-4 w-4" />Nadie pidió crear una empresa en los últimos 7 días.</p>
      ) : (
        <ul className="divide-y">
          {mostradas.map((a) => {
            const e = estadoAlta(a);
            return (
              <li key={a.id} className="flex flex-col gap-1 py-2 sm:flex-row sm:items-center sm:justify-between">
                <div className="min-w-0">
                  <p className="truncate text-sm font-medium">{a.empresa} <span className="font-normal text-muted-foreground">· CUIT {formatoCuit(a.cuit)}</span></p>
                  <p className="truncate text-xs text-muted-foreground">{a.nombre} · {a.email}{a.telefono ? ` · ${a.telefono}` : ""}</p>
                </div>
                <div className="flex shrink-0 items-center gap-2">
                  <span className="text-xs text-muted-foreground">{haceCuanto(a.pedida)}</span>
                  <Etiqueta tono={e.tono}>{e.texto}</Etiqueta>
                </div>
              </li>
            );
          })}
        </ul>
      )}
      {altas.length > 5 && (
        <Button variant="link" size="sm" className="mt-1 h-auto p-0" onClick={() => setTodas(!todas)}>{todas ? "Ver menos" : `Ver las ${altas.length}`}</Button>
      )}
    </section>
  );
}

function DialogoAccion({ org, accion, onClose }: { org: OrganizacionSoporte; accion: Accion; onClose: () => void }) {
  const cambiar = useCambiarOrganizacion();
  const borrar = useBorrarOrganizacion();
  const [dias, setDias] = useState(15);
  const [motivo, setMotivo] = useState("");
  const [nombre, setNombre] = useState("");
  const [entiendo, setEntiendo] = useState(false);
  const ocupado = cambiar.isPending || borrar.isPending;

  const desde = org.prueba_hasta && diasHasta(org.prueba_hasta) > 0 ? new Date(org.prueba_hasta).getTime() : Date.now();
  const nuevoVence = fecha(new Date(desde + dias * 86_400_000).toISOString());
  const diasOk = Number.isInteger(dias) && dias >= 1 && dias <= 365;
  const motivoOk = motivo.trim().length >= 3 && motivo.trim().length <= 300;
  const nombreOk = nombre.trim().replace(/\s+/g, " ").toLowerCase() === org.nombre.trim().replace(/\s+/g, " ").toLowerCase();
  const vuelveAPrueba = org.origen === "demo" || (!!org.prueba_hasta && diasHasta(org.prueba_hasta) > 0);

  const textos: Record<Accion, { titulo: string; detalle: string; boton: string }> = {
    extender: { titulo: `Extender la prueba de ${org.nombre}`, detalle: org.prueba_hasta && diasHasta(org.prueba_hasta) > 0 ? "Los días se suman al vencimiento actual." : "Ya venció: los días se cuentan desde hoy y vuelve a entrar.", boton: "Extender" },
    activar: { titulo: `Activar ${org.nombre} como cliente`, detalle: "Queda contratada, sin vencimiento. El cobro todavía no es automático: activala cuando esté acordado el pago.", boton: "Activar" },
    suspender: { titulo: `Suspender ${org.nombre}`, detalle: "Nadie de esta organización va a poder usar TotalRH hasta que la reactives. Los datos quedan guardados. El motivo lo ves sólo vos.", boton: "Suspender" },
    reactivar: { titulo: `Reactivar ${org.nombre}`, detalle: vuelveAPrueba ? "Vuelve a la prueba, con el vencimiento que tenía." : "Queda contratada, sin vencimiento.", boton: "Reactivar" },
    borrar: { titulo: `Borrar ${org.nombre}`, detalle: `Se borran para siempre sus legajos, fichadas, recibos, archivos y las cuentas que sólo están en esta organización (hoy ${plural(org.usuarios, "usuario", "usuarios")}). No se puede deshacer.`, boton: "Borrar para siempre" },
  };
  const t = textos[accion];
  const listo = accion === "extender" ? diasOk : accion === "suspender" ? motivoOk : accion === "borrar" ? nombreOk && entiendo : true;

  const confirmar = async () => {
    try {
      if (accion === "borrar") {
        await borrar.mutateAsync({ org: org.id, confirmacion: nombre });
        toast.success(`${org.nombre} se borró`);
      } else if (accion === "extender") {
        await cambiar.mutateAsync({ org: org.id, accion, dias });
        toast.success(`Prueba extendida hasta el ${nuevoVence}`);
      } else if (accion === "suspender") {
        await cambiar.mutateAsync({ org: org.id, accion, motivo: motivo.trim() });
        toast.success(`${org.nombre} quedó suspendida`);
      } else {
        const r = await cambiar.mutateAsync({ org: org.id, accion });
        toast.success(r === "activa" ? `${org.nombre} quedó contratada` : `${org.nombre} volvió a la prueba`);
      }
      onClose();
    } catch (e) {
      toast.error(mensajeError(e as { message?: string; code?: string }));
    }
  };

  return (
    <Dialog open onOpenChange={(abierto) => !abierto && !ocupado && onClose()}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>{t.titulo}</DialogTitle>
          <DialogDescription>{t.detalle}</DialogDescription>
        </DialogHeader>

        {accion === "extender" && (
          <div className="space-y-2">
            <Label htmlFor="dias-extra">Días</Label>
            <div className="flex flex-wrap items-center gap-2">
              <Input id="dias-extra" type="number" inputMode="numeric" min={1} max={365} value={Number.isNaN(dias) ? "" : dias}
                onChange={(e) => setDias(parseInt(e.target.value, 10))} className="w-24" />
              {[7, 15, 30].map((n) => (
                <Button key={n} type="button" size="sm" variant={dias === n ? "secondary" : "outline"} onClick={() => setDias(n)}>{n}</Button>
              ))}
            </div>
            <p className="text-sm text-muted-foreground">{diasOk ? `Nuevo vencimiento: ${nuevoVence}` : "Entre 1 y 365 días."}</p>
          </div>
        )}

        {accion === "suspender" && (
          <div className="space-y-2">
            <Label htmlFor="motivo">Motivo</Label>
            <Textarea id="motivo" value={motivo} maxLength={300} onChange={(e) => setMotivo(e.target.value)} placeholder="Ej.: falta de pago de noviembre" rows={3} />
          </div>
        )}

        {accion === "borrar" && (
          <div className="space-y-3">
            <div className="space-y-2">
              <Label htmlFor="confirmar-nombre">Para confirmar, escribí <span className="font-semibold">{org.nombre}</span></Label>
              <Input id="confirmar-nombre" value={nombre} onChange={(e) => setNombre(e.target.value)} autoComplete="off" />
            </div>
            <label className="flex items-start gap-2 text-sm">
              <Checkbox checked={entiendo} onCheckedChange={(v) => setEntiendo(v === true)} className="mt-0.5" />
              Entiendo que se borra todo y no se puede deshacer.
            </label>
          </div>
        )}

        <DialogFooter className="gap-2 sm:gap-0">
          <Button variant="outline" onClick={onClose} disabled={ocupado}>Cancelar</Button>
          <Button onClick={confirmar} disabled={!listo || ocupado} variant={accion === "borrar" || accion === "suspender" ? "destructive" : "default"}>
            {ocupado && <Loader2 className="mr-1.5 h-4 w-4 animate-spin" />}{t.boton}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
