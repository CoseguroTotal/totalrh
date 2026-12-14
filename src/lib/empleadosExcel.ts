// Importación de empleados desde Excel: qué dice la planilla y qué cambiaría (sin tocar la base).
// La función importar_empleados de la base repite estas validaciones antes de guardar.
import { clave, texto, type FilaExcel, type Hoja } from "@/lib/excel";
import { buscarLegajo } from "@/lib/horariosExcel";
import { cuitEmpresaValido as cuilValidoEstricto } from "../../supabase/functions/_shared/alta-empresa-rules";
import { cuilCoincideConDni, emailValido, formatoCuil, soloDigitos } from "../../supabase/functions/_shared/registro-rules";

export interface EmpresaImp { id: string; nombre: string }
export interface SucursalImp { id: string; nombre: string; empresa_id: string }
export interface EmpleadoImp {
  id: string; estado: string; legajo: string; apellido: string; nombre: string; dni: string; cuil: string;
  fecha_ingreso: string; puesto: string; empresa_id: string; sucursal_id: string;
  categoria: string | null; email: string | null; telefono: string | null;
  fecha_nacimiento: string | null; sueldo_basico: number | null; codigo_asistencia: string | null;
}

type Campo = Exclude<keyof EmpleadoImp, "id" | "estado">;

export interface FilaEmpleado {
  n: number;
  tipo: "nuevo" | "cambia" | "igual" | "error";
  titulo: string;
  detalle: string[];
  avisos: string[];
  /** Lo que se manda a importar_empleados. */
  datos: Partial<Record<Campo, string | number>>;
}

const COLUMNAS: { campo: Campo; titulo: string; alias?: string[]; obligatoria?: boolean; ejemplo: string; ayuda: string; ancho: number; max?: number }[] = [
  { campo: "legajo", titulo: "Legajo", obligatoria: true, ejemplo: "12", ayuda: "Número que identifica a la persona. No se puede repetir.", ancho: 10, max: 20 },
  { campo: "apellido", titulo: "Apellido", obligatoria: true, ejemplo: "Pérez", ayuda: "", ancho: 18, max: 100 },
  { campo: "nombre", titulo: "Nombre", obligatoria: true, ejemplo: "Ana María", ayuda: "", ancho: 18, max: 100 },
  { campo: "dni", titulo: "DNI", obligatoria: true, ejemplo: "30123456", ayuda: "Con o sin puntos.", ancho: 12 },
  { campo: "cuil", titulo: "CUIL", obligatoria: true, ejemplo: "27-30123456-7", ayuda: "Con o sin guiones.", ancho: 16 },
  { campo: "fecha_ingreso", titulo: "Fecha de ingreso", alias: ["Ingreso", "Fecha ingreso"], obligatoria: true, ejemplo: "15/03/2022", ayuda: "Día/mes/año.", ancho: 16 },
  { campo: "puesto", titulo: "Puesto", obligatoria: true, ejemplo: "Vendedora", ayuda: "", ancho: 20, max: 100 },
  { campo: "empresa_id", titulo: "Empresa", obligatoria: true, ejemplo: "", ayuda: "Igual que en la hoja Empresas y sucursales. Si hay una sola, se puede dejar vacía.", ancho: 22 },
  { campo: "sucursal_id", titulo: "Sucursal", obligatoria: true, ejemplo: "", ayuda: "Igual que en la hoja Empresas y sucursales. Si la empresa tiene una sola, se puede dejar vacía.", ancho: 22 },
  { campo: "email", titulo: "Email", alias: ["Mail", "Correo"], ejemplo: "ana@email.com", ayuda: "Ahí le llegan los memorándums y avisos.", ancho: 26, max: 255 },
  { campo: "telefono", titulo: "Teléfono", alias: ["Celular"], ejemplo: "387 455-1234", ayuda: "", ancho: 16, max: 40 },
  { campo: "categoria", titulo: "Categoría", ejemplo: "Vendedor B", ayuda: "La del convenio.", ancho: 16, max: 100 },
  { campo: "fecha_nacimiento", titulo: "Fecha de nacimiento", alias: ["Nacimiento"], ejemplo: "02/08/1990", ayuda: "Día/mes/año. Sirve para los cumpleaños del muro.", ancho: 18 },
  { campo: "sueldo_basico", titulo: "Sueldo básico", ejemplo: "950000", ayuda: "Se usa en la liquidación y en las horas extra.", ancho: 14 },
  { campo: "codigo_asistencia", titulo: "Código de asistencia", alias: ["Cod. asistencia"], ejemplo: "12", ayuda: "El número de la persona en el lector biométrico, si usás uno.", ancho: 18, max: 20 },
];
const TITULO = Object.fromEntries(COLUMNAS.map((c) => [c.campo, c.titulo])) as Record<Campo, string>;

