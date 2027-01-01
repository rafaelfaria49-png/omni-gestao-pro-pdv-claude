// @vitest-environment jsdom
// Cancelar a O.S.: o motivo é pedido numa janela do sistema (a do navegador não abre no programa instalado).
import { createElement as h } from "react";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { CancelarOSDialogV3 } from "./CancelarOSDialogV3";

afterEach(cleanup);

describe("cancelar a O.S.", () => {
  const abrir = (extra: object = {}) => {
    const p = { open: true, codigo: "OS-1", cancelando: false, erro: null, onOpenChange: vi.fn(), onConfirmar: vi.fn(), ...extra };
    render(h(CancelarOSDialogV3, p));
    return p;
  };
  const botao = () => screen.getByRole("button", { name: "Cancelar O.S." }) as HTMLButtonElement;

  it("só confirma com o motivo escrito e nunca usa a pergunta do navegador", () => {
    const prompt = vi.spyOn(window, "prompt").mockReturnValue(null);
    const p = abrir();
    expect(botao().disabled).toBe(true);
    fireEvent.change(screen.getByLabelText("Motivo"), { target: { value: " abc " } });
    expect(botao().disabled).toBe(true);
    fireEvent.change(screen.getByLabelText("Motivo"), { target: { value: " O cliente desistiu " } });
    fireEvent.click(botao());
    expect(p.onConfirmar).toHaveBeenCalledWith("O cliente desistiu");
    expect(prompt).not.toHaveBeenCalled();
  });

  it("mostra a recusa na própria janela e trava enquanto cancela", () => {
    const p = abrir({ erro: "Estorne o recebimento antes de cancelar.", cancelando: true });
    expect(screen.getByRole("alert").textContent).toContain("Estorne o recebimento");
    fireEvent.keyDown(screen.getByRole("dialog"), { key: "Escape" });
    expect(p.onOpenChange).not.toHaveBeenCalled();
  });
});
