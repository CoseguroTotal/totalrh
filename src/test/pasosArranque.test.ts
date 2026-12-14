import { describe, expect, it } from "vitest";
import { pasosArranque, type DatosArranque } from "@/lib/pasosArranque";

const VACIA: DatosArranque = { sucursales: [{ latitud: null, longitud: null }], empleados: 0, cuentas: 0, horarios: 0, fichadas: 0 };
const hechos = (d: Partial<DatosArranque>) => pasosArranque({ ...VACIA, ...d }).map((p) => p.hecho);

describe("primeros pasos de una empresa", () => {
  it("una empresa recién creada tiene todo pendiente", () => {
    expect(hechos({})).toEqual([false, false, false, false, false]);
    expect(hechos({ sucursales: [] })[0]).toBe(false);
  });
  it("cada paso se marca por separado", () => {
    expect(hechos({ empleados: 3, cuentas: 1 })).toEqual([false, true, false, true, false]);
  });
  it("las sucursales están listas sólo cuando todas tienen ubicación", () => {
    const con = { latitud: -24.78, longitud: -65.41 };
    expect(hechos({ sucursales: [con, VACIA.sucursales[0]] })[0]).toBe(false);
    expect(hechos({ sucursales: [con, { latitud: 0, longitud: 0 }] })[0]).toBe(true);
  });
});
