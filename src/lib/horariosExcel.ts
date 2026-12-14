// Importación de horarios semanales desde Excel: qué dice la planilla y qué cambiaría (sin tocar la base).
import { clave, texto, type FilaExcel, type Hoja } from "@/lib/excel";

export const DIAS = ["Domingo", "Lunes", "Martes", "Miércoles", "Jueves", "Viernes", "Sábado"];
/** En la planilla la semana empieza el lunes, como se lee en la Argentina. */
const ORDEN = [1, 2, 3, 4, 5, 6, 0];

export interface Horario { dia: number; entrada: string; salida: string }
export interface EmpleadoHorario { id: string; legajo: string; apellido: string; nombre: string; estado: string }
export interface AsignacionHorario { empleado_id: string; dia_semana: number; hora_entrada: string; hora_salida: string }

export interface FilaHorario {
  n: number;
  tipo: "nuevo" | "cambia" | "igual" | "error";
  titulo: string;
  detalle: string[];
  avisos: string[];
  empleadoId?: string;
  horario: Horario[];
}

const hora = (h: string, m?: string) => {
  const hh = Number(h), mm = Number(m ?? 0);
  return hh <= 23 && mm <= 59 ? `${String(hh).padStart(2, "0")}:${String(mm).padStart(2, "0")}` : null;
};

const HORA = String.raw`(\d{1,2})(?:[:.](\d{2}))?(?::00)?\s*(?:hs?\.?)?`;
const RANGO = new RegExp(String.raw`^${HORA}\s*(?:-|–|—|a)\s*${HORA}$`);

/** "08:00-17:00", "8 a 17", "8.30-17 hs" → horario; vacío o "franco" → null (no trabaja). */
export function leerHorario(v: unknown): { entrada: string; salida: string } | null | { error: string } {
  // "8-12" escrito en una celda común queda guardado como el 8 de diciembre
  if (typeof v === "number" || v instanceof Date) return { error: "Excel lo convirtió en fecha u hora: escribilo como 08:00-17:00" };
  const t = texto(v).toLowerCase();
  if (!t || /^(-+|—|–|x|franco|libre|no trabaja|descanso)$/.test(t)) return null;
  const m = RANGO.exec(t);
  if (!m) return { error: `"${texto(v)}" no se entiende: escribilo como 08:00-17:00` };
  const entrada = hora(m[1], m[2]), salida = hora(m[3], m[4]);
  if (!entrada || !salida) return { error: `"${texto(v)}" tiene una hora que no existe` };
  if (entrada === salida) return { error: `"${texto(v)}" empieza y termina a la misma hora` };
  return { entrada, salida };
}

const corto = (h: Horario) => `${DIAS[h.dia].slice(0, 3)} ${h.entrada}-${h.salida}`;
const enOrden = (hs: Horario[]) => [...hs].sort((a, b) => ORDEN.indexOf(a.dia) - ORDEN.indexOf(b.dia));
const resumen = (hs: Horario[]) => enOrden(hs).map(corto).join(" · ");
/** Los legajos suelen perder los ceros de adelante en Excel: 001 → 1. */
const sinCeros = (l: string) => l.trim().toLowerCase().replace(/^0+(?=.)/, "");

export function buscarLegajo<T extends { legajo: string }>(empleados: T[], legajo: string): T | undefined {
  const exacto = empleados.find((e) => e.legajo.trim().toLowerCase() === legajo.trim().toLowerCase());
  if (exacto) return exacto;
  const parecidos = empleados.filter((e) => sinCeros(e.legajo) === sinCeros(legajo));
  return parecidos.length === 1 ? parecidos[0] : undefined;
}

