// Cobro con Mercado Pago: el cliente de la API y lo que se hace con cada aviso.
// La base se usa a través de CobroDb (cobro-db.ts la implementa con Supabase), así las pruebas pueden
// correr con una base y un Mercado Pago simulados.
import {
  type Aviso, cuerpoSuscripcion, type EstadoPago, estadoPago, type EstadoSuscripcion, estadoSuscripcion, inicioCobro,
  MP_API, type OrgCobro, precioDe, type Tramo,
} from "./cobro-rules.ts";

// ── Cliente de la API ──

export class ErrorMp extends Error {
  status: number;
  constructor(status: number, mensaje: string) {
    super(mensaje);
    this.status = status;
  }
}

export interface MpCliente {
  get<T = Record<string, unknown>>(ruta: string): Promise<T>;
  post<T = Record<string, unknown>>(ruta: string, cuerpo: unknown, idempotencia: string): Promise<T>;
  put<T = Record<string, unknown>>(ruta: string, cuerpo: unknown): Promise<T>;
}

type Fetch = (url: string, init: RequestInit) => Promise<Response>;

/** El token nunca aparece en los errores: sólo el estado y el texto de Mercado Pago, que van a los logs. */
export function clienteMp(token: string, fetchImpl: Fetch = fetch): MpCliente {
  if (!token) throw new Error("MP_ACCESS_TOKEN no está configurado");
  const llamar = async (metodo: string, ruta: string, cuerpo?: unknown, idem?: string) => {
    const headers: Record<string, string> = { Authorization: `Bearer ${token}`, "Content-Type": "application/json" };
    if (idem) headers["X-Idempotency-Key"] = idem;
    const res = await fetchImpl(`${MP_API}${ruta}`, {
      method: metodo, headers, body: cuerpo === undefined ? undefined : JSON.stringify(cuerpo), signal: AbortSignal.timeout(15_000),
    });
    const texto = await res.text();
    if (!res.ok) throw new ErrorMp(res.status, `Mercado Pago ${metodo} ${ruta.split("?")[0]} [${res.status}]: ${texto.slice(0, 300)}`);
    return texto ? JSON.parse(texto) : {};
  };
  return {
    get: (ruta) => llamar("GET", ruta),
    post: (ruta, cuerpo, idem) => llamar("POST", ruta, cuerpo, idem),
    put: (ruta, cuerpo) => llamar("PUT", ruta, cuerpo),
  };
}

const ruta = (base: string, id: string) => `${base}/${encodeURIComponent(id)}`;

// ── Base ──

export interface Suscripcion {
  organizacion_id: string;
  mp_preapproval_id: string | null;
  estado: EstadoSuscripcion;
  tramo_id: string | null;
  monto: number | null;
  payer_email: string | null;
  proximo_cobro: string | null;
  actualizada: string;
}

export interface PagoMp { mp_pago_id: string; monto: number; estado: EstadoPago; fecha: string | null }

export interface CobroDb {
  organizacion(org: string): Promise<OrgCobro | null>;
  tramo(org: string): Promise<Tramo | null>;
  suscripcionDeOrg(org: string): Promise<Suscripcion | null>;
  suscripcionPorMp(id: string): Promise<Suscripcion | null>;
  /** Crea o actualiza la fila de la organización. */
  guardarSuscripcion(org: string, datos: Partial<Omit<Suscripcion, "organizacion_id" | "actualizada">>): Promise<void>;
  activarPorSuscripcion(org: string): Promise<void>;
  registrarPago(org: string, pago: PagoMp): Promise<Record<string, unknown>>;
  /** "nuevo" si hay que procesarlo; "repetido" si ya se procesó antes. */
  abrirEvento(id: string, tipo: string, dataId: string): Promise<"nuevo" | "repetido">;
  cerrarEvento(id: string, resultado: string): Promise<void>;
}

// ── Suscripciones ──

interface PreapprovalMp {
  id?: string; status?: string; external_reference?: string | null; payer_email?: string | null;
  next_payment_date?: string | null; init_point?: string;
  auto_recurring?: { transaction_amount?: number };
}

const num = (v: unknown) => (Number.isFinite(Number(v)) ? Number(v) : null);

/**
 * Trae la suscripción de Mercado Pago y deja la nuestra igual. Sólo la acepta si coincide con la que
 * guardamos para esa organización (el id y la external_reference). Si quedó autorizada, activa la empresa.
 */
export async function sincronizarSuscripcion(db: CobroDb, mp: MpCliente, preapprovalId: string): Promise<string> {
  const p = await mp.get<PreapprovalMp>(ruta("/preapproval", preapprovalId));
  const nuestra = await db.suscripcionPorMp(preapprovalId);
  if (!nuestra || !p.id || p.id !== preapprovalId || p.external_reference !== nuestra.organizacion_id) {
    return "ignorado: la suscripción no es nuestra";
  }
  const estado = estadoSuscripcion(p.status);
  if (!estado) return `ignorado: estado ${String(p.status)}`;
  await db.guardarSuscripcion(nuestra.organizacion_id, {
    estado,
    monto: num(p.auto_recurring?.transaction_amount) ?? nuestra.monto,
    proximo_cobro: p.next_payment_date ?? nuestra.proximo_cobro,
  });
  if (estado === "autorizada") await db.activarPorSuscripcion(nuestra.organizacion_id);
  return `suscripción ${estado}`;
}

