// @vitest-environment node
//
// OPS-V3-CRITICAL-INTEGRITY-HARDENING-A1-001 — PostgreSQL REAL, local e descartável.
// Regressões dos achados confirmados (F01 saga do Atendimento Rápido, F02 RBAC financeiro,
// F03 autorização antes de escrever, F04 campos do servidor no patch genérico, status pelo
// patch genérico) contra os writers REAIS. Só a SESSÃO (`@/auth`) e `next/cache` são
// simulados; a permissão é a matriz REAL por papel. Falhas são injetadas no delegate do
// Prisma (uma vez, por predicado) — nunca em mock de serviço. Ausência de banco =
// BLOQUEIO_EXPLICITO_PG (nunca skip). Massa sintética (`qa-a1-*`), sem dado produtivo.
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

const sessao = vi.hoisted(() => ({
  id: "qa-a1-admin",
  name: "Admin QA A1",
  role: "ADMIN",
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

// Injeção de falha: a PRÓXIMA chamada ao delegate que casar o predicado lança (uma vez).
type Falha = { modelo: string; metodos: readonly string[]; quando: (args: Record<string, any>) => boolean; erro: string };
const injetar = vi.hoisted(() => ({ falha: null as null | Falha }));

vi.mock("@/lib/prisma", async (importOriginal) => {
  const real = await importOriginal<typeof import("@/lib/prisma")>();
  const envolverDelegate = (modelo: string, delegate: object) =>
    new Proxy(delegate, {
      get(t, p) {
        const fn = Reflect.get(t, p);
        if (typeof fn !== "function") return fn;
        return async (args: unknown) => {
          const f = injetar.falha;
          if (f && f.modelo === modelo && f.metodos.includes(String(p)) && f.quando((args ?? {}) as Record<string, any>)) {
            injetar.falha = null;
            throw new Error(f.erro);
          }
          return (fn as (a: unknown) => Promise<unknown>).call(t, args);
        };
      },
    });
  const MODELOS = new Set(["ordemServico", "contaReceberTitulo", "caixaOperacao"]);
  const envolverCliente = (client: object): object =>
    new Proxy(client, {
      get(t, p) {
        const v = Reflect.get(t, p);
        if (typeof p === "string" && MODELOS.has(p) && v && typeof v === "object") return envolverDelegate(p, v);
        if (p === "$transaction" && typeof v === "function") {
          return (arg: unknown, opts?: unknown) =>
            typeof arg === "function"
              ? (v as (...a: unknown[]) => unknown).call(t, (tx: object) => (arg as (tx: object) => unknown)(envolverCliente(tx)), opts)
              : (v as (...a: unknown[]) => unknown).call(t, arg, opts);
        }
        return typeof v === "function" ? (v as (...a: unknown[]) => unknown).bind(t) : v;
      },
    });
  const prismaEnvolvido = envolverCliente(real.prisma) as typeof real.prisma;
  return {
    ...real,
    prisma: prismaEnvolvido,
    withPrismaSafe: <T,>(op: (db: typeof real.prisma) => Promise<T>, fallback: T) => real.withPrismaSafe(() => op(prismaEnvolvido), fallback),
  };
});

import type { Prisma } from "@/generated/prisma";
import { prisma } from "@/lib/prisma";
import { updateOSPayload, updateOSStatus } from "@/app/actions/operacoes";
import { estornarRecebimentoOSV3, lancarOSAPrazoV3, receberOSV3 } from "@/lib/operacoes-v3/pdv-servico-actions";
import { registrarEntregaV3 } from "@/lib/operacoes-v3/entrega-actions";
import { finalizarAtendimentoRapidoV3 } from "@/lib/operacoes-v3/atendimento-rapido-actions";
import { gerarOperacaoIdV3, hojeLojaV3 } from "@/lib/operacoes-v3/recebimento-misto-model";
import { localKeyContaReceberOSV3 } from "@/lib/operacoes-v3/payment-model";
import { projetarStatusV2 } from "@/lib/operacoes-v3/status-machine";
import { operacaoStatusToPrismaStatus } from "@/components/operacoes/lovable/utils/os-status";

function exigirBancoLocal(): void {
  const urls = [process.env.OPS_V3_A1_TEST_DATABASE_URL, process.env.DATABASE_URL, process.env.DIRECT_URL].map((v) => (v ?? "").trim());
  if (urls.some((v) => !v)) {
    throw new Error("BLOQUEIO_EXPLICITO_PG: configure OPS_V3_A1_TEST_DATABASE_URL + DATABASE_URL + DIRECT_URL para o PostgreSQL local descartável.");
  }
  const alvos = urls.map((v) => new URL(v));
  if (alvos.some((u) => !["127.0.0.1", "localhost", "::1", "[::1]"].includes(u.hostname.toLowerCase()))) {
    throw new Error("BLOQUEIO_EXPLICITO_PG: integração só pode usar loopback.");
  }
  const chave = (u: URL) => `${u.hostname}:${u.port}${u.pathname}`;
  if (alvos.some((u) => chave(u) !== chave(alvos[0]!)) || !alvos[0]!.pathname.slice(1).startsWith("ops_v3_a1_qa")) {
    throw new Error("BLOQUEIO_EXPLICITO_PG: as três URLs devem apontar ao MESMO banco descartável ops_v3_a1_qa*.");
  }
}
exigirBancoLocal();

const SUFIXO = Date.now().toString(36);
const ENTRADA = "2026-09-18T12:00:00.000Z";
const VENC = (() => {
  const [a, m, d] = hojeLojaV3().split("-").map(Number);
  return new Date(Date.UTC(a!, m! - 1, d! + 30)).toISOString().slice(0, 10);
})();
let seq = 0;
type Payload = Record<string, any>;
const STATUS_COLUNA_ENTREGUE = operacaoStatusToPrismaStatus(projetarStatusV2("entregue"));
const STATUS_COLUNA_CANCELADA = operacaoStatusToPrismaStatus(projetarStatusV2("cancelada"));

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
  sessao.role = "ADMIN";
  injetar.falha = null;
});

async function novaLoja(): Promise<string> {
  const id = `qa-a1-${SUFIXO}-${++seq}`;
  await prisma.store.create({ data: { id, name: `Loja QA A1 ${seq}` } });
  sessao.allowedStoreIds.push(id);
  return id;
}

/** OS "pronta" com orçamento aprovado de R$ 420 e nenhum pagamento. */
async function novaOS(storeId: string, total = 420): Promise<string> {
  const n = ++seq;
  const id = `os-qa-a1-${SUFIXO}-${n}`;
  const codigo = `OS-QA-A1-${n}`;
  await prisma.ordemServico.create({
    data: {
      id, storeId, numero: codigo, equipamento: "Samsung S20 FE", defeito: "Tela quebrada", status: "Pronto", valorTotal: total,
      payload: {
        id, codigo, storeId, criadoEm: ENTRADA,
        cliente: { nome: `Cliente QA A1 ${n}` },
        equipamento: { tipo: "Smartphone", marca: "Samsung", modelo: "S20 FE" },
        status: "pronta", operacaoStatus: "pronta", operacaoStatusV3: "pronta", valorTotal: total,
        orcamento: {
          id: `orc-${n}`, status: "aprovado", sintetizado: false, criadoEm: ENTRADA, respondidoEm: ENTRADA,
          servicos: [{ id: `srv-${n}`, descricao: "Troca de Tela", valor: total }], pecas: [], desconto: 0, total,
        },
        aberturaV3: { versao: 1, recepcao: { recebidoPor: "Balcão QA", dataEntrada: ENTRADA } },
        timeline: [{ id: `ev-${n}`, tipo: "criacao", autor: "QA", autorTipo: "usuario", conteudo: "OS criada.", criadoEm: ENTRADA }],
      } as unknown as Prisma.InputJsonValue,
    },
  });
  return id;
}

async function abrirCaixa(storeId: string): Promise<string> {
  // SECURITY-CLOSURE-003: sessão aberta pelo PRÓPRIO operador (autoria que a rota oficial /api/ops/caixa/abrir grava).
  return (await prisma.sessaoCaixa.create({ data: { storeId, operador: "QA", status: "ABERTA", payload: { aberturaV3: { usuarioId: sessao.id } } } })).id;
}
async function lerOS(osId: string) {
  const r = await prisma.ordemServico.findUniqueOrThrow({ where: { id: osId }, select: { payload: true, status: true } });
  return { payload: r.payload as Payload, coluna: r.status };
}
async function titulo(storeId: string, osId: string) {
  return prisma.contaReceberTitulo.findUnique({ where: { storeId_localKey: { storeId, localKey: localKeyContaReceberOSV3(storeId, osId) } } });
}
const pagamentosDo = (t: { payload: unknown } | null) =>
  ((t?.payload as Payload | undefined)?.historico ?? []).filter((e: Payload) => ["pagamento", "liquidacao"].includes(e.tipo)).map((e: Payload) => e.valor);
/** Dinheiro da loja: títulos, caixa e movimentações. */
async function fotoFinanceira(storeId: string): Promise<string> {
  const [titulos, caixa, movs] = await Promise.all([
    prisma.contaReceberTitulo.findMany({ where: { storeId }, select: { id: true, status: true, valor: true, payload: true }, orderBy: { id: "asc" } }),
    prisma.caixaOperacao.findMany({ where: { storeId }, select: { valor: true, tipo: true, payload: true }, orderBy: { at: "asc" } }),
    prisma.movimentacaoFinanceira.count({ where: { storeId } }),
  ]);
  return JSON.stringify({ titulos, caixa, movs });
}
async function fotoLoja(storeId: string): Promise<string> {
  const [os, clientes] = await Promise.all([
    prisma.ordemServico.findMany({ where: { storeId }, select: { id: true, status: true, payload: true }, orderBy: { id: "asc" } }),
    prisma.cliente.count({ where: { storeId } }),
  ]);
  return JSON.stringify({ os, clientes, fin: await fotoFinanceira(storeId) });
}
const ATENDIMENTO = { cliente: { modo: "balcao" as const }, servico: { nome: "Película QA", valor: 35 }, formaPagamento: "pix" as const };

// ─── F04 · patch genérico não forja estado do servidor ─────────────────────────────────────
describe("F04 · updateOSPayload não troca estado de domínio do servidor", () => {
  // A guarda de entrega só aceita "sem cobrança" em OS de total zero/sem preço: o patch forjado
  // entregava essa OS sem autorização real e com o NOME de outra pessoa na auditoria.
  it("técnico forja `entregaSemCobrancaV3` (em nome do gerente) pelo patch: descartado; entrega de OS sem valor segue exigindo autorização", async () => {
    const sid = await novaLoja();
    const osId = await novaOS(sid, 0);
    sessao.role = "TECNICO"; // editarOs + entregarOs, sem gerarCobranca
    const forjada = {
      versao: 1, categoria: "cortesia", motivo: "forjado pelo patch", autorizadoPorId: "id-do-gerente", autorizadoPorNome: "Gerente da Loja",
      autorizadoEm: new Date().toISOString(), storeId: sid, status: "ativo",
    };
    await updateOSPayload(sid, osId, { observacoes: "patch legítimo", entregaSemCobrancaV3: forjada } as never);
    const { payload } = await lerOS(osId);
    expect(payload).not.toHaveProperty("entregaSemCobrancaV3");
    expect(payload.observacoes).toBe("patch legítimo");
    const antes = await fotoFinanceira(sid);
    await expect(registrarEntregaV3(sid, osId, { recebidoPor: "Cliente" })).rejects.toThrow(/justifique a entrega sem cobrança/);
    const depois = await lerOS(osId);
    expect(depois.payload.operacaoStatusV3).toBe("pronta");
    expect(await fotoFinanceira(sid)).toBe(antes);
    // Política vigente preservada: o técnico (entregarOs) autoriza a entrega sem cobrança pelo
    // caminho próprio — e a auditoria registra QUEM autorizou de fato (a sessão), não o forjado.
    const entregue = await registrarEntregaV3(sid, osId, { recebidoPor: "Cliente", semCobranca: { categoria: "garantia", motivo: "Retorno em garantia" } });
    expect((entregue as Payload).operacaoStatusV3).toBe("entregue");
    expect((await lerOS(osId)).payload.entregaSemCobrancaV3).toMatchObject({ categoria: "garantia", autorizadoPorId: sessao.id, storeId: sid });
  });

  it("status autoritativo, marcadores de estoque e outros `*V3`/`*V4` forjados não entram", async () => {
    const sid = await novaLoja();
    const osId = await novaOS(sid);
    sessao.role = "TECNICO";
    await updateOSPayload(sid, osId, {
      operacaoStatusV3: "entregue",
      estoqueConsumido: true,
      entregaV3: { entregueEm: ENTRADA },
      comercialV4: { forjado: true },
      atendimentoRapidoV3: { operacaoId: "forjado" },
      pagamentoV3: { status: "pago" },
      observacoes: "ok",
    } as never);
    const { payload, coluna } = await lerOS(osId);
    expect(payload.operacaoStatusV3).toBe("pronta");
    for (const campo of ["estoqueConsumido", "entregaV3", "comercialV4", "atendimentoRapidoV3", "pagamentoV3"]) expect(payload, campo).not.toHaveProperty(campo);
    expect(payload.observacoes).toBe("ok");
    expect(coluna).toBe("Pronto");
  });

  // A2-001 endureceu N01: o patch genérico não cancela para NINGUÉM (pulava o contrato de
  // cancelamento: título travado + recusa com recebimento). Cancelar = `updateOSStatus`/V3,
  // com a permissão do status.
  it("status pelo patch genérico: ninguém cancela por ele; o técnico não cancela; o gerente cancela pela ação de status", async () => {
    const sid = await novaLoja();
    const osId = await novaOS(sid);
    sessao.role = "TECNICO";
    const antes = await fotoLoja(sid);
    await expect(updateOSPayload(sid, osId, { status: "cancelada" } as never)).rejects.toThrow(/ação de cancelamento/);
    await expect(updateOSPayload(sid, osId, { operacaoStatus: "cancelada" } as never)).rejects.toThrow(/ação de cancelamento/);
    await expect(updateOSStatus(sid, osId, "cancelada")).rejects.toThrow(/Sem permissão/);
    expect(await fotoLoja(sid)).toBe(antes);
    sessao.role = "GERENTE";
    await expect(updateOSPayload(sid, osId, { status: "cancelada" } as never)).rejects.toThrow(/ação de cancelamento/);
    expect(await fotoLoja(sid)).toBe(antes);
    await updateOSStatus(sid, osId, "cancelada");
    expect((await lerOS(osId)).payload.status).toBe("cancelada");
  });
});

// ─── F02 · RBAC financeiro (matriz real) ───────────────────────────────────────────────────
describe("F02 · movimentar dinheiro exige `gerarCobranca` (técnico executa serviço, não cobra)", () => {
  it("técnico: receber, lançar a prazo, estornar e mexer no faturamento pelo patch são negados sem efeito", async () => {
    const sid = await novaLoja();
    const caixa = await abrirCaixa(sid);
    const osId = await novaOS(sid);
    const pagaId = await novaOS(sid);
    await receberOSV3(sid, pagaId, { linhas: [{ forma: "pix", valor: 420 }], sessaoId: caixa, operacaoId: gerarOperacaoIdV3() }); // ADMIN
    const antes = await fotoLoja(sid);
    sessao.role = "TECNICO";
    await expect(receberOSV3(sid, osId, { linhas: [{ forma: "pix", valor: 420 }], sessaoId: caixa, operacaoId: gerarOperacaoIdV3() })).rejects.toThrow(/Sem permissão/);
    await expect(lancarOSAPrazoV3(sid, osId, { vencimento: VENC, operacaoId: gerarOperacaoIdV3() })).rejects.toThrow(/Sem permissão/);
    // Revisão P1-2: `faturamento*` pelo patch genérico cancelaria o título JÁ RECEBIDO ou reescreveria o valor.
    // A2-001: o patch genérico recusa `faturamento*` para QUALQUER papel (ver suíte A2 com gerente/admin).
    await expect(updateOSPayload(sid, pagaId, { faturamentoPendente: false } as never)).rejects.toThrow(/cobrança da OS não pode ser alterada/);
    await expect(updateOSPayload(sid, osId, { faturamentoPendente: true, faturamentoStatus: "pendente", faturamentoTotal: 1 } as never)).rejects.toThrow(/cobrança da OS não pode ser alterada/);
    await expect(estornarRecebimentoOSV3(sid, pagaId, { sessaoId: caixa, motivo: "QA", recebidoEsperado: 420 })).rejects.toThrow(/Sem permissão/);
    expect(await fotoLoja(sid)).toBe(antes);
  });

  it("caixa e vendedor (sem o módulo de OS) também são negados", async () => {
    const sid = await novaLoja();
    const caixa = await abrirCaixa(sid);
    const osId = await novaOS(sid);
    const antes = await fotoLoja(sid);
    for (const papel of ["CAIXA", "VENDEDOR"]) {
      sessao.role = papel;
      await expect(receberOSV3(sid, osId, { linhas: [{ forma: "pix", valor: 420 }], sessaoId: caixa, operacaoId: gerarOperacaoIdV3() })).rejects.toThrow();
      await expect(lancarOSAPrazoV3(sid, osId, { vencimento: VENC, operacaoId: gerarOperacaoIdV3() })).rejects.toThrow();
    }
    expect(await fotoLoja(sid)).toBe(antes);
  });

  it("gerente autorizado: recebe, estorna, lança a prazo e autoriza entrega sem cobrança", async () => {
    const sid = await novaLoja();
    const caixa = await abrirCaixa(sid);
    sessao.role = "GERENTE";
    const a = await novaOS(sid);
    expect(await receberOSV3(sid, a, { linhas: [{ forma: "pix", valor: 420 }], sessaoId: caixa, operacaoId: gerarOperacaoIdV3() })).toMatchObject({ jaRegistrado: false });
    expect(pagamentosDo(await titulo(sid, a))).toEqual([420]);
    expect(await estornarRecebimentoOSV3(sid, a, { sessaoId: caixa, motivo: "QA estorno autorizado", recebidoEsperado: 420 })).toMatchObject({ estornado: 420 });
    const b = await novaOS(sid);
    expect(await lancarOSAPrazoV3(sid, b, { vencimento: VENC, operacaoId: gerarOperacaoIdV3() })).toMatchObject({ valorFormalizado: 420 });
    expect(await titulo(sid, b)).not.toBeNull();
    const c = await novaOS(sid, 0); // "sem cobrança" só vale para OS de total zero/sem preço
    const entregue = await registrarEntregaV3(sid, c, { recebidoPor: "Cliente", semCobranca: { categoria: "cortesia", motivo: "Cortesia autorizada pela gerência" } });
    expect((entregue as Payload).operacaoStatusV3).toBe("entregue");
    expect((await lerOS(c)).payload.entregaSemCobrancaV3).toMatchObject({ categoria: "cortesia", autorizadoPorId: sessao.id, storeId: sid });
  });

  it("isolamento: OS de outra loja não é recebida pela loja errada", async () => {
    const a = await novaLoja();
    const b = await novaLoja();
    const caixaB = await abrirCaixa(b);
    const osA = await novaOS(a);
    const antesA = await fotoLoja(a);
    const antesB = await fotoLoja(b);
    await expect(receberOSV3(b, osA, { linhas: [{ forma: "pix", valor: 420 }], sessaoId: caixaB, operacaoId: gerarOperacaoIdV3() })).rejects.toThrow();
    expect(await fotoLoja(a)).toBe(antesA);
    expect(await fotoLoja(b)).toBe(antesB);
  });
});

// ─── F01/F03 · Atendimento Rápido: autorização antes de escrever; saga compensada ─────────────
describe("F01/F03 · Atendimento Rápido", () => {
  it("F03: técnico (sem gerarCobranca) é negado ANTES de qualquer efeito — nenhum cliente, OS ou dinheiro", async () => {
    const sid = await novaLoja();
    await abrirCaixa(sid);
    const antes = await fotoLoja(sid);
    sessao.role = "TECNICO";
    await expect(
      finalizarAtendimentoRapidoV3(sid, { ...ATENDIMENTO, cliente: { modo: "novo", nome: "Cliente Novo QA A1" } } as never),
    ).rejects.toThrow(/Sem permissão para o atendimento rápido/);
    expect(await fotoLoja(sid)).toBe(antes);
  });

  it("caixa fechado: recusa sem criar cliente nem OS", async () => {
    const sid = await novaLoja();
    const antes = await fotoLoja(sid);
    await expect(
      finalizarAtendimentoRapidoV3(sid, { ...ATENDIMENTO, cliente: { modo: "novo", nome: "Cliente Novo QA A1" } } as never),
    ).rejects.toThrow(/Abra o caixa/);
    expect(await fotoLoja(sid)).toBe(antes);
  });

  it("sucesso: OS entregue no payload E na coluna, um recebimento", async () => {
    const sid = await novaLoja();
    await abrirCaixa(sid);
    const r = await finalizarAtendimentoRapidoV3(sid, { ...ATENDIMENTO, operacaoId: gerarOperacaoIdV3() });
    const { payload, coluna } = await lerOS(r.osId);
    expect(payload.operacaoStatusV3).toBe("entregue");
    expect(coluna).toBe(STATUS_COLUNA_ENTREGUE);
    expect(pagamentosDo(await titulo(sid, r.osId))).toEqual([35]);
  });

  it("falha ANTES do recebimento: OS cancelada (payload + coluna), título sem dinheiro, caixa intocado", async () => {
    const sid = await novaLoja();
    await abrirCaixa(sid);
    injetar.falha = { modelo: "caixaOperacao", metodos: ["create"], quando: () => true, erro: "QA: falha injetada no caixa" };
    await expect(finalizarAtendimentoRapidoV3(sid, { ...ATENDIMENTO, operacaoId: gerarOperacaoIdV3() })).rejects.toThrow(/falha injetada no caixa/);
    const oss = await prisma.ordemServico.findMany({ where: { storeId: sid }, select: { id: true, status: true, payload: true } });
    expect(oss).toHaveLength(1);
    const p = oss[0]!.payload as Payload;
    expect(p.operacaoStatusV3).toBe("cancelada");
    expect(oss[0]!.status).toBe(STATUS_COLUNA_CANCELADA);
    expect(p.atendimentoRapidoV3).toMatchObject({ erroRecebimento: true });
    expect(await prisma.caixaOperacao.count({ where: { storeId: sid } })).toBe(0);
    const t = await titulo(sid, oss[0]!.id);
    expect(pagamentosDo(t)).toEqual([]);
    if (t) expect(String(t.status).toLowerCase()).toMatch(/cancel/);
  });

  it("falha DEPOIS do recebimento: OS mantida (nunca cancelada com dinheiro); reenvio com a MESMA operação conclui sem 2ª cobrança", async () => {
    const sid = await novaLoja();
    await abrirCaixa(sid);
    const operacaoId = gerarOperacaoIdV3();
    injetar.falha = {
      modelo: "ordemServico",
      metodos: ["update"],
      quando: (a) => (a.data?.payload as Payload | undefined)?.operacaoStatusV3 === "entregue",
      erro: "QA: falha injetada na conclusão",
    };
    await expect(finalizarAtendimentoRapidoV3(sid, { ...ATENDIMENTO, operacaoId })).rejects.toThrow(/O pagamento foi registrado na OS/);
    const oss = await prisma.ordemServico.findMany({ where: { storeId: sid }, select: { id: true } });
    expect(oss).toHaveLength(1);
    const osId = oss[0]!.id;
    const meio = await lerOS(osId);
    expect(meio.payload.operacaoStatusV3).not.toBe("cancelada");
    expect(meio.payload.atendimentoRapidoV3).toMatchObject({ operacaoId, conclusaoPendente: true });
    expect(pagamentosDo(await titulo(sid, osId))).toEqual([35]);

    const r = await finalizarAtendimentoRapidoV3(sid, { ...ATENDIMENTO, operacaoId });
    expect(r).toMatchObject({ osId, valorRecebido: 35 });
    const fim = await lerOS(osId);
    expect(fim.payload.operacaoStatusV3).toBe("entregue");
    expect(fim.coluna).toBe(STATUS_COLUNA_ENTREGUE);
    expect(fim.payload.atendimentoRapidoV3).not.toHaveProperty("conclusaoPendente");
    expect(await prisma.ordemServico.count({ where: { storeId: sid } })).toBe(1);
    expect(await prisma.caixaOperacao.count({ where: { storeId: sid } })).toBe(1);
    expect(pagamentosDo(await titulo(sid, osId))).toEqual([35]);
  });

  it("revisão P1-1: falha ANTES do recebimento + reenvio da MESMA operação → conclui numa OS nova; 1 recebimento; a cancelada fica sem dinheiro", async () => {
    const sid = await novaLoja();
    await abrirCaixa(sid);
    const operacaoId = gerarOperacaoIdV3();
    injetar.falha = { modelo: "caixaOperacao", metodos: ["create"], quando: () => true, erro: "QA: falha injetada no caixa" };
    await expect(finalizarAtendimentoRapidoV3(sid, { ...ATENDIMENTO, operacaoId })).rejects.toThrow(/falha injetada no caixa/);
    const r = await finalizarAtendimentoRapidoV3(sid, { ...ATENDIMENTO, operacaoId });
    const oss = await prisma.ordemServico.findMany({ where: { storeId: sid }, select: { id: true, status: true, payload: true } });
    expect(oss).toHaveLength(2);
    const cancelada = oss.find((o) => o.id !== r.osId)!;
    expect((cancelada.payload as Payload).operacaoStatusV3).toBe("cancelada");
    expect((cancelada.payload as Payload).atendimentoRapidoV3).toMatchObject({ operacaoIdLiberada: operacaoId });
    expect((cancelada.payload as Payload).atendimentoRapidoV3).not.toHaveProperty("operacaoId");
    expect(pagamentosDo(await titulo(sid, cancelada.id))).toEqual([]);
    expect((await lerOS(r.osId)).payload.operacaoStatusV3).toBe("entregue");
    expect(await prisma.caixaOperacao.count({ where: { storeId: sid } })).toBe(1);
    expect(pagamentosDo(await titulo(sid, r.osId))).toEqual([35]);
  });

  it("revisão P2-1: pedido DIFERENTE com a operação de um pagamento pendente é recusado — nunca conclui aquela OS em nome de outro atendimento", async () => {
    const sid = await novaLoja();
    await abrirCaixa(sid);
    const operacaoId = gerarOperacaoIdV3();
    injetar.falha = {
      modelo: "ordemServico",
      metodos: ["update"],
      quando: (a) => (a.data?.payload as Payload | undefined)?.operacaoStatusV3 === "entregue",
      erro: "QA: falha injetada na conclusão",
    };
    await expect(finalizarAtendimentoRapidoV3(sid, { ...ATENDIMENTO, operacaoId })).rejects.toThrow(/O pagamento foi registrado na OS/);
    const antes = await fotoLoja(sid);
    const outro = { ...ATENDIMENTO, servico: { nome: "Troca de conector QA", valor: 35 }, operacaoId };
    await expect(finalizarAtendimentoRapidoV3(sid, outro)).rejects.toThrow(/não confere com o pagamento já registrado/);
    expect(await fotoLoja(sid)).toBe(antes);
    const r = await finalizarAtendimentoRapidoV3(sid, { ...ATENDIMENTO, operacaoId });
    expect((await lerOS(r.osId)).payload.operacaoStatusV3).toBe("entregue");
    expect(await prisma.caixaOperacao.count({ where: { storeId: sid } })).toBe(1);
  });

  it("reenvio depois do sucesso (mesma operação): devolve a MESMA OS, sem nova OS nem nova cobrança", async () => {
    const sid = await novaLoja();
    await abrirCaixa(sid);
    const operacaoId = gerarOperacaoIdV3();
    const r1 = await finalizarAtendimentoRapidoV3(sid, { ...ATENDIMENTO, operacaoId });
    const r2 = await finalizarAtendimentoRapidoV3(sid, { ...ATENDIMENTO, operacaoId });
    expect(r2.osId).toBe(r1.osId);
    expect(await prisma.ordemServico.count({ where: { storeId: sid } })).toBe(1);
    expect(await prisma.caixaOperacao.count({ where: { storeId: sid } })).toBe(1);
  });

  it("duplo clique concorrente (mesma operação): um único recebimento; a OS excedente é cancelada sem dinheiro", async () => {
    const sid = await novaLoja();
    await abrirCaixa(sid);
    const operacaoId = gerarOperacaoIdV3();
    const rs = await Promise.allSettled([
      finalizarAtendimentoRapidoV3(sid, { ...ATENDIMENTO, operacaoId }),
      finalizarAtendimentoRapidoV3(sid, { ...ATENDIMENTO, operacaoId }),
    ]);
    expect(rs.some((r) => r.status === "fulfilled")).toBe(true);
    expect(await prisma.caixaOperacao.count({ where: { storeId: sid } })).toBe(1);
    const oss = await prisma.ordemServico.findMany({ where: { storeId: sid }, select: { id: true, status: true, payload: true } });
    const vivas = oss.filter((o) => (o.payload as Payload).operacaoStatusV3 !== "cancelada");
    expect(vivas).toHaveLength(1);
    expect(pagamentosDo(await titulo(sid, vivas[0]!.id))).toEqual([35]);
    for (const o of oss.filter((x) => x.id !== vivas[0]!.id)) {
      expect(o.status).toBe(STATUS_COLUNA_CANCELADA);
      expect(pagamentosDo(await titulo(sid, o.id))).toEqual([]);
    }
  });

  it("a mesma operação em outra loja não retoma OS alheia", async () => {
    const a = await novaLoja();
    const b = await novaLoja();
    await abrirCaixa(a);
    await abrirCaixa(b);
    const operacaoId = gerarOperacaoIdV3();
    const ra = await finalizarAtendimentoRapidoV3(a, { ...ATENDIMENTO, operacaoId });
    const antesA = await fotoLoja(a);
    const rb = await finalizarAtendimentoRapidoV3(b, { ...ATENDIMENTO, operacaoId });
    expect(rb.osId).not.toBe(ra.osId);
    expect((await prisma.ordemServico.findUniqueOrThrow({ where: { id: rb.osId } })).storeId).toBe(b);
    expect(await fotoLoja(a)).toBe(antesA);
  });
});
