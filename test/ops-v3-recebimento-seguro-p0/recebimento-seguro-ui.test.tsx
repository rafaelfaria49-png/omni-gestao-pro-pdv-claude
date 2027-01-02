import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import type { OrdemServico } from "@/types/os";

const mocks = vi.hoisted(() => ({
  listClientes: vi.fn(),
  criarOSComRecebimentoInicialV3: vi.fn(),
  criarOSPreOrcamentoV3: vi.fn(),
  getCaixaSessaoAbertaV3: vi.fn(),
  lerPagamentoOSV3: vi.fn(),
  receberOSV3: vi.fn(),
  estornarRecebimentoOSV3: vi.fn(),
  registrarRecebimentoMistoOSV3: vi.fn(),
  carregarCentralCorrecaoOSV3: vi.fn(),
}));

vi.mock("@/api/clientes", () => ({ listClientes: mocks.listClientes }));
vi.mock("@/lib/operacoes-v3/nova-os-upfront-actions", () => ({
  criarOSComRecebimentoInicialV3: mocks.criarOSComRecebimentoInicialV3,
}));
vi.mock("@/lib/operacoes-v3/nova-os-actions", () => ({
  criarOSPreOrcamentoV3: mocks.criarOSPreOrcamentoV3,
}));
vi.mock("@/lib/operacoes-v3/pdv-servico-actions", () => ({
  getCaixaSessaoAbertaV3: mocks.getCaixaSessaoAbertaV3,
  lerPagamentoOSV3: mocks.lerPagamentoOSV3,
  receberOSV3: mocks.receberOSV3,
  estornarRecebimentoOSV3: mocks.estornarRecebimentoOSV3,
  registrarRecebimentoMistoOSV3: mocks.registrarRecebimentoMistoOSV3,
}));
vi.mock("@/lib/operacoes-v3/acoes-tela-resultado-actions", () => ({
  criarOSComRecebimentoInicialV3ComResultado: async (...a: unknown[]) => ({ ok: true, valor: await mocks.criarOSComRecebimentoInicialV3(...a) }),
  criarOSPreOrcamentoV3ComResultado: async (...a: unknown[]) => ({ ok: true, valor: await mocks.criarOSPreOrcamentoV3(...a) }),
  estornarRecebimentoOSV3ComResultado: async (...a: unknown[]) => ({ ok: true, valor: await mocks.estornarRecebimentoOSV3(...a) }),
}));
vi.mock("@/lib/operacoes-v3/caixa-os-actions", () => ({ sessoesCaixaParaReceberOSV3: vi.fn(async () => []) }));
vi.mock("@/lib/operacoes-v3/correcao-pos-finalizacao-actions", () => ({
  carregarCentralCorrecaoOSV3: mocks.carregarCentralCorrecaoOSV3,
  corrigirFormaRecebimentoOSV3: vi.fn(),
  lancarAjusteCompensatorioCaixaFechadoOSV3: vi.fn(),
  registrarDeltaEstoquePosEntregaOSV3: vi.fn(),
  regularizarDiferencaPosPagamentoOSV3: vi.fn(),
}));
vi.mock("@/components/fidelizacao/os/OsLoyaltyLiveMount", () => ({
  OsLoyaltyReceptionLive: () => null,
}));
vi.mock("@/components/operacoes-v3/components/ProductPickerV3", () => ({
  ProductPickerV3: () => null,
}));
vi.mock("@/components/operacoes-v3/components/GiftPickerV3", () => ({
  GiftPickerV3: () => null,
}));
vi.mock("@/components/operacoes-v3/components/SenhaDescontoV3", () => ({
  SenhaDescontoV3: () => null,
}));
vi.mock("@/components/dashboard/caixa/supervisor-gate-dialog", () => ({
  SupervisorGateDialog: () => null,
}));
vi.mock("@/components/operacoes-v3/components/DeviceCatalogAutocompleteV3", () => ({
  DeviceCatalogAutocompleteV3: ({
    marca,
    modelo,
    onChange,
  }: {
    marca: string;
    modelo: string;
    onChange: (p: { marca?: string; modelo?: string }) => void;
  }) => (
    <div>
      <input
        aria-label="Marca QA"
        value={marca}
        onChange={(e) => onChange({ marca: e.target.value })}
      />
      <input
        aria-label="Modelo QA"
        value={modelo}
        onChange={(e) => onChange({ modelo: e.target.value })}
      />
    </div>
  ),
}));
vi.mock("@/components/operacoes-v3/components/ServiceItemLauncherV3", () => ({
  CHARGE_KIND_OPTIONS_V3: [
    { value: "cobrado", label: "Cobrado" },
    { value: "brinde", label: "Brinde" },
  ],
  ServiceItemLauncherV3: ({
    onAddManual,
  }: {
    onAddManual: (d: {
      categoria: "servico" | "peca";
      descricao: string;
      quantidade: number;
      valorUnitario: number;
      custoUnitario: number;
      kind: "cobrado";
    }) => void;
  }) => (
    <button
      type="button"
      onClick={() =>
        onAddManual({
          categoria: "servico",
          descricao: "Troca de tela",
          quantidade: 1,
          valorUnitario: 280,
          custoUnitario: 90,
          kind: "cobrado",
        })
      }
    >
      Adicionar serviço 280
    </button>
  ),
}));