export const fechaCorta = (iso: string) => iso.slice(0, 10).split("-").reverse().join("/");

/** Fecha de una celda: número de serie de Excel, "15/03/2022" o "2022-03-15". null si está vacía, undefined si no se entiende. */
export function leerFecha(v: unknown): string | null | undefined {
  if (typeof v === "number") {
    if (v < 367 || v > 80000) return undefined;
    return new Date(Date.UTC(1899, 11, 30) + Math.floor(v) * 86_400_000).toISOString().slice(0, 10);
  }
  const t = texto(v);
  if (!t) return null;
  const local = /^(\d{1,2})[/.-](\d{1,2})[/.-](\d{4})$/.exec(t);
  const iso = /^(\d{4})-(\d{2})-(\d{2})/.exec(t);
  const [a, m, d] = local ? [local[3], local[2], local[1]] : iso ? iso.slice(1, 4) : [];
  if (!a) return undefined;
  const f = new Date(Date.UTC(Number(a), Number(m) - 1, Number(d)));
  return f.getUTCMonth() === Number(m) - 1 && f.getUTCDate() === Number(d) ? f.toISOString().slice(0, 10) : undefined;
}

/** "$ 1.250.000,50", "1250000.5" o un número. null si está vacío, undefined si no se entiende. */
export function leerImporte(v: unknown): number | null | undefined {
  if (typeof v === "number") return v >= 0 ? v : undefined;
  const t = texto(v).replace(/[$\s]/g, "");
  if (!t) return null;
  if (/^\d{1,3}(\.\d{3})+(,\d{1,2})?$/.test(t)) return Number(t.replace(/\./g, "").replace(",", "."));
  if (/^\d+([.,]\d{1,2})?$/.test(t)) return Number(t.replace(",", "."));
  return undefined;
}

interface Contexto { empleados: EmpleadoImp[]; empresas: EmpresaImp[]; sucursales: SucursalImp[]; hoy?: string }

