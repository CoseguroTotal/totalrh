import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import type { ReactNode } from "react";
import { act, renderHook, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { inicioSegunRol, organizacionesUnicas } from "@/lib/organizacion";

const rpc = vi.fn();
const olvidar = vi.fn();
vi.mock("@/integrations/supabase/client", () => ({ supabase: { rpc: (...a: unknown[]) => rpc(...a) } }));
vi.mock("@/lib/rutaOrg", () => ({ olvidarOrgActual: () => olvidar() }));

const { useOrganizacion } = await import("@/hooks/useOrganizacion");

const DEMO = { id: "d", nombre: "Grupo Demo", slug: "demo", rol: "admin", actual: true };
const B = { id: "b", nombre: "Organización B", slug: "b", rol: "registro_asistencia", actual: false };

describe("lista de organizaciones", () => {
  it("una sola entrada por organización, ordenadas por nombre", () => {
    const filas = [B, { ...DEMO, rol: "rrhh", actual: false }, DEMO];
    expect(organizacionesUnicas(filas).map((o) => [o.nombre, o.actual])).toEqual([["Grupo Demo", true], ["Organización B", false]]);
  });

  it("la terminal empieza en la pantalla de fichar; el resto en el muro", () => {
    expect(inicioSegunRol("registro_asistencia")).toBe("/registro-asistencia");
    expect(inicioSegunRol("admin")).toBe("/muro");
    expect(inicioSegunRol(undefined)).toBe("/muro");
  });
});

describe("cambiar de organización", () => {
  const assign = vi.fn();
  const original = window.location;
  let qc: QueryClient;
  const wrapper = ({ children }: { children: ReactNode }) => <QueryClientProvider client={qc}>{children}</QueryClientProvider>;

  beforeEach(() => {
    qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    rpc.mockReset(); olvidar.mockReset(); assign.mockReset();
    Object.defineProperty(window, "location", { configurable: true, value: { ...original, assign } });
  });
  afterEach(() => { Object.defineProperty(window, "location", { configurable: true, value: original }); });

  it("con una sola organización no hay selector", async () => {
    rpc.mockResolvedValue({ data: [DEMO], error: null });
    const { result } = renderHook(() => useOrganizacion(), { wrapper });
    await waitFor(() => expect(result.current.actual?.id).toBe("d"));
    expect(result.current.varias).toBe(false);
  });

  it("cambia en la base, olvida todo lo guardado y abre el inicio según el rol nuevo", async () => {
    rpc.mockImplementation(async (fn: string) => (fn === "mis_organizaciones" ? { data: [DEMO, B], error: null } : { data: null, error: null }));
    const { result } = renderHook(() => useOrganizacion(), { wrapper });
    await waitFor(() => expect(result.current.varias).toBe(true));
    qc.setQueryData(["user-role"], "admin");

    await act(() => result.current.cambiar("b"));
    expect(rpc).toHaveBeenCalledWith("cambiar_organizacion", { _organizacion_id: "b" });
    expect(olvidar).toHaveBeenCalled();
    expect(qc.getQueryData(["user-role"])).toBeUndefined();
    expect(assign).toHaveBeenCalledWith("/registro-asistencia");
  });

  it("si la base lo rechaza, no recarga ni borra nada", async () => {
    rpc.mockImplementation(async (fn: string) => (fn === "mis_organizaciones"
      ? { data: [DEMO, B], error: null }
      : { data: null, error: new Error("No pertenecés a esa organización") }));
    const { result } = renderHook(() => useOrganizacion(), { wrapper });
    await waitFor(() => expect(result.current.varias).toBe(true));

    await expect(act(() => result.current.cambiar("b"))).rejects.toThrow("No pertenecés");
    expect(olvidar).not.toHaveBeenCalled();
    expect(assign).not.toHaveBeenCalled();
    expect(result.current.cambiando).toBe(false);
  });

  it("no hace nada si se elige la organización actual o una ajena", async () => {
    rpc.mockResolvedValue({ data: [DEMO, B], error: null });
    const { result } = renderHook(() => useOrganizacion(), { wrapper });
    await waitFor(() => expect(result.current.varias).toBe(true));
    await act(() => result.current.cambiar("d"));
    await expect(act(() => result.current.cambiar("otra"))).rejects.toThrow();
    expect(rpc).toHaveBeenCalledTimes(1);
    expect(assign).not.toHaveBeenCalled();
  });
});
