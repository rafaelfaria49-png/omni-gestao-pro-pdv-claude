import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { assinaturaGarantiasServicosV3 } from "@/lib/operacoes-v3/garantia-servicos-model";
import type { OrdemServico } from "@/types/os";
import type { V4Vals } from "@/components/operacoes-v4-preview/use-v4-preview";
import { DocumentosEntregaCard, GarantiaFormCard } from "@/components/operacoes-v4-preview/parts/stages/EntregaStage";

afterEach(cleanup);

function os(modelo?: string, prazoDias?: number, atualizadoEm = "t1"): OrdemServico {
  return {
    id: "os-002",
    storeId: "loja-002",
    atualizadoEm,
    ...(modelo ? { aberturaV3: { garantiaPrevista: { modelo, prazoDias } } } : {}),
  } as unknown as OrdemServico;
}

function vals(realOS: OrdemServico, salvarGarantia = vi.fn(async () => true)): V4Vals {
  return { realOS, salvarGarantia, openDocPrint: vi.fn() } as unknown as V4Vals;
}

describe("editor V4 de garantia montado", () => {
  // FINAL-CI: a garantia legal é irredutível — "Sem garantia" não é oferecido e reduzir abaixo do piso não chega ao servidor.
  it("Sem garantia não é oferecido e prazo abaixo do legal é bloqueado sem chamar o servidor", async () => {
    const salvar = vi.fn(async () => true);
    render(<GarantiaFormCard v={vals(os("tela", 90), salvar)} />);
    const modelo = screen.getByLabelText(/Modelo de garantia/) as HTMLSelectElement;
    expect([...modelo.options].map((o) => o.value)).not.toContain("sem_garantia");
    fireEvent.change(screen.getByRole("spinbutton"), { target: { value: "45" } });
    expect(screen.getByRole("alert").textContent).toMatch(/prazo legal de 90 dias/);
    fireEvent.change(screen.getByLabelText(/Motivo da alteração/), { target: { value: "Motivo sintético" } });
    fireEvent.click(screen.getByRole("button", { name: "Salvar garantia" }));
    expect(salvar).not.toHaveBeenCalled();
  });

  it("Tela carrega o prazo padrão e permite estender a condição legada", async () => {
    const salvar = vi.fn(async () => true);
    render(<GarantiaFormCard v={vals(os("sem_garantia", 0), salvar)} />);
    fireEvent.change(screen.getByLabelText(/Modelo de garantia/), { target: { value: "tela" } });
    const prazo = screen.getByRole("spinbutton");
    expect(prazo).toHaveProperty("value", "90");
    expect(prazo).toHaveProperty("disabled", false);
    fireEvent.change(prazo, { target: { value: "120" } });
    fireEvent.change(screen.getByLabelText(/Motivo da alteração/), { target: { value: "Motivo sintético" } });
    fireEvent.click(screen.getByRole("button", { name: "Salvar garantia" }));
    await waitFor(() => expect(salvar).toHaveBeenCalledWith({ modeloId: "tela", prazoDias: 120, motivo: "Motivo sintético", origem: "v4", esperado: assinaturaGarantiasServicosV3(os("sem_garantia",0)) }));
  });

  it("falha e refresh da mesma OS preservam a edição e mostram erro recuperável", async () => {
    const salvar = vi.fn(async () => false);
    const v = vals(os("tela", 90), salvar);
    const view = render(<GarantiaFormCard v={v} />);
    fireEvent.change(screen.getByRole("spinbutton"), { target: { value: "120" } });
    fireEvent.change(screen.getByLabelText(/Motivo da alteração/), { target: { value: "Motivo sintético" } });
    fireEvent.click(screen.getByRole("button", { name: "Salvar garantia" }));
    await waitFor(() => expect(screen.getByRole("alert").textContent).toMatch(/Não foi possível salvar/));
    view.rerender(<GarantiaFormCard v={{ ...v, realOS: os("tela", 90, "t2") }} />);
    expect(screen.getByRole("spinbutton")).toHaveProperty("value", "120");
    expect(screen.getByRole("button", { name: "Salvar garantia" })).toHaveProperty("disabled", false);
  });
});

describe("documentos V4 montados", () => {
  it("bloqueia termo sem garantia definida e libera após definição", () => {
    const v = vals(os());
    const view = render(<DocumentosEntregaCard v={v} />);
    expect(screen.getByRole("button", { name: "Imprimir Termo de Garantia" })).toHaveProperty("disabled", true);
    expect(screen.getByText("Defina a garantia da OS antes de emitir o termo.")).toBeTruthy();
    const definida = { ...v, realOS: os("tela", 90) };
    view.rerender(<DocumentosEntregaCard v={definida} />);
    const botao = screen.getByRole("button", { name: "Imprimir Termo de Garantia" });
    expect(botao).toHaveProperty("disabled", false);
    fireEvent.click(botao);
    expect(definida.openDocPrint).toHaveBeenCalledWith("termo_garantia");
  });
});
