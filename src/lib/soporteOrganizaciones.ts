// Panel de soporte (/soporte/organizaciones): reglas puras de la lista de organizaciones.
// La base vuelve a controlar todo (soporte_cambiar_organizacion); esto decide qué se muestra y qué botones hay.
// Se prueba en src/test/soporteOrganizaciones.test.ts.

export const ORG_GRUPO_DEMO = "de000000-0000-4000-8000-000000000001";

export interface OrganizacionSoporte {
  id: string;
  nombre: string;
  estado: string;
  origen: string;
  prueba_hasta: string | null;
  creada: string;
  cuit: string | null;
  contacto_nombre: string | null;
  contacto_email: string | null;
  suspendida_motivo: string | null;
  habilitada: boolean;
  empleados: number;
  usuarios: number;
  ultimo_ingreso: string | null;
}

export interface AltaReciente {
  id: string;
  empresa: string;
  cuit: string;
  nombre: string;
  email: string;
  telefono: string | null;
  pedida: string;
  codigo_vence: string;
  creada: string | null;
  organizacion_id: string | null;
}

export type Tono = "verde" | "azul" | "ambar" | "rojo" | "gris";
export type Accion = "extender" | "activar" | "suspender" | "reactivar" | "borrar";
export type Filtro = "todas" | "prueba" | "activas" | "vencidas" | "suspendidas" | "demos";

const DIA = 86_400_000;

/** Días que faltan (redondeado hacia arriba); negativo si ya venció. */
export function diasHasta(iso: string, ahora = Date.now()) {
  return Math.ceil((new Date(iso).getTime() - ahora) / DIA);
}

export const esGrupoDemo = (o: Pick<OrganizacionSoporte, "id">) => o.id === ORG_GRUPO_DEMO;

/** Etiqueta del estado, como la vería soporte de un vistazo. */
export function estadoVisible(o: OrganizacionSoporte, ahora = Date.now()): { texto: string; tono: Tono } {
  if (o.estado === "suspendida") return { texto: "Suspendida", tono: "rojo" };
  if (o.estado === "baja") return { texto: "De baja", tono: "gris" };
  if (o.estado === "activa") return { texto: "Contratada", tono: "verde" };
  const demo = o.origen === "demo";
  if (!o.prueba_hasta) return { texto: demo ? "Demo" : "En prueba", tono: "azul" };
  const dias = diasHasta(o.prueba_hasta, ahora);
  if (dias <= 0) return { texto: demo ? "Demo vencida" : "Prueba vencida", tono: "rojo" };
  const resto = dias === 1 ? "1 día" : `${dias} días`;
  return { texto: `${demo ? "Demo" : "En prueba"} · ${resto}`, tono: dias <= 7 ? "ambar" : "azul" };
}

export const ORIGEN: Record<string, string> = {
  registro: "Se registró sola",
  demo: "Demo de un interesado",
  manual: "Creada por soporte",
};

/** Botones de cada organización. Una demo no se activa: el interesado crea su empresa desde "Probá gratis". */
export function accionesDisponibles(o: OrganizacionSoporte): Accion[] {
  if (esGrupoDemo(o)) return [];
  const demo = o.origen === "demo";
  switch (o.estado) {
    case "prueba":
      return demo ? ["extender", "suspender", "borrar"] : ["extender", "activar", "suspender", "borrar"];
    case "activa":
      return ["suspender"];
    case "suspendida":
    case "baja":
      return ["reactivar", "borrar"];
    default:
      return [];
  }
}

function vencida(o: OrganizacionSoporte, ahora: number) {
  return o.estado === "prueba" && !!o.prueba_hasta && new Date(o.prueba_hasta).getTime() <= ahora;
}

const plano = (s: string) => s.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();

export function filtrarOrganizaciones(lista: OrganizacionSoporte[], filtro: Filtro, texto: string, ahora = Date.now()) {
  const buscado = plano(texto.trim());
  const digitos = texto.replace(/\D/g, "");
  return lista.filter((o) => {
    const pasa = {
      todas: true,
      prueba: o.estado === "prueba" && o.origen !== "demo" && !vencida(o, ahora),
      activas: o.estado === "activa",
      vencidas: vencida(o, ahora),
      suspendidas: o.estado === "suspendida" || o.estado === "baja",
      demos: o.origen === "demo",
    }[filtro];
    if (!pasa) return false;
    if (!buscado) return true;
    const enTexto = plano([o.nombre, o.contacto_nombre ?? "", o.contacto_email ?? ""].join(" ")).includes(buscado);
    const enCuit = digitos.length >= 3 && (o.cuit ?? "").replace(/\D/g, "").includes(digitos);
    return enTexto || enCuit;
  });
}

/** Cantidades para los filtros. Grupo Demo no se cuenta: es la instalación de la demo. */
export function resumen(lista: OrganizacionSoporte[], ahora = Date.now()): Record<Filtro, number> {
  const reales = lista.filter((o) => !esGrupoDemo(o));
  const cuantas = (f: Filtro) => filtrarOrganizaciones(reales, f, "", ahora).length;
  return {
    todas: reales.length,
    prueba: cuantas("prueba"),
    activas: cuantas("activas"),
    vencidas: cuantas("vencidas"),
    suspendidas: cuantas("suspendidas"),
    demos: cuantas("demos"),
  };
}

/** Situación de un alta de empresa: terminada, esperando el código o abandonada. */
export function estadoAlta(a: AltaReciente, ahora = Date.now()): { texto: string; tono: Tono } {
  if (a.creada) return a.organizacion_id ? { texto: "Empresa creada", tono: "verde" } : { texto: "Creada y después borrada", tono: "gris" };
  if (new Date(a.codigo_vence).getTime() > ahora) return { texto: "Esperando el código", tono: "azul" };
  return { texto: "No terminó el alta", tono: "ambar" };
}

export function formatoCuit(cuit: string | null) {
  const d = (cuit ?? "").replace(/\D/g, "");
  return d.length === 11 ? `${d.slice(0, 2)}-${d.slice(2, 10)}-${d.slice(10)}` : cuit ?? "";
}

/** "hoy", "ayer", "hace 5 días" o la fecha. */
export function haceCuanto(iso: string | null, ahora = Date.now()) {
  if (!iso) return "Nunca";
  const d = new Date(iso);
  const inicio = (t: Date) => new Date(t.getFullYear(), t.getMonth(), t.getDate()).getTime();
  const dias = Math.round((inicio(new Date(ahora)) - inicio(d)) / DIA);
  if (dias <= 0) return "Hoy";
  if (dias === 1) return "Ayer";
  if (dias < 30) return `Hace ${dias} días`;
  return d.toLocaleDateString("es-AR", { day: "2-digit", month: "2-digit", year: "numeric" });
}

/** La base responde con mensajes ya pensados para soporte; los técnicos se traducen. */
export function mensajeError(e: { message?: string; code?: string } | null | undefined) {
  const m = e?.message ?? "";
  if (e?.code === "42501" && m.includes("Sólo soporte")) return "Esta sección es sólo para el soporte de TotalRH.";
  if (e?.code === "22023" || e?.code === "P0002" || e?.code === "42501") return m;
  if (/fetch|network|Failed to send/i.test(m)) return "No hay conexión. Probá de nuevo en un momento.";
  return "No se pudo completar. Probá de nuevo y, si sigue, revisá los registros.";
}
