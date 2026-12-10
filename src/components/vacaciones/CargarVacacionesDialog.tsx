import { useEffect, useMemo, useState } from "react";
import { toast } from "sonner";
import { Loader2 } from "lucide-react";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Checkbox } from "@/components/ui/checkbox";
import { useCargarVacaciones, useModificarVacaciones, useSolicitudesVacacionesEmpleado, useVacacionesConfig, calcDiasCorrespondientes } from "@/hooks/useVacaciones";
import { useConfigGrupo } from "@/hooks/useConfigGrupo";
import { escaparHtml, sendNotificationEmailIfEnabled } from "@/lib/sendNotificationEmail";
import { formatoFecha } from "@/lib/vacacionesCalendario";
import { etiquetaEstadoVac } from "@/lib/vacacionesEstados";
import { diasCorridos, diasUsados, periodoSugerido, validarCarga } from "@/lib/vacacionesCarga";

export interface EmpleadoVac {
  id: string;
  nombre: string;
  apellido: string;
  legajo?: string | null;
  fecha_ingreso?: string | null;
  empresa_id?: string | null;
  email?: string | null;
}

/** Vacaciones a modificar (sólo se cambian fechas, período y observaciones; el estado queda igual). */
export interface VacacionAEditar {
  id: string;
  fecha_desde: string;
  fecha_hasta: string;
  periodo_anual: string;
  estado: string;
  observaciones?: string | null;
}

interface Props {
  open: boolean;
  onOpenChange: (v: boolean) => void;
  /** Empleado fijo (desde el legajo). */
  empleado?: EmpleadoVac | null;
  /** Lista para elegir (desde Vacaciones). */
  empleados?: EmpleadoVac[];
  /** Si viene, el diálogo modifica estas vacaciones en vez de cargar unas nuevas. */
  editar?: VacacionAEditar | null;
}

const vacio = { desde: "", hasta: "", periodo: "", observaciones: "" };

