import { describe, it, expect } from "vitest";
import {
  cuerpoSuscripcion, diaDeGracia, diasDePrueba, emailCambioMonto, emailGracia, emailPrueba, esLinkMp, estadoPago,
  estadoSuscripcion, firmaValida, firmar, inicioCobro, leerAviso, leerFirma, nombreTramo, precioDe, puedeContratar,
  textoFirmado, type OrgCobro, type Tramo,
} from "../../supabase/functions/_shared/cobro-rules";
import {
  ajustarMonto, atenderAviso, contratar, darDeBaja, ErrorCobro, ErrorMp, type CobroDb, type MpCliente, type PagoMp,
  type Suscripcion,
} from "../../supabase/functions/_shared/cobro-mp";

const ORG = "aaaaaaaa-0000-4000-8000-000000000001";
const OTRA = "bbbbbbbb-0000-4000-8000-000000000002";
const DIA = 86_400_000;
const ahora = new Date("2026-12-17T15:00:00Z");
const en = (dias: number) => new Date(ahora.getTime() + dias * DIA).toISOString();

const org = (o: Partial<OrgCobro> = {}): OrgCobro => ({
  id: ORG, nombre: "Acme SA", estado: "prueba", origen: "registro", prueba_hasta: en(10), pago_hasta: null, ...o,
});
const tramo = (precio: number, desde = 11, hasta: number | null = 25): Tramo => ({ tramo_id: "t-" + desde, desde, hasta, precio, empleados: 12 });

describe("cobro: estados de Mercado Pago", () => {
  it("traduce suscripciones y pagos; lo desconocido queda en null", () => {
    expect(estadoSuscripcion("authorized")).toBe("autorizada");
    expect(estadoSuscripcion("cancelled")).toBe("cancelada");
    expect(estadoSuscripcion("otra")).toBeNull();
    expect(estadoPago("approved")).toBe("aprobado");
    expect(estadoPago("in_process")).toBe("pendiente");
    expect(estadoPago("rejected")).toBe("rechazado");
    expect(estadoPago("charged_back")).toBe("devuelto");
    expect(estadoPago(undefined)).toBeNull();
  });
});

describe("cobro: firma de los avisos", () => {
  const secreto = "secreto-de-prueba";
  it("arma el texto como Mercado Pago, en minúsculas y sin las partes que faltan", () => {
    expect(textoFirmado("ABC123", "req-1", "1700")).toBe("id:abc123;request-id:req-1;ts:1700;");
    expect(textoFirmado(null, "req-1", "1700")).toBe("request-id:req-1;ts:1700;");
    expect(textoFirmado("123", null, "1700")).toBe("id:123;ts:1700;");
  });
  it("lee el encabezado y rechaza uno mal formado", () => {
    expect(leerFirma(`ts=1700, v1=${"a".repeat(64)}`)).toEqual({ ts: "1700", v1: "a".repeat(64) });
    expect(leerFirma("ts=1700,v1=corto")).toBeNull();
    expect(leerFirma(null)).toBeNull();
  });
  it("acepta la firma correcta y rechaza cualquier cambio", async () => {
    const f = await firmar(secreto, "123", "req-1", "1700");
    expect(await firmaValida(secreto, f, "req-1", "123")).toBe(true);
    expect(await firmaValida(secreto, f, "req-1", "124")).toBe(false);
    expect(await firmaValida(secreto, f, "req-2", "123")).toBe(false);
    expect(await firmaValida("otro", f, "req-1", "123")).toBe(false);
    expect(await firmaValida("", f, "req-1", "123")).toBe(false);
    expect(await firmaValida(secreto, f.replace("ts=1700", "ts=1701"), "req-1", "123")).toBe(false);
  });
});

describe("cobro: avisos recibidos", () => {
  it("reconoce los tipos que atendemos y arma un id estable para los reintentos", () => {
    const a = leerAviso({ id: 99, type: "subscription_authorized_payment", data: { id: "7001" } }, new URLSearchParams(), "r1");
    expect(a).toEqual({ evento: "subscription_authorized_payment:7001:99", tipo: "cobro_suscripcion", dataId: "7001" });
    const b = leerAviso({}, new URLSearchParams("type=subscription_preapproval&data.id=pre1"), "r2");
    expect(b?.tipo).toBe("suscripcion");
    expect(b?.evento).toBe("subscription_preapproval:pre1:r2");
  });
  it("ignora otros tipos y ids raros", () => {
    expect(leerAviso({ type: "merchant_order", data: { id: "1" } }, new URLSearchParams(), "r")).toBeNull();
    expect(leerAviso({ type: "payment", data: { id: "1;DROP" } }, new URLSearchParams(), "r")).toBeNull();
    expect(leerAviso(null, new URLSearchParams(), null)).toBeNull();
  });
});

