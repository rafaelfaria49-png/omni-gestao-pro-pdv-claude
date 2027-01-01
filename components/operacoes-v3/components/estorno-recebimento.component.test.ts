// @vitest-environment jsdom
// "Estornar último recebimento" da OS: aba Recebimento, hook e janela da senha reais; o servidor é sintético.
import { createElement } from "react";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { OrdemServico } from "@/types/os";

const m = vi.hoisted(() => ({ ler: vi.fn(), estornar: vi.fn(), sessao: vi.fn(), receber: vi.fn() }));
vi.mock("@/lib/operacoes-v3/pdv-servico-actions", () => ({
  getCaixaSessaoAbertaV3: m.sessao,
  lerPagamentoOSV3: m.ler,
  receberOSV3: m.receber,
  estornarRecebimentoOSV3: m.estornar,
  registrarRecebimentoMistoOSV3: vi.fn(),
}));

import { RecebimentoOS } from "./os/RecebimentoOS";

const pagamento = { total: 400, recebido: 280, saldo: 120, status: "parcial" };
const os = { id: "os-1", codigo: "OS-1", cliente: { nome: "Cliente QA" }, operationalStatusV2: "pronta", total: 400, itens: [], timeline: [] } as unknown as OrdemServico;
const senha = (ok: boolean) =>
  vi.fn(async () => new Response(JSON.stringify(ok ? { ok: true, admin: { id: "s1", name: "Supervisor QA" } } : { error: "x" }), { status: ok ? 200 : 401 }));
const notificar = vi.fn();

async function abrir() {
  render(createElement(RecebimentoOS, {
    os, storeId: "loja-qa", onChanged: vi.fn(), notificar, onIrParaEntrega: vi.fn(), onAbrirPdvCompleto: vi.fn(), onCorrigir: vi.fn(), onAvancarRecebida: vi.fn(),
  } as never));
  const botao = (await screen.findByRole("button", { name: /Estornar último recebimento/ })) as HTMLButtonElement;
  await waitFor(() => expect(botao.disabled).toBe(false));
  fireEvent.click(botao);
  return (await screen.findByLabelText("Motivo do estorno")) as HTMLTextAreaElement;
}
const pin = () => screen.getByLabelText("Senha do supervisor");
const autorizar = () => screen.getByRole("button", { name: "Autorizar e estornar" }) as HTMLButtonElement;

beforeEach(() => {
  m.sessao.mockResolvedValue({ aberta: true, sessaoId: "sess-1", operador: "QA" });
  m.ler.mockResolvedValue({ ...pagamento, sessao: { aberta: true, sessaoId: "sess-1", operador: "QA" }, aPrazo: null });
  m.estornar.mockResolvedValue({ os, pagamento: { ...pagamento, recebido: 0, saldo: 400, status: "aberto" }, estornado: 280 });
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); vi.clearAllMocks(); });

describe("estorno do recebimento da OS", () => {
  it("mostra o valor exato que volta, e não só o total recebido", async () => {
    m.ler.mockResolvedValue({ ...pagamento, ultimoRecebimento: 80, sessao: { aberta: true, sessaoId: "sess-1", operador: "QA" }, aPrazo: null });
    await abrir();
    expect(screen.getByText("Valor a estornar").parentElement!.textContent).toContain("80,00");
  });

  it("logo depois de receber, já mostra o valor do recebimento que acabou de entrar", async () => {
    const sessao = { aberta: true, sessaoId: "sess-1", operador: "QA" };
    m.receber.mockImplementation(async (_s: string, _o: string, i: { operacaoId: string }) => {
      const depois = { ...pagamento, recebido: 330, saldo: 70 };
      m.ler.mockResolvedValue({ ...depois, ultimoRecebimento: 50, sessao, aPrazo: null });
      return {
        estado: "CONFIRMADO", operacaoId: i.operacaoId, prova: { operacaoId: i.operacaoId, tipo: "imediato", requestFingerprint: "f" },
        resultado: { os, pagamento: depois, valorRecebido: 50, op: "parcial", recibo: { formas: [], valorRecebido: 50, saldoRestante: 70 } },
      };
    });

    render(createElement(RecebimentoOS, { os, storeId: "loja-qa", onChanged: vi.fn(), notificar, onIrParaEntrega: vi.fn(), onAbrirPdvCompleto: vi.fn(), onCorrigir: vi.fn(), onAvancarRecebida: vi.fn() } as never));
    fireEvent.click(await screen.findByRole("button", { name: "Dinheiro" }));
    fireEvent.change(screen.getByLabelText("Valor recebido agora na OS"), { target: { value: "50,00" } });
    fireEvent.click(screen.getByRole("button", { name: /Revisar e confirmar/ }));
    fireEvent.click(await screen.findByRole("button", { name: /Confirmar recebimento/ }));
    await waitFor(() => expect(notificar).toHaveBeenCalled());
    fireEvent.click(screen.getByRole("button", { name: /Estornar último recebimento/ }));
    expect((await screen.findByText("Valor a estornar")).parentElement!.textContent).toContain("50,00");
  });

  it("um clique só abre a confirmação; sem motivo nem senha nada é estornado, nem pelo Enter", async () => {
    const rede = senha(true);
    vi.stubGlobal("fetch", rede);
    await abrir();
    expect(m.estornar).not.toHaveBeenCalled();
    fireEvent.change(pin(), { target: { value: "0000" } });
    expect(autorizar().disabled).toBe(true);
    fireEvent.keyDown(pin(), { key: "Enter" });
    await new Promise((r) => setTimeout(r, 20));
    expect(rede).not.toHaveBeenCalled();
    expect(m.estornar).not.toHaveBeenCalled();
  });

  it("senha errada não estorna", async () => {
    vi.stubGlobal("fetch", senha(false));
    fireEvent.change(await abrir(), { target: { value: "Cliente não pagou" } });
    fireEvent.change(pin(), { target: { value: "1111" } });
    fireEvent.click(autorizar());
    await screen.findByText("Senha inválida.");
    expect(m.estornar).not.toHaveBeenCalled();
  });

  it("motivo + senha: estorna uma vez, com o valor visto e quem autorizou, e fecha", async () => {
    vi.stubGlobal("fetch", senha(true));
    fireEvent.change(await abrir(), { target: { value: "Cliente não pagou" } });
    fireEvent.change(pin(), { target: { value: "0000" } });
    fireEvent.click(autorizar());
    await waitFor(() => expect(m.estornar).toHaveBeenCalledTimes(1));
    expect(m.estornar).toHaveBeenCalledWith("loja-qa", "os-1", {
      recebidoEsperado: 280, sessaoId: "sess-1", motivo: "Cliente não pagou [autorizado por Supervisor QA]",
    });
    await waitFor(() => expect(screen.queryByLabelText("Motivo do estorno")).toBeNull());
    expect(notificar).toHaveBeenCalledWith("Último recebimento estornado.");
  });

  it("recusa do servidor aparece na própria janela, que continua aberta", async () => {
    vi.stubGlobal("fetch", senha(true));
    m.estornar.mockRejectedValue(new Error("Caixa fechado: abra o caixa para estornar o recebimento."));
    fireEvent.change(await abrir(), { target: { value: "Cliente não pagou" } });
    fireEvent.change(pin(), { target: { value: "0000" } });
    fireEvent.click(autorizar());
    expect((await screen.findByRole("alert")).textContent).toMatch(/Caixa fechado/);
    expect(screen.getByLabelText("Motivo do estorno")).toBeTruthy();
  });
});