/** RRHH carga vacaciones a un empleado (quedan aprobadas y cuentan en su saldo) o modifica sus fechas. */
export default function CargarVacacionesDialog({ open, onOpenChange, empleado, empleados = [], editar }: Props) {
  const [empleadoId, setEmpleadoId] = useState(empleado?.id ?? "");
  const [buscar, setBuscar] = useState("");
  const [form, setForm] = useState(vacio);
  const [avisar, setAvisar] = useState(true);
  const cargar = useCargarVacaciones();
  const modificar = useModificarVacaciones();
  const guardando = cargar.isPending || modificar.isPending;
  const { data: configGrupo } = useConfigGrupo();

  useEffect(() => {
    if (!open) return;
    setEmpleadoId(empleado?.id ?? ""); setBuscar(""); setAvisar(true);
    setForm(editar
      ? { desde: editar.fecha_desde.slice(0, 10), hasta: editar.fecha_hasta.slice(0, 10), periodo: editar.periodo_anual, observaciones: editar.observaciones ?? "" }
      : vacio);
  }, [open, empleado?.id, editar]);

  const emp = empleado ?? empleados.find((e) => e.id === empleadoId) ?? null;
  const { data: existentes = [] } = useSolicitudesVacacionesEmpleado(emp?.id);
  const { data: vacConfig = [] } = useVacacionesConfig(emp?.empresa_id ?? undefined);

  const lista = useMemo(() => {
    const q = buscar.trim().toLowerCase();
    return empleados.filter((e) => !q || `${e.apellido} ${e.nombre} ${e.legajo ?? ""}`.toLowerCase().includes(q));
  }, [empleados, buscar]);

  const periodo = form.periodo || periodoSugerido(form.desde);
  const anio = Number(periodoSugerido(form.desde));
  const dias = diasCorridos(form.desde, form.hasta);
  const corresponden = emp?.fecha_ingreso && vacConfig.length > 0 ? calcDiasCorrespondientes(emp.fecha_ingreso, vacConfig) : 14;
  const usados = diasUsados(existentes as any[], periodo, editar?.id);
  const quedan = corresponden - usados - dias;
  const error = validarCarga({ empleadoId: emp?.id ?? "", desde: form.desde, hasta: form.hasta, existentes: existentes as any[], excluirId: editar?.id });
  const sinCambios = !!editar && form.desde === editar.fecha_desde.slice(0, 10) && form.hasta === editar.fecha_hasta.slice(0, 10)
    && periodo === editar.periodo_anual && form.observaciones.trim() === (editar.observaciones ?? "").trim();
  const puedeAvisar = !!emp?.email && !!configGrupo?.notificaciones_email_activas;

  const avisarPorEmail = async (asunto: string, cuerpo: string) => {
    if (!avisar || !puedeAvisar || !emp) return;
    await sendNotificationEmailIfEnabled(configGrupo, {
      to: emp.email!,
      subject: asunto,
      html: `<h2>${asunto}</h2><p>Hola ${escaparHtml(emp.nombre)},</p><p>${cuerpo}</p><p>Saludos,<br/>RRHH</p>`,
    });
  };
  const errorAlGuardar = (e: any) => toast.error(e?.message?.includes("row-level security")
    ? "No tenés permiso para modificar vacaciones." : "No se pudieron guardar las vacaciones.");

  const guardar = () => {
    if (!emp || error) return;
    if (editar) {
      modificar.mutate({
        id: editar.id,
        fecha_desde: form.desde,
        fecha_hasta: form.hasta,
        dias_solicitados: dias,
        periodo_anual: periodo,
        observaciones: form.observaciones.trim() || null,
      }, {
        onSuccess: async () => {
          toast.success(`Vacaciones de ${emp.apellido}, ${emp.nombre} modificadas`);
          await avisarPorEmail("Tus vacaciones cambiaron",
            `RRHH modificó tus vacaciones. Antes: del ${formatoFecha(editar.fecha_desde)} al ${formatoFecha(editar.fecha_hasta)}. Ahora: del ${formatoFecha(form.desde)} al ${formatoFecha(form.hasta)} (${dias} días, período ${escaparHtml(periodo)}).`);
          onOpenChange(false);
        },
        onError: errorAlGuardar,
      });
      return;
    }
    cargar.mutate({
      empleado_id: emp.id,
      fecha_desde: form.desde,
      fecha_hasta: form.hasta,
      dias_solicitados: dias,
      dias_correspondientes: corresponden,
      periodo_anual: periodo,
      observaciones: form.observaciones.trim() || undefined,
    }, {
      onSuccess: async () => {
        toast.success(`Vacaciones cargadas a ${emp.apellido}, ${emp.nombre}`);
        await avisarPorEmail("Vacaciones cargadas",
          `RRHH registró tus vacaciones del ${formatoFecha(form.desde)} al ${formatoFecha(form.hasta)} (${dias} días, período ${escaparHtml(periodo)}).`);
        onOpenChange(false);
      },
      onError: errorAlGuardar,
    });
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-lg">
        <DialogHeader>
          <DialogTitle>{editar ? "Modificar vacaciones" : "Cargar vacaciones"}</DialogTitle>
          <DialogDescription>
            {editar
              ? `Cambiás las fechas; el estado sigue en «${etiquetaEstadoVac(editar.estado)}».`
              : "Quedan aprobadas y se descuentan del saldo del empleado."}
          </DialogDescription>
        </DialogHeader>

        <div className="space-y-3">
          {empleado ? (
            <p className="text-sm font-medium">{empleado.apellido}, {empleado.nombre}{empleado.legajo ? ` (${empleado.legajo})` : ""}</p>
          ) : (
            <div className="space-y-1.5">
              <Label className="text-xs">Empleado</Label>
              <Input placeholder="Buscar por apellido, nombre o legajo" value={buscar} onChange={(e) => setBuscar(e.target.value)} className="h-8" />
              <Select value={empleadoId} onValueChange={setEmpleadoId}>
                <SelectTrigger aria-label="Empleado"><SelectValue placeholder="Elegí el empleado" /></SelectTrigger>
                <SelectContent>
                  {lista.length === 0 && <div className="px-2 py-1.5 text-xs text-muted-foreground">Sin coincidencias</div>}
                  {lista.map((e) => (
                    <SelectItem key={e.id} value={e.id}>{e.apellido}, {e.nombre}{e.legajo ? ` (${e.legajo})` : ""}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          )}

          <div className="grid grid-cols-2 gap-3">
            <div><Label className="text-xs" htmlFor="vac-desde">Desde</Label><Input id="vac-desde" type="date" value={form.desde} onChange={(e) => setForm({ ...form, desde: e.target.value })} /></div>
            <div><Label className="text-xs" htmlFor="vac-hasta">Hasta</Label><Input id="vac-hasta" type="date" value={form.hasta} min={form.desde || undefined} onChange={(e) => setForm({ ...form, hasta: e.target.value })} /></div>
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div>
              <Label className="text-xs">Período</Label>
              <Select value={periodo} onValueChange={(v) => setForm({ ...form, periodo: v })}>
                <SelectTrigger aria-label="Período"><SelectValue /></SelectTrigger>
                <SelectContent>
                  {[anio - 1, anio, anio + 1].map((a) => <SelectItem key={a} value={String(a)}>{a}</SelectItem>)}
                </SelectContent>
              </Select>
            </div>
            <div><Label className="text-xs" htmlFor="vac-obs">Observaciones</Label><Input id="vac-obs" value={form.observaciones} onChange={(e) => setForm({ ...form, observaciones: e.target.value })} placeholder="Opcional" /></div>
          </div>

          {emp && (
            <div className="rounded-lg border bg-muted/30 p-3 text-xs space-y-0.5">
              <p>Período {periodo}: le corresponden <strong>{corresponden}</strong> días, usó <strong>{usados}</strong>.</p>
              {dias > 0 && (
                <p>{editar ? "Con el cambio" : "Esta carga"}: <strong>{dias}</strong> días corridos. Le quedarían <strong className={quedan < 0 ? "text-destructive" : ""}>{quedan}</strong>.</p>
              )}
              {dias > 0 && quedan < 0 && <p className="text-destructive">Supera los días que le corresponden. Se puede cargar igual si es un acuerdo con el empleado.</p>}
            </div>
          )}

          {form.desde && form.hasta && error && <p className="text-xs text-destructive" role="alert">{error}</p>}

          {puedeAvisar && (
            <label className="flex items-center gap-2 text-sm">
              <Checkbox checked={avisar} onCheckedChange={(v) => setAvisar(v === true)} />
              Avisarle por email
            </label>
          )}
        </div>

        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)}>Cancelar</Button>
          <Button onClick={guardar} disabled={!!error || guardando || sinCambios}>
            {guardando && <Loader2 className="h-3.5 w-3.5 mr-1 animate-spin" />}
            {editar ? "Guardar cambios" : "Cargar vacaciones"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
