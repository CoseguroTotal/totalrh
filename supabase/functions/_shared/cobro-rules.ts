// Reglas del cobro con Mercado Pago (etapa 3). Lógica pura: sin base ni red, para poder probarla.
// La usan cobro-suscribir, cobro-webhook, cobro-diario y _shared/cobro-mp.ts.
import { escaparHtml, plantilla, type Email } from "./alta-empresa-rules.ts";

export const MP_API = "https://api.mercadopago.com";
/** Donde el pagador cambia la tarjeta o ve sus débitos: su propia cuenta de Mercado Pago. */
export const MP_MIS_SUSCRIPCIONES = "https://www.mercadopago.com.ar/subscriptions";
export const DIAS_GRACIA = 15; // igual que cobro_dias_gracia() en la base
export const AVISOS_GRACIA = [1, 7, 13];
export const AVISOS_PRUEBA = [7, 3, 1];
const DIA_MS = 86_400_000;

export type EstadoSuscripcion = "pendiente" | "autorizada" | "pausada" | "cancelada";
export type EstadoPago = "aprobado" | "pendiente" | "rechazado" | "devuelto";

/** Estado de una suscripción (preapproval) de Mercado Pago en el nuestro. Null si es desconocido. */
export function estadoSuscripcion(mp: unknown): EstadoSuscripcion | null {
  return ({ pending: "pendiente", authorized: "autorizada", paused: "pausada", cancelled: "cancelada" } as const)[
    String(mp) as "pending"
  ] ?? null;
}

/** Estado de un pago de Mercado Pago en el nuestro. Null si es desconocido. */
export function estadoPago(mp: unknown): EstadoPago | null {
  switch (String(mp)) {
    case "approved": return "aprobado";
    case "pending": case "in_process": case "authorized": case "in_mediation": return "pendiente";
    case "rejected": case "cancelled": return "rechazado";
    case "refunded": case "charged_back": return "devuelto";
    default: return null;
  }
}

// ── Firma de los avisos (webhooks) ──
// Mercado Pago firma con HMAC-SHA256 el texto "id:{data.id};request-id:{x-request-id};ts:{ts};"
// y manda "ts=...,v1=<hex>" en x-signature. Las partes que no vienen se omiten del texto.

export function leerFirma(header: string | null): { ts: string; v1: string } | null {
  if (!header) return null;
  let ts = "", v1 = "";
  for (const parte of header.split(",")) {
    const i = parte.indexOf("=");
    if (i < 0) continue;
    const k = parte.slice(0, i).trim(), v = parte.slice(i + 1).trim();
    if (k === "ts") ts = v;
    else if (k === "v1") v1 = v.toLowerCase();
  }
  return ts && /^[0-9a-f]{64}$/.test(v1) ? { ts, v1 } : null;
}

export function textoFirmado(dataId: string | null, requestId: string | null, ts: string) {
  const id = dataId && /^[a-z0-9]+$/i.test(dataId) ? dataId.toLowerCase() : dataId;
  return `${id ? `id:${id};` : ""}${requestId ? `request-id:${requestId};` : ""}ts:${ts};`;
}

