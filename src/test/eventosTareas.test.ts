import { describe, it, expect } from "vitest";
import { conteoAsistencia, eventosPorDia } from "@/hooks/useEventos";
import { estadoVencimiento, hoyIso, ordenarTareas } from "@/hooks/useTareas";

const local = (y: number, m: number, d: number, h = 0) => new Date(y, m, d, h).toISOString();

describe("calendario de eventos", () => {
  it("ubica un evento de un día en su fecha", () => {
    const m = eventosPorDia([{ id: "a", inicio: local(2026, 9, 20, 18), fin: null }], 2026, 9);
    expect([...m.keys()]).toEqual([20]);
  });

  it("un evento de varios días aparece en todos, cortado al mes", () => {
    const m = eventosPorDia([{ id: "a", inicio: local(2026, 9, 30, 9), fin: local(2026, 10, 2, 18) }], 2026, 9);
    expect([...m.keys()].sort((x, y) => x - y)).toEqual([30, 31]);
  });

  it("ignora eventos de otros meses", () => {
    expect(eventosPorDia([{ id: "a", inicio: local(2026, 11, 5), fin: null }], 2026, 9).size).toBe(0);
  });

  it("cuenta las respuestas de asistencia", () => {
    expect(conteoAsistencia([{ respuesta: "voy" }, { respuesta: "voy" }, { respuesta: "quizas" }])).toEqual({ voy: 2, quizas: 1, no_voy: 0 });
  });
});

describe("tareas", () => {
  const ahora = new Date(2026, 9, 17, 10);

  it("detecta vencidas, del día y próximas", () => {
    expect(hoyIso(ahora)).toBe("2026-10-17");
    expect(estadoVencimiento({ vence: "2026-10-16", estado: "pendiente" }, ahora)).toBe("vencida");
    expect(estadoVencimiento({ vence: "2026-10-17", estado: "en_curso" }, ahora)).toBe("hoy");
    expect(estadoVencimiento({ vence: "2026-10-20", estado: "pendiente" }, ahora)).toBe("proxima");
    expect(estadoVencimiento({ vence: "2026-10-01", estado: "hecha" }, ahora)).toBeNull();
    expect(estadoVencimiento({ vence: null, estado: "pendiente" }, ahora)).toBeNull();
  });

  it("ordena por vencimiento, prioridad y deja las hechas al final", () => {
    const t = (id: string, vence: string | null, prioridad: "alta" | "media" | "baja", estado: "pendiente" | "hecha" = "pendiente") =>
      ({ id, vence, prioridad, estado, created_at: "2026-10-01" });
    const orden = ordenarTareas([t("sin", null, "alta"), t("hecha", "2026-10-01", "alta", "hecha"), t("baja", "2026-10-18", "baja"), t("alta", "2026-10-18", "alta"), t("vieja", "2026-10-10", "media")]);
    expect(orden.map((x) => x.id)).toEqual(["vieja", "alta", "baja", "sin", "hecha"]);
  });
});

describe("editar eventos", async () => {
  const { cambiosEvento, destinatariosCambio, partesAR, textoAnuncio } = await import("@/hooks/useEventos");
  const base = {
    titulo: "Capacitación", descripcion: "", tipo: "capacitacion" as const, inicio: "2027-03-10T12:00:00.000Z", fin: "2027-03-10T14:00:00.000Z",
    todo_el_dia: false, lugar: "Sala 1", enlace: null, pide_asistencia: true,
  };
  it("lleva fecha y hora a Argentina para cargar el formulario", () => {
    expect(partesAR("2027-03-10T12:00:00.000Z")).toEqual({ fecha: "2027-03-10", hora: "09:00" });
    expect(partesAR("2027-03-11T02:30:00.000Z")).toEqual({ fecha: "2027-03-10", hora: "23:30" });
  });
  it("detecta qué cambió", () => {
    expect(cambiosEvento(base, { ...base })).toEqual({ cuando: false, lugar: false, algo: false });
    expect(cambiosEvento(base, { ...base, inicio: "2027-03-10T13:00:00.000Z" })).toMatchObject({ cuando: true, algo: true });
    expect(cambiosEvento(base, { ...base, lugar: "Sala 2" })).toMatchObject({ cuando: false, lugar: true });
    expect(cambiosEvento(base, { ...base, titulo: "Otra" })).toEqual({ cuando: false, lugar: false, algo: true });
    expect(cambiosEvento(base, { ...base, lugar: " Sala 1 " }).lugar).toBe(false);
  });
  it("avisa a los que van o quizás, no a los que no van ni a quien edita", () => {
    const as = [
      { user_id: "a", respuesta: "voy" as const }, { user_id: "b", respuesta: "quizas" as const },
      { user_id: "c", respuesta: "no_voy" as const }, { user_id: "yo", respuesta: "voy" as const },
    ];
    expect(destinatariosCambio(as, "yo")).toEqual(["a", "b"]);
  });
  it("arma el texto del anuncio del muro como la base", () => {
    expect(textoAnuncio(base)).toBe("Capacitación\n10/03 · 09:00 h · Sala 1");
    expect(textoAnuncio({ ...base, todo_el_dia: true, lugar: null })).toBe("Capacitación\n10/03");
  });
});
