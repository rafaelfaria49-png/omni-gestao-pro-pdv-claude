// @vitest-environment jsdom
// A O.S. em abas: o que cada cartão manda gravar e o que fica escondido até pedirem.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createElement as h } from "react";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import type { OrdemServico } from "@/types/os";

const m = vi.hoisted(() => ({ salvarProva: vi.fn(async () => ({})), salvarOrcamento: vi.fn(async () => ({})), enviarOrcamento: vi.fn(async () => ({})), entregar: vi.fn(async (..._a: unknown[]) => ({ ok: true, valor: {} })) }));

vi.mock("@/lib/operacoes-v3/prova-entrada-actions", () => ({
  salvarProvaEntradaV3: m.salvarProva,
  salvarAcessoriosEntradaV3: vi.fn(async () => ({})),
  adicionarFotoEntradaV3: vi.fn(async () => ({})),
  removerFotoEntradaV3: vi.fn(async () => ({})),
  salvarIdentificacaoV3: vi.fn(async () => ({})),
  salvarAssinaturaClienteV3: vi.fn(async () => ({})),
}));
vi.mock("@/lib/operacoes-v3/orcamento-actions", () => ({
  gerarOrcamentoDaOS: vi.fn(async () => ({})),
  salvarOrcamentoV3: m.salvarOrcamento,
  enviarOrcamentoV3: m.enviarOrcamento,
  aprovarOrcamentoV3: vi.fn(async () => ({})),
  recusarOrcamentoV3: vi.fn(async () => ({})),
}));
vi.mock("@/lib/operacoes-v3/acoes-tela-resultado-actions", () => {
  const ok = (f: (...a: never[]) => Promise<unknown>) => async (...a: unknown[]) => ({ ok: true, valor: await f(...(a as never[])) });
  const vazia = ok(async () => ({}));
  return { gerarOrcamentoDaOSV3ComResultado: vazia, aprovarOrcamentoV3ComResultado: vazia, recusarOrcamentoV3ComResultado: vazia, salvarOrcamentoV3ComResultado: ok(m.salvarOrcamento), enviarOrcamentoV3ComResultado: ok(m.enviarOrcamento), salvarAssinaturaRetiradaV3ComResultado: vazia };
});
vi.mock("@/lib/operacoes-v3/acoes-resultado-actions", () => ({ registrarEntregaV3ComResultado: m.entregar }));
vi.mock("@/lib/operacoes-v3/garantia-actions", () => ({}));
vi.mock("@/components/fidelizacao/os/OsLoyaltyLiveMount", () => ({ OsLoyaltyDeliveryLive: () => null }));
vi.mock("../GarantiaEditorV3", () => ({ GarantiaEditorV3: () => null, CoberturasGarantiaResumoV3: () => null }));
vi.mock("../ProductPickerV3", () => ({ ProductPickerV3: () => null }));
vi.mock("../GiftPickerV3", () => ({ GiftPickerV3: () => null }));
vi.mock("../SenhaDescontoV3", () => ({ SenhaDescontoV3: ({ open }: { open: boolean }) => (open ? h("p", null, "Pede a senha do supervisor") : null) }));

import { EntradaOS } from "./EntradaOS";
import { EntregaOS } from "./EntregaOS";
import { ValoresOS } from "./ValoresOS";

const os = (extra: object = {}) =>
  ({
    id: "os-1",
    codigo: "OS-1",
    status: "diagnostico",
    operacaoStatusV3: "diagnostico",
    cliente: { id: "c1", nome: "Cliente Exemplo", telefone: "14999990000" },
    equipamento: { id: "e1", tipo: "Celular", marca: "Samsung", modelo: "A54", acessorios: [] },
    provaEntradaV3: { credenciais: { senha: "segredo-guardado", senhaTipo: "texto", pin: "4321" } },
    timeline: [],
    ...extra,
  }) as unknown as OrdemServico;

const orcamento = (status: string) => ({
  id: "orc-1",
  status,
  desconto: 0,
  total: 370,
  servicos: [{ id: "s1", descricao: "Troca de tela", valor: 120, desconto: 0, custoV3: 40, kindV3: "cobrado" }],
  pecas: [{ id: "p1", nome: "Tela A54", quantidade: 1, valorUnitario: 250, custoUnitario: 125, desconto: 0, kindV3: "cobrado" }],
});

