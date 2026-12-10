import { describe, it, expect } from "vitest";
import { diasCorridos, diasUsados, periodoSugerido, puedeCargarVacaciones, superpuestas, validarCarga } from "@/lib/vacacionesCarga";

const v = (desde: string, hasta: string, estado = "aprobada", periodo = "2026", dias = 0) =>
  ({ fecha_desde: desde, fecha_hasta: hasta, estado, periodo_anual: periodo, dias_solicitados: dias });

describe("carga de vacaciones por RRHH", () => {
  it("sólo admin, gerente y RRHH pueden cargar", () => {
    expect(["admin", "gerente", "rrhh"].every(puedeCargarVacaciones)).toBe(true);
    expect(["contador", "empleado", "usuario", null, undefined].some(puedeCargarVacaciones)).toBe(false);
  });

  it("cuenta días corridos con las dos puntas", () => {
    expect(diasCorridos("2026-12-14", "2026-12-27")).toBe(14);
    expect(diasCorridos("2026-12-14", "2026-12-14")).toBe(1);
    expect(diasCorridos("2026-12-14", "2026-12-13")).toBe(0);
  });

  it("sugiere el período del año en que empiezan", () => {
    expect(periodoSugerido("2027-01-05")).toBe("2027");
  });

  it("detecta superposición con pendientes y aprobadas, no con rechazadas", () => {
    const ex = [v("2026-12-10", "2026-12-20"), v("2027-01-01", "2027-01-10", "rechazada")];
    expect(superpuestas("2026-12-20", "2026-12-25", ex)).toHaveLength(1);
    expect(superpuestas("2027-01-02", "2027-01-05", ex)).toHaveLength(0);
    expect(superpuestas("2026-12-21", "2026-12-25", ex)).toHaveLength(0);
  });

  it("suma sólo lo aprobado del período", () => {
    const ex = [v("2026-01-05", "2026-01-11", "aprobada", "2025", 7), v("2026-12-01", "2026-12-07", "aprobada", "2026", 7), v("2026-12-20", "2026-12-21", "pendiente", "2026", 2)];
    expect(diasUsados(ex, "2026")).toBe(7);
  });

  it("valida antes de guardar", () => {
    const base = { empleadoId: "e1", desde: "2026-12-14", hasta: "2026-12-27", existentes: [] };
    expect(validarCarga(base)).toBeNull();
    expect(validarCarga({ ...base, empleadoId: "" })).toMatch(/empleado/);
    expect(validarCarga({ ...base, hasta: "2026-12-01" })).toMatch(/anterior/);
    expect(validarCarga({ ...base, hasta: "2027-03-30" })).toMatch(/60 días/);
    expect(validarCarga({ ...base, existentes: [v("2026-12-20", "2026-12-30", "pendiente")] })).toMatch(/pedidas.*superponen/);
  });
});
