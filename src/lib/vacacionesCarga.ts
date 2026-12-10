// Carga de vacaciones por RRHH (lógica pura, testeada en src/test/vacacionesCarga.test.ts).
import { fechaLocal } from "@/lib/vacacionesCalendario";
import { vacacionVigente } from "@/lib/vacacionesEstados";

/** Roles que pueden cargar vacaciones a un empleado (los mismos que is_manager() en la base). */
export const ROLES_CARGAN_VACACIONES = ["admin", "gerente", "rrhh"];

export const puedeCargarVacaciones = (rol: string | null | undefined) => !!rol && ROLES_CARGAN_VACACIONES.includes(rol);

export interface VacacionExistente { id?: string; fecha_desde: string; fecha_hasta: string; estado: string; periodo_anual?: string; dias_solicitados?: number }

/** Días corridos entre dos fechas, ambas incluidas. */
export function diasCorridos(desde: string, hasta: string) {
  if (!desde || !hasta) return 0;
  const d = Math.round((fechaLocal(hasta).getTime() - fechaLocal(desde).getTime()) / 86_400_000) + 1;
  return d > 0 ? d : 0;
}

/** Período sugerido: el año de inicio de las vacaciones. */
export const periodoSugerido = (desde: string) => (desde ? desde.slice(0, 4) : String(new Date().getFullYear()));

/** Vacaciones vigentes (pendientes o aprobadas) que se superponen con el rango. `excluirId`: la que se está modificando. */
export function superpuestas(desde: string, hasta: string, existentes: VacacionExistente[], excluirId?: string) {
  if (!desde || !hasta) return [];
  return existentes.filter((v) => (excluirId === undefined || v.id !== excluirId) && vacacionVigente(v.estado)
    && v.fecha_desde.slice(0, 10) <= hasta && v.fecha_hasta.slice(0, 10) >= desde);
}

/** Días aprobados en un período (sin contar la que se está modificando). */
export const diasUsados = (existentes: VacacionExistente[], periodo: string, excluirId?: string) =>
  existentes.filter((v) => (excluirId === undefined || v.id !== excluirId) && v.estado === "aprobada" && v.periodo_anual === periodo)
    .reduce((s, v) => s + (v.dias_solicitados ?? 0), 0);

/** Error que impide guardar, o null si está bien. */
export function validarCarga(p: { empleadoId: string; desde: string; hasta: string; existentes: VacacionExistente[]; excluirId?: string }): string | null {
  if (!p.empleadoId) return "Elegí el empleado.";
  if (!p.desde || !p.hasta) return "Completá las fechas desde y hasta.";
  if (p.hasta < p.desde) return "La fecha hasta no puede ser anterior a la fecha desde.";
  if (diasCorridos(p.desde, p.hasta) > 60) return "El rango supera los 60 días. Revisá las fechas.";
  const choques = superpuestas(p.desde, p.hasta, p.existentes, p.excluirId);
  if (choques.length) {
    const c = choques[0];
    return `Ya tiene vacaciones ${c.estado === "aprobada" ? "aprobadas" : "en trámite"} del ${fechaLocal(c.fecha_desde).toLocaleDateString("es-AR")} al ${fechaLocal(c.fecha_hasta).toLocaleDateString("es-AR")} que se superponen.`;
  }
  return null;
}

/** Sólo se modifican las vacaciones en trámite o aprobadas (las rechazadas o canceladas quedan como registro). */
export const sePuedeModificar = (estado: string) => vacacionVigente(estado);
