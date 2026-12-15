import { beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import CambiarClave from "@/components/CambiarClave";

const mocks = vi.hoisted(() => ({ getUser: vi.fn(), updateUser: vi.fn(), success: vi.fn(), error: vi.fn() }));
vi.mock("@/integrations/supabase/client", () => ({ supabase: { auth: mocks } }));
vi.mock("sonner", () => ({ toast: { success: mocks.success, error: mocks.error } }));

describe("cambio de contraseña sin legajo", () => {
  beforeEach(() => {
    cleanup();
    vi.clearAllMocks();
    mocks.getUser.mockResolvedValue({ data: { user: { id: "cuenta-sin-legajo" } }, error: null });
    mocks.updateUser.mockResolvedValue({ error: null });
  });
  function enviar(confirm = "Nueva-segura-4726") {
    render(<CambiarClave />);
    fireEvent.change(screen.getByLabelText("Contraseña actual"), { target: { value: "Anterior-8294" } });
    fireEvent.change(screen.getByLabelText("Nueva Contraseña"), { target: { value: "Nueva-segura-4726" } });
    fireEvent.change(screen.getByLabelText("Confirmar Contraseña"), { target: { value: confirm } });
    fireEvent.click(screen.getByRole("button", { name: "Cambiar Contraseña" }));
  }
  it("una cuenta autenticada sin legajo cambia sólo su clave con la contraseña actual", async () => {
    enviar();
    await waitFor(() => expect(mocks.success).toHaveBeenCalledWith("Contraseña actualizada"));
    expect(mocks.updateUser).toHaveBeenCalledWith({ password: "Nueva-segura-4726", current_password: "Anterior-8294" });
    expect(screen.getByLabelText("Contraseña actual")).toHaveValue("");
  });
  it("sin sesión válida no intenta cambiar la contraseña", async () => {
    mocks.getUser.mockResolvedValue({ data: { user: null }, error: null });
    enviar();
    await waitFor(() => expect(mocks.error).toHaveBeenCalled());
    expect(mocks.updateUser).not.toHaveBeenCalled();
  });
  it("las contraseñas distintas no se envían", () => {
    enviar("Otra-segura-9384");
    expect(mocks.error).toHaveBeenCalledWith("Las contraseñas no coinciden");
    expect(mocks.updateUser).not.toHaveBeenCalled();
  });
  it("un rechazo del servicio no se informa como éxito", async () => {
    mocks.updateUser.mockResolvedValue({ error: { message: "Current password required" } });
    enviar();
    await waitFor(() => expect(mocks.error).toHaveBeenCalled());
    expect(mocks.success).not.toHaveBeenCalled();
  });
});