describe("cobro: contratar", () => {
  it("sólo prueba o activa con vencimiento; nunca una demo, suspendida, de baja o activa a mano", () => {
    expect(puedeContratar(org()).ok).toBe(true);
    expect(puedeContratar(org({ estado: "activa", pago_hasta: en(-3) })).ok).toBe(true);
    expect(puedeContratar(org({ origen: "demo" })).ok).toBe(false);
    expect(puedeContratar(org({ estado: "suspendida" })).ok).toBe(false);
    expect(puedeContratar(org({ estado: "baja" })).ok).toBe(false);
    expect(puedeContratar(org({ estado: "activa", pago_hasta: null })).ok).toBe(false);
  });
  it("el primer cobro es al terminar la prueba o el mes pagado, nunca en el pasado", () => {
    expect(inicioCobro(en(10), ahora)).toBe(en(10));
    expect(inicioCobro(en(-2), ahora)).toBe(new Date(ahora.getTime() + 5 * 60_000).toISOString());
    expect(inicioCobro(null, ahora)).toBe(new Date(ahora.getTime() + 5 * 60_000).toISOString());
  });
  it("el precio sale del tramo; sin precio no se puede contratar", () => {
    expect(precioDe(tramo(25000))).toBe(25000);
    expect(precioDe(tramo(0))).toBe(0);
    expect(precioDe({ ...tramo(0), precio: "18999.999" })).toBe(19000);
    expect(precioDe(null)).toBe(0);
  });
  it("nombra los tramos", () => {
    expect(nombreTramo({ desde: 0, hasta: 10 })).toBe("Hasta 10 empleados");
    expect(nombreTramo({ desde: 11, hasta: 25 })).toBe("De 11 a 25 empleados");
    expect(nombreTramo({ desde: 101, hasta: null })).toBe("Más de 100 empleados");
  });
  it("arma la suscripción mensual en pesos con la organización como referencia", () => {
    const c = cuerpoSuscripcion({ org: org(), tramo: tramo(25000), payerEmail: "pagos@acme.com", inicio: en(10), volverA: "https://x/suscripcion" });
    expect(c.external_reference).toBe(ORG);
    expect(c.auto_recurring).toEqual({ frequency: 1, frequency_type: "months", start_date: en(10), transaction_amount: 25000, currency_id: "ARS" });
    expect(c.status).toBe("pending");
  });
  it("sólo acepta links de Mercado Pago", () => {
    expect(esLinkMp("https://www.mercadopago.com.ar/subscriptions/checkout?preapproval_id=1")).toBe(true);
    expect(esLinkMp("https://sandbox.mercadopago.com.ar/x")).toBe(true);
    expect(esLinkMp("http://www.mercadopago.com.ar/x")).toBe(false);
    expect(esLinkMp("https://mercadopago.com.ar.evil.com/x")).toBe(false);
    expect(esLinkMp("javascript:alert(1)")).toBe(false);
  });
});

describe("cobro: avisos por email", () => {
  it("cuenta los días de gracia y de prueba", () => {
    expect(diaDeGracia(en(1), ahora)).toBeNull();
    expect(diaDeGracia(en(-0.5), ahora)).toBe(1);
    expect(diaDeGracia(en(-6.5), ahora)).toBe(7);
    expect(diaDeGracia(en(-15.5), ahora)).toBeNull();
    expect(diaDeGracia(null, ahora)).toBeNull();
    expect(diasDePrueba(en(6.5), ahora)).toBe(7);
    expect(diasDePrueba(en(0.2), ahora)).toBe(1);
    expect(diasDePrueba(en(-1), ahora)).toBeNull();
  });
  it("escapa el nombre de la empresa y distingue el cobro fallido de la baja", () => {
    const malo = "<script>x</script>";
    for (const e of [emailGracia(malo, 1, en(-1), "https://app", true), emailPrueba(malo, 3, en(3), "https://app"),
      emailCambioMonto(malo, 10000, 20000, { desde: 26, hasta: 50 }, "https://app")]) {
      expect(e.html).not.toContain("<script>");
      expect(e.html).toContain("&lt;script&gt;");
    }
    expect(emailGracia("Acme", 1, en(-1), "https://app", true).text).toContain("No pudimos cobrar");
    expect(emailGracia("Acme", 1, en(-1), "https://app", false).text).toContain("no tiene el débito automático activo");
    expect(emailGracia("Acme", 13, en(-13), "https://app", true).subject).toMatch(/^Último aviso/);
    expect(emailPrueba("Acme", 1, en(1), "https://app").subject).toContain("mañana");
  });
});