interface CobroAutorizadoMp {
  id?: number | string; preapproval_id?: string; external_reference?: string | null; transaction_amount?: number;
  date_created?: string; debit_date?: string | null; payment?: { id?: number | string; status?: string } | null;
}

interface PagoApiMp {
  id?: number | string; status?: string; transaction_amount?: number; date_approved?: string | null; date_created?: string;
  external_reference?: string | null; metadata?: Record<string, unknown> | null;
  point_of_interaction?: { transaction_data?: { subscription_id?: string | null } | null } | null;
}

/** Registra un pago de una suscripción nuestra. Antes sincroniza la suscripción, para activar la empresa primero. */
async function registrarDeSuscripcion(
  db: CobroDb, mp: MpCliente, preapprovalId: string, referencia: string | null | undefined, pago: PagoMp,
): Promise<string> {
  let sus = await db.suscripcionPorMp(preapprovalId);
  if (!sus) return "ignorado: la suscripción no es nuestra";
  if (referencia && referencia !== sus.organizacion_id) return "ignorado: la referencia no coincide";
  if (sus.estado !== "autorizada") {
    await sincronizarSuscripcion(db, mp, preapprovalId);
    sus = (await db.suscripcionPorMp(preapprovalId)) ?? sus;
  }
  const r = await db.registrarPago(sus.organizacion_id, pago);
  return `pago ${pago.estado}${r.extendio ? " (extendió el servicio)" : ""}`;
}

/** Aviso de un cobro de la suscripción (authorized_payment). */
export async function procesarCobroSuscripcion(db: CobroDb, mp: MpCliente, id: string): Promise<string> {
  const c = await mp.get<CobroAutorizadoMp>(ruta("/authorized_payments", id));
  if (!c.preapproval_id) return "ignorado: sin suscripción";
  const pagoId = c.payment?.id;
  const estado = estadoPago(c.payment?.status);
  // Programado o en reintento todavía no tiene pago: llegará otro aviso
  if (pagoId == null || !estado) return "sin pago todavía";
  return registrarDeSuscripcion(db, mp, c.preapproval_id, c.external_reference, {
    mp_pago_id: String(pagoId), monto: num(c.transaction_amount) ?? 0, estado, fecha: c.debit_date ?? c.date_created ?? null,
  });
}

/** Aviso de un pago suelto: sólo interesa si es de una de nuestras suscripciones. */
export async function procesarPago(db: CobroDb, mp: MpCliente, id: string): Promise<string> {
  const p = await mp.get<PagoApiMp>(ruta("/v1/payments", id));
  const preapproval = String(p.metadata?.preapproval_id ?? p.point_of_interaction?.transaction_data?.subscription_id ?? "");
  const estado = estadoPago(p.status);
  if (!preapproval) return "ignorado: no es de una suscripción";
  if (p.id == null || !estado) return "ignorado: pago incompleto";
  return registrarDeSuscripcion(db, mp, preapproval, p.external_reference, {
    mp_pago_id: String(p.id), monto: num(p.transaction_amount) ?? 0, estado, fecha: p.date_approved ?? p.date_created ?? null,
  });
}

/**
 * Atiende un aviso ya verificado: descarta los repetidos y vuelve a consultar el estado real en Mercado Pago.
 * Si algo falla, el evento queda abierto y el error sube, para que Mercado Pago reintente.
 */
export async function atenderAviso(db: CobroDb, mp: MpCliente, aviso: Aviso): Promise<string> {
  if ((await db.abrirEvento(aviso.evento, aviso.tipo, aviso.dataId)) === "repetido") return "repetido";
  const resultado = aviso.tipo === "suscripcion"
    ? await sincronizarSuscripcion(db, mp, aviso.dataId)
    : aviso.tipo === "cobro_suscripcion"
      ? await procesarCobroSuscripcion(db, mp, aviso.dataId)
      : await procesarPago(db, mp, aviso.dataId);
  await db.cerrarEvento(aviso.evento, resultado);
  return resultado;
}

// ── Lo que pide el admin ──

/** Un motivo para el admin: se le muestra tal cual. */
export class ErrorCobro extends Error {
  status: number;
  constructor(mensaje: string, status = 400) {
    super(mensaje);
    this.status = status;
  }
}

/**
 * Crea el débito en Mercado Pago (o reutiliza el pendiente si sigue igual) y devuelve el link para cargar la tarjeta.
 * El monto sale del tramo que calcula la base con los empleados reales; nunca del navegador.
 */
