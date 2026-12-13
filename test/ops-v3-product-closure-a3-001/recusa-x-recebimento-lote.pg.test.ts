// @vitest-environment node
//
// OPS-V3-PRODUCT-CLOSURE-A3-001 — PostgreSQL REAL, local e descartável.
// Pendência P2-5 da A2: corrida "recusa do orçamento (HUB, trava OS → título)" × "recebimento em
// lote do PDV (trava SÓ o título)". Writers REAIS dos dois lados: `applyOperacaoHubAcao`
// (`reprovar_orcamento`) e `executarRecebimentoLote` (o mesmo serviço da rota
// `/api/pdv/receber-conta-lote`). Só a SESSÃO (`@/auth`), `next/cache` e um PONTO DE PAUSA no
// cancelamento do título (para segurar a trava da recusa) são simulados. Ausência de banco =
// BLOQUEIO_EXPLICITO_PG (nunca skip). Massa sintética (`qa-a3-*`), sem dado produtivo.
//
// Invariante provada nas duas ordens: nunca "título cancelado COM dinheiro" nem "orçamento recusado
// com cobrança recebida". Quem chega primeiro na trava do título decide; o outro recusa sem efeito.
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

const sessao = vi.hoisted(() => ({
  id: "qa-a3-admin",
  name: "Admin QA A3",
  role: "GERENTE",
  allowedStoreIds: [] as string[],
}));
vi.mock("@/auth", () => ({
  auth: vi.fn(async () => ({
    user: {
      ...sessao,
      storeAccess: "restricted",
      accessScope: "STORE",
      platformAuthority: false,
      allowedStoreIds: [...sessao.allowedStoreIds],
      storeModules: Object.fromEntries(sessao.allowedStoreIds.map((id) => [id, ["service", "finance", "pdv", "cash", "sales"]])),
    },
  })),
}));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));

/** Pausa armável DENTRO da transação da recusa, depois de travar OS e título e antes de cancelar. */
const pausa = vi.hoisted(() => ({ armada: false, chegou: null as null | (() => void), barreira: null as null | Promise<void> }));
vi.mock("@/lib/financeiro/adapters/os-faturamento", async (importOriginal) => {
  const real = await importOriginal<typeof import("@/lib/financeiro/adapters/os-faturamento")>();
  return {
    ...real,
    cancelContaReceberFromOS: async (input: Parameters<typeof real.cancelContaReceberFromOS>[0]) => {
      if (pausa.armada) {
        pausa.armada = false;
        pausa.chegou?.();
        await pausa.barreira;
      }
      return real.cancelContaReceberFromOS(input);
    },
  };
});

import type { Prisma } from "@/generated/prisma";
import { prisma } from "@/lib/prisma";
import { applyOperacaoHubAcao } from "@/app/actions/operacoes";
import { lancarOSAPrazoV3 } from "@/lib/operacoes-v3/pdv-servico-actions";
import { gerarOperacaoIdV3, hojeLojaV3 } from "@/lib/operacoes-v3/recebimento-misto-model";
import { localKeyContaReceberOSV3 } from "@/lib/operacoes-v3/payment-model";
import { executarRecebimentoLote, RecebimentoLoteError } from "@/lib/financeiro/services/recebimento-lote-service";

function exigirBancoLocal(): void {
  const urls = [process.env.OPS_V3_A3_TEST_DATABASE_URL, process.env.DATABASE_URL, process.env.DIRECT_URL].map((v) => (v ?? "").trim());
  if (urls.some((v) => !v)) {
    throw new Error("BLOQUEIO_EXPLICITO_PG: configure OPS_V3_A3_TEST_DATABASE_URL + DATABASE_URL + DIRECT_URL para o PostgreSQL local descartável.");
  }
  const alvos = urls.map((v) => new URL(v));
  if (alvos.some((u) => !["127.0.0.1", "localhost", "::1", "[::1]"].includes(u.hostname.toLowerCase()))) {
    throw new Error("BLOQUEIO_EXPLICITO_PG: integração só pode usar loopback.");
  }
  const chave = (u: URL) => `${u.hostname}:${u.port}${u.pathname}`;
  if (alvos.some((u) => chave(u) !== chave(alvos[0]!)) || !alvos[0]!.pathname.slice(1).startsWith("ops_v3_a3_qa")) {
    throw new Error("BLOQUEIO_EXPLICITO_PG: as três URLs devem apontar ao MESMO banco descartável ops_v3_a3_qa*.");
  }
}
exigirBancoLocal();

const SUFIXO = Date.now().toString(36);
const ENTRADA = "2026-09-18T12:00:00.000Z";
const TOTAL = 420;
const VENC = (() => {
  const [a, m, d] = hojeLojaV3().split("-").map(Number);
  return new Date(Date.UTC(a!, m! - 1, d! + 30)).toISOString().slice(0, 10);
})();
let seq = 0;
type Payload = Record<string, any>;