// ── Flujo con una base y un Mercado Pago simulados ──

interface Estado {
  orgs: Map<string, OrgCobro>;
  tramo: Tramo | null;
  subs: Map<string, Suscripcion>;
  pagos: (PagoMp & { org: string })[];
  eventos: Map<string, string | null>;
  activadas: string[];
}

function baseFalsa(e: Estado, reloj = () => ahora): CobroDb {
  return {
    organizacion: async (id) => e.orgs.get(id) ?? null,
    tramo: async () => e.tramo,
    suscripcionDeOrg: async (id) => e.subs.get(id) ?? null,
    suscripcionPorMp: async (id) => [...e.subs.values()].find((s) => s.mp_preapproval_id === id) ?? null,
    guardarSuscripcion: async (id, d) => {
      const previa = e.subs.get(id) ?? {
        organizacion_id: id, mp_preapproval_id: null, estado: "pendiente", tramo_id: null, monto: null, payer_email: null, proximo_cobro: null, actualizada: "",
      };
      e.subs.set(id, { ...previa, ...d, actualizada: reloj().toISOString() } as Suscripcion);
    },
    activarPorSuscripcion: async (id) => { e.activadas.push(id); },
    registrarPago: async (id, p) => {
      const previo = e.pagos.find((x) => x.mp_pago_id === p.mp_pago_id);
      if (previo && previo.org !== id) throw new Error("El pago es de otra organización");
      if (previo) previo.estado = p.estado; else e.pagos.push({ ...p, org: id });
      return { extendio: p.estado === "aprobado" };
    },
    abrirEvento: async (id) => {
      if (e.eventos.has(id) && e.eventos.get(id)) return "repetido";
      e.eventos.set(id, null);
      return "nuevo";
    },
    cerrarEvento: async (id, r) => { e.eventos.set(id, r); },
  };
}

interface Llamada { metodo: string; ruta: string; cuerpo?: unknown }

function mpFalso(recursos: Record<string, unknown>, llamadas: Llamada[] = []): MpCliente {
  let n = 0;
  const buscar = (ruta: string) => {
    if (!(ruta in recursos)) throw new ErrorMp(404, `no existe ${ruta}`);
    return recursos[ruta] as never;
  };
  return {
    get: async (ruta) => { llamadas.push({ metodo: "GET", ruta }); return buscar(ruta); },
    post: async (ruta, cuerpo) => {
      llamadas.push({ metodo: "POST", ruta, cuerpo });
      const id = `pre${++n}`;
      const r = { id, status: "pending", init_point: `https://www.mercadopago.com.ar/subscriptions/checkout?preapproval_id=${id}`, ...(cuerpo as object) };
      recursos[`/preapproval/${id}`] = r;
      return r as never;
    },
    put: async (ruta, cuerpo) => {
      llamadas.push({ metodo: "PUT", ruta, cuerpo });
      const r = buscar(ruta) as Record<string, unknown>;
      Object.assign(r, cuerpo);
      return r as never;
    },
  };
}

function estadoInicial(): Estado {
  return { orgs: new Map([[ORG, org()]]), tramo: tramo(25000), subs: new Map(), pagos: [], eventos: new Map(), activadas: [] };
}

