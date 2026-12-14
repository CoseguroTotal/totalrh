import { useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import ImportarExcelDialog from "@/components/ImportarExcelDialog";
import { supabase } from "@/integrations/supabase/client";
import { descargarLibro, leerPlanilla, traerTodo } from "@/lib/excel";
import { analizarEmpleados, plantillaEmpleados, type EmpleadoImp, type EmpresaImp, type FilaEmpleado, type SucursalImp } from "@/lib/empleadosExcel";

const CAMPOS = "id, estado, legajo, apellido, nombre, dni, cuil, fecha_ingreso, puesto, empresa_id, sucursal_id, categoria, email, telefono, fecha_nacimiento, sueldo_basico, codigo_asistencia";

async function datosActuales() {
  const [empleados, empresas, sucursales] = await Promise.all([
    traerTodo<EmpleadoImp>((a, b) => supabase.from("empleados").select(CAMPOS).order("apellido").order("id").range(a, b)),
    traerTodo<EmpresaImp>((a, b) => supabase.from("empresas").select("id, nombre").order("nombre").order("id").range(a, b)),
    traerTodo<SucursalImp>((a, b) => supabase.from("sucursales").select("id, nombre, empresa_id").order("nombre").order("id").range(a, b)),
  ]);
  return { empleados, empresas, sucursales };
}

interface Resultado { creados: number; actualizados: number; errores: { fila: number; error: string }[] }

async function guardar(filas: FilaEmpleado[]): Promise<Resultado> {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const { data, error } = await (supabase.rpc as any)("importar_empleados", { _filas: filas.map((f) => ({ fila: f.n, ...f.datos })) });
  if (error) {
    console.error("importar_empleados", error);
    throw new Error(error.code === "42501" ? "No tenés permiso para importar empleados." : "No se pudo importar y no se guardó nada. Probá de nuevo.");
  }
  const r = data as Resultado;
  if (r.errores.length) {
    const primeros = r.errores.slice(0, 3).map((e) => `Fila ${e.fila}: ${e.error}`).join(". ");
    throw new Error(`No se guardó nada. ${primeros}${r.errores.length > 3 ? `. Y ${r.errores.length - 3} filas más` : ""}.`);
  }
  return r;
}

const cuantos = (n: number, uno: string, varios: string) => (n ? [`${n} ${n === 1 ? uno : varios}`] : []);

export default function ImportarEmpleadosDialog({ open, onOpenChange }: { open: boolean; onOpenChange: (o: boolean) => void }) {
  const qc = useQueryClient();
  const bajar = (conEmpleados: boolean) => async () => {
    const { empleados, empresas, sucursales } = await datosActuales();
    if (!sucursales.length) throw new Error("Primero cargá la empresa y al menos una sucursal, en Empresas.");
    if (conEmpleados && !empleados.length) throw new Error("Todavía no hay empleados cargados: usá la plantilla vacía.");
    await descargarLibro(conEmpleados ? "empleados_actuales.xlsx" : "plantilla_empleados.xlsx", plantillaEmpleados(empresas, sucursales, conEmpleados ? empleados : []));
  };
  return (
    <ImportarExcelDialog
      open={open}
      onOpenChange={onOpenChange}
      titulo="Importar empleados"
      descripcion="Cargá a todo tu personal de una vez, o corregí datos en bloque."
      descargas={[
        { texto: "Plantilla vacía", descargar: bajar(false) },
        { texto: "Con mis empleados actuales", descargar: bajar(true) },
      ]}
      analizar={async (archivo) => {
        const filas = await leerPlanilla(archivo, "Empleados", "Legajo");
        return analizarEmpleados(filas, await datosActuales());
      }}
      importar={async (filas) => {
        const r = await guardar(filas);
        qc.invalidateQueries({ queryKey: ["empleados"] });
        qc.invalidateQueries({ queryKey: ["empleado"] });
        qc.invalidateQueries({ queryKey: ["pasos-arranque"] });
        toast.success([...cuantos(r.creados, "empleado nuevo", "empleados nuevos"), ...cuantos(r.actualizados, "actualizado", "actualizados")].join(" y "));
        onOpenChange(false);
      }}
    />
  );
}
