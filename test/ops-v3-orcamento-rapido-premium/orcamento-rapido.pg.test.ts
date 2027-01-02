import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

// GOAL OMNI-OPERACOES-ORCAMENTO-RAPIDO-PREMIUM-001 — integração real contra PostgreSQL descartável.
// Exercita: criar orçamento direto (complementares + alternativas) -> isolamento entre lojas ->
// edição de enviado preserva versão anterior e custos -> piso legal CDC -> aprovar sem entrada ->
// converter em OS no mesmo id (idempotente).

const ctx = vi.hoisted(() => ({
  userId: "u-admin",
  userName: "Admin QA",
  verCustos: true,
  storeId: "orc_prem_a",
}));

vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("@/lib/auth/session-entitlement", () => ({
  getSessionEntitlement: vi.fn(async () => ({ ok: true })),
}));
vi.mock("@/auth", () => ({
  auth: vi.fn(async () => ({
    user: {
      id: ctx.userId,
      name: ctx.userName,
      email: "qa@omni.test",
      role: "ADMIN",
      storeAccess: "restricted",
      accessScope: "STORE",
      platformAuthority: false,
      lojaId: ctx.storeId,
      allowedStoreIds: [ctx.storeId],
      storeModules: { [ctx.storeId]: ["service", "finance", "pdv", "cash", "sales", "catalog"] },
    },
  })),
}));
vi.mock("@/lib/auth/guard-enterprise", () => ({
  requireEnterpriseWith: vi.fn(async (sid: string) => ({
    ok: sid === ctx.storeId,
    error: sid === ctx.storeId ? undefined : "Sem permissão nesta loja.",
    permissions: {
      hubs: {
        operacoes: true,
      },
      operacoes: {
        criarOs: true,
        editarOs: true,
        cancelarOs: true,
        verCustos: ctx.verCustos,
      },
    },
  })),
}));
vi.mock("@/lib/operacoes/assert-active-store", () => ({
  assertActiveStoreId: vi.fn((sid: string) => {
    if (!sid) throw new Error("Loja ativa obrigatória.");
  }),
}));

import { PrismaClient } from "@/generated/prisma";
import {
  aprovarOrcamentoComercialV3,
  atualizarOrcamentoDiretoV3,
  confirmarEnvioManualOrcamentoV3,
  criarOrcamentoDiretoV3,
  selecionarVarianteOrcamentoV3,
} from "@/lib/operacoes-v3/orcamento-direto-actions";
import { converterOrcamentoEmOSV3 } from "@/lib/operacoes-v3/comercial-pre-os-actions";
import { hojeNaLojaV3, montarDataOperacionalV3 } from "@/lib/operacoes-v3/datas-operacionais-model";
import {
  formToOrcamentoDiretoInputV3,
  novaOpcaoServicoDiretoV3,
  novaVarianteDiretaV3,
  novoGrupoDiretoV3,
  novoServicoBlocoDiretoV3,
  novoServicoItemDiretoV3,
  orcamentoDiretoFormVazioV3,
} from "@/lib/operacoes-v3/orcamento-direto-model";
import { lerVersoesV3, orcamentoRealV3 } from "@/lib/operacoes-v3/orcamento-model";
import { lerComercialV4 } from "@/lib/operacoes-v4/orcamento-pre-os";
import { getOrdem } from "@/app/actions/ordens";

function bancoDescartavel(): string {
  const urls = [process.env.OPS_V3_ORC_PREMIUM_TEST_DATABASE_URL, process.env.DATABASE_URL, process.env.DIRECT_URL].map((v) => (v ?? "").trim());
  if (urls.some((v) => !v)) {
    throw new Error("BLOQUEIO_EXPLICITO_PG: configure OPS_V3_ORC_PREMIUM_TEST_DATABASE_URL + DATABASE_URL + DIRECT_URL (PostgreSQL local descartável).");
  }
  const alvos = urls.map((v) => new URL(v));
  if (alvos.some((u) => !["127.0.0.1", "localhost", "::1", "[::1]"].includes(u.hostname))) {
    throw new Error("BLOQUEIO_EXPLICITO_PG: só loopback.");
  }
  const chave = (u: URL) => `${u.hostname}:${u.port}${u.pathname}`;
  if (alvos.some((u) => chave(u) !== chave(alvos[0]!)) || !alvos[0]!.pathname.slice(1).startsWith("ops_v3_orc_prem_qa")) {
    throw new Error("BLOQUEIO_EXPLICITO_PG: as três URLs devem apontar ao MESMO banco descartável ops_v3_orc_prem_qa*.");
  }
  return urls[0]!;
}

const SUFIXO = Date.now().toString(36);
const LOJA_A = `orc-prem-a-${SUFIXO}`;
const LOJA_B = `orc-prem-b-${SUFIXO}`;
let prisma: PrismaClient;

