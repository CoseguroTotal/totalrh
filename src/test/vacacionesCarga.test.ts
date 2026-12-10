import { describe, it, expect } from "vitest";
import { diasCorridos, diasUsados, periodoSugerido, puedeCargarVacaciones, sePuedeModificar, superpuestas, validarCarga } from "@/lib/vacacionesCarga";
import { colorEstadoVac, emailCambioEstado, enTramite, ESTADOS_CALENDARIO, etiquetaEstadoVac, siguientesEstados } from "@/lib/vacacionesEstados";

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
    expect(validarCarga({ ...base, existentes: [v("2026-12-20", "2026-12-30", "pendiente")] })).toMatch(/en trámite.*superponen/);
  });
});

describe("modificar vacaciones", () => {
  const propia = { id: "v1", fecha_desde: "2026-12-14", fecha_hasta: "2026-12-27", estado: "aprobada", periodo_anual: "2026", dias_solicitados: 14 };
  const otra = { id: "v2", fecha_desde: "2027-01-10", fecha_hasta: "2027-01-15", estado: "aprobada", periodo_anual: "2026", dias_solicitados: 6 };

  it("al correrlas no choca consigo misma, pero sí con otras", () => {
    const base = { empleadoId: "e1", existentes: [propia, otra], excluirId: "v1" };
    expect(validarCarga({ ...base, desde: "2026-12-20", hasta: "2027-01-02" })).toBeNull();
    expect(validarCarga({ ...base, desde: "2026-12-28", hasta: "2027-01-12" })).toMatch(/superponen/);
  });

  it("el saldo no cuenta dos veces las que se modifican", () => {
    expect(diasUsados([propia, otra], "2026", "v1")).toBe(6);
  });

  it("sólo se modifican pendientes o aprobadas", () => {
    expect(["pendiente", "aprobada"].every(sePuedeModificar)).toBe(true);
    expect(["rechazada", "cancelada"].some(sePuedeModificar)).toBe(false);
  });
});

describe("estados de vacaciones: en revisión y preaprobada", () => {
  it("tienen nombre en castellano", () => {
    expect(etiquetaEstadoVac("en_revision")).toBe("En revisión");
    expect(etiquetaEstadoVac("preaprobada")).toBe("Preaprobada");
  });

  it("están en trámite: no descuentan saldo pero bloquean fechas", () => {
    const ex = [v("2026-12-14", "2026-12-20", "preaprobada", "2026", 7), v("2027-01-04", "2027-01-08", "en_revision", "2026", 5)];
    expect(diasUsados(ex, "2026")).toBe(0);
    expect(superpuestas("2026-12-18", "2026-12-22", ex)).toHaveLength(1);
    expect(superpuestas("2027-01-08", "2027-01-09", ex)).toHaveLength(1);
    expect(["en_revision", "preaprobada"].every(sePuedeModificar)).toBe(true);
  });

  it("el circuito avanza y se puede rechazar en cualquier paso; lo aprobado ya no cambia de estado", () => {
    expect(siguientesEstados("pendiente")).toEqual(["en_revision", "preaprobada", "aprobada", "rechazada"]);
    expect(siguientesEstados("preaprobada")).toContain("aprobada");
    expect(siguientesEstados("en_revision")).toContain("rechazada");
    expect(siguientesEstados("aprobada")).toEqual([]);
    expect(enTramite("preaprobada") && !enTramite("aprobada")).toBe(true);
  });

  it("le avisa al empleado con el estado nuevo, sin inyectar HTML", () => {
    const m = emailCambioEstado("<b>Ana</b>", "2026-12-14", "2026-12-20", "preaprobada")!;
    expect(m.subject).toMatch(/preaprobadas/);
    expect(m.html).toContain("14/12/2026");
    expect(m.html).not.toContain("<b>Ana</b>");
    expect(emailCambioEstado("Ana", "2026-12-14", "2026-12-20", "pendiente")).toBeNull();
  });
});

describe("colores del calendario", () => {
  it("cada estado tiene su color y no se repiten entre los que se ven", () => {
    const cs = ESTADOS_CALENDARIO.map(colorEstadoVac);
    expect(new Set(cs).size).toBe(ESTADOS_CALENDARIO.length);
    expect(ESTADOS_CALENDARIO).toEqual(["pendiente", "en_revision", "preaprobada", "aprobada"]);
  });
});
