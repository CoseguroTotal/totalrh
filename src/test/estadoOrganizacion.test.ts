import { describe, it, expect } from "vitest";
import { puedeContratar, textoDiasDemo, textoDiasPrueba, textosBloqueo, vistaEstado, type EstadoOrganizacion } from "@/lib/estadoOrganizacion";

const base: EstadoOrganizacion = {
  id: "o", nombre: "Ferretería Sur", estado: "activa", prueba_hasta: null, dias_restantes: null, habilitada: true, soporte: false,
};

describe("estado de la organización", () => {
  it("sin dato no bloquea nada (función todavía no aplicada o error)", () => {
    expect(vistaEstado(null)).toEqual({ tipo: "normal" });
    expect(vistaEstado(undefined)).toEqual({ tipo: "normal" });
  });
  it("contratada: normal", () => {
    expect(vistaEstado(base)).toEqual({ tipo: "normal" });
  });
  it("en prueba: franja con los días, urgente desde 7", () => {
    expect(vistaEstado({ ...base, estado: "prueba", dias_restantes: 20 })).toEqual({ tipo: "prueba", dias: 20, urgente: false });
    expect(vistaEstado({ ...base, estado: "prueba", dias_restantes: 7 })).toEqual({ tipo: "prueba", dias: 7, urgente: true });
  });
  it("en prueba sin vencimiento (como la Organización B): normal", () => {
    expect(vistaEstado({ ...base, estado: "prueba", dias_restantes: null })).toEqual({ tipo: "normal" });
  });
  it("no habilitada: bloqueada con el motivo", () => {
    expect(vistaEstado({ ...base, estado: "prueba", dias_restantes: 0, habilitada: false })).toMatchObject({ tipo: "bloqueada", motivo: "prueba_vencida" });
    expect(vistaEstado({ ...base, estado: "suspendida", habilitada: false })).toMatchObject({ tipo: "bloqueada", motivo: "suspendida" });
    expect(vistaEstado({ ...base, estado: "baja", habilitada: false })).toMatchObject({ tipo: "bloqueada", motivo: "baja" });
  });
  it("demo de un interesado: franja propia y, al vencer, su pantalla (no la de prueba gratis)", () => {
    const demo = { ...base, estado: "prueba", demo: true };
    expect(vistaEstado({ ...demo, dias_restantes: 3 })).toEqual({ tipo: "demo", dias: 3 });
    expect(vistaEstado({ ...demo, dias_restantes: 0, habilitada: false })).toMatchObject({ tipo: "bloqueada", motivo: "demo_vencida" });
    // Soporte la pasó a cliente: es una empresa como cualquier otra
    expect(vistaEstado({ ...base, demo: false })).toEqual({ tipo: "normal" });
    expect(textoDiasDemo(3)).toBe("Demo con datos de ejemplo · se borra en 3 días");
    expect(textoDiasDemo(1)).toContain("en 1 día");
    expect(textoDiasDemo(0)).toContain("hoy");
    expect(textosBloqueo("demo_vencida", "Ferretería Sur (demo)", false).titulo).toBe("Terminó tu demo");
  });
  it("soporte entra igual, con aviso", () => {
    expect(vistaEstado({ ...base, estado: "suspendida", habilitada: false, soporte: true })).toMatchObject({ tipo: "soporte_en_bloqueada", motivo: "suspendida" });
  });
  it("textos", () => {
    expect(textoDiasPrueba(0)).toBe("Tu prueba gratis termina hoy");
    expect(textoDiasPrueba(1)).toBe("Te queda 1 día de prueba gratis");
    expect(textoDiasPrueba(12)).toBe("Te quedan 12 días de prueba gratis");
    expect(textosBloqueo("prueba_vencida", "Ferretería Sur", true).detalle).toContain("quedan guardados");
    expect(textosBloqueo("suspendida", "Ferretería Sur", false).detalle).toContain("Consultá con Recursos Humanos");
    expect(puedeContratar("rrhh")).toBe(true);
    expect(puedeContratar("empleado")).toBe(false);
  });
});
