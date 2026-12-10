import { useState, useMemo } from "react";
import { useEmpleados, useEmpresas } from "@/hooks/useEmpleados";
import { useUserRole } from "@/hooks/useUserRole";
import { puedeCargarVacaciones, sePuedeModificar } from "@/lib/vacacionesCarga";
import CargarVacacionesDialog from "@/components/vacaciones/CargarVacacionesDialog";
import EstadoVacacion from "@/components/vacaciones/EstadoVacacion";
import { emailCambioEstado, enTramite, etiquetaEstadoVac } from "@/lib/vacacionesEstados";
import {
  useVacacionesConfig, useSaveVacacionesConfig, useDeleteVacacionesConfig,
  useSolicitudesVacaciones, useUpdateSolicitudVacaciones,
} from "@/hooks/useVacaciones";
import { useCanEdit } from "@/hooks/useCanEdit";
import { useConfigGrupo } from "@/hooks/useConfigGrupo";
import { sendNotificationEmailIfEnabled } from "@/lib/sendNotificationEmail";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Loader2, Plus, Trash2, Check, X, Pencil } from "lucide-react";
import { toast } from "sonner";
import { supabase } from "@/integrations/supabase/client";
import jsPDF from "jspdf";
import autoTable from "jspdf-autotable";
import * as XLSX from "xlsx";
import CalendarioVacaciones from "@/components/vacaciones/CalendarioVacaciones";
import { fechaLocal, formatoFecha, type SolicitudCal } from "@/lib/vacacionesCalendario";

export default function Vacaciones() {
  const { data: empresas = [] } = useEmpresas();
  const [empresaId, setEmpresaId] = useState("");

  return (
    <div className="space-y-6">
      <div className="animate-fade-in">
        <h1 className="text-2xl font-semibold">Gestión de Vacaciones</h1>
        <p className="text-sm text-muted-foreground mt-1">Configuración por empresa, calendario y aprobación de solicitudes</p>
      </div>

      <div className="max-w-xs">
        <Label className="text-xs">Empresa</Label>
        <Select value={empresaId} onValueChange={setEmpresaId}>
          <SelectTrigger><SelectValue placeholder="Seleccionar empresa..." /></SelectTrigger>
          <SelectContent>
            {empresas.map((e: any) => <SelectItem key={e.id} value={e.id}>{e.nombre}</SelectItem>)}
          </SelectContent>
        </Select>
      </div>

      {empresaId && (
        <Tabs defaultValue="solicitudes" className="animate-slide-up">
          <TabsList className="w-full sm:w-auto">
            <TabsTrigger value="solicitudes">Solicitudes</TabsTrigger>
            <TabsTrigger value="calendario">Calendario</TabsTrigger>
            <TabsTrigger value="configuracion">Configuración</TabsTrigger>
          </TabsList>

          <TabsContent value="solicitudes">
            <SolicitudesTab empresaId={empresaId} />
          </TabsContent>

          <TabsContent value="calendario">
            <CalendarioTab empresaId={empresaId} empresas={empresas} />
          </TabsContent>

          <TabsContent value="configuracion">
            <ConfiguracionTab empresaId={empresaId} />
          </TabsContent>
        </Tabs>
      )}
    </div>
  );
}

