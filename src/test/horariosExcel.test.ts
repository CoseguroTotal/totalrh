import { describe, expect, it } from "vitest";
import * as XLSX from "xlsx";
import { filasDeMatriz, leerPlanilla, traerTodo } from "@/lib/excel";
import { analizarHorarios, buscarLegajo, leerHorario, plantillaHorarios } from "@/lib/horariosExcel";

const EMPLEADOS = [
  { id: "a", legajo: "001", apellido: "Pérez", nombre: "Ana", estado: "Activo" },
  { id: "b", legajo: "20", apellido: "Gómez", nombre: "Luis", estado: "Activo" },
  { id: "c", legajo: "30", apellido: "Ruiz", nombre: "Eva", estado: "Baja" },
];
const ASIG = [1, 2].map((dia_semana) => ({ empleado_id: "a", dia_semana, hora_entrada: "08:00:00", hora_salida: "17:00:00" }));
const ENC = ["Legajo", "Empleado", "Lunes", "Martes", "Miércoles", "Jueves", "Viernes", "Sábado", "Domingo"];
const analizar = (...filas: unknown[][]) => analizarHorarios(filasDeMatriz([ENC, ...filas], "Legajo"), EMPLEADOS, ASIG);
const archivo = (hojas: Record<string, unknown[][]>) => {
  const wb = XLSX.utils.book_new();
  for (const [n, f] of Object.entries(hojas)) XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(f), n);
  const bytes = XLSX.write(wb, { type: "array", bookType: "xlsx" }) as ArrayBuffer;
  return { name: "x.xlsx", size: bytes.byteLength, arrayBuffer: async () => bytes } as File;
};

describe("importar horarios desde Excel", () => {
  it("entiende las formas comunes de escribir un horario", () => {
    const ok = { entrada: "08:00", salida: "17:00" };
    for (const t of ["08:00-17:00", "8-17", "8 a 17", "8.00 – 17.00 hs", "08:00 a 17:00", " 8:00 hs - 17:00 hs ", "08:00:00-17:00:00"]) expect(leerHorario(t)).toEqual(ok);
    expect(leerHorario("22:30-6")).toEqual({ entrada: "22:30", salida: "06:00" });
    for (const t of ["", "-", "Franco", "LIBRE", null, undefined]) expect(leerHorario(t)).toBeNull();
    for (const t of ["mañana", "25:00-30:00", "8:75-17", "08:00", "8-8", "8-12 / 16-20", 46000]) expect(leerHorario(t)).toHaveProperty("error");
  });

  it("marca qué cambia, qué queda igual y qué es nuevo", () => {
    const [ana, luis] = analizar(["001", "", "8-17", "8-17"], ["20", "", "9-18"]);
    expect(ana.tipo).toBe("igual");
    expect(luis).toMatchObject({ tipo: "nuevo", empleadoId: "b", horario: [{ dia: 1, entrada: "09:00", salida: "18:00" }] });
    expect(analizar(["001", "", "8-17", "9-17"])[0].tipo).toBe("cambia");
  });

  it("no toca el horario si una celda está mal, y dice cuál", () => {
    const [f] = analizar(["001", "", "8-17", "temprano"]);
    expect(f.tipo).toBe("error");
    expect(f.detalle[0]).toMatch(/^Martes: "temprano"/);
    expect(f.empleadoId).toBeUndefined();
  });

  it("avisa los legajos que no existen, los repetidos y los de baja", () => {
    const r = analizar(["99", "", "8-17"], ["20", "", "8-17"], ["20", "", "9-17"], ["30", "", "8-17"], ["", "Alguien", "8-17"]);
    expect(r.map((f) => f.tipo)).toEqual(["error", "nuevo", "error", "error", "error"]);
    expect(r[0].detalle[0]).toMatch(/No hay ningún empleado/);
    expect(r[2].detalle[0]).toMatch(/fila 3/);
    expect(r[3].detalle[0]).toMatch(/baja/);
  });

  it("avisa antes de dejar a alguien sin horario", () => {
    expect(analizar(["001", ""])[0]).toMatchObject({ tipo: "cambia", horario: [], avisos: [expect.stringMatching(/se borra/)] });
    expect(analizar(["20", ""])[0].tipo).toBe("igual");
  });

  it("si falta la columna de un día no la toma como franco", () => {
    expect(() => analizarHorarios(filasDeMatriz([["Legajo", "Lunes"], ["001", "8-17"]], "Legajo"), EMPLEADOS, ASIG)).toThrow(/Martes/);
  });

  it("encuentra el legajo aunque Excel le haya sacado los ceros, si no hay dudas", () => {
    expect(buscarLegajo(EMPLEADOS, "1")?.id).toBe("a");
    expect(buscarLegajo([...EMPLEADOS, { ...EMPLEADOS[0], id: "d", legajo: "01" }], "1")).toBeUndefined();
  });

  it("la plantilla descargada y subida sin tocar no cambia nada", async () => {
    const [horarios, ayuda] = plantillaHorarios(EMPLEADOS, ASIG);
    expect(horarios.filas).toHaveLength(3); // sin la persona de baja
    const filas = await leerPlanilla(archivo({ Instrucciones: ayuda.filas, Horarios: horarios.filas }), "Horarios", "Legajo");
    expect(analizarHorarios(filas, EMPLEADOS, ASIG).map((f) => f.tipo)).toEqual(["igual", "igual"]);
  });

  it("numera las filas como Excel aunque haya un título y renglones vacíos", async () => {
    const filas = await leerPlanilla(archivo({ Hoja1: [["Mi empresa"], [], ENC, ["001"], [], ["20"]] }), "Horarios", "Legajo");
    expect(filas.map((f) => f.n)).toEqual([4, 6]);
  });

  it("explica por qué no puede leer un archivo", async () => {
    await expect(leerPlanilla(archivo({ H: [["Nombre"], ["Ana"]] }), "Horarios", "Legajo")).rejects.toThrow(/columna "Legajo"/);
    await expect(leerPlanilla(archivo({ H: [["Legajo"]] }), "Horarios", "Legajo")).rejects.toThrow(/no tiene filas/);
    await expect(leerPlanilla({ ...archivo({ H: [["Legajo"]] }), size: 9e6 } as File, "H", "Legajo")).rejects.toThrow(/MB/);
  });

  it("trae más de mil registros", async () => {
    const todo = Array.from({ length: 2300 }, (_, i) => i);
    expect(await traerTodo(async (a, b) => ({ data: todo.slice(a, b + 1), error: null }))).toHaveLength(2300);
  });
});
