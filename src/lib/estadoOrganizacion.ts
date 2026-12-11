// Estado de la organización elegida (multiempresa, etapa 2): prueba gratis, contratada, suspendida o de baja.
// La base ya bloquea los datos de una organización no habilitada (org_vigente devuelve NULL);
// esto decide qué pantalla ve la persona en vez de páginas vacías. Puro: src/test/estadoOrganizacion.test.ts.

export interface EstadoOrganizacion {
  id: string;
  nombre: string;
  estado: string;
  prueba_hasta: string | null;
  dias_restantes: number | null;
  habilitada: boolean;
  soporte: boolean;
}

export type MotivoBloqueo = "prueba_vencida" | "suspendida" | "baja";

export type VistaEstado =
  | { tipo: "normal" }
  | { tipo: "prueba"; dias: number; urgente: boolean }
  | { tipo: "bloqueada"; motivo: MotivoBloqueo; nombre: string }
  | { tipo: "soporte_en_bloqueada"; motivo: MotivoBloqueo; nombre: string };

/** A partir de cuántos días restantes la franja se pone en ámbar y ofrece contratar. */
export const DIAS_AVISO_URGENTE = 7;

const motivoDe = (estado: string): MotivoBloqueo =>
  estado === "suspendida" ? "suspendida" : estado === "baja" ? "baja" : "prueba_vencida";

export function vistaEstado(e: EstadoOrganizacion | null | undefined): VistaEstado {
  // Sin dato (todavía no aplicada la función, o error de red): no se bloquea nada desde la pantalla
  if (!e) return { tipo: "normal" };
  if (!e.habilitada) {
    return e.soporte
      ? { tipo: "soporte_en_bloqueada", motivo: motivoDe(e.estado), nombre: e.nombre }
      : { tipo: "bloqueada", motivo: motivoDe(e.estado), nombre: e.nombre };
  }
  if (e.estado === "prueba" && e.dias_restantes !== null && e.dias_restantes !== undefined) {
    return { tipo: "prueba", dias: e.dias_restantes, urgente: e.dias_restantes <= DIAS_AVISO_URGENTE };
  }
  return { tipo: "normal" };
}

/** Quién puede contratar o hablar del servicio: el resto ve "consultá con tu empresa". */
export const puedeContratar = (rol: string | null | undefined) => rol === "admin" || rol === "rrhh";

export function textoDiasPrueba(dias: number) {
  if (dias <= 0) return "Tu prueba gratis termina hoy";
  if (dias === 1) return "Te queda 1 día de prueba gratis";
  return `Te quedan ${dias} días de prueba gratis`;
}

export function textosBloqueo(motivo: MotivoBloqueo, nombre: string, contrata: boolean) {
  const titulo = {
    prueba_vencida: "Terminó la prueba gratis",
    suspendida: `${nombre} está suspendida`,
    baja: `${nombre} fue dada de baja`,
  }[motivo];
  const detalle = !contrata
    ? "Por ahora no se puede usar TotalRH en esta empresa. Consultá con Recursos Humanos."
    : {
        prueba_vencida: `Los datos de ${nombre} quedan guardados. Escribinos para contratar y lo habilitamos en el día.`,
        suspendida: "Los datos quedan guardados. Escribinos para saber el motivo y reactivarla.",
        baja: "Si fue un error o querés volver, escribinos.",
      }[motivo];
  return { titulo, detalle };
}