export function analizarHorarios(filas: FilaExcel[], empleados: EmpleadoHorario[], asignaciones: AsignacionHorario[]): FilaHorario[] {
  const columnas = new Set(filas.flatMap((f) => Object.keys(f.v)));
  const faltan = ORDEN.map((d) => DIAS[d]).filter((d) => !columnas.has(clave(d)));
  // Sin la columna no se sabe si ese día no trabaja o si falta el dato
  if (faltan.length) throw new Error(`Falta la columna ${faltan.join(", ")}. Descargá la plantilla y copiá tus datos ahí.`);

  const actuales = new Map<string, Horario[]>();
  for (const a of asignaciones) {
    const lista = actuales.get(a.empleado_id) ?? [];
    lista.push({ dia: a.dia_semana, entrada: a.hora_entrada.slice(0, 5), salida: a.hora_salida.slice(0, 5) });
    actuales.set(a.empleado_id, lista);
  }

  const vistos = new Map<string, number>();
  return filas.map((f): FilaHorario => {
    const legajo = texto(f.v[clave("Legajo")]);
    const error = (titulo: string, ...detalle: string[]): FilaHorario => ({ n: f.n, tipo: "error", titulo, detalle, avisos: [], horario: [] });
    if (!legajo) return error("Sin legajo", "Falta el número de legajo");
    const emp = buscarLegajo(empleados, legajo);
    if (!emp) return error(`Legajo ${legajo}`, "No hay ningún empleado con ese legajo");
    const titulo = `${emp.apellido}, ${emp.nombre} · ${emp.legajo}`;
    if (emp.estado === "Baja") return error(titulo, "El empleado está dado de baja");
    const antes = vistos.get(emp.id);
    if (antes) return error(titulo, `El legajo está repetido: ya aparece en la fila ${antes}`);
    vistos.set(emp.id, f.n);

    const horario: Horario[] = [];
    const errores: string[] = [];
    for (const d of ORDEN) {
      const h = leerHorario(f.v[clave(DIAS[d])]);
      if (!h) continue;
      if ("error" in h) errores.push(`${DIAS[d]}: ${h.error}`);
      else horario.push({ dia: d, ...h });
    }
    if (errores.length) return error(titulo, ...errores);

    const actual = actuales.get(emp.id) ?? [];
    const igual = resumen(actual) === resumen(horario);
    const avisos: string[] = [];
    if (!igual && !horario.length) avisos.push("La fila está vacía: se borra el horario que tiene hoy");
    if (!igual && horario.some((h) => h.salida < h.entrada)) avisos.push("Tiene un turno que termina al día siguiente");
    return {
      n: f.n, titulo, avisos, horario, empleadoId: emp.id,
      tipo: igual ? "igual" : actual.length ? "cambia" : "nuevo",
      detalle: [resumen(horario) || (igual ? "Sin horario" : "Queda sin horario")],
    };
  });
}

/** Plantilla con los empleados actuales y el horario que ya tienen. */
export function plantillaHorarios(empleados: EmpleadoHorario[], asignaciones: AsignacionHorario[]): Hoja[] {
  const celdas = new Map(asignaciones.map((a) => [`${a.empleado_id}:${a.dia_semana}`, `${a.hora_entrada.slice(0, 5)}-${a.hora_salida.slice(0, 5)}`]));
  return [
    {
      nombre: "Horarios",
      anchos: [10, 32, ...ORDEN.map(() => 13)],
      filas: [
        ["Legajo", "Empleado", ...ORDEN.map((d) => DIAS[d])],
        ...empleados.filter((e) => e.estado !== "Baja")
          .map((e) => [e.legajo, `${e.apellido}, ${e.nombre}`, ...ORDEN.map((d) => celdas.get(`${e.id}:${d}`) ?? "")]),
      ],
    },
    {
      nombre: "Instrucciones",
      anchos: [110],
      filas: [
        ["Cómo completar los horarios"],
        ["Escribí la entrada y la salida de cada día así: 08:00-17:00"],
        ["Si ese día no trabaja, dejá la celda vacía o poné Franco."],
        ["Un turno de noche se escribe igual: 22:00-06:00 termina al día siguiente."],
        ["No cambies los números de legajo: con eso encontramos a cada persona. La columna Empleado es sólo una ayuda."],
        ["Si borrás una fila, esa persona conserva el horario que tiene hoy. Si dejás todos sus días vacíos, se queda sin horario."],
        ["Al subir el archivo vas a ver qué cambia antes de guardar."],
      ],
    },
  ];
}