export function analizarEmpleados(filas: FilaExcel[], { empleados, empresas, sucursales, hoy = new Date().toISOString().slice(0, 10) }: Contexto): FilaEmpleado[] {
  const columnas = new Set(filas.flatMap((f) => Object.keys(f.v)));
  const llave = new Map(COLUMNAS.map((c) => [c.campo, [c.titulo, ...(c.alias ?? [])].map(clave).find((k) => columnas.has(k))]));
  const porDni = new Map<string, EmpleadoImp[]>();
  for (const e of empleados) porDni.set(soloDigitos(e.dni), [...(porDni.get(soloDigitos(e.dni)) ?? []), e]);
  const codigos = new Map(empleados.filter((e) => e.codigo_asistencia).map((e) => [e.codigo_asistencia!, e]));
  const nombreDe = (c: Campo, id: string) => (c === "empresa_id" ? empresas : sucursales).find((x) => x.id === id)?.nombre ?? "";
  const anio = Number(hoy.slice(0, 4));
  const vistos = new Map<string, number>();

  return filas.map((f): FilaEmpleado => {
    const celda = (c: Campo) => f.v[llave.get(c) ?? ""];
    const t = (c: Campo) => texto(celda(c));
    const errores: string[] = [];
    const avisos: string[] = [];
    const datos: FilaEmpleado["datos"] = {};
    for (const c of COLUMNAS) {
      if (c.max === undefined || !t(c.campo)) continue;
      if (t(c.campo).length > c.max) errores.push(`${c.titulo}: es demasiado largo`);
      else datos[c.campo] = t(c.campo);
    }

    // ── ¿Quién es? Por legajo y, si no, por DNI ──
    const dni = soloDigitos(t("dni"));
    const exacto = datos.legajo ? buscarLegajo(empleados, String(datos.legajo)) : undefined;
    // "1" sólo se toma como "001" si no contradice el DNI
    const porLegajo = exacto && (exacto.legajo.toLowerCase() === String(datos.legajo).toLowerCase() || !dni || soloDigitos(exacto.dni) === dni) ? exacto : undefined;
    const mismoDni = dni ? porDni.get(dni) ?? [] : [];
    let actual = porLegajo;
    if (porLegajo) {
      if (dni && soloDigitos(porLegajo.dni) !== dni) errores.push(`El legajo ${porLegajo.legajo} ya es de ${porLegajo.apellido}, ${porLegajo.nombre}, con otro DNI`);
      datos.legajo = porLegajo.legajo;
    } else if (mismoDni.length > 1) {
      errores.push("Hay más de un legajo con ese DNI: indicá el número de legajo");
    } else if (mismoDni.length === 1) {
      if (mismoDni[0].estado === "Baja") errores.push(`Esa persona ya tiene el legajo ${mismoDni[0].legajo}, dado de baja`);
      else actual = mismoDni[0];
    }

    if (t("dni")) {
      if (dni.length < 7 || dni.length > 8) errores.push("El DNI tiene que tener 7 u 8 números");
      else datos.dni = dni;
    }
    const cuil = soloDigitos(t("cuil"));
    if (t("cuil")) {
      if (!cuil || (cuil !== soloDigitos(actual?.cuil ?? "") && !cuilValidoEstricto(cuil))) errores.push("El CUIL no es válido: revisá los 11 números");
      else datos.cuil = cuil;
      if (datos.cuil && datos.dni && !cuilCoincideConDni(cuil, dni)) avisos.push("El CUIL no corresponde a ese DNI");
    }
    const email = t("email").toLowerCase();
    if (email) {
      if (!emailValido(email)) errores.push(`El email "${t("email")}" no es válido`);
      else datos.email = email;
    }

    for (const [campo, desde, hasta] of [["fecha_ingreso", 1940, anio + 1], ["fecha_nacimiento", 1920, anio - 14]] as const) {
      const fecha = leerFecha(celda(campo));
      if (fecha === null) continue;
      if (!fecha) errores.push(`${TITULO[campo]}: "${t(campo)}" no se entiende, escribila como 15/03/2022`);
      else if (Number(fecha.slice(0, 4)) < desde || Number(fecha.slice(0, 4)) > hasta || (campo === "fecha_ingreso" && Date.parse(fecha) > Date.parse(hoy) + 365 * 86_400_000)) errores.push(`${TITULO[campo]}: revisá el año de ${fechaCorta(fecha)}`);
      else datos[campo] = fecha;
    }
    const sueldo = leerImporte(celda("sueldo_basico"));
    if (sueldo === undefined) errores.push(`Sueldo básico: "${t("sueldo_basico")}" no se entiende`);
    else if (sueldo !== null) datos.sueldo_basico = sueldo;

    // ── Empresa y sucursal por nombre; si hay una sola posible no hace falta escribirla ──
    const nEmp = t("empresa_id"), nSuc = t("sucursal_id");
    const candidatas = sucursales.filter((s) => clave(s.nombre) === clave(nSuc));
    let empresaId = nEmp ? empresas.find((e) => clave(e.nombre) === clave(nEmp))?.id : actual?.empresa_id;
    if (nEmp && !empresaId) errores.push(`No existe la empresa "${nEmp}"`);
    else {
      if (!empresaId && empresas.length === 1) empresaId = empresas[0].id;
      if (!empresaId && nSuc && candidatas.length === 1) empresaId = candidatas[0].empresa_id;
      const deEmpresa = sucursales.filter((s) => s.empresa_id === empresaId);
      let sucursalId: string | undefined;
      if (nSuc) {
        const iguales = deEmpresa.filter((s) => clave(s.nombre) === clave(nSuc));
        if (empresaId && iguales.length === 0) errores.push(`No existe la sucursal "${nSuc}" en ${nombreDe("empresa_id", empresaId)}`);
        else if (iguales.length > 1) errores.push(`Hay más de una sucursal "${nSuc}" en ${nombreDe("empresa_id", empresaId!)}`);
        else sucursalId = iguales[0]?.id;
      } else if (actual && actual.empresa_id === empresaId) sucursalId = actual.sucursal_id;
      else if (deEmpresa.length === 1) sucursalId = deEmpresa[0].id;
      else if (actual && empresaId) errores.push("Falta la sucursal de la empresa nueva");
      if (empresaId) datos.empresa_id = empresaId;
      if (sucursalId) datos.sucursal_id = sucursalId;
    }

    if (datos.codigo_asistencia) {
      const otro = codigos.get(String(datos.codigo_asistencia));
      if (otro && otro.id !== actual?.id) errores.push(`El código de asistencia ${datos.codigo_asistencia} ya lo usa ${otro.apellido}, ${otro.nombre}`);
    }

    // ── Repetidos dentro de la planilla ──
    const marcas = [
      datos.legajo && `l:${String(datos.legajo).toLowerCase()}`, datos.dni && `d:${datos.dni}`,
      datos.codigo_asistencia && `c:${datos.codigo_asistencia}`, actual && `e:${actual.id}`,
    ].filter((x): x is string => !!x);
    const repetida = marcas.map((m) => vistos.get(m)).find((n) => n !== undefined);
    if (repetida !== undefined) errores.push(`Está repetido: el legajo, el DNI o el código ya aparece en la fila ${repetida}`);
    marcas.forEach((m) => { if (!vistos.has(m)) vistos.set(m, f.n); });

    if (!actual && !errores.length) {
      const faltan = COLUMNAS.filter((c) => c.obligatoria && datos[c.campo] === undefined).map((c) => c.titulo);
      if (faltan.length) errores.push(`Falta completar: ${faltan.join(", ")}`);
    }

    const persona = [datos.apellido ?? actual?.apellido, datos.nombre ?? actual?.nombre].filter(Boolean).join(", ");
    const legajo = datos.legajo ?? actual?.legajo;
    const titulo = [persona || "Sin nombre", legajo].filter(Boolean).join(" · ");
    if (errores.length) return { n: f.n, tipo: "error", titulo, detalle: errores, avisos: [], datos };

    if (!actual) {
      return {
        n: f.n, tipo: "nuevo", titulo, avisos, datos,
        detalle: [[datos.puesto, `${nombreDe("empresa_id", String(datos.empresa_id))}, ${nombreDe("sucursal_id", String(datos.sucursal_id))}`, `ingreso ${fechaCorta(String(datos.fecha_ingreso))}`].join(" · ")],
      };
    }

    const mostrar = (c: Campo, v: unknown) => {
      if (v === null || v === undefined || v === "") return "vacío";
      if (c === "empresa_id" || c === "sucursal_id") return nombreDe(c, String(v));
      if (c === "fecha_ingreso" || c === "fecha_nacimiento") return fechaCorta(String(v));
      if (c === "sueldo_basico") return `$ ${Number(v).toLocaleString("es-AR")}`;
      return c === "cuil" ? formatoCuil(String(v)) : String(v);
    };
    const iguala = (c: Campo) => {
      const antes = actual[c], ahora = datos[c];
      if (c === "dni" || c === "cuil") return soloDigitos(String(antes ?? "")) === ahora;
      if (c === "sueldo_basico") return antes !== null && Number(antes) === ahora;
      if (c === "email") return String(antes ?? "").toLowerCase() === ahora;
      return String(antes ?? "") === ahora;
    };
    const cambios = COLUMNAS.filter((c) => datos[c.campo] !== undefined && !iguala(c.campo));
    return {
      n: f.n, titulo, avisos: cambios.length ? avisos : [], datos,
      tipo: cambios.length ? "cambia" : "igual",
      detalle: cambios.map((c) => `${c.titulo}: ${mostrar(c.campo, actual[c.campo])} → ${mostrar(c.campo, datos[c.campo])}`),
    };
  });
}