const cartao = (nome: string) => within(screen.getByRole("region", { name: nome }));

beforeEach(() => vi.clearAllMocks());
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe("aba Entrada", () => {
  const salvarLista = vi.fn(async () => true);
  const abrir = () => render(h(EntradaOS, { os: os(), storeId: "loja-1", onChanged: vi.fn(), notificar: vi.fn(), salvarLista, salvandoLista: false, erroLista: null }));

  it("grava só os itens que a pessoa mudou; o resto continua não testado", async () => {
    abrir();
    const lista = cartao("Como o aparelho chegou");
    fireEvent.click(within(lista.getByRole("group", { name: "Liga" })).getByLabelText("Bom"));
    fireEvent.click(within(lista.getByRole("group", { name: "Tela" })).getByLabelText("Defeito"));
    // Marcar e voltar atrás não conta como mudança.
    fireEvent.click(within(lista.getByRole("group", { name: "Wi-Fi" })).getByLabelText("Bom"));
    fireEvent.click(within(lista.getByRole("group", { name: "Wi-Fi" })).getByLabelText("Não testei"));
    fireEvent.click(lista.getByRole("button", { name: "Salvar lista" }));
    await waitFor(() => expect(salvarLista).toHaveBeenCalledWith({ liga: "ok", tela: "ruim" }));
  });

  it("não mostra a senha guardada e apagar o campo pede a remoção de verdade", async () => {
    abrir();
    const junto = cartao("Deixou junto e senha");
    expect(document.body.textContent).not.toContain("segredo-guardado");
    fireEvent.click(junto.getByRole("button", { name: "Alterar" }));
    const senha = junto.getByLabelText("Senha") as HTMLInputElement;
    expect(senha.type).toBe("password");
    fireEvent.change(senha, { target: { value: "" } });
    fireEvent.click(junto.getByRole("button", { name: "Salvar" }));
    await waitFor(() => expect(m.salvarProva).toHaveBeenCalledTimes(1));
    const [, , valores, limpar] = m.salvarProva.mock.calls[0] as unknown[];
    expect(limpar).toEqual(["senha"]);
    expect(valores).toEqual({ estadoFisico: [], avarias: [], credenciais: {} });
  });

  it("trocar o tipo não transforma a senha digitada em desenho, e voltar traz a guardada", () => {
    abrir();
    const junto = cartao("Deixou junto e senha");
    fireEvent.click(junto.getByRole("button", { name: "Alterar" }));
    fireEvent.change(junto.getByLabelText("Tipo de senha"), { target: { value: "padrao" } });
    expect(junto.getByText("Nenhum ponto selecionado")).toBeTruthy();
    fireEvent.change(junto.getByLabelText("Tipo de senha"), { target: { value: "texto" } });
    expect((junto.getByLabelText("Senha") as HTMLInputElement).value).toBe("segredo-guardado");
  });
});

const onEntregar = vi.fn();