async function hmacHex(secreto: string, texto: string) {
  const enc = new TextEncoder();
  const clave = await crypto.subtle.importKey("raw", enc.encode(secreto), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const firma = await crypto.subtle.sign("HMAC", clave, enc.encode(texto));
  return Array.from(new Uint8Array(firma), (b) => b.toString(16).padStart(2, "0")).join("");
}

/** Compara sin cortar en la primera diferencia, para no dar pistas por el tiempo de respuesta. */
function igualesSinFiltrarTiempo(a: string, b: string) {
  if (a.length !== b.length) return false;
  let dif = 0;
  for (let i = 0; i < a.length; i++) dif |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return dif === 0;
}

export async function firmaValida(
  secreto: string, header: string | null, requestId: string | null, dataId: string | null,
): Promise<boolean> {
  const f = leerFirma(header);
  if (!secreto || !f) return false;
  return igualesSinFiltrarTiempo(await hmacHex(secreto, textoFirmado(dataId, requestId, f.ts)), f.v1);
}

/** Para las pruebas: arma el x-signature que mandaría Mercado Pago. */
export async function firmar(secreto: string, dataId: string | null, requestId: string | null, ts: string) {
  return `ts=${ts},v1=${await hmacHex(secreto, textoFirmado(dataId, requestId, ts))}`;
}

// ── Avisos recibidos ──

export type TipoAviso = "suscripcion" | "cobro_suscripcion" | "pago";
export interface Aviso { evento: string; tipo: TipoAviso; dataId: string }

const TIPOS: Record<string, TipoAviso> = {
  subscription_preapproval: "suscripcion",
  preapproval: "suscripcion",
  subscription_authorized_payment: "cobro_suscripcion",
  authorized_payment: "cobro_suscripcion",
  payment: "pago",
};

/**
 * Lee un aviso de Mercado Pago (cuerpo y parámetros de la URL). Null si no es de un tipo que atendemos.
 * El evento identifica el aviso para no procesarlo dos veces: los reintentos de Mercado Pago repiten el id.
 */
export function leerAviso(body: unknown, params: URLSearchParams, requestId: string | null): Aviso | null {
  const b = (body && typeof body === "object" ? body : {}) as Record<string, unknown>;
  const data = (b.data && typeof b.data === "object" ? b.data : {}) as Record<string, unknown>;
  const tipoMp = String(b.type ?? params.get("type") ?? params.get("topic") ?? "");
  const tipo = TIPOS[tipoMp];
  const dataId = String(params.get("data.id") ?? data.id ?? params.get("id") ?? "").trim();
  if (!tipo || !/^[A-Za-z0-9_-]{1,64}$/.test(dataId)) return null;
  const idAviso = String(b.id ?? requestId ?? "").trim();
  const evento = `${tipoMp}:${dataId}:${idAviso || "sin-id"}`.slice(0, 200);
  return { evento, tipo, dataId };
}

// ── Contratar ──

export interface OrgCobro {
  id: string; nombre: string; estado: string; origen: string | null;
  prueba_hasta: string | null; pago_hasta: string | null;
}
export interface Tramo { tramo_id: string | null; desde: number | null; hasta: number | null; precio: number | string | null; empleados: number }

/** Si la organización puede contratar el débito, o el motivo por el que no. */
export function puedeContratar(org: OrgCobro): { ok: true } | { ok: false; error: string } {
  if (org.origen === "demo") return { ok: false, error: "Una demo no se contrata: creá tu empresa desde \"Probá gratis\"." };
  if (org.estado === "suspendida" || org.estado === "baja") {
    return { ok: false, error: "Tu empresa está suspendida o dada de baja. Escribinos a soporte para reactivarla." };
  }
  if (org.estado === "activa" && !org.pago_hasta) {
    return { ok: false, error: "Tu empresa ya está activa sin vencimiento. Si querés pasar al débito automático, escribinos a soporte." };
  }
  if (org.estado !== "prueba" && org.estado !== "activa") return { ok: false, error: "Tu empresa no puede contratar en este estado." };
  return { ok: true };
}

export function precioDe(t: Tramo | null): number {
  const p = Number(t?.precio ?? 0);
  return Number.isFinite(p) && p > 0 ? Math.round(p * 100) / 100 : 0;
}

export function nombreTramo(t: Pick<Tramo, "desde" | "hasta">) {
  const desde = t.desde ?? 0;
  if (t.hasta == null) return `Más de ${Math.max(0, desde - 1)} empleados`;
  return desde > 1 ? `De ${desde} a ${t.hasta} empleados` : `Hasta ${t.hasta} empleados`;
}

/**
 * Cuándo hace Mercado Pago el primer cobro: al terminar lo que ya tiene (la prueba o el mes pagado),
 * o enseguida si ya terminó. Mercado Pago no acepta una fecha pasada, por eso el margen.
 */
export function inicioCobro(hastaActual: string | null, ahora = new Date()): string {
  const minimo = ahora.getTime() + 5 * 60_000;
  const t = hastaActual ? Date.parse(hastaActual) : NaN;
  return new Date(Number.isFinite(t) && t > minimo ? t : minimo).toISOString();
}

/** El link para cargar la tarjeta tiene que ser de Mercado Pago: el navegador redirige ahí. */
export function esLinkMp(url: unknown): boolean {
  try {
    const u = new URL(String(url));
    return u.protocol === "https:" && /(^|\.)mercadopago\.com(\.ar)?$/.test(u.hostname);
  } catch {
    return false;
  }
}

export const EMAIL_VALIDO = /^[^\s@<>()",;:]{1,64}@[^\s@<>()",;:]{1,190}\.[a-z]{2,24}$/i;

/** Cuerpo de la suscripción (preapproval) que se crea en Mercado Pago. El precio lo calcula siempre el servidor. */
export function cuerpoSuscripcion(p: {
  org: OrgCobro; tramo: Tramo; payerEmail: string; inicio: string; volverA: string;
}) {
  return {
    reason: `TotalRH · ${p.org.nombre} · ${nombreTramo(p.tramo)}`.slice(0, 120),
    external_reference: p.org.id,
    payer_email: p.payerEmail,
    back_url: p.volverA,
    status: "pending",
    auto_recurring: {
      frequency: 1,
      frequency_type: "months",
      start_date: p.inicio,
      transaction_amount: precioDe(p.tramo),
      currency_id: "ARS",
    },
  };
}

// ── Avisos por email ──

/** Día de gracia en que está (1 = el primer día sin pago), o null si está al día o ya venció. */
export function diaDeGracia(pagoHasta: string | null, ahora = new Date()): number | null {
  if (!pagoHasta) return null;
  const pasado = ahora.getTime() - Date.parse(pagoHasta);
  if (!(pasado > 0)) return null;
  const dia = Math.floor(pasado / DIA_MS) + 1;
  return dia <= DIAS_GRACIA ? dia : null;
}

/** Días que le quedan a la prueba, contando el de hoy (null si ya terminó). */
export function diasDePrueba(pruebaHasta: string | null, ahora = new Date()): number | null {
  if (!pruebaHasta) return null;
  const falta = Date.parse(pruebaHasta) - ahora.getTime();
  return falta > 0 ? Math.ceil(falta / DIA_MS) : null;
}

export function fechaAr(iso: string | null) {
  if (!iso) return "";
  return new Intl.DateTimeFormat("es-AR", { timeZone: "America/Argentina/Buenos_Aires", day: "2-digit", month: "2-digit", year: "numeric" })
    .format(new Date(iso));
}

export function pesos(n: number) {
  return new Intl.NumberFormat("es-AR", { style: "currency", currency: "ARS", maximumFractionDigits: 2 }).format(n);
}

const pie = (appUrl: string) =>
  `<p style="margin:16px 0 0"><a href="${appUrl}/suscripcion" style="color:#26A69A">Ver la suscripción en TotalRH</a></p>`;

/** debitoActivo: el débito sigue y falló el cobro; si no, la empresa lo dio de baja (o nunca lo tuvo). */
export function emailGracia(empresa: string, dia: number, pagoHasta: string, appUrl: string, debitoActivo: boolean): Email {
  const quedan = DIAS_GRACIA - dia + 1;
  const bloqueo = fechaAr(new Date(Date.parse(pagoHasta) + DIAS_GRACIA * DIA_MS).toISOString());
  const linea = debitoActivo
    ? `No pudimos cobrar la suscripción de ${empresa}. El servicio estaba pago hasta el ${fechaAr(pagoHasta)}.`
    : `${empresa} no tiene el débito automático activo. El servicio estaba pago hasta el ${fechaAr(pagoHasta)}.`;
  const accion = `Te quedan ${quedan} ${quedan === 1 ? "día" : "días"}: si no se acredita un pago, el ${bloqueo} el acceso se bloquea (los datos se conservan). ` +
    (debitoActivo ? "Revisá la tarjeta en Mercado Pago o volvé a contratar desde TotalRH." : "Para seguir, contratá el débito desde TotalRH.");
  return {
    subject: quedan <= 3 ? `Último aviso: el acceso a TotalRH se bloquea el ${bloqueo}` : "No pudimos cobrar tu suscripción de TotalRH",
    html: plantilla("TotalRH — Pago pendiente", `
      <p style="margin:0 0 16px">${escaparHtml(linea)}</p>
      <p style="margin:0 0 16px">${escaparHtml(accion)}</p>
      <p style="margin:0"><a href="${MP_MIS_SUSCRIPCIONES}" style="color:#26A69A">Revisar la tarjeta en Mercado Pago</a></p>${pie(appUrl)}`),
    text: `${linea}\n\n${accion}\n\nMercado Pago: ${MP_MIS_SUSCRIPCIONES}\nTotalRH: ${appUrl}/suscripcion`,
  };
}

export function emailPrueba(empresa: string, dias: number, pruebaHasta: string, appUrl: string): Email {
  const cuando = dias === 1 ? "mañana" : `en ${dias} días`;
  const linea = `La prueba gratis de ${empresa} termina ${cuando}, el ${fechaAr(pruebaHasta)}.`;
  const accion = "Para seguir usando TotalRH sin cortes, contratá el débito automático: el primer cobro se hace cuando termina la prueba, así no perdés días.";
  return {
    subject: `Tu prueba de TotalRH termina ${cuando}`,
    html: plantilla("TotalRH — Tu prueba termina pronto", `
      <p style="margin:0 0 16px">${escaparHtml(linea)}</p>
      <p style="margin:0">${escaparHtml(accion)}</p>${pie(appUrl)}`),
    text: `${linea}\n\n${accion}\n\n${appUrl}/suscripcion`,
  };
}

export function emailCambioMonto(empresa: string, antes: number, ahora: number, tramo: Pick<Tramo, "desde" | "hasta">, appUrl: string): Email {
  const linea = `La suscripción de ${empresa} pasa al tramo "${nombreTramo(tramo)}". Desde el próximo cobro, el débito mensual es de ${pesos(ahora)} (antes ${pesos(antes)}).`;
  const nota = "El monto se calcula con los empleados activos de la empresa y los precios vigentes.";
  return {
    subject: "Cambió el monto de tu suscripción de TotalRH",
    html: plantilla("TotalRH — Cambio en tu suscripción", `
      <p style="margin:0 0 16px">${escaparHtml(linea)}</p>
      <p style="margin:0;font-size:13px;color:#61737a">${escaparHtml(nota)}</p>${pie(appUrl)}`),
    text: `${linea}\n\n${nota}\n\n${appUrl}/suscripcion`,
  };
}