/** Plantilla para completar; con empleados, trae los que ya están cargados para corregirlos en bloque. */
export function plantillaEmpleados(empresas: EmpresaImp[], sucursales: SucursalImp[], empleados: EmpleadoImp[] = []): Hoja[] {
  const nombreEmpresa = new Map(empresas.map((e) => [e.id, e.nombre]));
  const nombreSucursal = new Map(sucursales.map((s) => [s.id, s.nombre]));
  const celda = (e: EmpleadoImp, c: Campo) => {
    if (c === "empresa_id") return nombreEmpresa.get(e.empresa_id) ?? "";
    if (c === "sucursal_id") return nombreSucursal.get(e.sucursal_id) ?? "";
    if (c === "fecha_ingreso" || c === "fecha_nacimiento") return e[c] ? fechaCorta(e[c]!) : "";
    return e[c] ?? "";
  };
  return [
    {
      nombre: "Empleados",
      anchos: COLUMNAS.map((c) => c.ancho),
      filas: [
        COLUMNAS.map((c) => (c.obligatoria ? `${c.titulo} *` : c.titulo)),
        ...empleados.filter((e) => e.estado !== "Baja").map((e) => COLUMNAS.map((c) => celda(e, c.campo))),
      ],
    },
    {
      nombre: "Empresas y sucursales",
      anchos: [34, 34],
      filas: [["Empresa", "Sucursal"], ...sucursales.map((s) => [nombreEmpresa.get(s.empresa_id) ?? "", s.nombre])],
    },
    {
      nombre: "Instrucciones",
      anchos: [24, 14, 18, 80],
      filas: [
        ["Completá una fila por persona en la hoja Empleados."],
        ["Si el legajo o el DNI ya está cargado, se actualizan sólo los datos que escribas: las celdas vacías no borran nada."],
        ["Al subir el archivo vas a ver qué cambia antes de guardar."],
        [],
        ["Columna", "Obligatoria", "Ejemplo", "Para tener en cuenta"],
        ...COLUMNAS.map((c) => [c.titulo, c.obligatoria ? "Sí" : "No", c.ejemplo, c.ayuda]),
      ],
    },
  ];
}
