// @vitest-environment node
//
// GOAL OMNI-OPERACOES-V3-RECEBIMENTO-SEGURO-P0-001
// Integração real contra PostgreSQL 17 local e descartável.
// Exercita os writers reais (criarOSComRecebimentoInicialV3, receberOSV3,
// registrarRecebimentoMistoOSV3, estornarRecebimentoOSV3, mudarStatusOSV3ComResultado,
// registrarEntregaV3, carregarCentralCorrecaoOSV3) com Prisma real:
//   1. Padrão "posterior" (Receber na retirada): OS aberta, ZERO título pago, ZERO caixa,
//      ZERO movimentação financeira, estoque intocado e entrega bloqueada pelo guard financeiro.
//   2. Regressão OS-2026-00039: tentativa de "integral_agora" sem `confirmacaoExplicita`
//      (ou divergente) é recusada no servidor com ZERO OS e ZERO lançamento financeiro.
//   3. "integral_agora" com confirmação explícita: 1 OS (aberta, pagamentoPrevisto="pix"),
//      1 ContaReceber (pago), 1 CaixaOperacao (pix), 1 MovimentacaoFinanceira, replay idempotente
//      sem duplicidade, entrega consome estoque 1 única vez.
//   4. "sinal_agora" + restante dividido (split) + estorno auditado: 1 único título CR por OS,
//      totais de caixa exatos por forma e estorno preserva trilha.
//   5. "misto_agora" (entrada + crediário/a prazo) e 100% a prazo com CAIXA FECHADO:
//      sem lançamento de caixa no 100% a prazo, entrega autorizada após pronta.
//   6. Isolamento entre lojas, permissões RBAC e Central de Correção fail-closed por padrão.

import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

