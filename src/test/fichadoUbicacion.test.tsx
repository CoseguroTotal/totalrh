import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { debeRenovarQr, firmaFichadas } from "@/lib/asistencia";
import { comoHabilitarUbicacion, obtenerUbicacion, ubicacionVigente, UbicacionError, VIGENCIA_UBICACION_MS } from "@/lib/ubicacion";

const invocar = vi.fn();
let config: Record<string, unknown> = {};
vi.mock("@/lib/sesion", () => ({ invocarFuncion: (...a: unknown[]) => invocar(...a) }));
vi.mock("@/hooks/useConfigGrupo", () => ({ useConfigGrupo: () => ({ data: config }) }));
vi.mock("@/components/QrScanner", () => ({
  default: ({ onScan }: { onScan: (c: string) => void }) => <button onClick={() => onScan("codigo-1")}>simular escaneo</button>,
}));

const { default: PanelFichar } = await import("@/components/asistencia/PanelFichar");

const POS = { coords: { latitude: -24.8092, longitude: -65.4064, accuracy: 12 } };
const ERR = { PERMISSION_DENIED: 1, POSITION_UNAVAILABLE: 2, TIMEOUT: 3 };

function simularGps(opciones: { permiso?: PermissionState; responder?: "ok" | "bloqueada" | "nunca" } = {}) {
  const getCurrentPosition = vi.fn((ok: (p: unknown) => void, mal: (e: unknown) => void) => {
    if (opciones.responder === "bloqueada") mal({ code: 1, ...ERR });
    else if (opciones.responder !== "nunca") ok(POS);
  });
  Object.defineProperty(navigator, "geolocation", { configurable: true, value: { getCurrentPosition } });
  Object.defineProperty(navigator, "permissions", {
    configurable: true,
    value: opciones.permiso ? { query: vi.fn(async () => ({ state: opciones.permiso })) } : undefined,
  });
  return getCurrentPosition;
}

describe("terminal: renovar el QR cuando alguien ficha", () => {
  const f = (legajo: string, hora: string) => ({ legajo, tipo: "entrada", hora });
  it("no renueva en la primera lectura ni si no cambió nada", () => {
    expect(debeRenovarQr(null, firmaFichadas([f("1", "08:00")]))).toBe(false);
    expect(debeRenovarQr(firmaFichadas([f("1", "08:00")]), firmaFichadas([f("1", "08:00")]))).toBe(false);
  });
  it("renueva cuando entra una fichada nueva", () => {
    expect(debeRenovarQr(firmaFichadas([]), firmaFichadas([f("1", "08:00")]))).toBe(true);
    expect(debeRenovarQr(firmaFichadas([f("1", "08:00")]), firmaFichadas([f("2", "08:01"), f("1", "08:00")]))).toBe(true);
  });
});

describe("ubicación del celular", () => {
  it("la ubicación pedida al abrir el escáner vale dos minutos", () => {
    expect(ubicacionVigente(1000, 1000 + VIGENCIA_UBICACION_MS - 1)).toBe(true);
    expect(ubicacionVigente(1000, 1000 + VIGENCIA_UBICACION_MS)).toBe(false);
    expect(ubicacionVigente(null, 1000)).toBe(false);
  });
  it("da los pasos según el teléfono", () => {
    expect(comoHabilitarUbicacion("Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X)")).toMatch(/iPhone/);
    expect(comoHabilitarUbicacion("Mozilla/5.0 (Linux; Android 14)")).toMatch(/Android/);
  });
  it("si el permiso está denegado, el error lo dice", async () => {
    simularGps({ responder: "bloqueada" });
    const e = await obtenerUbicacion().catch((x) => x);
    expect(e).toBeInstanceOf(UbicacionError);
    expect(e.motivo).toBe("permiso");
  });
});

describe("panel de fichar", () => {
  beforeEach(() => {
    invocar.mockReset();
    localStorage.clear();
    config = { fichado_qr_activo: true, fichado_geo_activo: false, geo_exigir_en_qr: true };
    Object.defineProperty(navigator, "userAgent", { configurable: true, value: "Mozilla/5.0 (Linux; Android 14)" });
  });
  afterEach(() => vi.restoreAllMocks());

  it("avisa que hay que habilitar la ubicación si está bloqueada, con los pasos", async () => {
    simularGps({ permiso: "denied" });
    render(<PanelFichar />);
    expect(await screen.findByText(/La ubicación está bloqueada/)).toBeInTheDocument();
    expect(screen.getByText(/En Android/)).toBeInTheDocument();
  });

  it("avisa que la va a pedir si todavía no la permitió", async () => {
    simularGps({ permiso: "prompt" });
    render(<PanelFichar />);
    expect(await screen.findByText(/tenés que tener la ubicación del celular activada/)).toBeInTheDocument();
  });

  it("no muestra el aviso si ya está permitida", async () => {
    simularGps({ permiso: "granted" });
    render(<PanelFichar />);
    await waitFor(() => expect(screen.queryByRole("alert")).not.toBeInTheDocument());
  });

  it("si ya la habilitó antes en este celular, no vuelve a avisar aunque el navegador no lo informe", async () => {
    simularGps({ permiso: "granted" });
    await obtenerUbicacion();
    simularGps();
    render(<PanelFichar />);
    await waitFor(() => expect(screen.queryByRole("alert")).not.toBeInTheDocument());
  });

  it("si después la bloquea, vuelve a avisar", async () => {
    simularGps({ permiso: "granted" });
    await obtenerUbicacion();
    simularGps({ permiso: "denied" });
    render(<PanelFichar />);
    expect(await screen.findByText(/La ubicación está bloqueada/)).toBeInTheDocument();
  });

  it("pide la ubicación al abrir el escáner y la usa al escanear, sin volver a pedirla", async () => {
    const gps = simularGps({ permiso: "granted" });
    invocar.mockResolvedValue({ data: { tipo: "entrada", hora: new Date().toISOString(), distancia: 20 }, error: null });
    render(<PanelFichar />);
    fireEvent.click(screen.getByRole("button", { name: /Escanear QR/ }));
    expect(gps).toHaveBeenCalledTimes(1);
    expect(await screen.findByText(/Ubicación lista/)).toBeInTheDocument();
    await act(async () => { fireEvent.click(screen.getByText("simular escaneo")); });
    await waitFor(() => expect(invocar).toHaveBeenCalledWith("validate-attendance-token", {
      action: "qr-fichar", codigo: "codigo-1", ubicacion: { latitud: -24.8092, longitud: -65.4064, precision: 12 },
    }));
    expect(gps).toHaveBeenCalledTimes(1);
    expect(await screen.findByText(/Entrada registrada/)).toBeInTheDocument();
  });

  it("si la ubicación está bloqueada al escanear, no ficha y explica cómo habilitarla", async () => {
    simularGps({ responder: "bloqueada" });
    render(<PanelFichar />);
    fireEvent.click(screen.getByRole("button", { name: /Escanear QR/ }));
    await act(async () => { fireEvent.click(screen.getByText("simular escaneo")); });
    expect(invocar).not.toHaveBeenCalled();
    expect((await screen.findAllByText(/La ubicación está bloqueada/)).length).toBeGreaterThan(0);
    expect(screen.getAllByText(/En Android/).length).toBeGreaterThan(0);
  });
});
