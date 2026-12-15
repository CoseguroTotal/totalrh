import { describe, expect, it } from "vitest";
import {
  accionesDisponibles, estadoAlta, estadoVisible, filtrarOrganizaciones, formatoCuit, haceCuanto, mensajeError,
  ORG_GRUPO_DEMO, resumen, type AltaReciente, type OrganizacionSoporte,
} from "@/lib/soporteOrganizaciones";
import { ORG_DEMO, puedeBorrarOrganizacion, TEXTO_NO_BORRAR } from "../../supabase/functions/_shared/organizacion-rules";

const AHORA = new Date("2026-12-15T15:00:00-03:00").getTime();
const enDias = (d: number) => new Date(AHORA + d * 86_400_000).toISOString();

const org = (o: Partial<OrganizacionSoporte>): OrganizacionSoporte => ({
  id: "o1", nombre: "Ferretería Sur", estado: "prueba", origen: "registro", prueba_hasta: enDias(20), creada: enDias(-10),
  cuit: "30711111117", contacto_nombre: "Juan Pérez", contacto_email: "juan@ferreteria.com", suspendida_motivo: null,
  habilitada: true, empleados: 12, usuarios: 3, ultimo_ingreso: enDias(-1), ...o,
});

describe("panel de soporte: estado de cada organización", () => {
  it("prueba con días, en ámbar desde 7, y vencida en rojo", () => {
    expect(estadoVisible(org({}), AHORA)).toEqual({ texto: "En prueba · 20 días", tono: "azul" });
    expect(estadoVisible(org({ prueba_hasta: enDias(7) }), AHORA)).toEqual({ texto: "En prueba · 7 días", tono: "ambar" });
    expect(estadoVisible(org({ prueba_hasta: enDias(0.5) }), AHORA).texto).toBe("En prueba · 1 día");
    expect(estadoVisible(org({ prueba_hasta: enDias(-2) }), AHORA)).toEqual({ texto: "Prueba vencida", tono: "rojo" });
  });
  it("demos, contratadas, suspendidas, de baja y prueba sin vencimiento", () => {
    expect(estadoVisible(org({ origen: "demo", prueba_hasta: enDias(3) }), AHORA)).toEqual({ texto: "Demo · 3 días", tono: "ambar" });
    expect(estadoVisible(org({ origen: "demo", prueba_hasta: enDias(-1) }), AHORA).texto).toBe("Demo vencida");
    expect(estadoVisible(org({ estado: "activa", prueba_hasta: null }), AHORA)).toEqual({ texto: "Contratada", tono: "verde" });
    expect(estadoVisible(org({ estado: "suspendida" }), AHORA)).toEqual({ texto: "Suspendida", tono: "rojo" });
    expect(estadoVisible(org({ estado: "baja" }), AHORA).texto).toBe("De baja");
    expect(estadoVisible(org({ prueba_hasta: null }), AHORA)).toEqual({ texto: "En prueba", tono: "azul" });
  });
});

describe("panel de soporte: acciones", () => {
  it("cada estado tiene sus botones", () => {
    expect(accionesDisponibles(org({}))).toEqual(["extender", "activar", "suspender", "borrar"]);
    expect(accionesDisponibles(org({ estado: "activa" }))).toEqual(["suspender"]);
    expect(accionesDisponibles(org({ estado: "suspendida" }))).toEqual(["reactivar", "borrar"]);
    expect(accionesDisponibles(org({ estado: "baja" }))).toEqual(["reactivar", "borrar"]);
  });
  it("una demo no se activa y Grupo Demo no tiene botones", () => {
    expect(accionesDisponibles(org({ origen: "demo" }))).not.toContain("activar");
    expect(accionesDisponibles(org({ id: ORG_GRUPO_DEMO, estado: "activa", origen: "manual" }))).toEqual([]);
    expect(ORG_GRUPO_DEMO).toBe(ORG_DEMO);
  });
});