import { NovaOSEnterpriseModalV3 } from "@/components/operacoes-v3/components/NovaOSEnterpriseModalV3";
import { CabecalhoOS } from "@/components/operacoes-v3/components/os/CabecalhoOS";
import { RecebimentoOS } from "@/components/operacoes-v3/components/os/RecebimentoOS";
import { CentralCorrecaoOSDialog } from "@/components/operacoes-v3/components/CentralCorrecaoOSDialog";
import { OperacoesV3Context, type OperacoesV3ContextValue } from "@/components/operacoes-v3/context/OperacoesV3Context";

const ctx = (over: Partial<OperacoesV3ContextValue> = {}): OperacoesV3ContextValue => ({
  storeId: "loja-qa",
  activeScreen: "pdv-servico",
  selectedOsId: "os-1",
  osAbaInicial: null,
  consumirOsAbaInicial: vi.fn(),
  navigate: vi.fn(),
  openOS: vi.fn(),
  ordens: [],
  loading: false,
  primeiraCarga: false,
  error: null,
  reload: vi.fn(),
  mudarStatus: vi.fn(async () => true),
  abrirNovaOS: vi.fn(),
  abrirNovoOrcamento: vi.fn(),
  orcamentoDrawerId: null,
  setOrcamentoDrawerId: vi.fn(),
  notificar: vi.fn(),
  acaoEmConstrucao: vi.fn(),
  podeVerCustos: true,
  operadorAtual: "Atendente QA",
  ...over,
});

function osMock(over: Record<string, unknown> = {}): OrdemServico {
  return {
    id: "os-1",
    codigo: "OS-2026-00039",
    status: "pronta",
    operacaoStatusV3: "pronta",
    criadoEm: "2026-12-29T17:44:00.000Z",
    cliente: { nome: "Cliente Teste", telefone: "11999999999" },
    equipamento: { tipo: "Smartphone", marca: "Apple", modelo: "iPhone 13" },
    orcamento: {
      id: "orc-1",
      status: "aprovado",
      servicos: [{ id: "s1", descricao: "Troca de tela", valor: 280 }],
      pecas: [],
      desconto: 0,
      total: 280,
      criadoEm: "2026-12-29T17:44:00.000Z",
    },
    timeline: [],
    ...over,
  } as unknown as OrdemServico;
}

beforeEach(() => {
  localStorage.clear();
  for (const fn of Object.values(mocks)) fn.mockReset();
  mocks.listClientes.mockResolvedValue([]);
  mocks.getCaixaSessaoAbertaV3.mockResolvedValue({
    aberta: true,
    sessaoId: "sessao-qa-1",
    operador: "Operador QA",
  });
  mocks.criarOSComRecebimentoInicialV3.mockResolvedValue({
    os: { id: "os-nova-1", codigo: "OS-2026-00040" },
    osJaCriada: true,
    recebimentoOk: true,
  });
  mocks.lerPagamentoOSV3.mockResolvedValue({
    total: 280,
    recebido: 0,
    saldo: 280,
    status: "aberto",
    sessao: { aberta: true, sessaoId: "sessao-qa-1", operador: "Operador QA" },
    aPrazo: null,
  });
  mocks.receberOSV3.mockResolvedValue({
    pagamento: { total: 280, recebido: 280, saldo: 0, status: "quitado" },
    recibo: {
      numeroOS: "OS-2026-00039",
      cliente: "Cliente Teste",
      equipamento: "Apple iPhone 13",
      formas: [{ forma: "pix", label: "PIX", valor: 280 }],
      intencaoLabel: "Quitação da OS",
      valorPago: 280,
      totalOS: 280,
      recebidoAcumulado: 280,
      saldoRestante: 0,
      emitidoEm: "2026-12-29T18:00:00.000Z",
    },
  });
  mocks.carregarCentralCorrecaoOSV3.mockResolvedValue({
    osId: "os-1",
    codigo: "OS-2026-00039",
    totalOS: 280,
    totalRecebido: 280,
    custoTotal: 90,
    podeVerCustos: true,
    caixaAtualAberto: true,
    caixaAtualSessaoId: "sessao-qa-1",
    estoqueConsumido: false,
    escritaHabilitada: true,
    escritaBloqueadaMotivo: null,
    pagamentosAtivos: [
      {
        id: "pag-1",
        valor: 280,
        forma: "pix",
        formaLabel: "PIX",
        dataIso: "2026-12-29T17:44:00.000Z",
        sessaoId: "sessao-qa-1",
        sessaoAberta: true,
        periodoFechado: false,
        caixa: "encontrada",
      },
    ],
  });
});