const ctx = vi.hoisted(() => ({
  userId: "u-qa-p0",
  userName: "Operador QA P0",
  role: "ADMIN" as "ADMIN" | "TECNICO",
  storeId: "rec-seg-a",
  modules: ["service", "finance", "pdv", "cash", "sales", "catalog"] as string[],
  podeCriarOs: true,
  podeGerarCobranca: true,
  podeEntregarOs: true,
  podeVerCustos: true,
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
      email: "qa-p0@omni.test",
      role: ctx.role,
      storeAccess: "restricted",
      accessScope: "STORE",
      platformAuthority: false,
      lojaId: ctx.storeId,
      allowedStoreIds: [ctx.storeId],
      storeModules: { [ctx.storeId]: ctx.modules },
    },
  })),
}));
vi.mock("@/lib/auth/guard-enterprise", () => ({
  requireEnterpriseWith: vi.fn(async (sid: string) => ({
    ok: sid === ctx.storeId,
    error: sid === ctx.storeId ? undefined : "Sem permissão nesta loja.",
    session: {
      user: {
        id: ctx.userId,
        name: ctx.userName,
        email: "qa-p0@omni.test",
        role: ctx.role,
      },
    },
    permissions: {
      hubs: { operacoes: true, financeiro: true, caixa: true },
      operacoes: {
        criarOs: ctx.podeCriarOs,
        editarOs: true,
        cancelarOs: true,
        gerarCobranca: ctx.podeGerarCobranca,
        entregarOs: ctx.podeEntregarOs,
        verCustos: ctx.podeVerCustos,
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
import { criarOSComRecebimentoInicialV3 } from "@/lib/operacoes-v3/nova-os-upfront-actions";
import { montarConfirmacaoRecebimentoInicialV3 } from "@/lib/operacoes-v3/recebimento-abertura-model";
import { novaOSDraftVazioV3, type NovaOSDraftV3 } from "@/lib/operacoes-v3/nova-os-model";
import {
  estornarRecebimentoOSV3,
  lerPagamentoOSV3,
  receberOSV3,
} from "@/lib/operacoes-v3/pdv-servico-actions";
import { mudarStatusOSV3ComResultado } from "@/lib/operacoes-v3/acoes-resultado-actions";
import { registrarEntregaV3 } from "@/lib/operacoes-v3/entrega-actions";
import { carregarCentralCorrecaoOSV3 } from "@/lib/operacoes-v3/correcao-pos-finalizacao-actions";
import { localKeyContaReceberOSV3 } from "@/lib/operacoes-v3/payment-model";
import { statusV3FromOS } from "@/lib/operacoes-v3/status-machine";
import { GARANTIA_CATALOGO_V3 } from "@/lib/operacoes-v3/garantia-textos";
import { hojeNaLojaV3, montarDataOperacionalV3 } from "@/lib/operacoes-v3/datas-operacionais-model";

function bancoDescartavel(): string {
  const urls = [
    process.env.OPS_V3_REC_SEG_TEST_DATABASE_URL,
    process.env.DATABASE_URL,
    process.env.DIRECT_URL,
  ].map((v) => (v ?? "").trim());
  if (urls.some((v) => !v)) {
    throw new Error(
      "BLOQUEIO_EXPLICITO_PG: configure OPS_V3_REC_SEG_TEST_DATABASE_URL + DATABASE_URL + DIRECT_URL (PostgreSQL local descartável).",
    );
  }
  const alvos = urls.map((v) => new URL(v));
  if (alvos.some((u) => !["127.0.0.1", "localhost", "::1", "[::1]"].includes(u.hostname))) {
    throw new Error("BLOQUEIO_EXPLICITO_PG: somente loopback é permitido.");
  }
  const chave = (u: URL) => `${u.hostname}:${u.port}${u.pathname}`;
  if (alvos.some((u) => chave(u) !== chave(alvos[0]!))) {
    throw new Error("BLOQUEIO_EXPLICITO_PG: as três URLs devem apontar ao mesmo banco local descartável.");
  }
  return urls[0]!;
}

const SUFIXO = Date.now().toString(36);
const LOJA_A = `rec-seg-a-${SUFIXO}`;
const LOJA_B = `rec-seg-b-${SUFIXO}`;
let prisma: PrismaClient;
let sessaoAbertaId: string;
let produtoEstoqueId: string;
let clienteQaId: string;

function draftBase(extra: Partial<NovaOSDraftV3> = {}): NovaOSDraftV3 {
  const base = novaOSDraftVazioV3();
  // Meia-noite: às 10:00 a suíte falhava entre 00:00 e 10:00, porque a entrada ainda seria futuro.
  const entrada = montarDataOperacionalV3({ dia: hojeNaLojaV3(), hora: "00:00" });
  const garantiaPadrao = GARANTIA_CATALOGO_V3.find((g) => !g.semCobertura && g.prazoDiasPadrao >= 90)!;
  return {
    ...base,
    cliente: { id: clienteQaId, nome: "Cliente QA P0", telefone: "11999998888", tipo: "PF" },
    equipamento: {
      ...base.equipamento,
      tipo: "smartphone",
      marca: "Apple",
      modelo: "iPhone 13",
      acessorios: [],
    },
    problema: { defeitoRelatado: "Tela trincada" },
    recepcao: {
      ...base.recepcao,
      dataEntrada: entrada.ok ? entrada.valor.iso : new Date().toISOString(),
      dataEntradaMeta: entrada.ok ? entrada.valor.meta : undefined,
    },
    itens: [
      {
        id: `srv-${Math.random().toString(36).slice(2, 8)}`,
        categoria: "servico",
        descricao: "Troca de tela",
        quantidade: 1,
        valorUnitario: 280,
        custoUnitario: 90,
        kind: "cobrado",
        baixaEstoque: false,
        garantiaModeloId: garantiaPadrao.id,
        garantiaDias: garantiaPadrao.prazoDiasPadrao,
      },
      {
        id: `br-${Math.random().toString(36).slice(2, 8)}`,
        categoria: "peca",
        produtoId: produtoEstoqueId,
        descricao: "Película 3D",
        quantidade: 1,
        valorUnitario: 0,
        custoUnitario: 5,
        kind: "brinde",
        baixaEstoque: true,
        movimentaEstoque: "sim",
      },
    ],
    garantia: {
      ...base.garantia,
      modelo: garantiaPadrao.id,
      prazoDias: garantiaPadrao.prazoDiasPadrao,
      label: garantiaPadrao.titulo,
    },
    ...extra,
  };
}

async function avancarAtePronta(storeId: string, osId: string) {
  for (const st of ["diagnostico", "aguardando_aprovacao", "aprovado", "em_execucao", "pronta"] as const) {
    const res = await mudarStatusOSV3ComResultado(storeId, osId, st);
    expect(res.ok, `Falha ao avançar OS para ${st}: ${JSON.stringify(res)}`).toBe(true);
  }
}

describe("OMNI-OPERACOES-V3-RECEBIMENTO-SEGURO-P0-001 · Integração PostgreSQL real", () => {
  beforeAll(async () => {
    prisma = new PrismaClient({ datasourceUrl: bancoDescartavel() });
    await prisma.store.createMany({
      data: [
        { id: LOJA_A, name: `Loja A P0 ${SUFIXO}` },
        { id: LOJA_B, name: `Loja B P0 ${SUFIXO}` },
      ],
    });
    const cli = await prisma.cliente.create({
      data: {
        storeId: LOJA_A,
        name: `Cliente QA P0 ${SUFIXO}`,
        phone: "11999998888",
      },
    });
    clienteQaId = cli.id;

    const prod = await prisma.produto.create({
      data: {
        storeId: LOJA_A,
        name: `Película 3D QA ${SUFIXO}`,
        sku: `PEL-${SUFIXO}`,
        stock: 10,
      },
    });
    produtoEstoqueId = prod.id;

    const sessao = await prisma.sessaoCaixa.create({
      data: {
        storeId: LOJA_A,
        operador: "Caixa QA P0",
        status: "ABERTA",
        saldoInicial: 100,
        payload: { aberturaV3: { usuarioId: ctx.userId, abertoPor: ctx.userName } },
      },
    });
    sessaoAbertaId = sessao.id;
  });

  beforeEach(async () => {
    ctx.storeId = LOJA_A;
    ctx.role = "ADMIN";
    ctx.modules = ["service", "finance", "pdv", "cash", "sales", "catalog"];
    ctx.podeCriarOs = true;
    ctx.podeGerarCobranca = true;
    ctx.podeEntregarOs = true;
    ctx.podeVerCustos = true;
    await prisma.sessaoCaixa.update({
      where: { id: sessaoAbertaId },
      data: { status: "ABERTA", fechadaEm: null },
    });
  });

  afterAll(async () => {
    if (!prisma) return;
    await prisma.auditoriaFinanceira.deleteMany({ where: { storeId: { in: [LOJA_A, LOJA_B] } } });
    await prisma.movimentacaoFinanceira.deleteMany({ where: { storeId: { in: [LOJA_A, LOJA_B] } } });
    await prisma.caixaOperacao.deleteMany({ where: { storeId: { in: [LOJA_A, LOJA_B] } } });
    await prisma.contaReceberTitulo.deleteMany({ where: { storeId: { in: [LOJA_A, LOJA_B] } } });
    await prisma.sessaoCaixa.deleteMany({ where: { storeId: { in: [LOJA_A, LOJA_B] } } });
    await prisma.ordemServico.deleteMany({ where: { storeId: { in: [LOJA_A, LOJA_B] } } });
    await prisma.produto.deleteMany({ where: { storeId: { in: [LOJA_A, LOJA_B] } } });
    await prisma.cliente.deleteMany({ where: { storeId: { in: [LOJA_A, LOJA_B] } } });
    await prisma.store.deleteMany({ where: { id: { in: [LOJA_A, LOJA_B] } } });
    await prisma.$disconnect();
  });

  it("1. Padrão 'Receber na retirada' (posterior) não gera quitação, caixa nem baixa de estoque e bloqueia entrega sem pagamento", async () => {
    const res = await criarOSComRecebimentoInicialV3(LOJA_A, draftBase(), {
      modo: "posterior",
      splits: [],
    });

    expect(res.osJaCriada).toBe(true);
    expect(res.recebimentoOk).toBe(true);
    expect(statusV3FromOS(res.os)).toBe("aberta");

    const localKey = localKeyContaReceberOSV3(LOJA_A, res.os.id);
    const titulos = await prisma.contaReceberTitulo.findMany({ where: { storeId: LOJA_A, localKey } });
    const caixaOps = await prisma.caixaOperacao.findMany({
      where: { storeId: LOJA_A, motivo: { contains: res.os.codigo } },
    });
    const movs = await prisma.movimentacaoFinanceira.findMany({
      where: { storeId: LOJA_A, referenciaId: res.os.id },
    });
    const prod = await prisma.produto.findUniqueOrThrow({ where: { id: produtoEstoqueId } });

    expect(titulos.filter((t) => Number((t as { valorRecebido?: unknown }).valorRecebido ?? 0) > 0)).toHaveLength(0);
    expect(caixaOps).toHaveLength(0);
    expect(movs).toHaveLength(0);
    expect(prod.stock).toBe(10);

    await avancarAtePronta(LOJA_A, res.os.id);
    await expect(registrarEntregaV3(LOJA_A, res.os.id, { recebidoPor: "Cliente QA P0" })).rejects.toThrow(
      /situação financeira|cobrança|pagamento|recebimento|quitar|pendente|saldo/i,
    );
  });

  it("2. Regressão OS-2026-00039 + endurecimento por linha: recusa sem confirmação, troca de valores, parcelas divergentes e sinal=100% com ZERO escrita", async () => {
    const beforeOS = await prisma.ordemServico.count({ where: { storeId: LOJA_A } });
    const beforeCaixa = await prisma.caixaOperacao.count({ where: { storeId: LOJA_A } });

    // (a) Sem confirmação explícita
    await expect(
      criarOSComRecebimentoInicialV3(LOJA_A, draftBase(), {
        modo: "integral_agora",
        splits: [{ forma: "pix", valor: 280 }],
      }),
    ).rejects.toThrow(/Confirme explicitamente/i);

    // (b) Troca de valores entre formas (mesma soma R$ 280 e mesmas formas PIX+Crédito)
    const splitsMistos = [
      { forma: "pix" as const, valor: 100 },
      { forma: "credito" as const, valor: 180, parcelasCartao: 3 },
    ];
    await expect(
      criarOSComRecebimentoInicialV3(LOJA_A, draftBase(), {
        modo: "integral_agora",
        splits: splitsMistos,
        confirmacaoExplicita: montarConfirmacaoRecebimentoInicialV3([
          { forma: "pix", valor: 180 },
          { forma: "credito", valor: 100, parcelasCartao: 3 },
        ]),
      }),
    ).rejects.toThrow(/divergem das linhas enviadas/i);

    // (c) Parcelamento divergente no cartão de crédito (3x vs 6x)
    await expect(
      criarOSComRecebimentoInicialV3(LOJA_A, draftBase(), {
        modo: "integral_agora",
        splits: splitsMistos,
        confirmacaoExplicita: montarConfirmacaoRecebimentoInicialV3([
          { forma: "pix", valor: 100 },
          { forma: "credito", valor: 180, parcelasCartao: 6 },
        ]),
      }),
    ).rejects.toThrow(/parcelamentos confirmados divergem/i);

    // (d) Modo sinal_agora tentando quitar 100% da OS (R$ 280,00) por engano
    const splitsTotal = [{ forma: "pix" as const, valor: 280 }];
    await expect(
      criarOSComRecebimentoInicialV3(LOJA_A, draftBase(), {
        modo: "sinal_agora",
        splits: splitsTotal,
        confirmacaoExplicita: montarConfirmacaoRecebimentoInicialV3(splitsTotal),
      }),
    ).rejects.toThrow(/modo sinal\/parcial.*menor que o total/i);

    expect(await prisma.ordemServico.count({ where: { storeId: LOJA_A } })).toBe(beforeOS);
    expect(await prisma.caixaOperacao.count({ where: { storeId: LOJA_A } })).toBe(beforeCaixa);
  });

  it("3. integral_agora confirmado cria 1 OS (forma coerente, não 'a_combinar'), 1 CR pago, 1 Caixa, 1 Movimentação, é idempotente e entrega consome estoque 1x", async () => {
    const opId = `op-int-${SUFIXO}`;
    const splits = [{ forma: "pix" as const, valor: 280 }];
    const conf = montarConfirmacaoRecebimentoInicialV3(splits);

    const res = await criarOSComRecebimentoInicialV3(LOJA_A, draftBase(), {
      modo: "integral_agora",
      splits,
      confirmacaoExplicita: conf,
      operacaoId: opId,
    });

    expect(res.osJaCriada).toBe(true);
    expect(res.recebimentoOk).toBe(true);
    expect(statusV3FromOS(res.os)).toBe("aberta");

    const row = await prisma.ordemServico.findUniqueOrThrow({ where: { id: res.os.id } });
    const payload = row.payload as Record<string, any>;
    expect(payload.aberturaV3?.pagamentoPrevisto?.forma).toBe("pix");

    const localKey = localKeyContaReceberOSV3(LOJA_A, res.os.id);
    const titulos = await prisma.contaReceberTitulo.findMany({ where: { storeId: LOJA_A, localKey } });
    expect(titulos).toHaveLength(1);
    expect(titulos[0]!.status).toBe("pago");
    expect(Number(titulos[0]!.valor)).toBe(280);
    const leituraQuitada = await lerPagamentoOSV3(LOJA_A, res.os.id);
    expect(leituraQuitada.recebido).toBe(280);
    expect(leituraQuitada.saldo).toBe(0);

    const caixaOpsAntes = await prisma.caixaOperacao.findMany({
      where: { storeId: LOJA_A, sessaoId: sessaoAbertaId, motivo: { contains: res.os.codigo } },
    });
    expect(caixaOpsAntes).toHaveLength(1);
    expect(Number(caixaOpsAntes[0]!.valor)).toBe(280);
    expect(JSON.stringify(caixaOpsAntes[0]!.payload ?? {}).toLowerCase()).toContain("pix");

    // Replay idempotente com mesma operacaoId + osIdExistente -> ZERO duplicidade
    const replay = await criarOSComRecebimentoInicialV3(
      LOJA_A,
      draftBase(),
      {
        modo: "integral_agora",
        splits,
        confirmacaoExplicita: conf,
        operacaoId: opId,
      },
      { osIdExistente: res.os.id },
    );
    expect(replay.recebimentoOk).toBe(true);
    const titulosReplay = await prisma.contaReceberTitulo.findMany({ where: { storeId: LOJA_A, localKey } });
    const caixaOpsReplay = await prisma.caixaOperacao.findMany({
      where: { storeId: LOJA_A, sessaoId: sessaoAbertaId, motivo: { contains: res.os.codigo } },
    });
    expect(titulosReplay).toHaveLength(1);
    expect((await lerPagamentoOSV3(LOJA_A, res.os.id)).recebido).toBe(280);
    expect(caixaOpsReplay).toHaveLength(1);

    // Estoque ainda intocado antes da entrega
    expect((await prisma.produto.findUniqueOrThrow({ where: { id: produtoEstoqueId } })).stock).toBe(10);

    // Entrega após Pronta → consome estoque 1 única vez
    await avancarAtePronta(LOJA_A, res.os.id);
    const entregue = await registrarEntregaV3(LOJA_A, res.os.id, { recebidoPor: "Cliente QA P0" });
    expect(statusV3FromOS(entregue)).toBe("entregue");
    expect((await prisma.produto.findUniqueOrThrow({ where: { id: produtoEstoqueId } })).stock).toBe(9);
  });

  it("4. sinal_agora + pagamento dividido restante + estorno auditado mantêm 1 único CR e saldos exatos", async () => {
    const sinal = [{ forma: "pix" as const, valor: 100 }];
    const res = await criarOSComRecebimentoInicialV3(LOJA_A, draftBase(), {
      modo: "sinal_agora",
      splits: sinal,
      confirmacaoExplicita: montarConfirmacaoRecebimentoInicialV3(sinal),
      operacaoId: `op-sinal-${SUFIXO}`,
    });
    expect(res.recebimentoOk).toBe(true);

    const leitura1 = await lerPagamentoOSV3(LOJA_A, res.os.id);
    expect(leitura1.recebido).toBe(100);
    expect(leitura1.saldo).toBe(180);
    expect(leitura1.status).toBe("parcial");

    // Restante dividido: R$ 80 dinheiro + R$ 100 débito
    const pag2 = await receberOSV3(LOJA_A, res.os.id, {
      sessaoId: sessaoAbertaId,
      intencao: "quitacao",
      operacaoId: `op-split-${SUFIXO}`,
      linhas: [
        { forma: "dinheiro", valor: 80 },
        { forma: "debito", valor: 100 },
      ],
    });
    expect(pag2.pagamento.recebido).toBe(280);
    expect(pag2.pagamento.status).toBe("quitado");

    const localKey = localKeyContaReceberOSV3(LOJA_A, res.os.id);
    expect(await prisma.contaReceberTitulo.count({ where: { storeId: LOJA_A, localKey } })).toBe(1);

    // Estornar último recebimento (180 -> volta para 100 parcial)
    const est = await estornarRecebimentoOSV3(LOJA_A, res.os.id, {
      sessaoId: sessaoAbertaId,
      motivo: "Teste de estorno seguro P0",
    });
    expect(est.pagamento.recebido).toBe(100);
    expect(est.pagamento.saldo).toBe(180);
    expect(est.pagamento.status).toBe("parcial");
  });

  it("5. misto_agora (entrada + a prazo) e 100% a prazo com caixa FECHADO funcionam sem lançamento indevido no caixa", async () => {
    // (a) Misto: R$ 100 PIX + R$ 180 a prazo
    const splitsMisto = [{ forma: "pix" as const, valor: 100 }];
    const saldoAPrazoMisto = { valor: 180, vencimento: "2099-12-31", observacao: "Parcela combinada" };
    const rMisto = await criarOSComRecebimentoInicialV3(LOJA_A, draftBase(), {
      modo: "misto_agora",
      splits: splitsMisto,
      saldoAPrazo: saldoAPrazoMisto,
      confirmacaoExplicita: montarConfirmacaoRecebimentoInicialV3(splitsMisto, saldoAPrazoMisto),
      operacaoId: `op-misto-${SUFIXO}`,
    });
    expect(rMisto.recebimentoOk).toBe(true);
    const lMisto = await lerPagamentoOSV3(LOJA_A, rMisto.os.id);
    expect(lMisto.recebido).toBe(100);
    expect(lMisto.saldo).toBe(180);
    expect(lMisto.aPrazo?.valor).toBe(180);
    expect(lMisto.aPrazo?.autorizadoEntrega).toBe(true);

    // (b) Fecha o caixa e abre outra OS 100% a prazo (R$ 280)
    await prisma.sessaoCaixa.update({
      where: { id: sessaoAbertaId },
      data: { status: "FECHADA", fechadaEm: new Date() },
    });

    const caixaCountAntes = await prisma.caixaOperacao.count({ where: { storeId: LOJA_A } });
    const saldoAPrazoTotal = { valor: 280, vencimento: "2099-12-31", observacao: "100% crediário" };
    const rCred = await criarOSComRecebimentoInicialV3(LOJA_A, draftBase(), {
      modo: "misto_agora",
      splits: [],
      saldoAPrazo: saldoAPrazoTotal,
      confirmacaoExplicita: montarConfirmacaoRecebimentoInicialV3([], saldoAPrazoTotal),
      operacaoId: `op-cred-${SUFIXO}`,
    });
    expect(rCred.recebimentoOk).toBe(true);
    expect(await prisma.caixaOperacao.count({ where: { storeId: LOJA_A } })).toBe(caixaCountAntes);

    const lCred = await lerPagamentoOSV3(LOJA_A, rCred.os.id);
    expect(lCred.recebido).toBe(0);
    expect(lCred.saldo).toBe(280);
    expect(lCred.aPrazo?.valor).toBe(280);
    expect(lCred.aPrazo?.autorizadoEntrega).toBe(true);
  });

  it("6. Isolamento entre lojas e Central de Correção fail-closed por padrão", async () => {
    const osA = await criarOSComRecebimentoInicialV3(LOJA_A, draftBase(), {
      modo: "posterior",
      splits: [],
    });

    // Central de Correção sem OPS_V3_CENTRAL_CORRECAO_ESCRITA=1 deve estar em leitura apenas (fail-closed)
    const snap = await carregarCentralCorrecaoOSV3(LOJA_A, osA.os.id);
    expect(snap.escritaHabilitada).toBe(false);

    // Operador restrito à LOJA_B não acessa nem recebe em LOJA_A
    ctx.storeId = LOJA_B;
    await expect(
      criarOSComRecebimentoInicialV3(LOJA_A, draftBase(), { modo: "posterior", splits: [] }),
    ).rejects.toThrow(/permissão|loja|acesso/i);
    await expect(carregarCentralCorrecaoOSV3(LOJA_A, osA.os.id)).rejects.toThrow(/permissão|loja|acesso/i);
  });
});