beforeAll(async () => {
  await prisma.adminUser.upsert({
    where: { id: sessao.id },
    update: { active: true, role: "ADMIN" },
    create: { id: sessao.id, email: `${sessao.id}@qa.test`, name: sessao.name, password: `nao-utilizavel-${SUFIXO}`, role: "ADMIN" },
  });
});
afterAll(async () => {
  await prisma.$disconnect();
});
beforeEach(() => {
  sessao.role = "GERENTE";
  pausa.armada = false;
});

async function novaLoja(): Promise<string> {
  const id = `qa-a3-${SUFIXO}-${++seq}`;
  await prisma.store.create({ data: { id, name: `Loja QA A3 ${seq}` } });
  sessao.allowedStoreIds.push(id);
  return id;
}

/**
 * OS com cobrança a prazo em aberto (título sem recebimento) e orçamento revisado REENVIADO ao
 * cliente — o estado em que o HUB oferece "reprovar orçamento".
 */
async function novaOSComTituloEmAberto(storeId: string): Promise<string> {
  const n = ++seq;
  const id = `os-qa-a3-${SUFIXO}-${n}`;
  await prisma.ordemServico.create({
    data: {
      id, storeId, numero: `OS-QA-A3-${n}`, equipamento: "Motorola G84", defeito: "Conector de carga", status: "Pronto", valorTotal: TOTAL,
      payload: {
        id, codigo: `OS-QA-A3-${n}`, storeId, criadoEm: ENTRADA,
        cliente: { nome: `Cliente QA A3 ${n}`, telefone: "11999990000" },
        equipamento: { tipo: "Smartphone", marca: "Motorola", modelo: "G84" },
        status: "pronta", operacaoStatus: "pronta", operacaoStatusV3: "pronta", valorTotal: TOTAL,
        orcamento: {
          id: `orc-${n}`, status: "aprovado", sintetizado: false, criadoEm: ENTRADA, respondidoEm: ENTRADA,
          servicos: [{ id: `srv-${n}`, descricao: "Troca de conector", valor: TOTAL }], pecas: [], desconto: 0, total: TOTAL,
        },
        aberturaV3: { versao: 1, recepcao: { recebidoPor: "Balcão QA", dataEntrada: ENTRADA } },
        timeline: [{ id: `ev-${n}`, tipo: "criacao", autor: "QA", autorTipo: "usuario", conteudo: "OS criada.", criadoEm: ENTRADA }],
      } as unknown as Prisma.InputJsonValue,
    },
  });
  sessao.role = "ADMIN";
  await lancarOSAPrazoV3(storeId, id, { vencimento: VENC, operacaoId: gerarOperacaoIdV3() });
  sessao.role = "GERENTE";
  const p = (await prisma.ordemServico.findUniqueOrThrow({ where: { id }, select: { payload: true } })).payload as Payload;
  await prisma.ordemServico.update({
    where: { id },
    data: {
      payload: {
        ...p,
        status: "aguardando_aprovacao",
        operacaoStatus: "aguardando_aprovacao",
        operacaoStatusV3: "aguardando_aprovacao",
        orcamento: { ...p.orcamento, status: "enviado" },
      } as Prisma.InputJsonValue,
    },
  });
  return id;
}

async function abrirCaixa(storeId: string): Promise<string> {
  return (await prisma.sessaoCaixa.create({ data: { storeId, operador: "QA", status: "ABERTA" } })).id;
}
async function titulo(storeId: string, osId: string) {
  return prisma.contaReceberTitulo.findUniqueOrThrow({ where: { storeId_localKey: { storeId, localKey: localKeyContaReceberOSV3(storeId, osId) } } });
}
const pagamentosDo = (t: { payload: unknown }) =>
  ((t.payload as Payload | undefined)?.historico ?? []).filter((e: Payload) => ["pagamento", "liquidacao"].includes(e.tipo)).map((e: Payload) => e.valor);

/** Lote do PDV pagando o título inteiro, na transação dada (a rota usa exatamente este serviço). */
function lote(storeId: string, sessaoId: string, localKey: string, tx: Parameters<typeof executarRecebimentoLote>[0]) {
  return executarRecebimentoLote(
    tx,
    { storeId, sessaoId, formaPagamento: "pix", idempotencyKey: `qa-a3-lote-${SUFIXO}-${++seq}`, userLabel: "Caixa QA" },
    [{ localKey, saldoEsperado: TOTAL, valorReceber: TOTAL }],
  );
}