export async function contratar(
  db: CobroDb, mp: MpCliente, org: OrgCobro, payerEmail: string, volverA: string, ahora = new Date(),
): Promise<{ url: string; monto: number; inicio: string }> {
  const tramo = await db.tramo(org.id);
  const precio = precioDe(tramo);
  if (!tramo?.tramo_id || precio <= 0) throw new ErrorCobro("Todavía no hay un precio para tu cantidad de empleados. Escribinos a soporte.");
  const actual = await db.suscripcionDeOrg(org.id);
  if (actual && (actual.estado === "autorizada" || actual.estado === "pausada")) {
    throw new ErrorCobro("Ya tenés el débito automático activo. Para cambiar la tarjeta, hacelo desde tu cuenta de Mercado Pago.", 409);
  }
  // Un pendiente con el mismo monto y email se reutiliza; si cambió algo, se cancela y se crea otro
  if (actual?.estado === "pendiente" && actual.mp_preapproval_id) {
    const p = await mp.get<PreapprovalMp>(ruta("/preapproval", actual.mp_preapproval_id)).catch(() => null);
    const igual = p?.status === "pending" && p.init_point && Number(actual.monto) === precio &&
      (actual.payer_email ?? "").toLowerCase() === payerEmail.toLowerCase();
    if (igual) return { url: p!.init_point!, monto: precio, inicio: actual.proximo_cobro ?? "" };
    if (p?.status === "authorized") {
      await sincronizarSuscripcion(db, mp, actual.mp_preapproval_id);
      throw new ErrorCobro("El débito ya quedó autorizado.", 409);
    }
  }
  // Freno a los clics repetidos: cada intento crea una suscripción en Mercado Pago
  if (actual && ahora.getTime() - Date.parse(actual.actualizada) < 20_000) {
    throw new ErrorCobro("Esperá unos segundos antes de volver a intentar.", 429);
  }
  if (actual?.estado === "pendiente" && actual.mp_preapproval_id) await cancelarEnMp(mp, actual.mp_preapproval_id);
  const inicio = inicioCobro(org.estado === "prueba" ? org.prueba_hasta : org.pago_hasta, ahora);
  const creada = await mp.post<PreapprovalMp>("/preapproval", cuerpoSuscripcion({ org, tramo, payerEmail, inicio, volverA }),
    crypto.randomUUID());
  if (!creada.id || !creada.init_point) throw new Error("Mercado Pago no devolvió la suscripción");
  await db.guardarSuscripcion(org.id, {
    mp_preapproval_id: creada.id, estado: "pendiente", tramo_id: tramo.tramo_id, monto: precio,
    payer_email: payerEmail, proximo_cobro: inicio,
  });
  return { url: creada.init_point, monto: precio, inicio };
}

async function cancelarEnMp(mp: MpCliente, id: string) {
  try {
    await mp.put(ruta("/preapproval", id), { status: "cancelled" });
  } catch (e) {
    // Ya no existe en Mercado Pago: no hay nada que cancelar
    if (!(e instanceof ErrorMp && e.status === 404)) throw e;
  }
}

/**
 * Da de baja el débito: lo cancela en Mercado Pago y lo marca cancelado. La empresa sigue hasta el fin del
 * mes pagado más la gracia. Lo usan el admin, soporte y el borrado de una organización.
 */
export async function darDeBaja(db: CobroDb, mp: MpCliente | null, org: string): Promise<"cancelada" | "sin_debito"> {
  const s = await db.suscripcionDeOrg(org);
  if (!s || s.estado === "cancelada") return "sin_debito";
  if (s.mp_preapproval_id) {
    if (!mp) throw new Error("MP_ACCESS_TOKEN no está configurado: no se puede cancelar el débito");
    await cancelarEnMp(mp, s.mp_preapproval_id);
  }
  await db.guardarSuscripcion(org, { estado: "cancelada" });
  return "cancelada";
}

/**
 * Cobro diario: si el tramo o el precio cambió, actualiza el monto en Mercado Pago (se aplica desde el
 * próximo cobro). Devuelve el monto anterior y el nuevo, o null si no hubo cambio.
 */
export async function ajustarMonto(
  db: CobroDb, mp: MpCliente, s: Suscripcion,
): Promise<{ antes: number; ahora: number; tramo: Tramo } | null> {
  if (!s.mp_preapproval_id || (s.estado !== "autorizada" && s.estado !== "pausada")) return null;
  const tramo = await db.tramo(s.organizacion_id);
  const precio = precioDe(tramo);
  const antes = Number(s.monto ?? 0);
  // Sin precio para el tramo nuevo: se deja como está y lo ve soporte
  if (!tramo?.tramo_id || precio <= 0 || precio === antes) return null;
  await mp.put(ruta("/preapproval", s.mp_preapproval_id), { auto_recurring: { transaction_amount: precio, currency_id: "ARS" } });
  await db.guardarSuscripcion(s.organizacion_id, { monto: precio, tramo_id: tramo.tramo_id });
  return { antes, ahora: precio, tramo };
}
