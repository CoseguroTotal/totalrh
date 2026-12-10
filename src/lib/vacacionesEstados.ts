// Estados de una solicitud de vacaciones (enum estado_vacacion). Testeado en src/test/vacacionesCarga.test.ts.
// Circuito: Pendiente → En revisión → Preaprobada → Aprobada, o Rechazada en cualquier paso.
// Sólo "aprobada" descuenta días del saldo; las que están en trámite bloquean fechas superpuestas.
import { escaparHtml } from "@/lib/sendNotificationEmail";
import { formatoFecha } from "@/lib/vacacionesCalendario";


export type EstadoVacacion = "pendiente" | "en_revision" | "preaprobada" | "aprobada" | "rechazada" | "cancelada";

const ESTADOS: Record<EstadoVacacion, { label: string; badge: string }> = {
  pendiente: { label: "Pendiente", badge: "bg-warning/15 text-warning" },
  en_revision: { label: "En revisión", badge: "bg-info/15 text-info" },
  preaprobada: { label: "Preaprobada", badge: "bg-primary/15 text-primary" },
  aprobada: { label: "Aprobada", badge: "bg-success/15 text-success" },
  rechazada: { label: "Rechazada", badge: "bg-destructive/15 text-destructive" },
  cancelada: { label: "Cancelada", badge: "bg-muted text-muted-foreground" },
};

export const etiquetaEstadoVac = (e: string) => ESTADOS[e as EstadoVacacion]?.label ?? e;
export const badgeEstadoVac = (e: string) => ESTADOS[e as EstadoVacacion]?.badge ?? "bg-muted text-muted-foreground";

/** Todavía no se decidió: pendiente, en revisión o preaprobada. */
export const enTramite = (e: string) => e === "pendiente" || e === "en_revision" || e === "preaprobada";

/** Ocupa fechas: en trámite o aprobada. */
export const vacacionVigente = (e: string) => enTramite(e) || e === "aprobada";

/** A qué estados puede pasar RRHH una solicitud. Las aprobadas, rechazadas o canceladas ya no cambian de estado. */
export function siguientesEstados(e: string): EstadoVacacion[] {
  if (e === "pendiente") return ["en_revision", "preaprobada", "aprobada", "rechazada"];
  if (e === "en_revision") return ["pendiente", "preaprobada", "aprobada", "rechazada"];
  if (e === "preaprobada") return ["en_revision", "aprobada", "rechazada"];
  return [];
}

/** Asunto y texto del email al empleado cuando cambia el estado. */
export function avisoCambioEstado(e: string): { asunto: string; texto: string } | null {
  switch (e) {
    case "en_revision": return { asunto: "Tus vacaciones están en revisión", texto: "están <strong>en revisión</strong>" };
    case "preaprobada": return { asunto: "Tus vacaciones fueron preaprobadas", texto: "fueron <strong>preaprobadas</strong>. Falta la aprobación final" };
    case "aprobada": return { asunto: "Tus vacaciones fueron aprobadas ✅", texto: "fueron <strong>aprobadas</strong>" };
    case "rechazada": return { asunto: "Tus vacaciones fueron rechazadas", texto: "fueron <strong>rechazadas</strong>" };
    default: return null;
  }
}

/** Email al empleado por el cambio de estado, o null si ese estado no avisa. */
export function emailCambioEstado(nombre: string, desde: string, hasta: string, estado: string) {
  const a = avisoCambioEstado(estado);
  if (!a) return null;
  return {
    subject: a.asunto,
    html: `<h2>${a.asunto}</h2><p>Hola ${escaparHtml(nombre)},</p><p>Tus vacaciones del ${formatoFecha(desde)} al ${formatoFecha(hasta)} ${a.texto}.</p><p>Saludos,<br/>RRHH</p>`,
  };
}

/** Color fijo de cada estado en el calendario (mismo tono que su etiqueta). */
const COLOR_ESTADO: Record<EstadoVacacion, string> = {
  pendiente: "#d97706",   // ámbar
  en_revision: "#0284c7", // celeste
  preaprobada: "#7c3aed", // violeta
  aprobada: "#059669",    // verde
  rechazada: "#dc2626",
  cancelada: "#6b7280",
};
export const colorEstadoVac = (e: string) => COLOR_ESTADO[e as EstadoVacacion] ?? "#6b7280";

/** Estados que se ven en el calendario, en el orden de la referencia. */
export const ESTADOS_CALENDARIO: EstadoVacacion[] = ["pendiente", "en_revision", "preaprobada", "aprobada"];
