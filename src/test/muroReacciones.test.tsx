import { describe, it, expect, vi, beforeEach } from "vitest";
import { act, renderHook, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { ReactNode } from "react";
import type { Publicacion } from "@/hooks/useMuro";

const guardar = vi.fn();
const borrar = vi.fn();
vi.mock("@/integrations/supabase/client", () => ({
  supabase: {
    from: () => ({
      upsert: (fila: unknown) => guardar(fila),
      delete: () => ({ eq: () => ({ eq: () => borrar() }) }),
    }),
  },
}));
import { useReaccionar } from "@/hooks/useMuro";

const YO = "u1";
const pub = (id: string, reacciones: Publicacion["reacciones"] = []) => ({ id, reacciones, comentarios: [] }) as unknown as Publicacion;
const INICIO = ["muro", "feed", "inicio", []];
const FIJADAS = ["muro", "feed", "fijadas"];

/** Como en el inicio: el feed viene en páginas y las fijadas en una lista simple, bajo la misma clave. */
function preparar() {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  qc.setQueryData(INICIO, { pages: [[pub("a"), pub("b", [{ user_id: "otro", tipo: "aplauso" }])]], pageParams: [0] });
  qc.setQueryData(FIJADAS, [pub("f")]);
  const wrapper = ({ children }: { children: ReactNode }) => <QueryClientProvider client={qc}>{children}</QueryClientProvider>;
  const { result } = renderHook(() => useReaccionar(YO), { wrapper });
  const delFeed = (id: string) => qc.getQueryData<{ pages: Publicacion[][] }>(INICIO)!.pages.flat().find((p) => p.id === id)!.reacciones;
  const deFijadas = () => qc.getQueryData<Publicacion[]>(FIJADAS)![0].reacciones;
  return { result, delFeed, deFijadas };
}

describe("muro: reaccionar", () => {
  beforeEach(() => { guardar.mockReset().mockResolvedValue({ error: null }); borrar.mockReset().mockResolvedValue({ error: null }); });

  it("guarda la reacción aunque las fijadas estén cargadas, y se ve al instante", async () => {
    const { result, delFeed } = preparar();
    await act(async () => { await result.current.mutateAsync({ publicacion_id: "b", tipo: "me_gusta" }); });
    expect(guardar).toHaveBeenCalledWith({ publicacion_id: "b", user_id: YO, tipo: "me_gusta" });
    expect(delFeed("b")).toEqual([{ user_id: "otro", tipo: "aplauso" }, { user_id: YO, tipo: "me_gusta" }]);
    expect(delFeed("a")).toEqual([]);
  });

  it("también en una publicación fijada: marca, cambia y quita", async () => {
    const { result, deFijadas } = preparar();
    await act(async () => { await result.current.mutateAsync({ publicacion_id: "f", tipo: "me_gusta" }); });
    expect(deFijadas()).toEqual([{ user_id: YO, tipo: "me_gusta" }]);
    await act(async () => { await result.current.mutateAsync({ publicacion_id: "f", tipo: "celebro", actual: "me_gusta" }); });
    expect(deFijadas()).toEqual([{ user_id: YO, tipo: "celebro" }]);
    await act(async () => { await result.current.mutateAsync({ publicacion_id: "f", tipo: "celebro", actual: "celebro" }); });
    expect(borrar).toHaveBeenCalledTimes(1);
    expect(deFijadas()).toEqual([]);
  });

  it("si la base la rechaza, vuelve a como estaba", async () => {
    guardar.mockResolvedValue({ error: new Error("sin permiso") });
    const { result, delFeed } = preparar();
    act(() => { result.current.mutate({ publicacion_id: "a", tipo: "me_gusta" }); });
    await waitFor(() => expect(result.current.isError).toBe(true));
    expect(guardar).toHaveBeenCalled();
    expect(delFeed("a")).toEqual([]);
  });
});