describe("aba Valores", () => {
  const abrir = (status: string, podeVerCustos = true) =>
    render(
      h(ValoresOS, {
        os: os({ orcamento: orcamento(status) }),
        storeId: "loja-1",
        empresa: { nomeFantasia: "Loja 1 - Exemplo Assistência" },
        podeVerCustos,
        onChanged: vi.fn(),
        notificar: vi.fn(),
        onReceber: vi.fn(),
        onEntregar,
        onCorrigir: vi.fn(),
        onCorrigirDatas: vi.fn(),
      }),
    );

  it("custo e ganho só aparecem quando alguém com permissão pede", () => {
    abrir("rascunho");
    expect(screen.queryByText("Custo da loja")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Mostrar custo e ganho" }));
    expect(screen.getByText("Custo da loja")).toBeTruthy();
    cleanup();
    abrir("rascunho", false);
    expect(screen.queryByRole("button", { name: "Mostrar custo e ganho" })).toBeNull();
  });

  it("desconto novo pede a senha antes de gravar", () => {
    abrir("rascunho");
    fireEvent.change(screen.getByLabelText("Desconto do orçamento"), { target: { value: "10,00" } });
    fireEvent.click(screen.getByRole("button", { name: "Salvar orçamento" }));
    expect(screen.getByText("Pede a senha do supervisor")).toBeTruthy();
    expect(m.salvarOrcamento).not.toHaveBeenCalled();
  });

  it("enviar abre a conversa com o orçamento escrito, sem custo e sem o número interno da loja", async () => {
    const abrirJanela = vi.spyOn(window, "open").mockReturnValue(null);
    abrir("rascunho");
    fireEvent.click(screen.getByRole("button", { name: "Enviar ao cliente" }));
    await waitFor(() => expect(m.enviarOrcamento).toHaveBeenCalled());
    const url = decodeURIComponent(String(abrirJanela.mock.calls[0]?.[0]));
    expect(url).toContain("Aqui é da *Exemplo Assistência*");
    expect(url).not.toMatch(/custo|125/i);
  });

  it("aprovado não edita por aqui e recusado não vira cobrança", () => {
    abrir("aprovado");
    expect(screen.queryByRole("button", { name: "Adicionar serviço" })).toBeNull();
    expect(screen.getByRole("button", { name: "Corrigir itens ou pagamento" })).toBeTruthy();
    cleanup();
    abrir("recusado");
    expect(screen.queryByText("Falta receber")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Devolver o aparelho sem cobrar" }));
    expect(onEntregar).toHaveBeenCalled();
  });
});

describe("aba Entrega: sem cobrar", () => {
  const abrir = (o: OrdemServico) =>
    render(
      h(EntregaOS, {
        os: o, storeId: "loja-1", ordens: [], aPrazo: false, onChanged: vi.fn(), notificar: vi.fn(), onReceber: vi.fn(), onVerValores: vi.fn(), onImprimirEntrega: vi.fn(),
        onImprimirGarantia: vi.fn(), onAbrirRetornos: vi.fn(), onCorrigirDatas: vi.fn(), salvarGarantia: vi.fn(async () => true), salvandoGarantia: false, erroGarantia: null,
      }),
    );
  const registrar = (nome: string) => screen.getByRole("button", { name: nome }) as HTMLButtonElement;

  it("O.S. pronta e sem valor só sai com o porquê e o motivo", async () => {
    abrir(os({ status: "pronta", operacaoStatusV3: "pronta" }));
    expect(registrar("Registrar entrega").disabled).toBe(true);
    fireEvent.change(screen.getByLabelText("Por que não cobrar"), { target: { value: "garantia" } });
    expect(registrar("Registrar entrega").disabled).toBe(true);
    expect(screen.getByText(/escolha por que não cobrar e escreva o motivo/)).toBeTruthy();
    fireEvent.change(screen.getByLabelText("Motivo"), { target: { value: "O defeito voltou" } });
    expect(screen.queryByText(/escolha por que não cobrar e escreva o motivo/)).toBeNull();
    fireEvent.click(registrar("Registrar entrega"));
    await waitFor(() => expect(m.entregar).toHaveBeenCalledWith("loja-1", "os-1", expect.objectContaining({ semCobranca: { categoria: "garantia", motivo: "O defeito voltou" } })));
  });

  it("orçamento recusado: devolve direto, sem marcar como pronta", async () => {
    abrir(os({ orcamento: orcamento("recusado") }));
    fireEvent.click(registrar("Registrar devolução"));
    await waitFor(() => expect(m.entregar).toHaveBeenCalledWith("loja-1", "os-1", expect.objectContaining({ semCobranca: { categoria: "sem_valor", motivo: "O cliente recusou o orçamento." } })));
  });

  it("O.S. com valor a receber não oferece a entrega sem cobrar", () => {
    abrir(os({ status: "pronta", operacaoStatusV3: "pronta", orcamento: orcamento("aprovado") }));
    expect(screen.queryByText("Entrega sem cobrar")).toBeNull();
    expect(screen.getByText(/^Receber R\$/)).toBeTruthy();
  });
});