describe("cobro: flujo completo simulado", () => {
  it("contrata con el precio del servidor y el primer cobro al fin de la prueba", async () => {
    const e = estadoInicial(), llamadas: Llamada[] = [];
    const mp = mpFalso({}, llamadas);
    const r = await contratar(baseFalsa(e), mp, org(), "pagos@acme.com", "https://app/suscripcion", ahora);
    expect(r.monto).toBe(25000);
    expect(r.inicio).toBe(en(10));
    expect(esLinkMp(r.url)).toBe(true);
    const post = llamadas.find((l) => l.metodo === "POST")!.cuerpo as ReturnType<typeof cuerpoSuscripcion>;
    expect(post.auto_recurring.transaction_amount).toBe(25000);
    expect(post.external_reference).toBe(ORG);
    expect(e.subs.get(ORG)).toMatchObject({ estado: "pendiente", monto: 25000, mp_preapproval_id: "pre1" });
  });

  it("sin precio, con débito activo o con clics repetidos no crea nada en Mercado Pago", async () => {
    const e = estadoInicial(), llamadas: Llamada[] = [];
    e.tramo = tramo(0);
    await expect(contratar(baseFalsa(e), mpFalso({}, llamadas), org(), "a@b.com", "u", ahora)).rejects.toBeInstanceOf(ErrorCobro);
    e.tramo = tramo(25000);
    await baseFalsa(e).guardarSuscripcion(ORG, { estado: "autorizada", mp_preapproval_id: "x" });
    await expect(contratar(baseFalsa(e), mpFalso({}, llamadas), org(), "a@b.com", "u", ahora)).rejects.toMatchObject({ status: 409 });
    await baseFalsa(e).guardarSuscripcion(ORG, { estado: "cancelada" });
    await expect(contratar(baseFalsa(e), mpFalso({}, llamadas), org(), "a@b.com", "u", ahora)).rejects.toMatchObject({ status: 429 });
    expect(llamadas.filter((l) => l.metodo === "POST")).toHaveLength(0);
  });

  it("reutiliza el pendiente igual y cancela el viejo si cambió el email", async () => {
    const e = estadoInicial(), llamadas: Llamada[] = [], recursos: Record<string, unknown> = {};
    const mp = mpFalso(recursos, llamadas);
    const r1 = await contratar(baseFalsa(e), mp, org(), "pagos@acme.com", "u", ahora);
    const luego = new Date(ahora.getTime() + 60_000);
    const r2 = await contratar(baseFalsa(e, () => luego), mp, org(), "PAGOS@acme.com", "u", luego);
    expect(r2.url).toBe(r1.url);
    const r3 = await contratar(baseFalsa(e, () => luego), mp, org(), "otra@acme.com", "u", luego);
    expect(r3.url).not.toBe(r1.url);
    expect((recursos["/preapproval/pre1"] as { status: string }).status).toBe("cancelled");
    expect(e.subs.get(ORG)?.mp_preapproval_id).toBe("pre2");
  });

  it("un aviso de suscripción autorizada activa la empresa; uno ajeno no toca nada", async () => {
    const e = estadoInicial(), recursos: Record<string, unknown> = {};
    const mp = mpFalso(recursos);
    const db = baseFalsa(e);
    await contratar(db, mp, org(), "pagos@acme.com", "u", ahora);
    Object.assign(recursos["/preapproval/pre1"] as object, { status: "authorized", next_payment_date: en(10) });
    expect(await atenderAviso(db, mp, { evento: "e1", tipo: "suscripcion", dataId: "pre1" })).toBe("suscripción autorizada");
    expect(e.subs.get(ORG)?.estado).toBe("autorizada");
    expect(e.activadas).toEqual([ORG]);
    // Repetido: no se vuelve a procesar
    expect(await atenderAviso(db, mp, { evento: "e1", tipo: "suscripcion", dataId: "pre1" })).toBe("repetido");
    // Una suscripción de Mercado Pago que no es nuestra, o con otra referencia
    recursos["/preapproval/ajena"] = { id: "ajena", status: "authorized", external_reference: ORG };
    expect(await atenderAviso(db, mp, { evento: "e2", tipo: "suscripcion", dataId: "ajena" })).toMatch(/^ignorado/);
    (recursos["/preapproval/pre1"] as Record<string, unknown>).external_reference = OTRA;
    expect(await atenderAviso(db, mp, { evento: "e3", tipo: "suscripcion", dataId: "pre1" })).toMatch(/^ignorado/);
    expect(e.activadas).toEqual([ORG]);
  });

  it("un cobro aprobado activa primero y registra el pago una sola vez", async () => {
    const e = estadoInicial(), recursos: Record<string, unknown> = {};
    const mp = mpFalso(recursos);
    const db = baseFalsa(e);
    await contratar(db, mp, org(), "pagos@acme.com", "u", ahora);
    Object.assign(recursos["/preapproval/pre1"] as object, { status: "authorized" });
    recursos["/authorized_payments/900"] = { id: 900, preapproval_id: "pre1", transaction_amount: 25000, payment: { id: 5550, status: "approved" } };
    recursos["/authorized_payments/901"] = { id: 901, preapproval_id: "pre1", transaction_amount: 25000, payment: null };
    expect(await atenderAviso(db, mp, { evento: "c1", tipo: "cobro_suscripcion", dataId: "900" })).toContain("pago aprobado");
    expect(e.activadas).toEqual([ORG]);
    expect(e.pagos).toEqual([{ mp_pago_id: "5550", monto: 25000, estado: "aprobado", fecha: null, org: ORG }]);
    // El mismo pago avisado como "payment" no se duplica
    recursos["/v1/payments/5550"] = { id: 5550, status: "approved", transaction_amount: 25000, metadata: { preapproval_id: "pre1" } };
    await atenderAviso(db, mp, { evento: "p1", tipo: "pago", dataId: "5550" });
    expect(e.pagos).toHaveLength(1);
    // Un cobro programado todavía no tiene pago
    expect(await atenderAviso(db, mp, { evento: "c2", tipo: "cobro_suscripcion", dataId: "901" })).toBe("sin pago todavía");
    // Un pago que no es de una suscripción se ignora
    recursos["/v1/payments/7777"] = { id: 7777, status: "approved", transaction_amount: 1 };
    expect(await atenderAviso(db, mp, { evento: "p2", tipo: "pago", dataId: "7777" })).toMatch(/^ignorado/);
    expect(e.pagos).toHaveLength(1);
  });

  it("si Mercado Pago falla, el evento queda abierto y se reintenta", async () => {
    const e = estadoInicial();
    const db = baseFalsa(e);
    await expect(atenderAviso(db, mpFalso({}), { evento: "f1", tipo: "suscripcion", dataId: "nada" })).rejects.toBeInstanceOf(ErrorMp);
    expect(e.eventos.get("f1")).toBeNull();
    expect(await db.abrirEvento("f1", "x", "y")).toBe("nuevo");
  });

  it("la baja cancela en Mercado Pago; sin token no deja el débito andando", async () => {
    const e = estadoInicial(), recursos: Record<string, unknown> = {};
    const mp = mpFalso(recursos);
    const db = baseFalsa(e);
    expect(await darDeBaja(db, mp, ORG)).toBe("sin_debito");
    await contratar(db, mp, org(), "pagos@acme.com", "u", ahora);
    await expect(darDeBaja(db, null, ORG)).rejects.toThrow(/MP_ACCESS_TOKEN/);
    expect(e.subs.get(ORG)?.estado).toBe("pendiente");
    expect(await darDeBaja(db, mp, ORG)).toBe("cancelada");
    expect((recursos["/preapproval/pre1"] as { status: string }).status).toBe("cancelled");
    // Ya no existe en Mercado Pago: igual queda cancelada
    await db.guardarSuscripcion(ORG, { estado: "autorizada", mp_preapproval_id: "borrada" });
    expect(await darDeBaja(db, mp, ORG)).toBe("cancelada");
  });

  it("ajusta el monto cuando cambia el tramo, pero no si el tramo nuevo no tiene precio", async () => {
    const e = estadoInicial(), recursos: Record<string, unknown> = {}, llamadas: Llamada[] = [];
    const mp = mpFalso(recursos, llamadas);
    const db = baseFalsa(e);
    await contratar(db, mp, org(), "pagos@acme.com", "u", ahora);
    await db.guardarSuscripcion(ORG, { estado: "autorizada" });
    expect(await ajustarMonto(db, mp, e.subs.get(ORG)!)).toBeNull();
    e.tramo = tramo(40000, 26, 50);
    const c = await ajustarMonto(db, mp, e.subs.get(ORG)!);
    expect(c).toMatchObject({ antes: 25000, ahora: 40000 });
    expect(llamadas.at(-1)).toEqual({ metodo: "PUT", ruta: "/preapproval/pre1", cuerpo: { auto_recurring: { transaction_amount: 40000, currency_id: "ARS" } } });
    expect(e.subs.get(ORG)).toMatchObject({ monto: 40000, tramo_id: "t-26" });
    e.tramo = tramo(0, 101, null);
    expect(await ajustarMonto(db, mp, e.subs.get(ORG)!)).toBeNull();
    await db.guardarSuscripcion(ORG, { estado: "cancelada" });
    e.tramo = tramo(10000, 0, 10);
    expect(await ajustarMonto(db, mp, e.subs.get(ORG)!)).toBeNull();
  });
});