/* ── Solicitudes ── */
function SolicitudesTab({ empresaId }: { empresaId: string }) {
  const { data: solicitudes = [], isLoading } = useSolicitudesVacaciones(empresaId);
  const updateSolicitud = useUpdateSolicitudVacaciones();
  const { data: configGrupo } = useConfigGrupo();
  const { data: rol } = useUserRole();
  const puedeCargar = puedeCargarVacaciones(rol);
  const { data: empleados = [] } = useEmpleados({ enabled: puedeCargar });
  const [cargarOpen, setCargarOpen] = useState(false);
  const [editando, setEditando] = useState<any | null>(null);
  const empleadosEmpresa = useMemo(
    () => empleados.filter((e: any) => e.empresa_id === empresaId && e.estado !== "Baja"),
    [empleados, empresaId]
  );

  const filtered = solicitudes.filter((s: any) => s.empleado?.empresa_id === empresaId);

  const handleEstado = async (sol: any, estado: string) => {
    const { data: { user } } = await supabase.auth.getUser();
    updateSolicitud.mutate({ id: sol.id, estado, aprobado_por: user?.id }, {
      onSuccess: async () => {
        toast.success(`Vacaciones de ${sol.empleado?.apellido}: ${etiquetaEstadoVac(estado)}`);
        const email = emailCambioEstado(sol.empleado?.nombre ?? "", sol.fecha_desde, sol.fecha_hasta, estado);
        if (sol.empleado?.email && email) await sendNotificationEmailIfEnabled(configGrupo, { to: sol.empleado.email, ...email });
      },
      onError: () => toast.error("No se pudo cambiar el estado."),
    });
  };

  if (isLoading) return <div className="flex justify-center py-8"><Loader2 className="h-5 w-5 animate-spin text-muted-foreground" /></div>;

  return (
    <div className="rounded-xl border bg-card p-5 shadow-sm">
      <div className="flex items-center justify-between gap-2 mb-4">
        <h3 className="text-sm font-medium">Solicitudes de Vacaciones</h3>
        {puedeCargar && (
          <Button size="sm" onClick={() => setCargarOpen(true)}><Plus className="h-3.5 w-3.5 mr-1" />Cargar vacaciones</Button>
        )}
      </div>
      {puedeCargar && <CargarVacacionesDialog open={cargarOpen} onOpenChange={setCargarOpen} empleados={empleadosEmpresa} />}
      {puedeCargar && (
        <CargarVacacionesDialog open={!!editando} onOpenChange={(v) => { if (!v) setEditando(null); }}
          empleado={editando?.empleado} editar={editando} />
      )}
      {filtered.length === 0 ? (
        <p className="text-sm text-muted-foreground">Sin solicitudes para esta empresa.</p>
      ) : (
        <div className="space-y-2">
          {filtered.map((sol: any) => (
            <div key={sol.id} className="flex items-center gap-3 rounded-lg border px-4 py-3 hover:bg-muted/30 transition-colors">
              <div className="flex-1 min-w-0">
                <p className="text-sm font-medium">{sol.empleado?.apellido}, {sol.empleado?.nombre} ({sol.empleado?.legajo})</p>
                <p className="text-xs text-muted-foreground">
                  {formatoFecha(sol.fecha_desde)} al {formatoFecha(sol.fecha_hasta)}
                  {" · "}{sol.dias_solicitados} días · Período {sol.periodo_anual}
                </p>
                {sol.observaciones && <p className="text-xs text-muted-foreground mt-0.5">{sol.observaciones}</p>}
              </div>
              <EstadoVacacion estado={sol.estado} puedeCambiar={puedeCargar} disabled={updateSolicitud.isPending}
                onCambiar={(e) => handleEstado(sol, e)} />
              {puedeCargar && sePuedeModificar(sol.estado) && (
                <Button variant="ghost" size="icon" className="h-7 w-7" onClick={() => setEditando(sol)} title="Modificar fechas" aria-label="Modificar fechas">
                  <Pencil className="h-3.5 w-3.5" />
                </Button>
              )}
              {enTramite(sol.estado) && puedeCargar && (
                <div className="flex gap-1">
                  <Button variant="ghost" size="icon" className="h-7 w-7 text-success" onClick={() => handleEstado(sol, "aprobada")} title="Aprobar">
                    <Check className="h-3.5 w-3.5" />
                  </Button>
                  <Button variant="ghost" size="icon" className="h-7 w-7 text-destructive" onClick={() => handleEstado(sol, "rechazada")} title="Rechazar">
                    <X className="h-3.5 w-3.5" />
                  </Button>
                </div>
              )}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

/* ── Calendario ── */
function CalendarioTab({ empresaId, empresas }: { empresaId: string; empresas: any[] }) {
  const { data: solicitudes = [] } = useSolicitudesVacaciones(empresaId);
  const delaEmpresa = useMemo(
    () => solicitudes.filter((s: any) => s.empleado?.empresa_id === empresaId) as SolicitudCal[],
    [solicitudes, empresaId]
  );
  const empresa = empresas.find((e: any) => e.id === empresaId);

  // Exporta las solicitudes que tocan el mes elegido
  const delMes = (mes: string) => {
    const [y, m] = mes.split("-").map(Number);
    const inicio = new Date(y, m - 1, 1), fin = new Date(y, m, 0);
    return delaEmpresa.filter((s) => fechaLocal(s.fecha_hasta) >= inicio && fechaLocal(s.fecha_desde) <= fin);
  };

  const exportPDF = (mes: string) => {
    const [y, m] = mes.split("-").map(Number);
    const monthName = new Date(y, m - 1).toLocaleDateString("es-AR", { month: "long", year: "numeric" });
    const doc = new jsPDF();
    doc.setFontSize(14);
    doc.setFont("helvetica", "bold");
    doc.text(`Vacaciones — ${empresa?.nombre || ""}`, 14, 18);
    doc.setFontSize(10);
    doc.setFont("helvetica", "normal");
    doc.text(`Período: ${monthName}`, 14, 26);

    autoTable(doc, {
      startY: 32,
      head: [["Empleado", "Legajo", "Sucursal", "Desde", "Hasta", "Días", "Estado"]],
      body: delMes(mes).map((s: any) => [
        `${s.empleado?.apellido}, ${s.empleado?.nombre}`,
        s.empleado?.legajo || "",
        s.empleado?.sucursal?.nombre || "",
        formatoFecha(s.fecha_desde),
        formatoFecha(s.fecha_hasta),
        String(s.dias_solicitados),
        s.estado,
      ]),
      styles: { fontSize: 8 },
      headStyles: { fillColor: [38, 166, 154] },
    });

    doc.save(`vacaciones_${empresa?.nombre || "empresa"}_${mes}.pdf`);
    toast.success("PDF exportado");
  };

  const exportExcel = (mes: string) => {
    const rows = delMes(mes).map((s: any) => ({
      Empleado: `${s.empleado?.apellido}, ${s.empleado?.nombre}`,
      Legajo: s.empleado?.legajo || "",
      Sucursal: s.empleado?.sucursal?.nombre || "",
      Desde: formatoFecha(s.fecha_desde),
      Hasta: formatoFecha(s.fecha_hasta),
      Días: s.dias_solicitados,
      Estado: s.estado,
      Período: s.periodo_anual,
    }));
    const ws = XLSX.utils.json_to_sheet(rows);
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, "Vacaciones");
    XLSX.writeFile(wb, `vacaciones_${empresa?.nombre || "empresa"}_${mes}.xlsx`);
    toast.success("Excel exportado");
  };

  return <CalendarioVacaciones solicitudes={delaEmpresa} onExportarPDF={exportPDF} onExportarExcel={exportExcel} />;
}

function ConfiguracionTab({ empresaId }: { empresaId: string }) {
  const { data: configs = [], isLoading } = useVacacionesConfig(empresaId);
  const saveConfig = useSaveVacacionesConfig();
  const deleteConfig = useDeleteVacacionesConfig();
  const { canEdit } = useCanEdit("vacaciones");
  const [form, setForm] = useState({ min: "0", max: "5", dias: "14" });

  const handleAdd = () => {
    saveConfig.mutate({
      empresa_id: empresaId,
      anios_antiguedad_min: parseInt(form.min),
      anios_antiguedad_max: parseInt(form.max),
      dias_correspondientes: parseInt(form.dias),
    }, {
      onSuccess: () => {
        toast.success("Rango agregado");
        setForm({ min: "0", max: "5", dias: "14" });
      },
    });
  };

  if (isLoading) return <div className="flex justify-center py-8"><Loader2 className="h-5 w-5 animate-spin text-muted-foreground" /></div>;

  return (
    <div className="rounded-xl border bg-card p-5 shadow-sm space-y-4">
      <h3 className="text-sm font-medium">Días de vacaciones por antigüedad (LCT)</h3>
      <div className="overflow-x-auto">
        <table className="w-full text-sm">
          <thead>
            <tr className="border-b bg-muted/50">
              <th className="px-3 py-2 text-left font-medium text-muted-foreground text-xs">Desde (años)</th>
              <th className="px-3 py-2 text-left font-medium text-muted-foreground text-xs">Hasta (años)</th>
              <th className="px-3 py-2 text-left font-medium text-muted-foreground text-xs">Días</th>
              {canEdit && <th className="px-3 py-2 w-10"></th>}
            </tr>
          </thead>
          <tbody>
            {configs.map((c: any) => (
              <tr key={c.id} className="border-b last:border-0">
                <td className="px-3 py-2">{c.anios_antiguedad_min}</td>
                <td className="px-3 py-2">{c.anios_antiguedad_max >= 999 ? "+" : c.anios_antiguedad_max}</td>
                <td className="px-3 py-2 font-medium">{c.dias_correspondientes}</td>
                {canEdit && (
                  <td className="px-3 py-2">
                    <Button variant="ghost" size="icon" className="h-7 w-7 text-destructive" onClick={() => deleteConfig.mutate(c.id)}>
                      <Trash2 className="h-3 w-3" />
                    </Button>
                  </td>
                )}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {canEdit && (
        <div className="flex gap-2 items-end">
          <div><Label className="text-xs">Desde</Label><Input type="number" className="w-20 h-8" value={form.min} onChange={(e) => setForm({ ...form, min: e.target.value })} /></div>
          <div><Label className="text-xs">Hasta</Label><Input type="number" className="w-20 h-8" value={form.max} onChange={(e) => setForm({ ...form, max: e.target.value })} /></div>
          <div><Label className="text-xs">Días</Label><Input type="number" className="w-20 h-8" value={form.dias} onChange={(e) => setForm({ ...form, dias: e.target.value })} /></div>
          <Button size="sm" onClick={handleAdd}><Plus className="h-3.5 w-3.5 mr-1" />Agregar</Button>
        </div>
      )}
    </div>
  );
}