describe("OMNI-OPERACOES-ORCAMENTO-RAPIDO-PREMIUM-001 — integração PG real", () => {
  beforeAll(async () => {
    prisma = new PrismaClient({ datasourceUrl: bancoDescartavel() });
    await prisma.store.createMany({
      data: [
        { id: LOJA_A, name: `Loja A QA ${SUFIXO}` },
        { id: LOJA_B, name: `Loja B QA ${SUFIXO}` },
      ],
    });
  });

  afterAll(async () => {
    await prisma.auditoriaFinanceira.deleteMany({ where: { storeId: { in: [LOJA_A, LOJA_B] } } });
    await prisma.ordemServico.deleteMany({ where: { storeId: { in: [LOJA_A, LOJA_B] } } });
    await prisma.cliente.deleteMany({ where: { storeId: { in: [LOJA_A, LOJA_B] } } });
    await prisma.store.deleteMany({ where: { id: { in: [LOJA_A, LOJA_B] } } });
    await prisma.$disconnect();
  });

  beforeEach(() => {
    ctx.storeId = LOJA_A;
    ctx.verCustos = true;
    ctx.userId = "u-admin";
    ctx.userName = "Admin QA";
  });

  it("fluxo completo: criar -> isolar loja -> enviar -> editar (versão anterior + privacidade custos) -> rejeitar garantia ilegal -> aprovar sem entrada -> converter sem duplicar", async () => {
    const grupo = novoGrupoDiretoV3("Escolha a tela");
    grupo.variantes = [
      novaVarianteDiretaV3({ id: "var-incell", rotulo: "Incell", valor: 250, custoV3: 100, garantiaDias: 90 }),
      novaVarianteDiretaV3({ id: "var-orig", rotulo: "Original", valor: 550, custoV3: 240, garantiaDias: 180, badge: "Recomendada" }),
    ];

    const inputBase = {
      cliente: { modo: "novo" as const, nome: "Fernanda Cliente", telefone: "(11) 99999-1111" },
      origemAtendimento: "whatsapp" as const,
      aparelho: { marca: "Apple", modelo: "iPhone 13" },
      defeitoRelatado: "Tela trincada",
      servicos: [
        novoServicoItemDiretoV3({
          id: "srv-limpeza",
          descricao: "Limpeza conector",
          valor: 50,
          custoV3: 10,
          garantiaModeloId: "conector",
          garantiaNaturezaV3: "duravel",
          garantiaDiasV3: 90,
          prazoTextoV3: "2 horas",
        }),
      ],
      pecas: [],
      grupos: [grupo],
      desconto: 0,
      validadeDias: 7,
      dataPropostaDia: hojeNaLojaV3(),
      observacaoCliente: "Parcelamento em 3x.",
      observacaoInterna: "Fornecedor Alpha",
    };

    const criado = await criarOrcamentoDiretoV3(LOJA_A, inputBase);
    expect(criado.osId).toBeTruthy();

    // Sem duplicar OS e sem entrada física fabricada
    const rowInicial = await prisma.ordemServico.findUniqueOrThrow({ where: { id: criado.osId } });
    expect(rowInicial.storeId).toBe(LOJA_A);
    expect(Number(rowInicial.valorTotal)).toBe(300); // complementar 50 + min(250, 550) = 300 (NUNCA 850!)
    expect(lerComercialV4(rowInicial.payload)?.tipo).toBe("orcamento_pre_os");

    // Isolamento entre lojas: Loja B não lê o orçamento da Loja A
    ctx.storeId = LOJA_B;
    await expect(getOrdem(LOJA_B, criado.osId, { readOnly: true })).resolves.toBeNull();
    ctx.storeId = LOJA_A;

    // Confirmar envio manual
    await confirmarEnvioManualOrcamentoV3(LOJA_A, criado.osId, "whatsapp");
    const aposEnvio = await getOrdem(LOJA_A, criado.osId, { readOnly: true });
    expect(orcamentoRealV3(aposEnvio)?.status).toBe("enviado");

    // Rejeitar redução abaixo da garantia legal (90d em reparo físico)
    await expect(
      atualizarOrcamentoDiretoV3(LOJA_A, criado.osId, {
        ...inputBase,
        servicos: [{ ...inputBase.servicos[0]!, garantiaDiasV3: 30 }],
      }),
    ).rejects.toThrow(/90 dias/);

    // Editar como operador SEM verCustos: preserva versão anterior E preserva custo interno gravado!
    ctx.verCustos = false;
    const editadoSemCustos = await atualizarOrcamentoDiretoV3(LOJA_A, criado.osId, {
      ...inputBase,
      servicos: [{ ...inputBase.servicos[0]!, valor: 70, custoV3: 0 }],
    });
    expect((editadoSemCustos.os.orcamento?.servicos[0] as unknown as Record<string, unknown>)?.custoV3).toBeUndefined();

    // Admin confere que custo original (10) foi preservado e versão anterior está salva
    ctx.verCustos = true;
    const rowAposEdicao = await prisma.ordemServico.findUniqueOrThrow({ where: { id: criado.osId } });
    const payloadEdicao = rowAposEdicao.payload as Parameters<typeof orcamentoRealV3>[0];
    const orcAposEdicao = orcamentoRealV3(payloadEdicao);
    expect(orcAposEdicao?.servicos.find((s) => s.id === "srv-limpeza")?.custoV3).toBe(10);
    const versoes = lerVersoesV3(payloadEdicao);
    expect(versoes.length).toBeGreaterThanOrEqual(2);
    expect(versoes.at(-1)?.snapshot.servicos.find((s) => s.id === "srv-limpeza")?.valor).toBe(50);

    // Não permite aprovar sem selecionar variante do grupo
    await expect(aprovarOrcamentoComercialV3(LOJA_A, criado.osId)).rejects.toThrow(/Selecione uma opção/);

    // Seleciona "Original" (550) -> total vira exato 70 + 550 = 620
    await selecionarVarianteOrcamentoV3(LOJA_A, criado.osId, grupo.id, "var-orig");
    const aprovada = await aprovarOrcamentoComercialV3(LOJA_A, criado.osId);
    expect(orcamentoRealV3(aprovada.os)?.status).toBe("aprovado");
    expect(lerComercialV4(aprovada.os)?.statusComercial).toBe("aprovado");
    expect(orcamentoRealV3(aprovada.os)?.total).toBe(620);

    // Converter em OS (promove o MESMO registro, idempotente)
    const entradaHoje = montarDataOperacionalV3({ dia: hojeNaLojaV3(), hora: "" });
    if (!entradaHoje.ok) throw new Error(entradaHoje.mensagem);
    const conv1 = await converterOrcamentoEmOSV3(LOJA_A, criado.osId, {
      prioridade: "media",
      localFisico: "balcao",
      previsaoEsperada: "",
      dataEntrada: entradaHoje.valor,
    });
    expect(conv1.osId).toBe(criado.osId);
    expect(conv1.jaConvertido).toBe(false);

    const conv2 = await converterOrcamentoEmOSV3(LOJA_A, criado.osId, { previsaoEsperada: "" });
    expect(conv2.osId).toBe(criado.osId);
    expect(conv2.jaConvertido).toBe(true);

    const totalRegistros = await prisma.ordemServico.count({ where: { storeId: LOJA_A } });
    expect(totalRegistros).toBe(1);
  });

  it("modelo definitivo SERVIÇO → OPÇÕES: Troca de tela (350/420/500) + Troca de bateria (200) → 550..700 e 700 exato ao escolher Original", async () => {
    const form = orcamentoDiretoFormVazioV3(hojeNaLojaV3());
    form.clienteModo = "novo";
    form.clienteNovoNome = "Rafael Homologação";
    form.clienteNovoTelefone = "(14) 99733-3420";
    form.aparelhoMarca = "Apple";
    form.aparelhoModelo = "iPhone 15";
    form.defeitoRelatado = "Tela trincada e bateria fraca";
    form.blocos = [
      novoServicoBlocoDiretoV3({
        id: "blc-tela-pg",
        nome: "Troca de tela",
        modo: "alternativas",
        garantiaModeloId: "tela",
        garantiaNaturezaV3: "duravel",
        opcoes: [
          novaOpcaoServicoDiretoV3({ id: "op-inc-pg", rotulo: "Incell", valor: 350, custoV3: 150, garantiaDias: 90 }),
          novaOpcaoServicoDiretoV3({ id: "op-prm-pg", rotulo: "Premium", valor: 420, custoV3: 200, garantiaDias: 90 }),
          novaOpcaoServicoDiretoV3({ id: "op-org-pg", rotulo: "Original", valor: 500, custoV3: 260, garantiaDias: 180 }),
        ],
      }),
      novoServicoBlocoDiretoV3({
        id: "blc-bat-pg",
        nome: "Troca de bateria",
        modo: "unico",
        garantiaModeloId: "bateria",
        garantiaNaturezaV3: "duravel",
        opcoes: [
          novaOpcaoServicoDiretoV3({ id: "op-bat-pg", rotulo: "Premium", valor: 200, custoV3: 80, garantiaDias: 90 }),
        ],
      }),
    ];

    const input = formToOrcamentoDiretoInputV3(form);
    const criado = await criarOrcamentoDiretoV3(LOJA_A, input);
    const row = await prisma.ordemServico.findUniqueOrThrow({ where: { id: criado.osId } });
    // Faixa 550..700 (min = 550, NUNCA cobrança duplicada!)
    expect(Number(row.valorTotal)).toBe(550);

    await selecionarVarianteOrcamentoV3(LOJA_A, criado.osId, "blc-tela-pg", "op-org-pg");
    const aprovado = await aprovarOrcamentoComercialV3(LOJA_A, criado.osId);
    expect(orcamentoRealV3(aprovado.os)?.total).toBe(700);
    expect(orcamentoRealV3(aprovado.os)?.status).toBe("aprovado");
  });
});