afterEach(() => cleanup());

async function preencherMinimosNovaOS() {
  // Etapa 1: Cliente (formulário já aberto diretamente)
  fireEvent.change(screen.getByLabelText(/Nome completo/i), { target: { value: "Maria Silva" } });
  fireEvent.click(screen.getByRole("button", { name: /Próximo/i }));

  // Etapa 2: Equipamento
  fireEvent.change(screen.getByLabelText("Marca QA"), { target: { value: "Apple" } });
  fireEvent.change(screen.getByLabelText("Modelo QA"), { target: { value: "iPhone 13" } });
  fireEvent.click(screen.getByRole("button", { name: /Próximo/i }));

  // Etapa 3: Recepção e diagnóstico
  fireEvent.change(screen.getByLabelText(/Defeito relatado/i), {
    target: { value: "Tela trincada" },
  });
  fireEvent.click(screen.getByRole("button", { name: /Próximo/i }));

  // Etapa 4: Serviços e valores
  fireEvent.click(screen.getByRole("button", { name: "Adicionar serviço 280" }));
}

describe("OMNI-OPERACOES-V3-RECEBIMENTO-SEGURO-P0-001 · Fluxo seguro de recebimento", () => {
  it("Nova OS mantém 'Receber na retirada' como padrão, sem forma pré-selecionada e exige confirmação explícita para recebimento real", async () => {
    const onCreated = vi.fn();
    render(
      <OperacoesV3Context.Provider value={ctx()}>
        <NovaOSEnterpriseModalV3 open storeId="loja-qa" onClose={vi.fn()} onCreated={onCreated} />
      </OperacoesV3Context.Provider>,
    );

    await waitFor(() => expect(mocks.getCaixaSessaoAbertaV3).toHaveBeenCalled());
    await preencherMinimosNovaOS();

    // 1. Padrão = "Receber na retirada"
    const btnPadrao = screen.getByTestId("modo-recebimento-posterior");
    expect(btnPadrao.getAttribute("aria-pressed")).toBe("true");
    expect(btnPadrao.textContent).toContain("Receber na retirada");

    // 2. Clicar em "Receber integral agora" NÃO pré-seleciona PIX nem preenche valor silenciosamente
    fireEvent.click(screen.getByTestId("modo-recebimento-integral_agora"));
    const selectForma = screen.getByLabelText("Forma de pagamento 1") as HTMLSelectElement;
    expect(selectForma.value).toBe("");

    // 3. Tentar enviar sem forma/valor bloqueia e NÃO chama action
    fireEvent.click(screen.getByRole("button", { name: /Revisar e confirmar recebimento/i }));
    expect(mocks.criarOSComRecebimentoInicialV3).not.toHaveBeenCalled();

    // 4. Escolher forma PIX + usar total -> clicar no botão principal ABRE a confirmação explícita sem lançar ainda
    fireEvent.change(selectForma, { target: { value: "pix" } });
    fireEvent.click(screen.getByRole("button", { name: /Usar total/i }));
    fireEvent.click(screen.getByRole("button", { name: /Revisar e confirmar recebimento/i }));

    const overlay = await screen.findByTestId("confirmacao-recebimento-abertura");
    expect(overlay.textContent).toContain("PIX");
    expect(overlay.textContent).toContain("280,00");
    expect(mocks.criarOSComRecebimentoInicialV3).not.toHaveBeenCalled();

    // 5. Confirmar explicitamente dispara a action com `confirmacaoExplicita` coerente
    fireEvent.click(within(overlay).getByRole("button", { name: /Sim, confirmar recebimento e criar OS/i }));
    await waitFor(() => expect(mocks.criarOSComRecebimentoInicialV3).toHaveBeenCalledTimes(1));

    const [, , recebimentoArg] = mocks.criarOSComRecebimentoInicialV3.mock.calls[0]!;
    expect(recebimentoArg.modo).toBe("integral_agora");
    expect(recebimentoArg.splits).toEqual([{ forma: "pix", valor: 280 }]);
    expect(recebimentoArg.confirmacaoExplicita).toEqual({
      confirmado: true,
      linhasConfirmadas: [{ forma: "pix", valorCentavos: 28000 }],
      valorAgoraCentavosConfirmado: 28000,
      valorAgoraConfirmado: 280,
      formasConfirmadas: ["pix"],
    });
    expect(onCreated).toHaveBeenCalledWith("os-nova-1");
  });

  it("Nova OS impede modo sinal_agora de quitar 100% da OS por engano e envia parcelamento exato no crédito", async () => {
    render(
      <OperacoesV3Context.Provider value={ctx()}>
        <NovaOSEnterpriseModalV3 open storeId="loja-qa" onClose={vi.fn()} onCreated={vi.fn()} />
      </OperacoesV3Context.Provider>,
    );

    await waitFor(() => expect(mocks.getCaixaSessaoAbertaV3).toHaveBeenCalled());
    await preencherMinimosNovaOS();

    // Modo sinal com 100% do total (R$ 280,00) é bloqueado
    fireEvent.click(screen.getByTestId("modo-recebimento-sinal_agora"));
    fireEvent.change(screen.getByLabelText("Forma de pagamento 1"), { target: { value: "credito" } });
    fireEvent.change(screen.getByLabelText("Parcelas no crédito"), { target: { value: "3" } });
    const moneyInputs = screen.getAllByPlaceholderText("0,00");
    const valorSplitInput = moneyInputs[moneyInputs.length - 1]!;
    fireEvent.change(valorSplitInput, { target: { value: "280,00" } });
    fireEvent.blur(valorSplitInput);

    fireEvent.click(screen.getByRole("button", { name: /Revisar e confirmar recebimento/i }));
    expect(screen.queryByTestId("confirmacao-recebimento-abertura")).toBeNull();
    expect(mocks.criarOSComRecebimentoInicialV3).not.toHaveBeenCalled();

    // Reduzindo para sinal parcial (R$ 100,00 em Crédito 3x) abre confirmação com "3x" e envia centavos + parcelas exatas
    fireEvent.change(valorSplitInput, { target: { value: "100,00" } });
    fireEvent.blur(valorSplitInput);
    fireEvent.click(screen.getByRole("button", { name: /Revisar e confirmar recebimento/i }));

    const overlay = await screen.findByTestId("confirmacao-recebimento-abertura");
    expect(overlay.textContent).toContain("3x");
    expect(overlay.textContent).toContain("100,00");
    fireEvent.click(within(overlay).getByRole("button", { name: /Sim, confirmar recebimento e criar OS/i }));
    await waitFor(() => expect(mocks.criarOSComRecebimentoInicialV3).toHaveBeenCalledTimes(1));

    const [, , recebimentoArg] = mocks.criarOSComRecebimentoInicialV3.mock.calls[0]!;
    expect(recebimentoArg.modo).toBe("sinal_agora");
    expect(recebimentoArg.confirmacaoExplicita.linhasConfirmadas).toEqual([
      { forma: "credito", valorCentavos: 10000, parcelasCartao: 3 },
    ]);
  });

  it("Nova OS permite recuar na confirmação para 'Receber na retirada' sem lançar pagamento", async () => {
    render(
      <OperacoesV3Context.Provider value={ctx()}>
        <NovaOSEnterpriseModalV3 open storeId="loja-qa" onClose={vi.fn()} onCreated={vi.fn()} />
      </OperacoesV3Context.Provider>,
    );

    await waitFor(() => expect(mocks.getCaixaSessaoAbertaV3).toHaveBeenCalled());
    await preencherMinimosNovaOS();

    fireEvent.click(screen.getByTestId("modo-recebimento-integral_agora"));
    fireEvent.change(screen.getByLabelText("Forma de pagamento 1"), { target: { value: "pix" } });
    fireEvent.click(screen.getByRole("button", { name: /Usar total/i }));
    fireEvent.click(screen.getByRole("button", { name: /Revisar e confirmar recebimento/i }));

    const overlay = await screen.findByTestId("confirmacao-recebimento-abertura");
    fireEvent.click(within(overlay).getByRole("button", { name: /Não houve pagamento/i }));

    expect(screen.queryByTestId("confirmacao-recebimento-abertura")).toBeNull();
    expect(screen.getByTestId("modo-recebimento-posterior").getAttribute("aria-pressed")).toBe("true");
    expect(mocks.criarOSComRecebimentoInicialV3).not.toHaveBeenCalled();
  });

  it("Cabeçalho da OS exibe etapa visual Recebimento entre Pronta e Entregue", () => {
    render(
      <CabecalhoOS
        os={osMock({ operacaoStatusV3: "pronta", status: "pronta" })}
        aba="resumo"
        pagamento={{ total: 280, recebido: 0, saldo: 280, status: "aberto" }}
        aPrazo={false}
        atualizando={false}
        acoes={{
          onVoltar: vi.fn(),
          onAtualizar: vi.fn(),
          onReceber: vi.fn(),
          onEntregar: vi.fn(),
          onMudarStatus: vi.fn(async () => true),
          onImprimir: vi.fn(),
          onEditar: vi.fn(),
          onCorrigir: vi.fn(),
          onCorrigirDatas: vi.fn(),
          onCancelar: vi.fn(),
        }}
      />,
    );

    const itens = screen.getAllByRole("listitem").map((li) => li.textContent ?? "");
    const idxPronta = itens.findIndex((t) => t.includes("Pronta"));
    const idxRecebimento = itens.findIndex((t) => t.includes("Recebimento"));
    const idxEntregue = itens.findIndex((t) => t.includes("Entregue"));
    expect(idxPronta).toBeGreaterThan(-1);
    expect(idxRecebimento).toBe(idxPronta + 1);
    expect(idxEntregue).toBe(idxRecebimento + 1);
  });

  it("Aba RecebimentoOS não pré-seleciona forma e exige confirmação explícita em 2 passos antes de receber", async () => {
    render(
      <OperacoesV3Context.Provider value={ctx()}>
        <RecebimentoOS
          os={osMock()}
          storeId="loja-qa"
          onChanged={vi.fn()}
          notificar={vi.fn()}
          onIrParaEntrega={vi.fn()}
          onAbrirPdvCompleto={vi.fn()}
          onCorrigir={vi.fn()}
          onAvancarRecebida={vi.fn(async () => true)}
        />
      </OperacoesV3Context.Provider>,
    );

    await waitFor(() => expect(mocks.lerPagamentoOSV3).toHaveBeenCalled());

    // Nenhuma forma pré-selecionada inicialmente: aviso visível e botão revisar desabilitado
    expect(screen.getByText(/Nenhuma forma vem pré-selecionada/i)).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: /^PIX$/i }));
    fireEvent.click(screen.getByRole("button", { name: /Usar saldo/i }));
    fireEvent.click(screen.getByRole("button", { name: /Revisar e confirmar recebimento/i }));

    // Ainda NÃO disparou `receberOSV3` — aguarda confirmação explícita
    const box = await screen.findByTestId("confirmacao-explicita-recebimento-os");
    expect(box.textContent).toContain("PIX");
    expect(box.textContent).toContain("280,00");
    expect(mocks.receberOSV3).not.toHaveBeenCalled();

    fireEvent.click(within(box).getByRole("button", { name: /Confirmar recebimento/i }));
    await waitFor(() => expect(mocks.receberOSV3).toHaveBeenCalledTimes(1));
  });

  it("Central de Correção não pré-seleciona nova forma de pagamento e orienta estorno para quitação indevida", async () => {
    render(
      <CentralCorrecaoOSDialog
        open
        storeId="loja-qa"
        osId="os-1"
        onClose={vi.fn()}
        onSaved={vi.fn()}
      />,
    );

    await waitFor(() => expect(mocks.carregarCentralCorrecaoOSV3).toHaveBeenCalled());
    const selectNovaForma = await screen.findByLabelText("Nova forma de pagamento") as HTMLSelectElement;
    expect(selectNovaForma.value).toBe("");
    expect(screen.getByText(/Estornar último recebimento/i)).toBeTruthy();

    fireEvent.change(screen.getByPlaceholderText(/Cliente pagou via PIX/i), {
      target: { value: "Cliente na verdade pagou em dinheiro no balcão" },
    });
    const btnAplicar = screen.getByRole("button", { name: /Solicitar PIN e aplicar/i }) as HTMLButtonElement;
    expect(btnAplicar.disabled).toBe(true);

    fireEvent.change(selectNovaForma, { target: { value: "dinheiro" } });
    expect(btnAplicar.disabled).toBe(false);
  });
});
