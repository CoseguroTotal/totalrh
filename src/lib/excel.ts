// Lectura y descarga de planillas Excel para las importaciones (empleados y horarios).
// xlsx se carga recién al usarla: pesa y la mayoría de las visitas no importan nada.

const MAX_MB = 5;
export const MAX_FILAS = 2000;

/** Compara textos sin mayúsculas, tildes ni signos: "Fecha de Ingreso" = "fecha_de_ingreso". */
export const clave = (s: unknown) =>
  String(s ?? "").normalize("NFD").replace(/\p{M}/gu, "").toLowerCase().replace(/[^a-z0-9]/g, "");

export const texto = (v: unknown) => String(v ?? "").replace(/\s+/g, " ").trim();

export interface FilaExcel {
  /** Número de fila tal como se ve en Excel. */
  n: number;
  /** Celdas por encabezado, con el encabezado pasado por clave(). */
  v: Record<string, unknown>;
}

export interface Hoja { nombre: string; filas: unknown[][]; anchos?: number[] }

/** Encuentra el encabezado (puede haber un título arriba) y devuelve las filas con algún dato. */
export function filasDeMatriz(matriz: unknown[][], columna: string): FilaExcel[] {
  const buscada = clave(columna);
  const iEnc = matriz.slice(0, 15).findIndex((f) => (f ?? []).some((c) => clave(c) === buscada));
  if (iEnc < 0) throw new Error(`No encontramos la columna "${columna}". Descargá la plantilla y copiá tus datos ahí.`);
  const enc = Array.from(matriz[iEnc], clave);
  const filas: FilaExcel[] = [];
  matriz.slice(iEnc + 1).forEach((celdas, i) => {
    const v: Record<string, unknown> = {};
    enc.forEach((k, c) => { if (k && !(k in v)) v[k] = celdas?.[c] ?? ""; });
    if (Object.values(v).some((x) => texto(x) !== "")) filas.push({ n: iEnc + i + 2, v });
  });
  return filas;
}

/** Lee la hoja pedida (o la primera) de un archivo de Excel. Los errores salen listos para mostrar. */
export async function leerPlanilla(archivo: File, hoja: string, columna: string): Promise<FilaExcel[]> {
  if (archivo.size > MAX_MB * 1024 * 1024) throw new Error(`El archivo pesa más de ${MAX_MB} MB.`);
  const XLSX = await import("xlsx");
  let matriz: unknown[][];
  try {
    const libro = XLSX.read(await archivo.arrayBuffer());
    const nombre = libro.SheetNames.find((n) => clave(n) === clave(hoja)) ?? libro.SheetNames[0];
    // blankrows y range 0: sin esto los números de fila no coinciden con los de Excel
    matriz = XLSX.utils.sheet_to_json<unknown[]>(libro.Sheets[nombre], { header: 1, defval: "", blankrows: true, range: 0 });
  } catch {
    throw new Error("No pudimos leer el archivo. Tiene que ser un Excel (.xlsx o .xls) sin contraseña.");
  }
  const filas = filasDeMatriz(matriz, columna);
  if (!filas.length) throw new Error("La planilla no tiene filas con datos.");
  if (filas.length > MAX_FILAS) throw new Error(`La planilla tiene ${filas.length} filas. El máximo es ${MAX_FILAS}: dividila en partes.`);
  return filas;
}

export async function descargarLibro(nombre: string, hojas: Hoja[]) {
  const XLSX = await import("xlsx");
  const libro = XLSX.utils.book_new();
  for (const h of hojas) {
    const ws = XLSX.utils.aoa_to_sheet(h.filas);
    if (h.anchos) ws["!cols"] = h.anchos.map((wch) => ({ wch }));
    XLSX.utils.book_append_sheet(libro, ws, h.nombre);
  }
  XLSX.writeFile(libro, nombre);
}

type Pagina<T> = PromiseLike<{ data: T[] | null; error: { message: string } | null }>;

/** Recorre una consulta de a 1000 filas, que es el máximo que devuelve el servidor por pedido. */
export async function traerTodo<T>(pagina: (desde: number, hasta: number) => Pagina<T>): Promise<T[]> {
  const todo: T[] = [];
  for (let desde = 0; ; desde += 1000) {
    const { data, error } = await pagina(desde, desde + 999);
    if (error) throw new Error("No pudimos leer los datos actuales. Probá de nuevo.");
    todo.push(...(data ?? []));
    if ((data?.length ?? 0) < 1000) return todo;
  }
}
