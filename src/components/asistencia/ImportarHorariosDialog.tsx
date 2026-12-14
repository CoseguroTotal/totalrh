import { useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import ImportarExcelDialog from "@/components/ImportarExcelDialog";
import { supabase } from "@/integrations/supabase/client";
import { descargarLibro, leerPlanilla, traerTodo } from "@/lib/excel";
import { analizarHorarios, plantillaHorarios, type AsignacionHorario, type EmpleadoHorario, type FilaHorario } from "@/lib/horariosExcel";

const POR_TANDA = 50;

async function datosActuales() {
  const [empleados, asignaciones] = await Promise.all([
    traerTodo<EmpleadoHorario>((a, b) => supabase.from("empleados").select("id, legajo, apellido, nombre, estado").order("apellido").order("id").range(a, b)),
    traerTodo<AsignacionHorario>((a, b) => supabase.from("asignaciones_turno").select("empleado_id, dia_semana, hora_entrada, hora_salida").order("id").range(a, b)),
  ]);
  return { empleados, asignaciones };
}

/**
 * Por tandas: primero se guarda el horario nuevo y recién después se borra el anterior,
 * así un corte en el medio nunca deja a nadie sin horario.
 */
async function guardar(filas: FilaHorario[]) {
  for (let i = 0; i < filas.length; i += POR_TANDA) {
    const tanda = filas.slice(i, i + POR_TANDA);
    const aviso = `Se cortó la importación${i ? ` después de los primeros ${i} empleados` : ""}. Volvé a subir el archivo para completarla.`;
    const { data: viejas, error } = await supabase.from("asignaciones_turno").select("id").in("empleado_id", tanda.map((f) => f.empleadoId!));
    if (error) throw new Error(aviso);
    const nuevas = tanda.flatMap((f) => f.horario.map((h) => ({
      empleado_id: f.empleadoId!, dia_semana: h.dia, hora_entrada: h.entrada, hora_salida: h.salida,
    })));
    if (nuevas.length) {
      const { error: errNuevas } = await supabase.from("asignaciones_turno").insert(nuevas);
      if (errNuevas) throw new Error(aviso);
    }
    const ids = (viejas ?? []).map((v) => v.id);
    for (let j = 0; j < ids.length; j += 100) {
      const { error: errBorrar } = await supabase.from("asignaciones_turno").delete().in("id", ids.slice(j, j + 100));
      if (errBorrar) throw new Error(aviso);
    }
  }
}

export default function ImportarHorariosDialog({ open, onOpenChange }: { open: boolean; onOpenChange: (o: boolean) => void }) {
  const qc = useQueryClient();
  return (
    <ImportarExcelDialog
      open={open}
      onOpenChange={onOpenChange}
      titulo="Importar horarios"
      descripcion="La plantilla ya trae a tu personal con el horario que tiene hoy."
      descargas={[{
        texto: "Plantilla de horarios",
        descargar: async () => {
          const { empleados, asignaciones } = await datosActuales();
          if (!empleados.length) throw new Error("Todavía no hay empleados cargados. Cargalos primero en Legajos.");
          await descargarLibro("horarios.xlsx", plantillaHorarios(empleados, asignaciones));
        },
      }]}
      analizar={async (archivo) => {
        const filas = await leerPlanilla(archivo, "Horarios", "Legajo");
        const { empleados, asignaciones } = await datosActuales();
        return analizarHorarios(filas, empleados, asignaciones);
      }}
      importar={async (filas) => {
        try {
          await guardar(filas);
        } finally {
          qc.invalidateQueries({ queryKey: ["asignaciones_turno_all"] });
        }
        toast.success(filas.length === 1 ? "Se guardó el horario de 1 empleado" : `Se guardaron los horarios de ${filas.length} empleados`);
        onOpenChange(false);
      }}
    />
  );
}