async function esperarBloqueioNoBanco(timeoutMs = 15_000): Promise<void> {
  const fim = Date.now() + timeoutMs;
  while (Date.now() < fim) {
    const rows = await prisma.$queryRaw<Array<{ n: number }>>`
      SELECT count(*)::int AS n FROM pg_stat_activity
      WHERE datname = current_database() AND wait_event_type = 'Lock' AND pid <> pg_backend_pid()
    `;
    if ((rows[0]?.n ?? 0) >= 1) return;
    await new Promise((r) => setTimeout(r, 25));
  }
  throw new Error("a operação concorrente não chegou a esperar a trava");
}
/** `"esperando_trava"` = a promessa NÃO terminou e há transação esperando trava no banco. */
async function concluiuOuEsperaTrava(p: Promise<unknown>): Promise<"concluiu" | "esperando_trava"> {
  return Promise.race([p.then(() => "concluiu" as const, () => "concluiu" as const), esperarBloqueioNoBanco().then(() => "esperando_trava" as const)]);
}
const capturar = (p: Promise<unknown>) => p.then((v) => ({ ok: true as const, v }), (e: unknown) => ({ ok: false as const, e }));

describe("P2-5 · recusa do orçamento (HUB) × recebimento em lote do PDV no mesmo título", () => {
  it("lote trava o título antes: a recusa espera, relê o pagamento e é recusada sem efeito", async () => {
    const sid = await novaLoja();
    const caixa = await abrirCaixa(sid);
    const osId = await novaOSComTituloEmAberto(sid);
    const localKey = localKeyContaReceberOSV3(sid, osId);

    let travou!: () => void;
    const travouP = new Promise<void>((r) => (travou = r));
    let liberar!: () => void;
    const portao = new Promise<void>((r) => (liberar = r));
    // Transação do lote fica ABERTA (título travado e já pago nela) até o portão abrir.
    const loteP = capturar(
      prisma.$transaction(
        async (tx) => {
          const r = await lote(sid, caixa, localKey, tx);
          travou();
          await portao;
          return r;
        },
        { maxWait: 5_000, timeout: 60_000 },
      ),
    );
    await travouP;

    const recusaP = capturar(applyOperacaoHubAcao(sid, osId, { kind: "reprovar_orcamento" } as never));
    expect(await concluiuOuEsperaTrava(recusaP)).toBe("esperando_trava");
    liberar();

    const rl = await loteP;
    expect(rl.ok).toBe(true);
    const rr = await recusaP;
    expect(rr.ok).toBe(false);
    expect(String((rr as { e: unknown }).e)).toMatch(/Estorne o recebimento/);

    const t = await titulo(sid, osId);
    expect(t.status).toBe("pago");
    expect(pagamentosDo(t)).toEqual([TOTAL]);
    const os = (await prisma.ordemServico.findUniqueOrThrow({ where: { id: osId }, select: { payload: true } })).payload as Payload;
    expect(os.orcamento.status).toBe("enviado");
    expect(os.faturamentoStatus).not.toBe("cancelado");
    expect(await prisma.caixaOperacao.count({ where: { storeId: sid, tipo: "recebimento_cr" } })).toBe(1);
  });

  it("recusa trava o título antes: o lote espera, relê o título cancelado e é recusado sem dinheiro", async () => {
    const sid = await novaLoja();
    const caixa = await abrirCaixa(sid);
    const osId = await novaOSComTituloEmAberto(sid);
    const localKey = localKeyContaReceberOSV3(sid, osId);
    const movsAntes = await prisma.movimentacaoFinanceira.count({ where: { storeId: sid } });

    let chegou!: () => void;
    const chegouP = new Promise<void>((r) => (chegou = r));
    let liberar!: () => void;
    pausa.barreira = new Promise<void>((r) => (liberar = r));
    pausa.chegou = chegou;
    pausa.armada = true;

    // A recusa trava OS → título, confere que não há recebimento e PARA antes de cancelar.
    const recusaP = capturar(applyOperacaoHubAcao(sid, osId, { kind: "reprovar_orcamento" } as never));
    await chegouP;

    const loteP = capturar(prisma.$transaction((tx) => lote(sid, caixa, localKey, tx), { maxWait: 5_000, timeout: 60_000 }));
    expect(await concluiuOuEsperaTrava(loteP)).toBe("esperando_trava");
    liberar();

    const rr = await recusaP;
    expect(rr.ok).toBe(true);
    const rl = await loteP;
    expect(rl.ok).toBe(false);
    const erro = (rl as { e: unknown }).e;
    expect(erro).toBeInstanceOf(RecebimentoLoteError);
    expect((erro as RecebimentoLoteError).code).toBe("titulo_alterado");

    const t = await titulo(sid, osId);
    expect(t.status).toBe("cancelado");
    expect(pagamentosDo(t)).toEqual([]);
    expect(await prisma.caixaOperacao.count({ where: { storeId: sid, tipo: "recebimento_cr" } })).toBe(0);
    expect(await prisma.movimentacaoFinanceira.count({ where: { storeId: sid } })).toBe(movsAntes);
    const os = (await prisma.ordemServico.findUniqueOrThrow({ where: { id: osId }, select: { payload: true } })).payload as Payload;
    expect(os.orcamento.status).toBe("recusado");
    expect(os.faturamentoStatus).toBe("cancelado");
  });
});