describe("panel de soporte: filtros y búsqueda", () => {
  const lista = [
    org({ id: "a" }),
    org({ id: "b", nombre: "Óptica Ñandú", prueba_hasta: enDias(-3), cuit: "20123456786", contacto_email: null }),
    org({ id: "c", nombre: "Cliente SA", estado: "activa", prueba_hasta: null }),
    org({ id: "d", nombre: "Ana (demo)", origen: "demo", prueba_hasta: enDias(2) }),
    org({ id: "e", nombre: "Moroso SRL", estado: "suspendida" }),
    org({ id: ORG_GRUPO_DEMO, nombre: "Grupo Demo", estado: "activa", origen: "manual", prueba_hasta: null }),
  ];
  const ids = (f: Parameters<typeof filtrarOrganizaciones>[1], t = "") => filtrarOrganizaciones(lista, f, t, AHORA).map((o) => o.id);
  it("cada filtro separa bien (las demos no cuentan como pruebas)", () => {
    expect(ids("prueba")).toEqual(["a"]);
    expect(ids("vencidas")).toEqual(["b"]);
    expect(ids("activas")).toEqual(["c", ORG_GRUPO_DEMO]);
    expect(ids("demos")).toEqual(["d"]);
    expect(ids("suspendidas")).toEqual(["e"]);
  });
  it("busca sin tildes, por contacto y por CUIT con o sin guiones", () => {
    expect(ids("todas", "optica nandu")).toEqual(["b"]);
    expect(ids("todas", "JUAN")).toHaveLength(6);
    expect(ids("todas", "ferreteria.com")).toHaveLength(5);
    expect(ids("todas", "20-12345678")).toEqual(["b"]);
    expect(ids("todas", "12")).toHaveLength(0);
  });
  it("el resumen no cuenta Grupo Demo", () => {
    expect(resumen(lista, AHORA)).toEqual({ todas: 5, prueba: 1, activas: 1, vencidas: 1, suspendidas: 1, demos: 1 });
  });
});

describe("panel de soporte: altas y textos", () => {
  const alta = (a: Partial<AltaReciente>): AltaReciente => ({
    id: "x", empresa: "Nueva SA", cuit: "30711111117", nombre: "Pepa", email: "p@x.com", telefono: null,
    pedida: enDias(-1), codigo_vence: enDias(-0.9), creada: null, organizacion_id: null, ...a,
  });
  it("estado de cada alta", () => {
    expect(estadoAlta(alta({ creada: enDias(-1), organizacion_id: "o" }), AHORA).texto).toBe("Empresa creada");
    expect(estadoAlta(alta({ creada: enDias(-1) }), AHORA).texto).toBe("Creada y después borrada");
    expect(estadoAlta(alta({ codigo_vence: enDias(0.01) }), AHORA).texto).toBe("Esperando el código");
    expect(estadoAlta(alta({}), AHORA)).toEqual({ texto: "No terminó el alta", tono: "ambar" });
  });
  it("CUIT con guiones y fechas relativas", () => {
    expect(formatoCuit("30711111117")).toBe("30-71111111-7");
    expect(formatoCuit(null)).toBe("");
    expect(haceCuanto(null, AHORA)).toBe("Nunca");
    expect(haceCuanto(enDias(-0.1), AHORA)).toBe("Hoy");
    expect(haceCuanto(enDias(-1), AHORA)).toBe("Ayer");
    expect(haceCuanto(enDias(-5), AHORA)).toBe("Hace 5 días");
    expect(haceCuanto("2026-01-02T12:00:00-03:00", AHORA)).toBe("02/01/2026");
  });
  it("errores: los de la base se muestran tal cual, los técnicos no", () => {
    expect(mensajeError({ code: "22023", message: "Primero reactivala" })).toBe("Primero reactivala");
    expect(mensajeError({ code: "42501", message: "Sólo soporte" })).toBe("Esta sección es sólo para el soporte de TotalRH.");
    expect(mensajeError({ code: "42883", message: "function x does not exist" })).toMatch(/No se pudo completar/);
    expect(mensajeError({ message: "Failed to fetch" })).toMatch(/conexión/);
  });
});

describe("borrar una organización (regla de la edge function)", () => {
  const o = { id: "o1", nombre: "Ferretería  Sur", estado: "prueba" };
  it("pide escribir el nombre (sin importar mayúsculas ni espacios de más)", () => {
    expect(puedeBorrarOrganizacion(o, " ferretería sur ")).toEqual({ ok: true });
    expect(puedeBorrarOrganizacion(o, "Ferreteria Sur")).toEqual({ ok: false, motivo: "confirmacion" });
    expect(puedeBorrarOrganizacion(o, "")).toEqual({ ok: false, motivo: "confirmacion" });
  });
  it("una contratada se suspende antes, y Grupo Demo nunca", () => {
    expect(puedeBorrarOrganizacion({ ...o, estado: "activa" }, o.nombre)).toEqual({ ok: false, motivo: "activa" });
    expect(puedeBorrarOrganizacion({ ...o, estado: "suspendida" }, o.nombre)).toEqual({ ok: true });
    expect(puedeBorrarOrganizacion({ id: ORG_DEMO, nombre: "Grupo Demo", estado: "prueba" }, "Grupo Demo")).toEqual({ ok: false, motivo: "grupo_demo" });
    expect(TEXTO_NO_BORRAR.activa).toMatch(/suspendela/);
  });
});
