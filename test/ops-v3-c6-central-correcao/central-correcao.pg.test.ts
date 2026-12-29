// @vitest-environment node
//
// OPS-V3-PREMIUM-FINAL-CLOSURE-C6-001 — Central de Correção (BE-02..BE-05) contra PostgreSQL
// REAL, local e descartável. Writers REAIS compondo os serviços oficiais do Financeiro, Caixa
// e Estoque. Simulados: a SESSÃO (`@/auth`), `next/cache` e o cookie (`next/headers`) — o PIN é
// um token REAL assinado com `createPinAuthorizationToken` e verificado pelo writer; o
// supervisor é um `User` ADMIN real. Falhas são injetadas no delegate do Prisma (uma vez, por
// predicado) — nunca em mock de serviço. Sem banco = BLOQUEIO_EXPLICITO_PG (nunca skip).
// Massa sintética (`qa-c6-*`), sem dado produtivo.
import { AsyncLocalStorage } from "node:async_hooks";
import { createHash } from "node:crypto";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

const sessao = vi.hoisted(() => ({
  id: "qa-c6-admin",
  name: "Admin QA C6",
  role: "ADMIN",
  allowedStoreIds: [] as string[],
}));
const jar = vi.hoisted(() => ({ token: undefined as string | undefined, porChamada: null as null | { getStore(): string | undefined } }));
vi.hoisted(() => {
  process.env.OPS_V3_CENTRAL_CORRECAO_ESCRITA = "1";
  process.env.PIN_AUTHORIZATION_SECRET = "qa-c6-segredo-de-teste-descartavel-0123456789";
});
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
vi.mock("next/headers", () => ({
  cookies: vi.fn(async () => {
    const token = jar.porChamada?.getStore() ?? jar.token;
    return { get: (nome: string) => (nome === "assistec_admin_session" && token ? { name: nome, value: token } : undefined) };
  }),
  headers: vi.fn(async () => new Headers()),
}));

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
  const MODELOS = new Set(["ordemServico", "contaReceberTitulo", "caixaOperacao", "clienteCredito"]);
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
import { createPinAuthorizationToken } from "@/lib/auth/pin-authorization";
import { aggregateCaixaOperacoes } from "@/lib/caixa-fechamento-resumo";
import { estornarRecebimentoOSV3, receberOSV3 } from "@/lib/operacoes-v3/pdv-servico-actions";
import { consumirEstoqueOSV3ComResultado } from "@/lib/operacoes-v3/acoes-resultado-actions";
import { restoreEstoqueFromOS } from "@/lib/operacoes/adapters/os-estoque";
import { localKeyContaReceberOSV3 } from "@/lib/operacoes-v3/payment-model";
import {
  carregarCentralCorrecaoOSV3,
  corrigirFormaRecebimentoOSV3,
  lancarAjusteCompensatorioCaixaFechadoOSV3,
  registrarDeltaEstoquePosEntregaOSV3,
  regularizarDiferencaPosPagamentoOSV3,
} from "@/lib/operacoes-v3/correcao-pos-finalizacao-actions";
import {
  ACAO_AJUSTE_CAIXA_FECHADO_V3,
  ACAO_CORRECAO_FORMA_V3,
  ACAO_DELTA_ESTOQUE_POS_ENTREGA_V3,
  ACAO_REGULARIZAR_DIFERENCA_V3,
} from "@/lib/operacoes-v3/correcao-pos-finalizacao-model";
import { carregarEdicaoCompletaOSV3, salvarEdicaoCompletaOSV3 } from "@/lib/operacoes-v3/edicao-completa-actions";
import { ACAO_EDICAO_OS_V3, serializarEdicaoV3, validarEdicaoCompletaV3 } from "@/lib/operacoes-v3/edicao-completa-model";

function exigirBancoLocal(): void {
  const urls = [process.env.OPS_V3_C6_TEST_DATABASE_URL, process.env.DATABASE_URL, process.env.DIRECT_URL].map((v) => (v ?? "").trim());
  if (urls.some((v) => !v)) {
    throw new Error("BLOQUEIO_EXPLICITO_PG: configure OPS_V3_C6_TEST_DATABASE_URL + DATABASE_URL + DIRECT_URL para o PostgreSQL local descartável.");
  }
  const alvos = urls.map((v) => new URL(v));
  if (alvos.some((u) => !["127.0.0.1", "localhost", "::1", "[::1]"].includes(u.hostname.toLowerCase()))) {
    throw new Error("BLOQUEIO_EXPLICITO_PG: integração só pode usar loopback.");
  }
  const chave = (u: URL) => `${u.hostname}:${u.port}${u.pathname}`;
  if (alvos.some((u) => chave(u) !== chave(alvos[0]!)) || !alvos[0]!.pathname.slice(1).startsWith("ops_v3_c6_qa")) {
    throw new Error("BLOQUEIO_EXPLICITO_PG: as três URLs devem apontar ao MESMO banco descartável ops_v3_c6_qa*.");
  }
}
exigirBancoLocal();

const SUFIXO = Date.now().toString(36);
const ENTRADA = "2026-09-18T12:00:00.000Z";
const SUPERVISOR_ID = `qa-c6-supervisor-${SUFIXO}`;
const MOTIVO = "Cliente pagou de outra forma — comprovante conferido";
let seq = 0;
type Payload = Record<string, any>;

beforeAll(async () => {
  await prisma.adminUser.upsert({
    where: { id: sessao.id },
    update: { active: true, role: "ADMIN" },
    create: { id: sessao.id, email: `${sessao.id}@qa.test`, name: sessao.name, password: `nao-utilizavel-${SUFIXO}`, role: "ADMIN" },
  });
  await prisma.user.create({ data: { id: SUPERVISOR_ID, name: "Supervisor QA C6", pin: `qa-c6-${SUFIXO}`, role: "ADMIN" } });
});
afterAll(async () => {
  await prisma.$disconnect();
});
beforeEach(() => {
  sessao.role = "ADMIN";
  injetar.falha = null;
  jar.token = undefined;
});

/** Mesmo recurso que o writer exige: `${osId}:${sha256(JSON(parts)).slice(0,40)}`. */
async function autorizar(storeId: string, osId: string, action: string, parts: unknown[], supervisorId = SUPERVISOR_ID): Promise<void> {
  const hash = createHash("sha256").update(JSON.stringify(parts)).digest("hex").slice(0, 40);
  jar.token = await createPinAuthorizationToken(
    { userId: sessao.id, storeId, supervisorId, action, resource: `${osId}:${hash}` },
    process.env.PIN_AUTHORIZATION_SECRET!,
  );
}
const opId = () => `qa-c6-op-${SUFIXO}-${++seq}`;
const cookiePorChamada = new AsyncLocalStorage<string>();
jar.porChamada = cookiePorChamada;

async function novaLoja(): Promise<string> {
  const id = `qa-c6-${SUFIXO}-${++seq}`;
  await prisma.store.create({ data: { id, name: `Loja QA C6 ${seq}` } });
  sessao.allowedStoreIds.push(id);
  // Integração A3/004: ação nova que move dinheiro aceita o PIN global só em loja LISTADA.
  const lista = (process.env.SUPERVISOR_PIN_STORE_IDS ?? "").split(",").filter(Boolean);
  process.env.SUPERVISOR_PIN_STORE_IDS = [...lista, id].join(",");
  return id;
}
async function novoCliente(storeId: string, documento = ""): Promise<string> {
  return (await prisma.cliente.create({ data: { storeId, name: `Cliente QA C6 ${++seq}`, document: documento } })).id;
}

/** OS pronta com orçamento aprovado (serviço R$ total, peças opcionais) e nenhum pagamento. */
async function novaOS(storeId: string, total = 300, opts: { clienteId?: string; pecas?: Payload[] } = {}): Promise<string> {
  const n = ++seq;
  const id = `os-qa-c6-${SUFIXO}-${n}`;
  const pecas = opts.pecas ?? [];
  const totalPecas = pecas.reduce((s, p) => s + p.quantidade * p.valorUnitario, 0);
  const servico = total - totalPecas;
  await prisma.ordemServico.create({
    data: {
      id, storeId, numero: `OS-QA-C6-${n}`, equipamento: "Samsung A54", defeito: "Tela", status: "Pronto", valorTotal: total,
      payload: {
        id, codigo: `OS-QA-C6-${n}`, storeId, criadoEm: ENTRADA,
        ...(opts.clienteId ? { clienteId: opts.clienteId } : {}),
        cliente: { nome: `Cliente QA C6 ${n}`, ...(opts.clienteId ? { id: opts.clienteId } : {}) },
        equipamento: { tipo: "Smartphone", marca: "Samsung", modelo: "A54" },
        status: "pronta", operacaoStatus: "pronta", operacaoStatusV3: "pronta", valorTotal: total,
        orcamento: {
          id: `orc-${n}`, status: "aprovado", sintetizado: false, criadoEm: ENTRADA, respondidoEm: ENTRADA,
          servicos: servico > 0 ? [{ id: `srv-${n}`, descricao: "Troca de Tela", valor: servico, custoV3: 100 }] : [], pecas, desconto: 0, total,
        },
        aberturaV3: { versao: 1, recepcao: { recebidoPor: "Balcão QA", dataEntrada: ENTRADA } },
        timeline: [],
      } as unknown as Prisma.InputJsonValue,
    },
  });
  return id;
}
/** Sessão com a autoria que a rota oficial grava (`payload.aberturaV3`). Default: o operador logado. */
async function abrirCaixa(storeId: string, usuarioId: string | null = sessao.id): Promise<string> {
  return (
    await prisma.sessaoCaixa.create({
      data: { storeId, operador: "QA", status: "ABERTA", ...(usuarioId ? { payload: { aberturaV3: { usuarioId, em: new Date().toISOString() } } } : {}) },
    })
  ).id;
}
async function fecharCaixa(sessaoId: string): Promise<void> {
  await prisma.sessaoCaixa.update({ where: { id: sessaoId }, data: { status: "FECHADA", fechadaEm: new Date() } });
}
async function receber(storeId: string, osId: string, sessaoId: string, valor: number, forma: "dinheiro" | "pix" | "debito" | "credito") {
  return receberOSV3(storeId, osId, { sessaoId, valor, forma, operacaoId: `qa-c6-rec-${SUFIXO}-${++seq}` });
}
async function titulo(storeId: string, osId: string) {
  return prisma.contaReceberTitulo.findUniqueOrThrow({ where: { storeId_localKey: { storeId, localKey: localKeyContaReceberOSV3(storeId, osId) } } });
}
async function lerOS(osId: string): Promise<Payload> {
  return (await prisma.ordemServico.findUniqueOrThrow({ where: { id: osId }, select: { payload: true } })).payload as Payload;
}
async function opsDaSessao(sessaoId: string) {
  return prisma.caixaOperacao.findMany({ where: { sessaoId }, orderBy: { at: "asc" }, select: { id: true, tipo: true, valor: true, payload: true } });
}
/** Líquido da movimentação financeira da loja (entradas − saídas). */
async function movLiquida(storeId: string): Promise<number> {
  const rows = await prisma.movimentacaoFinanceira.findMany({ where: { storeId }, select: { tipo: true, valor: true } });
  return Math.round(rows.reduce((s, r) => s + (r.tipo === "saida" ? -r.valor : r.valor), 0) * 100) / 100;
}
async function fotoFinanceira(storeId: string): Promise<string> {
  const [titulos, caixa, movs, creditos, auditoria, os] = await Promise.all([
    prisma.contaReceberTitulo.findMany({ where: { storeId }, select: { id: true, status: true, valor: true, payload: true }, orderBy: { id: "asc" } }),
    prisma.caixaOperacao.findMany({ where: { storeId }, select: { id: true, valor: true, tipo: true, payload: true }, orderBy: { id: "asc" } }),
    prisma.movimentacaoFinanceira.count({ where: { storeId } }),
    prisma.clienteCredito.count({ where: { storeId } }),
    prisma.auditoriaFinanceira.count({ where: { storeId } }),
    prisma.ordemServico.findMany({ where: { storeId }, select: { id: true, valorTotal: true, payload: true }, orderBy: { id: "asc" } }),
  ]);
  return JSON.stringify({ titulos, caixa, movs, creditos, auditoria, os });
}
const pagamentosAtivos = async (storeId: string, osId: string) => (await carregarCentralCorrecaoOSV3(storeId, osId)).pagamentosAtivos;

// ─── BE-02 ────────────────────────────────────────────────────────────────────
describe("BE-02 · reclassificar forma (caixa aberto) pelos serviços oficiais", () => {
  it("dinheiro → PIX: total recebido preservado, título/caixa/movimentação coerentes, fechamento abate do dinheiro; replay não duplica", async () => {
    const sid = await novaLoja();
    const osId = await novaOS(sid, 300);
    const caixa = await abrirCaixa(sid);
    await receber(sid, osId, caixa, 300, "dinheiro");

    const [pag] = await pagamentosAtivos(sid, osId);
    expect(pag).toMatchObject({ valor: 300, forma: "dinheiro", caixa: "encontrada", sessaoAberta: true });
    const op = opId();
    const input = { storeId: sid, osId, pagamentoId: pag!.id, formaNova: "pix" as const, motivo: MOTIVO, operacaoId: op, sessaoId: caixa, recebidoEsperado: 300 };
    await autorizar(sid, osId, ACAO_CORRECAO_FORMA_V3, [sid, osId, pag!.id, "pix", op]);
    const r = await corrigirFormaRecebimentoOSV3(input);
    expect(r).toMatchObject({ valorPreservado: 300, formaNova: "pix" });

    const t = await titulo(sid, osId);
    expect(t.status).toBe("pago");
    const hist = (t.payload as Payload).historico as Payload[];
    expect(hist.filter((h) => h.tipo === "estorno_pagamento")).toHaveLength(1);
    expect(hist.at(-1)).toMatchObject({ tipo: "liquidacao", formaPagamento: "pix", loteId: op });

    const ops = await opsDaSessao(caixa);
    expect(ops.map((o) => [o.tipo, o.valor, (o.payload as Payload).formaPagamento])).toEqual([
      ["recebimento_cr", 300, "dinheiro"],
      ["estorno_recebimento_cr", 300, "dinheiro"],
      ["recebimento_cr", 300, "pix"],
    ]);
    expect((ops[1]!.payload as Payload).refCaixaOperacaoId).toBe(ops[0]!.id);
    const agg = aggregateCaixaOperacoes(ops.map((o) => ({ tipo: o.tipo, valor: o.valor, payload: o.payload })) as never);
    expect(agg.recebimentosContas).toBe(300);
    expect(agg.recebimentosContasDinheiro).toBe(0);
    expect(await movLiquida(sid)).toBe(300);

    const aud = await prisma.auditoriaFinanceira.findFirstOrThrow({ where: { storeId: sid, acao: "reclassificar_forma" } });
    expect(aud.depois).toMatchObject({ supervisorId: SUPERVISOR_ID, operadorId: sessao.id, motivo: MOTIVO, operacaoId: op });
    expect((await lerOS(osId)).pagamentoV3).toMatchObject({ recebido: 300, saldo: 0 });

    // Retry após resposta perdida: mesma chave e conteúdo = replay, nenhuma escrita.
    const antes = await fotoFinanceira(sid);
    expect(await corrigirFormaRecebimentoOSV3(input)).toMatchObject({ jaRegistrado: true });
    expect(await fotoFinanceira(sid)).toBe(antes);
    // Mesma chave com outro conteúdo (mesmo com PIN válido para ele): recusa sem escrita.
    await autorizar(sid, osId, ACAO_CORRECAO_FORMA_V3, [sid, osId, pag!.id, "debito", op]);
    await expect(corrigirFormaRecebimentoOSV3({ ...input, formaNova: "debito" })).rejects.toThrow(/outro conteúdo/);
    expect(await fotoFinanceira(sid)).toBe(antes);

    // O pagamento reclassificado segue estornável pelo fluxo oficial (identidade preservada).
    const est = await estornarRecebimentoOSV3(sid, osId, { sessaoId: caixa, recebidoEsperado: 300 });
    expect(est.estornado).toBe(300);
    const fim = aggregateCaixaOperacoes((await opsDaSessao(caixa)).map((o) => ({ tipo: o.tipo, valor: o.valor, payload: o.payload })) as never);
    expect(fim.recebimentosContas).toBe(0);
    expect(await movLiquida(sid)).toBe(0);
  });

  it("PIN de outra ação, de outro recurso ou supervisor sem papel: recusa sem escrita", async () => {
    const sid = await novaLoja();
    const osId = await novaOS(sid, 120);
    const caixa = await abrirCaixa(sid);
    await receber(sid, osId, caixa, 120, "dinheiro");
    const [pag] = await pagamentosAtivos(sid, osId);
    const op = opId();
    const input = { storeId: sid, osId, pagamentoId: pag!.id, formaNova: "pix" as const, motivo: MOTIVO, operacaoId: op, sessaoId: caixa, recebidoEsperado: 120 };
    const antes = await fotoFinanceira(sid);
    await expect(corrigirFormaRecebimentoOSV3(input)).rejects.toThrow(/supervisor/);
    await autorizar(sid, osId, ACAO_AJUSTE_CAIXA_FECHADO_V3, [sid, osId, pag!.id, "pix", op]);
    await expect(corrigirFormaRecebimentoOSV3(input)).rejects.toThrow(/supervisor/);
    await autorizar(sid, osId, ACAO_CORRECAO_FORMA_V3, [sid, osId, pag!.id, "credito", op]);
    await expect(corrigirFormaRecebimentoOSV3(input)).rejects.toThrow(/supervisor/);
    const semPapel = `qa-c6-caixa-${SUFIXO}-${++seq}`;
    await prisma.user.create({ data: { id: semPapel, name: "Caixa QA", pin: `qa-c6-${semPapel}`, role: "CAIXA" } });
    await autorizar(sid, osId, ACAO_CORRECAO_FORMA_V3, [sid, osId, pag!.id, "pix", op], semPapel);
    await expect(corrigirFormaRecebimentoOSV3(input)).rejects.toThrow(/[Ss]upervisor/);
    expect(await fotoFinanceira(sid)).toBe(antes);
  });

  it("concorrência: duas correções do MESMO pagamento com chaves diferentes — só uma grava", async () => {
    const sid = await novaLoja();
    const osId = await novaOS(sid, 200);
    const caixa = await abrirCaixa(sid);
    await receber(sid, osId, caixa, 200, "dinheiro");
    const [pag] = await pagamentosAtivos(sid, osId);
    // Cada chamada leva o PRÓPRIO cookie de PIN (recurso = chave da operação).
    const ops = [opId(), opId()];
    const tokens = await Promise.all(ops.map(async (op) => {
      await autorizar(sid, osId, ACAO_CORRECAO_FORMA_V3, [sid, osId, pag!.id, "pix", op]);
      return jar.token!;
    }));
    jar.token = undefined;
    const chamadas = ops.map((op, i) =>
      cookiePorChamada.run(tokens[i]!, () =>
        corrigirFormaRecebimentoOSV3({ storeId: sid, osId, pagamentoId: pag!.id, formaNova: "pix", motivo: MOTIVO, operacaoId: op, sessaoId: caixa, recebidoEsperado: 200 }),
      ),
    );
    const r = await Promise.allSettled(chamadas);
    expect(r.filter((x) => x.status === "fulfilled")).toHaveLength(1);
    const recusa = r.find((x) => x.status === "rejected") as PromiseRejectedResult;
    expect(String(recusa.reason?.message)).not.toMatch(/supervisor/i);
    const opsCaixa = await opsDaSessao(caixa);
    expect(opsCaixa).toHaveLength(3);
    expect(aggregateCaixaOperacoes(opsCaixa as never).recebimentosContas).toBe(200);
    expect(await movLiquida(sid)).toBe(200);
  });

  it("falha no meio (lançamento de caixa) desfaz tudo: título, movimentação, caixa e OS intactos", async () => {
    const sid = await novaLoja();
    const osId = await novaOS(sid, 150);
    const caixa = await abrirCaixa(sid);
    await receber(sid, osId, caixa, 150, "pix");
    const [pag] = await pagamentosAtivos(sid, osId);
    const op = opId();
    await autorizar(sid, osId, ACAO_CORRECAO_FORMA_V3, [sid, osId, pag!.id, "dinheiro", op]);
    const antes = await fotoFinanceira(sid);
    injetar.falha = { modelo: "caixaOperacao", metodos: ["create"], quando: (a) => a?.data?.tipo === "recebimento_cr" && a?.data?.payload?.correcao === "reclassificar_forma", erro: "falha injetada no meio" };
    await expect(corrigirFormaRecebimentoOSV3({ storeId: sid, osId, pagamentoId: pag!.id, formaNova: "dinheiro", motivo: MOTIVO, operacaoId: op, sessaoId: caixa, recebidoEsperado: 150 })).rejects.toThrow(/falha injetada/);
    expect(await fotoFinanceira(sid)).toBe(antes);
    // Retry da mesma operação depois da falha conclui uma única vez.
    await corrigirFormaRecebimentoOSV3({ storeId: sid, osId, pagamentoId: pag!.id, formaNova: "dinheiro", motivo: MOTIVO, operacaoId: op, sessaoId: caixa, recebidoEsperado: 150 });
    expect(await opsDaSessao(caixa)).toHaveLength(3);
  });

  it("recebimento de caixa fechado é recusado no BE-02 (vai para o BE-05); recebido divergente é recusado", async () => {
    const sid = await novaLoja();
    const osId = await novaOS(sid, 100);
    const antigo = await abrirCaixa(sid);
    await receber(sid, osId, antigo, 100, "dinheiro");
    await fecharCaixa(antigo);
    const atual = await abrirCaixa(sid);
    const [pag] = await pagamentosAtivos(sid, osId);
    expect(pag).toMatchObject({ sessaoAberta: false });
    const op = opId();
    await autorizar(sid, osId, ACAO_CORRECAO_FORMA_V3, [sid, osId, pag!.id, "pix", op]);
    const antes = await fotoFinanceira(sid);
    await expect(corrigirFormaRecebimentoOSV3({ storeId: sid, osId, pagamentoId: pag!.id, formaNova: "pix", motivo: MOTIVO, operacaoId: op, sessaoId: atual, recebidoEsperado: 100 })).rejects.toThrow(/Caixa fechado/);
    await expect(corrigirFormaRecebimentoOSV3({ storeId: sid, osId, pagamentoId: pag!.id, formaNova: "pix", motivo: MOTIVO, operacaoId: op, sessaoId: atual, recebidoEsperado: 90 })).rejects.toThrow(/mudaram/);
    expect(await fotoFinanceira(sid)).toBe(antes);
  });
});

// ─── BE-05 ────────────────────────────────────────────────────────────────────
describe("BE-05 · ajuste compensatório com caixa original fechado", () => {
  it("compensa na sessão ABERTA atual sem tocar a fechada (PIX → débito); dinheiro físico nunca cruza gavetas", async () => {
    const sid = await novaLoja();
    const osId = await novaOS(sid, 300);
    const antigo = await abrirCaixa(sid);
    await receber(sid, osId, antigo, 300, "pix");
    await fecharCaixa(antigo);
    const fechadaAntes = JSON.stringify(await opsDaSessao(antigo));
    const atual = await abrirCaixa(sid);
    const [pag] = await pagamentosAtivos(sid, osId);

    // P1-2: com caixa original fechado, nem a forma nova nem a original podem ser dinheiro.
    const opDin = opId();
    await autorizar(sid, osId, ACAO_AJUSTE_CAIXA_FECHADO_V3, [sid, osId, pag!.id, "dinheiro", opDin]);
    const antesDin = await fotoFinanceira(sid);
    await expect(lancarAjusteCompensatorioCaixaFechadoOSV3({ storeId: sid, osId, pagamentoId: pag!.id, formaNova: "dinheiro", motivo: MOTIVO, operacaoId: opDin, sessaoId: atual, recebidoEsperado: 300 })).rejects.toThrow(/dinheiro físico/);
    expect(await fotoFinanceira(sid)).toBe(antesDin);

    const op = opId();
    await autorizar(sid, osId, ACAO_AJUSTE_CAIXA_FECHADO_V3, [sid, osId, pag!.id, "debito", op]);
    const r = await lancarAjusteCompensatorioCaixaFechadoOSV3({ storeId: sid, osId, pagamentoId: pag!.id, formaNova: "debito", motivo: MOTIVO, operacaoId: op, sessaoId: atual, recebidoEsperado: 300 });
    expect(r).toMatchObject({ valorPreservado: 300, formaNova: "debito" });

    expect(JSON.stringify(await opsDaSessao(antigo))).toBe(fechadaAntes);
    const novas = await opsDaSessao(atual);
    expect(novas.map((o) => [o.tipo, o.valor, (o.payload as Payload).formaPagamento])).toEqual([
      ["estorno_recebimento_cr", 300, "pix"],
      ["recebimento_cr", 300, "debito"],
    ]);
    // Gaveta física de hoje intacta; total líquido de contas da sessão = 0.
    expect(aggregateCaixaOperacoes(novas as never)).toMatchObject({ recebimentosContas: 0, recebimentosContasDinheiro: 0 });
    expect((await titulo(sid, osId)).status).toBe("pago");
    expect(await movLiquida(sid)).toBe(300);
    expect(await prisma.auditoriaFinanceira.count({ where: { storeId: sid, acao: "ajuste_compensatorio_caixa_fechado" } })).toBe(1);

    // Recebimento original em DINHEIRO de caixa fechado: recusado.
    const osDin = await novaOS(sid, 40);
    const antigo2 = await abrirCaixa(sid);
    await receber(sid, osDin, antigo2, 40, "dinheiro");
    await fecharCaixa(antigo2);
    const [pagDin] = await pagamentosAtivos(sid, osDin);
    const op3 = opId();
    await autorizar(sid, osDin, ACAO_AJUSTE_CAIXA_FECHADO_V3, [sid, osDin, pagDin!.id, "pix", op3]);
    await expect(lancarAjusteCompensatorioCaixaFechadoOSV3({ storeId: sid, osId: osDin, pagamentoId: pagDin!.id, formaNova: "pix", motivo: MOTIVO, operacaoId: op3, sessaoId: atual, recebidoEsperado: 40 })).rejects.toThrow(/dinheiro físico/);

    // BE-05 em caixa ainda aberto é recusado (vai para o BE-02).
    const osId2 = await novaOS(sid, 50);
    await receber(sid, osId2, atual, 50, "pix");
    const [pag2] = await pagamentosAtivos(sid, osId2);
    const op2 = opId();
    await autorizar(sid, osId2, ACAO_AJUSTE_CAIXA_FECHADO_V3, [sid, osId2, pag2!.id, "debito", op2]);
    await expect(lancarAjusteCompensatorioCaixaFechadoOSV3({ storeId: sid, osId: osId2, pagamentoId: pag2!.id, formaNova: "debito", motivo: MOTIVO, operacaoId: op2, sessaoId: atual, recebidoEsperado: 50 })).rejects.toThrow(/ainda está aberto/);
  });

  it("sem sessão aberta (ou sessão de outra loja) não lança nada", async () => {
    const sid = await novaLoja();
    const outra = await novaLoja();
    const osId = await novaOS(sid, 80);
    const antigo = await abrirCaixa(sid);
    await receber(sid, osId, antigo, 80, "pix");
    await fecharCaixa(antigo);
    const caixaOutraLoja = await abrirCaixa(outra);
    const [pag] = await pagamentosAtivos(sid, osId);
    const op = opId();
    await autorizar(sid, osId, ACAO_AJUSTE_CAIXA_FECHADO_V3, [sid, osId, pag!.id, "debito", op]);
    const antes = await fotoFinanceira(sid);
    await expect(lancarAjusteCompensatorioCaixaFechadoOSV3({ storeId: sid, osId, pagamentoId: pag!.id, formaNova: "debito", motivo: MOTIVO, operacaoId: op, sessaoId: antigo, recebidoEsperado: 80 })).rejects.toThrow(/Caixa fechado/);
    await expect(lancarAjusteCompensatorioCaixaFechadoOSV3({ storeId: sid, osId, pagamentoId: pag!.id, formaNova: "debito", motivo: MOTIVO, operacaoId: op, sessaoId: caixaOutraLoja, recebidoEsperado: 80 })).rejects.toThrow(/Caixa fechado/);
    expect(await fotoFinanceira(sid)).toBe(antes);
    expect(await prisma.caixaOperacao.count({ where: { sessaoId: caixaOutraLoja } })).toBe(0);
  });
});

// ─── BE-03 ────────────────────────────────────────────────────────────────────
describe("BE-03 · desconto depois de pago", () => {
  it("devolução pelo caixa: título e OS no novo total, saída só da diferença, identidade do pagamento preservada", async () => {
    const sid = await novaLoja();
    const osId = await novaOS(sid, 300);
    const caixa = await abrirCaixa(sid);
    await receber(sid, osId, caixa, 300, "dinheiro");
    const op = opId();
    const input = { storeId: sid, osId, descontoAdicional: 10, destino: "estorno_caixa" as const, motivo: MOTIVO, operacaoId: op, sessaoId: caixa, recebidoEsperado: 300, totalEsperado: 300 };
    await autorizar(sid, osId, ACAO_REGULARIZAR_DIFERENCA_V3, [sid, osId, 10, "estorno_caixa", op]);
    expect(await regularizarDiferencaPosPagamentoOSV3(input)).toMatchObject({ novoTotal: 290, valorDiferenca: 10 });

    const t = await titulo(sid, osId);
    expect(t).toMatchObject({ valor: 290, status: "pago" });
    const os = await prisma.ordemServico.findUniqueOrThrow({ where: { id: osId }, select: { valorTotal: true, payload: true } });
    expect(os.valorTotal).toBe(290);
    expect((os.payload as Payload).orcamento).toMatchObject({ desconto: 10, total: 290 });
    expect((os.payload as Payload).pagamentoV3).toMatchObject({ total: 290, recebido: 290, saldo: 0 });

    const ops = await opsDaSessao(caixa);
    expect(ops.map((o) => [o.tipo, o.valor])).toEqual([["recebimento_cr", 300], ["estorno_recebimento_cr", 10]]);
    expect(aggregateCaixaOperacoes(ops as never)).toMatchObject({ recebimentosContas: 290, recebimentosContasDinheiro: 290 });
    expect(await movLiquida(sid)).toBe(290);

    // Retry: nada duplica.
    const antes = await fotoFinanceira(sid);
    expect(await regularizarDiferencaPosPagamentoOSV3(input)).toMatchObject({ jaRegistrado: true });
    expect(await fotoFinanceira(sid)).toBe(antes);

    // O pagamento ajustado continua estornável pelo fluxo oficial, compensando a MESMA entrada.
    const est = await estornarRecebimentoOSV3(sid, osId, { sessaoId: caixa, recebidoEsperado: 290 });
    expect(est.estornado).toBe(290);
    expect(aggregateCaixaOperacoes((await opsDaSessao(caixa)) as never).recebimentosContas).toBe(0);
    expect(await movLiquida(sid)).toBe(0);
  });

  it("crédito do cliente: vai para o cliente CADASTRADO (documento do cadastro); caixa e movimentação intactos", async () => {
    const sid = await novaLoja();
    const clienteId = await novoCliente(sid, "123.456.789-09");
    const osId = await novaOS(sid, 300, { clienteId });
    const caixa = await abrirCaixa(sid);
    await receber(sid, osId, caixa, 300, "pix");
    const caixaAntes = JSON.stringify(await opsDaSessao(caixa));
    const op = opId();
    await autorizar(sid, osId, ACAO_REGULARIZAR_DIFERENCA_V3, [sid, osId, 25, "credito_cliente", op]);
    const r = await regularizarDiferencaPosPagamentoOSV3({ storeId: sid, osId, descontoAdicional: 25, destino: "credito_cliente", motivo: MOTIVO, operacaoId: op, recebidoEsperado: 300, totalEsperado: 300 });
    const cred = await prisma.clienteCredito.findUniqueOrThrow({ where: { id: r.creditoId! } });
    expect(cred).toMatchObject({ storeId: sid, clienteId, clienteDoc: "12345678909", valorOriginal: 25, saldoAtual: 25, status: "ativo" });
    expect(JSON.stringify(await opsDaSessao(caixa))).toBe(caixaAntes);
    expect(await movLiquida(sid)).toBe(300);
    expect(await titulo(sid, osId)).toMatchObject({ valor: 275, status: "pago" });
  });

  it("crédito sem cliente cadastrado/documento, OS com saldo em aberto e total divergente: recusa sem escrita", async () => {
    const sid = await novaLoja();
    const semDoc = await novoCliente(sid, "");
    const osId = await novaOS(sid, 300, { clienteId: semDoc });
    const caixa = await abrirCaixa(sid);
    await receber(sid, osId, caixa, 300, "pix");
    const op = opId();
    await autorizar(sid, osId, ACAO_REGULARIZAR_DIFERENCA_V3, [sid, osId, 10, "credito_cliente", op]);
    const antes = await fotoFinanceira(sid);
    await expect(regularizarDiferencaPosPagamentoOSV3({ storeId: sid, osId, descontoAdicional: 10, destino: "credito_cliente", motivo: MOTIVO, operacaoId: op, recebidoEsperado: 300, totalEsperado: 300 })).rejects.toThrow(/cliente cadastrado/);
    await expect(regularizarDiferencaPosPagamentoOSV3({ storeId: sid, osId, descontoAdicional: 10, destino: "credito_cliente", motivo: MOTIVO, operacaoId: op, recebidoEsperado: 300, totalEsperado: 310 })).rejects.toThrow(/mudou/);
    expect(await fotoFinanceira(sid)).toBe(antes);

    const parcial = await novaOS(sid, 300);
    await receber(sid, parcial, caixa, 100, "dinheiro");
    const op2 = opId();
    await autorizar(sid, parcial, ACAO_REGULARIZAR_DIFERENCA_V3, [sid, parcial, 250, "estorno_caixa", op2]);
    const antes2 = await fotoFinanceira(sid);
    await expect(regularizarDiferencaPosPagamentoOSV3({ storeId: sid, osId: parcial, descontoAdicional: 250, destino: "estorno_caixa", motivo: MOTIVO, operacaoId: op2, sessaoId: caixa, recebidoEsperado: 100, totalEsperado: 300 })).rejects.toThrow(/já quitada/);
    expect(await fotoFinanceira(sid)).toBe(antes2);
  });
});

// ─── BE-04 ────────────────────────────────────────────────────────────────────
describe("BE-04 · brinde depois da entrega pelo delta oficial de estoque", () => {
  async function produto(storeId: string, nome: string, stock: number, custo = 6) {
    return (await prisma.produto.create({ data: { storeId, name: nome, price: 30, precoCusto: custo, stock } })).id;
  }
  const saldo = async (id: string) => (await prisma.produto.findUniqueOrThrow({ where: { id }, select: { stock: true } })).stock;

  it("OS já entregue: baixa só o brinde, grava OrdemServicoItem e o cancelamento restaura tudo; replay não baixa de novo", async () => {
    const sid = await novaLoja();
    const tela = await produto(sid, "Tela A54", 10, 120);
    const capinha = await produto(sid, "Capinha A54", 5, 6);
    const osId = await novaOS(sid, 300, { pecas: [{ id: "pc-tela", produtoId: tela, nome: "Tela A54", quantidade: 1, valorUnitario: 200, custoUnitario: 120, movimentaEstoqueV3: "sim" }] });
    expect(await consumirEstoqueOSV3ComResultado(sid, osId)).toMatchObject({ ok: true });
    expect([await saldo(tela), await saldo(capinha)]).toEqual([9, 5]);

    const op = opId();
    const input = { storeId: sid, osId, produtoId: capinha, nome: "ignorado", quantidade: 1, custoUnitario: 999, kind: "brinde" as const, movimentaEstoque: "sim" as const, motivo: MOTIVO, operacaoId: op };
    await autorizar(sid, osId, ACAO_DELTA_ESTOQUE_POS_ENTREGA_V3, [sid, osId, capinha, 1, "sim", "brinde", "ignorado", 999, op]);
    expect(await registrarDeltaEstoquePosEntregaOSV3(input)).toMatchObject({ baixouEstoque: true });
    expect([await saldo(tela), await saldo(capinha)]).toEqual([9, 4]);
    expect(await prisma.ordemServicoItem.count({ where: { ordemServicoId: osId } })).toBe(2);
    const payload = await lerOS(osId);
    const brinde = (payload.orcamento.pecas as Payload[]).find((p) => p.produtoId === capinha);
    expect(brinde).toMatchObject({ nome: "Capinha A54", valorUnitario: 0, custoUnitario: 6, kindV3: "brinde" });
    expect(payload.orcamento.total).toBe(300);

    const movs = await prisma.movimentacaoEstoque.count({ where: { storeId: sid } });
    expect(await registrarDeltaEstoquePosEntregaOSV3(input)).toMatchObject({ jaRegistrado: true });
    expect(await saldo(capinha)).toBe(4);
    expect(await prisma.movimentacaoEstoque.count({ where: { storeId: sid } })).toBe(movs);

    const rest = await restoreEstoqueFromOS({ storeId: sid, osId, motivo: "manual" });
    expect(rest.ok).toBe(true);
    expect([await saldo(tela), await saldo(capinha)]).toEqual([10, 5]);
  });

  it("\"nao\" não movimenta; OS ainda não entregue não baixa agora e a entrega baixa uma vez só", async () => {
    const sid = await novaLoja();
    const capinha = await produto(sid, "Capinha", 5);
    const pelicula = await produto(sid, "Película", 5);
    const tela = await produto(sid, "Tela", 5, 120);
    const entregue = await novaOS(sid, 300, { pecas: [{ id: "pc-tela", produtoId: tela, nome: "Tela", quantidade: 1, valorUnitario: 200, custoUnitario: 120, movimentaEstoqueV3: "sim" }] });
    expect(await consumirEstoqueOSV3ComResultado(sid, entregue)).toMatchObject({ ok: true });
    const op = opId();
    await autorizar(sid, entregue, ACAO_DELTA_ESTOQUE_POS_ENTREGA_V3, [sid, entregue, capinha, 2, "nao", "brinde", "", 0, op]);
    expect(await registrarDeltaEstoquePosEntregaOSV3({ storeId: sid, osId: entregue, produtoId: capinha, nome: "", quantidade: 2, custoUnitario: 0, kind: "brinde", movimentaEstoque: "nao", motivo: MOTIVO, operacaoId: op })).toMatchObject({ baixouEstoque: false });
    expect(await saldo(capinha)).toBe(5);

    // OS sem orçamento de peças: o brinde vai para `payload.pecas` (mesma fonte que a entrega lê).
    const aberta = await novaOS(sid, 300);
    const op2 = opId();
    await autorizar(sid, aberta, ACAO_DELTA_ESTOQUE_POS_ENTREGA_V3, [sid, aberta, pelicula, 1, "sim", "brinde", "", 0, op2]);
    expect(await registrarDeltaEstoquePosEntregaOSV3({ storeId: sid, osId: aberta, produtoId: pelicula, nome: "", quantidade: 1, custoUnitario: 0, kind: "brinde", movimentaEstoque: "sim", motivo: MOTIVO, operacaoId: op2 })).toMatchObject({ baixouEstoque: false });
    expect(await saldo(pelicula)).toBe(5);
    expect(await consumirEstoqueOSV3ComResultado(sid, aberta)).toMatchObject({ ok: true });
    expect(await saldo(pelicula)).toBe(4);
    expect(await consumirEstoqueOSV3ComResultado(sid, aberta)).toMatchObject({ ok: true });
    expect(await saldo(pelicula)).toBe(4);
  });

  it("SEC-02: técnico sem `verCustos` — custo vem do cadastro e é gravado, mas a resposta sai sem custo", async () => {
    const sid = await novaLoja();
    const capinha = await produto(sid, "Capinha", 5, 7.5);
    const osId = await novaOS(sid, 300);
    sessao.role = "TECNICO";
    const op = opId();
    await autorizar(sid, osId, ACAO_DELTA_ESTOQUE_POS_ENTREGA_V3, [sid, osId, capinha, 1, "sim", "brinde", "", 0.01, op]);
    const r = await registrarDeltaEstoquePosEntregaOSV3({ storeId: sid, osId, produtoId: capinha, nome: "", quantidade: 1, custoUnitario: 0.01, kind: "brinde", movimentaEstoque: "sim", motivo: MOTIVO, operacaoId: op });
    expect(JSON.stringify(r.os)).not.toMatch(/custoUnitario|custoV3/);
    const gravada = (await lerOS(osId)).pecas.find((p: Payload) => p.produtoId === capinha);
    expect(gravada.custoUnitario).toBe(7.5);
    // Técnico não movimenta dinheiro na Central.
    await expect(carregarCentralCorrecaoOSV3(sid, osId)).resolves.toMatchObject({ podeVerCustos: false, custoTotal: null });
  });
});

// ─── Isolamento entre lojas ───────────────────────────────────────────────────
describe("isolamento entre lojas", () => {
  it("usuário sem acesso à loja não lê nem escreve; OS de outra loja não é encontrada", async () => {
    const sid = await novaLoja();
    const osId = await novaOS(sid, 100);
    const caixa = await abrirCaixa(sid);
    await receber(sid, osId, caixa, 100, "dinheiro");
    const [pag] = await pagamentosAtivos(sid, osId);
    const alheia = `qa-c6-alheia-${SUFIXO}-${++seq}`;
    await prisma.store.create({ data: { id: alheia, name: "Loja alheia" } });
    const op = opId();
    await autorizar(alheia, osId, ACAO_CORRECAO_FORMA_V3, [alheia, osId, pag!.id, "pix", op]);
    const antes = await fotoFinanceira(sid);
    await expect(carregarCentralCorrecaoOSV3(alheia, osId)).rejects.toThrow();
    await expect(corrigirFormaRecebimentoOSV3({ storeId: alheia, osId, pagamentoId: pag!.id, formaNova: "pix", motivo: MOTIVO, operacaoId: op, sessaoId: caixa, recebidoEsperado: 100 })).rejects.toThrow();
    // Loja permitida, OS de outra loja permitida: não encontra.
    const outra = await novaLoja();
    const caixaOutra = await abrirCaixa(outra);
    await autorizar(outra, osId, ACAO_CORRECAO_FORMA_V3, [outra, osId, pag!.id, "pix", op]);
    await expect(corrigirFormaRecebimentoOSV3({ storeId: outra, osId, pagamentoId: pag!.id, formaNova: "pix", motivo: MOTIVO, operacaoId: op, sessaoId: caixaOutra, recebidoEsperado: 100 })).rejects.toThrow(/não encontrada/);
    expect(await fotoFinanceira(sid)).toBe(antes);
  });
});

// ─── BE-06 ────────────────────────────────────────────────────────────────────
describe("BE-06 · parecer técnico do retorno governa a entrega gratuita em garantia", () => {
  async function atendimentoDeRetorno(storeId: string, classificacao?: string): Promise<{ origem: string; filha: string }> {
    const origem = await novaOS(storeId, 300);
    const retornoId = `ret-${SUFIXO}-${++seq}`;
    const p = await lerOS(origem);
    await prisma.ordemServico.update({
      where: { id: origem },
      data: {
        payload: {
          ...p, status: "entregue", operacaoStatus: "entregue", operacaoStatusV3: "entregue",
          retornosV3: [{ id: retornoId, status: "aberto", motivo: "Tela piscando", abertoEm: ENTRADA, abertoPor: "QA", ...(classificacao ? { classificacao } : {}) }],
        } as unknown as Prisma.InputJsonValue,
      },
    });
    const filha = await novaOS(storeId, 0);
    const pf = await lerOS(filha);
    await prisma.ordemServico.update({
      where: { id: filha },
      data: { valorTotal: 0, payload: { ...pf, valorTotal: 0, vinculoRetornoV3: { osOrigemId: origem, retornoId, motivo: "Tela piscando" } } as unknown as Prisma.InputJsonValue },
    });
    return { origem, filha };
  }

  it("sem parecer, ou com parecer não procedente, a entrega gratuita \"garantia\" é recusada sem efeito", async () => {
    const { registrarEntregaV3 } = await import("@/lib/operacoes-v3/entrega-actions");
    const sid = await novaLoja();
    for (const cls of [undefined, "aguardando_analise", "dano_posterior", "defeito_nao_relacionado", "novo_servico_cobrado"]) {
      const { filha } = await atendimentoDeRetorno(sid, cls);
      await expect(registrarEntregaV3(sid, filha, { recebidoPor: "Cliente", semCobranca: { categoria: "garantia", motivo: "Retorno em garantia" } })).rejects.toThrow(/Garantia procedente/);
      expect((await lerOS(filha)).operacaoStatusV3).toBe("pronta");
    }
  });

  it("parecer \"garantia procedente\" libera a entrega gratuita em garantia", async () => {
    const { registrarEntregaV3 } = await import("@/lib/operacoes-v3/entrega-actions");
    const sid = await novaLoja();
    const { filha } = await atendimentoDeRetorno(sid, "garantia_procedente");
    const r = await registrarEntregaV3(sid, filha, { recebidoPor: "Cliente", semCobranca: { categoria: "garantia", motivo: "Retorno em garantia" } });
    expect((r as Payload).operacaoStatusV3).toBe("entregue");
    expect((await lerOS(filha)).entregaSemCobrancaV3).toMatchObject({ categoria: "garantia", autorizadoPorId: sessao.id });
  });
});

// ─── SEC-02 · catálogo e custo persistido ─────────────────────────────────────
describe("SEC-02 · catálogo sem custo para quem não tem verCustos; custo gravado pelo cadastro", () => {
  it("técnico: listProdutos sem custo/margem; abertura e patch gravam o custo do cadastro; admin vê o custo", async () => {
    const { listProdutos } = await import("@/app/actions/cadastros");
    const { createOS, updateOSPayload } = await import("@/app/actions/operacoes");
    const sid = await novaLoja();
    const tela = (await prisma.produto.create({ data: { storeId: sid, name: "Tela SEC02", category: "Telas", price: 300, precoCusto: 120, stock: 3 } })).id;
    const cola = (await prisma.produto.create({ data: { storeId: sid, name: "Cola SEC02", category: "Insumos", price: 20, precoCusto: 4, stock: 9 } })).id;

    sessao.role = "TECNICO";
    const catalogoTec = await listProdutos(sid);
    expect(catalogoTec.find((p) => p.id === tela)).toMatchObject({ custo: 0, margem: 0, preco: 300 });

    const criada = await createOS(sid, {
      clienteId: "", cliente: { nome: "Cliente SEC02" }, status: "aberta", operacaoStatus: "aberta",
      equipamento: { tipo: "Smartphone", marca: "Samsung", modelo: "A54", defeitoRelatado: "Tela" },
      pecas: [
        { id: "p1", nome: "Tela SEC02", produtoId: tela, quantidade: 1, valorUnitario: 300, custoUnitario: 999 },
        { id: "p2", nome: "Manual", quantidade: 1, valorUnitario: 10, custoUnitario: 2 },
      ],
      servicosCatalogo: [], timeline: [],
    } as never);
    const gravada = await lerOS(criada.id);
    expect(gravada.pecas.map((p: Payload) => [p.id, p.custoUnitario])).toEqual([["p1", 120], ["p2", 2]]);

    await updateOSPayload(sid, criada.id, { pecas: [...gravada.pecas, { id: "p3", nome: "Cola SEC02", produtoId: cola, quantidade: 1, valorUnitario: 20, custoUnitario: 0 }] } as never);
    expect((await lerOS(criada.id)).pecas.map((p: Payload) => [p.id, p.custoUnitario])).toEqual([["p1", 120], ["p2", 2], ["p3", 4]]);

    sessao.role = "ADMIN";
    expect((await listProdutos(sid)).find((p) => p.id === tela)).toMatchObject({ custo: 120, preco: 300 });
  });
});

// ─── Idempotência da abertura com recebimento ─────────────────────────────────
describe("Nova OS com recebimento na abertura · retentativa e duplo envio", () => {
  async function draftAbertura(nome: string) {
    const { novaOSDraftVazioV3 } = await import("@/lib/operacoes-v3/nova-os-model");
    const base = novaOSDraftVazioV3();
    return {
      ...base,
      cliente: { nome, telefone: "11999990000", tipo: "PF" as const },
      equipamento: { ...base.equipamento, marca: "Samsung", modelo: "A54" },
      problema: { defeitoRelatado: "Tela quebrada" },
      recepcao: { ...base.recepcao, origem: "balcao" as const },
      itens: [{ id: "srv", categoria: "servico" as const, descricao: "Troca de Tela", quantidade: 1, custoUnitario: 90, valorUnitario: 300, kind: "cobrado" as const, baixaEstoque: false }],
      desconto: 0,
    };
  }

  it("resposta perdida: reenviar a MESMA abertura devolve a mesma OS, sem 2ª OS, 2º cliente nem 2ª cobrança", async () => {
    const { criarOSComRecebimentoInicialV3 } = await import("@/lib/operacoes-v3/nova-os-upfront-actions");
    const { montarConfirmacaoRecebimentoInicialV3 } = await import("@/lib/operacoes-v3/recebimento-abertura-model");
    const sid = await novaLoja();
    const caixa = await abrirCaixa(sid);
    const draft = await draftAbertura(`Cliente Abertura ${SUFIXO}`);
    const chave = `qa-c6-abertura-${SUFIXO}-${++seq}`;
    const splits = [{ forma: "dinheiro" as const, valor: 300 }];
    const rec = {
      modo: "integral_agora" as const,
      splits,
      confirmacaoExplicita: montarConfirmacaoRecebimentoInicialV3(splits),
      operacaoId: chave,
    };

    const a = await criarOSComRecebimentoInicialV3(sid, draft as never, rec);
    expect(a.recebimentoOk).toBe(true);
    const b = await criarOSComRecebimentoInicialV3(sid, draft as never, rec);
    expect(b.os.id).toBe(a.os.id);
    expect(await prisma.ordemServico.count({ where: { storeId: sid } })).toBe(1);
    expect(await prisma.cliente.count({ where: { storeId: sid } })).toBe(1);
    const ops = await opsDaSessao(caixa);
    expect(ops.filter((o) => o.tipo === "recebimento_cr").map((o) => o.valor)).toEqual([300]);
    expect((await titulo(sid, a.os.id)).status).toBe("pago");

    // Mesma chave com OUTRO rascunho: recusa, nada novo.
    const outrosSplits = [{ forma: "dinheiro" as const, valor: 290 }];
    await expect(
      criarOSComRecebimentoInicialV3(sid, { ...draft, desconto: 10 } as never, {
        ...rec,
        splits: outrosSplits,
        confirmacaoExplicita: montarConfirmacaoRecebimentoInicialV3(outrosSplits),
      }),
    ).rejects.toThrow(/outros dados/);
    expect(await prisma.ordemServico.count({ where: { storeId: sid } })).toBe(1);
  });

  it("duplo envio concorrente com a mesma chave: uma OS e uma cobrança", async () => {
    const { criarOSComRecebimentoInicialV3 } = await import("@/lib/operacoes-v3/nova-os-upfront-actions");
    const { montarConfirmacaoRecebimentoInicialV3 } = await import("@/lib/operacoes-v3/recebimento-abertura-model");
    const sid = await novaLoja();
    const caixa = await abrirCaixa(sid);
    const clienteId = await novoCliente(sid, "");
    const draft = { ...(await draftAbertura("Cliente Concorrente")), cliente: { id: clienteId, nome: "Cliente Concorrente", tipo: "PF" as const } };
    const splits = [{ forma: "pix" as const, valor: 300 }];
    const rec = {
      modo: "integral_agora" as const,
      splits,
      confirmacaoExplicita: montarConfirmacaoRecebimentoInicialV3(splits),
      operacaoId: `qa-c6-abertura-${SUFIXO}-${++seq}`,
    };
    const r = await Promise.allSettled([criarOSComRecebimentoInicialV3(sid, draft as never, rec), criarOSComRecebimentoInicialV3(sid, draft as never, rec)]);
    const ok = r.filter((x) => x.status === "fulfilled") as PromiseFulfilledResult<{ os: { id: string } }>[];
    expect(ok.length).toBeGreaterThanOrEqual(1);
    expect(new Set(ok.map((x) => x.value.os.id)).size).toBe(1);
    expect(await prisma.ordemServico.count({ where: { storeId: sid } })).toBe(1);
    expect((await opsDaSessao(caixa)).filter((o) => o.tipo === "recebimento_cr").map((o) => o.valor)).toEqual([300]);
  });
});

// ─── Revisão independente C6 · corretivos P1/P2 ───────────────────────────────
describe("revisão C6 · corretivos P1/P2", () => {
  it("P1-2 · BE-02 em OUTRO caixa aberto da mesma loja (multi-terminal): recusa sem escrita", async () => {
    const sid = await novaLoja();
    const osId = await novaOS(sid, 120);
    const caixaA = await abrirCaixa(sid);
    const caixaB = await abrirCaixa(sid);
    await receber(sid, osId, caixaA, 120, "dinheiro");
    const [pag] = await pagamentosAtivos(sid, osId);
    const op = opId();
    await autorizar(sid, osId, ACAO_CORRECAO_FORMA_V3, [sid, osId, pag!.id, "pix", op]);
    const antes = await fotoFinanceira(sid);
    await expect(corrigirFormaRecebimentoOSV3({ storeId: sid, osId, pagamentoId: pag!.id, formaNova: "pix", motivo: MOTIVO, operacaoId: op, sessaoId: caixaB, recebidoEsperado: 120 })).rejects.toThrow(/outro caixa aberto/);
    expect(await fotoFinanceira(sid)).toBe(antes);
  });

  it("P1-2 · BE-03 devolução pelo caixa de recebimento de OUTRA sessão: recusa; crédito do cliente segue disponível", async () => {
    const sid = await novaLoja();
    const clienteId = await novoCliente(sid, "529.982.247-25");
    const osId = await novaOS(sid, 200, { clienteId });
    const antigo = await abrirCaixa(sid);
    await receber(sid, osId, antigo, 200, "dinheiro");
    await fecharCaixa(antigo);
    const atual = await abrirCaixa(sid);
    const op = opId();
    await autorizar(sid, osId, ACAO_REGULARIZAR_DIFERENCA_V3, [sid, osId, 20, "estorno_caixa", op]);
    const antes = await fotoFinanceira(sid);
    await expect(regularizarDiferencaPosPagamentoOSV3({ storeId: sid, osId, descontoAdicional: 20, destino: "estorno_caixa", motivo: MOTIVO, operacaoId: op, sessaoId: atual, recebidoEsperado: 200, totalEsperado: 200 })).rejects.toThrow(/outro caixa/);
    expect(await fotoFinanceira(sid)).toBe(antes);
    expect(await prisma.caixaOperacao.count({ where: { sessaoId: atual } })).toBe(0);

    const op2 = opId();
    await autorizar(sid, osId, ACAO_REGULARIZAR_DIFERENCA_V3, [sid, osId, 20, "credito_cliente", op2]);
    const r = await regularizarDiferencaPosPagamentoOSV3({ storeId: sid, osId, descontoAdicional: 20, destino: "credito_cliente", motivo: MOTIVO, operacaoId: op2, recebidoEsperado: 200, totalEsperado: 200 });
    expect(await prisma.clienteCredito.findUniqueOrThrow({ where: { id: r.creditoId! } })).toMatchObject({ clienteId, valorOriginal: 20 });
    expect(await prisma.caixaOperacao.count({ where: { sessaoId: atual } })).toBe(0);
  });

  it("P2-2 · recebimento legado sem `loteId` (vínculo só por índice): BE-03 recusa em vez de deixar o caixa ambíguo", async () => {
    const sid = await novaLoja();
    const clienteId = await novoCliente(sid, "529.982.247-25");
    const osId = await novaOS(sid, 150, { clienteId });
    const caixa = await abrirCaixa(sid);
    await receber(sid, osId, caixa, 150, "pix");
    const t = await titulo(sid, osId);
    const hist = ((t.payload as Payload).historico as Payload[]).map(({ loteId: _l, ...h }) => h);
    await prisma.contaReceberTitulo.update({ where: { id: t.id }, data: { payload: { ...(t.payload as Payload), historico: hist } as Prisma.InputJsonValue } });
    for (const o of await opsDaSessao(caixa)) {
      const { operacaoId: _a, idempotencyKey: _b, localId: _c, ...resto } = o.payload as Payload;
      await prisma.caixaOperacao.update({ where: { id: o.id }, data: { payload: resto as Prisma.InputJsonValue } });
    }
    const op = opId();
    await autorizar(sid, osId, ACAO_REGULARIZAR_DIFERENCA_V3, [sid, osId, 10, "credito_cliente", op]);
    const antes = await fotoFinanceira(sid);
    await expect(regularizarDiferencaPosPagamentoOSV3({ storeId: sid, osId, descontoAdicional: 10, destino: "credito_cliente", motivo: MOTIVO, operacaoId: op, recebidoEsperado: 150, totalEsperado: 150 })).rejects.toThrow(/lote|identificar/);
    expect(await fotoFinanceira(sid)).toBe(antes);
  });

  async function retornoComFilha(storeId: string, classificacao?: string, filhaExtra: Payload = {}) {
    const origem = await novaOS(storeId, 300);
    const retornoId = `ret-${SUFIXO}-${++seq}`;
    const p = await lerOS(origem);
    await prisma.ordemServico.update({
      where: { id: origem },
      data: { payload: { ...p, status: "entregue", operacaoStatus: "entregue", operacaoStatusV3: "entregue", retornosV3: [{ id: retornoId, status: "aberto", motivo: "Tela piscando", abertoEm: ENTRADA, abertoPor: "QA", ...(classificacao ? { classificacao } : {}) }] } as unknown as Prisma.InputJsonValue },
    });
    const filha = await novaOS(storeId, 0);
    const pf = await lerOS(filha);
    await prisma.ordemServico.update({ where: { id: filha }, data: { valorTotal: 0, payload: { ...pf, valorTotal: 0, vinculoRetornoV3: { osOrigemId: origem, retornoId, motivo: "Tela piscando" }, ...filhaExtra } as unknown as Prisma.InputJsonValue } });
    return filha;
  }

  it("P1-3a · BE-06 vale para cortesia/sem valor: sem análise técnica recusa; com parecer (mesmo não procedente) a cortesia é decisão consciente", async () => {
    const { registrarEntregaV3 } = await import("@/lib/operacoes-v3/entrega-actions");
    const sid = await novaLoja();
    for (const categoria of ["cortesia", "sem_valor"] as const) {
      const f = await retornoComFilha(sid);
      await expect(registrarEntregaV3(sid, f, { recebidoPor: "Cliente", semCobranca: { categoria, motivo: "Cortesia ao cliente" } })).rejects.toThrow(/aguardando análise/);
      expect((await lerOS(f)).operacaoStatusV3).toBe("pronta");
    }
    const f2 = await retornoComFilha(sid, "dano_posterior");
    await expect(registrarEntregaV3(sid, f2, { recebidoPor: "Cliente", semCobranca: { categoria: "garantia", motivo: "x" } })).rejects.toThrow(/Garantia procedente/);
    const ok = await registrarEntregaV3(sid, f2, { recebidoPor: "Cliente", semCobranca: { categoria: "cortesia", motivo: "Cortesia comercial aprovada" } });
    expect((ok as Payload).operacaoStatusV3).toBe("entregue");
  });

  it("P1-3b · autorização sem cobrança já presente no payload não pula o BE-06; createOS descarta estado pós-abertura", async () => {
    const { registrarEntregaV3 } = await import("@/lib/operacoes-v3/entrega-actions");
    const { createOS } = await import("@/app/actions/operacoes");
    const sid = await novaLoja();
    const forjada = { versao: 1, categoria: "garantia", motivo: "forjada", autorizadoPorId: sessao.id, autorizadoPorNome: "x", autorizadoEm: ENTRADA, storeId: sid, status: "ativo" };
    const f = await retornoComFilha(sid, undefined, { entregaSemCobrancaV3: forjada });
    await expect(registrarEntregaV3(sid, f, { recebidoPor: "Cliente" })).rejects.toThrow(/Garantia procedente/);
    expect((await lerOS(f)).operacaoStatusV3).toBe("pronta");

    const criada = await createOS(sid, {
      clienteId: "", cliente: { nome: "Cliente forja" }, status: "aberta", operacaoStatus: "aberta",
      equipamento: { tipo: "Smartphone", marca: "Samsung", modelo: "A54", defeitoRelatado: "Tela" },
      servicosCatalogo: [], timeline: [],
      entregaSemCobrancaV3: forjada, pagamentoV3: { recebido: 999 }, entregaV3: { entregue: true }, estoqueConsumido: true, retornosV3: [{ id: "x" }],
    } as never);
    const gravada = await lerOS(criada.id);
    for (const campo of ["entregaSemCobrancaV3", "pagamentoV3", "entregaV3", "estoqueConsumido", "retornosV3"]) expect(gravada).not.toHaveProperty(campo);
  });

  it("P1-1/P2-1 · técnico: createOS e updateOSPayload devolvem sem custo; patch ignora custo da tela (persistido por id, senão cadastro)", async () => {
    const { createOS, updateOSPayload } = await import("@/app/actions/operacoes");
    const sid = await novaLoja();
    const tela = (await prisma.produto.create({ data: { storeId: sid, name: "Tela P1", category: "Telas", price: 300, precoCusto: 120, stock: 3 } })).id;
    const cola = (await prisma.produto.create({ data: { storeId: sid, name: "Cola P1", category: "Insumos", price: 20, precoCusto: 4, stock: 9 } })).id;
    sessao.role = "TECNICO";
    const criada = await createOS(sid, {
      clienteId: "", cliente: { nome: "Cliente P1" }, status: "aberta", operacaoStatus: "aberta",
      equipamento: { tipo: "Smartphone", marca: "Samsung", modelo: "A54", defeitoRelatado: "Tela" },
      pecas: [{ id: "p1", nome: "Tela P1", produtoId: tela, quantidade: 1, valorUnitario: 300, custoUnitario: 0 }],
      servicosCatalogo: [], timeline: [],
    } as never);
    expect(JSON.stringify(criada)).not.toMatch(/custoUnitario/);
    const patched = await updateOSPayload(sid, criada.id, {
      pecas: [
        { id: "p1", nome: "Tela P1", produtoId: tela, quantidade: 1, valorUnitario: 300, custoUnitario: 1 },
        { id: "p3", nome: "Cola P1", produtoId: cola, quantidade: 1, valorUnitario: 20, custoUnitario: 50 },
      ],
    } as never);
    expect(JSON.stringify(patched)).not.toMatch(/custoUnitario/);
    expect((await lerOS(criada.id)).pecas.map((p: Payload) => [p.id, p.custoUnitario])).toEqual([["p1", 120], ["p3", 4]]);
  });
});

describe("revisão C6 · P2-3 / P2-5 / P2-6", () => {
  it("P2-6 · retentativa da MESMA correção pelo MESMO operador sem novo PIN devolve o registro, sem escrita; operação nova sem PIN recusa", async () => {
    const sid = await novaLoja();
    const osId = await novaOS(sid, 90);
    const caixa = await abrirCaixa(sid);
    await receber(sid, osId, caixa, 90, "dinheiro");
    const [pag] = await pagamentosAtivos(sid, osId);
    const op = opId();
    const input = { storeId: sid, osId, pagamentoId: pag!.id, formaNova: "pix" as const, motivo: MOTIVO, operacaoId: op, sessaoId: caixa, recebidoEsperado: 90 };
    await autorizar(sid, osId, ACAO_CORRECAO_FORMA_V3, [sid, osId, pag!.id, "pix", op]);
    await corrigirFormaRecebimentoOSV3(input);
    jar.token = undefined;
    const antes = await fotoFinanceira(sid);
    expect(await corrigirFormaRecebimentoOSV3(input)).toMatchObject({ jaRegistrado: true });
    expect(await fotoFinanceira(sid)).toBe(antes);
    await expect(corrigirFormaRecebimentoOSV3({ ...input, operacaoId: opId(), formaNova: "debito" })).rejects.toThrow(/supervisor/);
    expect(await fotoFinanceira(sid)).toBe(antes);
  });

  it("P2-3 · BE-04: PIN autorizado para um item não vale para outro nome/custo/tipo", async () => {
    const sid = await novaLoja();
    const osId = await novaOS(sid, 300);
    const op = opId();
    await autorizar(sid, osId, ACAO_DELTA_ESTOQUE_POS_ENTREGA_V3, [sid, osId, null, 1, "nao", "brinde", "Capa avulsa", 5, op]);
    const base = { storeId: sid, osId, produtoId: undefined, nome: "Capa avulsa", quantidade: 1, custoUnitario: 5, kind: "brinde" as const, movimentaEstoque: "nao" as const, motivo: MOTIVO, operacaoId: op };
    const antes = await lerOS(osId);
    await expect(registrarDeltaEstoquePosEntregaOSV3({ ...base, nome: "Fone caro" })).rejects.toThrow(/supervisor/);
    await expect(registrarDeltaEstoquePosEntregaOSV3({ ...base, custoUnitario: 500 })).rejects.toThrow(/supervisor/);
    await expect(registrarDeltaEstoquePosEntregaOSV3({ ...base, kind: "interno" })).rejects.toThrow(/supervisor/);
    expect(await lerOS(osId)).toEqual(antes);
    expect(await registrarDeltaEstoquePosEntregaOSV3(base)).toMatchObject({ baixouEstoque: false });
  });

  it("P2-5 · um parecer de retorno libera UMA entrega sem cobrança; segundo atendimento do mesmo retorno é recusado", async () => {
    const { registrarEntregaV3 } = await import("@/lib/operacoes-v3/entrega-actions");
    const sid = await novaLoja();
    const origem = await novaOS(sid, 300);
    const retornoId = `ret-${SUFIXO}-${++seq}`;
    const p = await lerOS(origem);
    await prisma.ordemServico.update({ where: { id: origem }, data: { payload: { ...p, operacaoStatusV3: "entregue", retornosV3: [{ id: retornoId, status: "aberto", motivo: "Tela", abertoEm: ENTRADA, abertoPor: "QA", classificacao: "garantia_procedente" }] } as unknown as Prisma.InputJsonValue } });
    const filhas: string[] = [];
    for (let i = 0; i < 2; i++) {
      const f = await novaOS(sid, 0);
      const pf = await lerOS(f);
      await prisma.ordemServico.update({ where: { id: f }, data: { valorTotal: 0, payload: { ...pf, valorTotal: 0, vinculoRetornoV3: { osOrigemId: origem, retornoId, motivo: "Tela" } } as unknown as Prisma.InputJsonValue } });
      filhas.push(f);
    }
    const sc = { recebidoPor: "Cliente", semCobranca: { categoria: "garantia" as const, motivo: "Garantia procedente" } };
    expect((await registrarEntregaV3(sid, filhas[0]!, sc) as Payload).operacaoStatusV3).toBe("entregue");
    await expect(registrarEntregaV3(sid, filhas[1]!, sc)).rejects.toThrow(/já teve um atendimento entregue sem cobrança/);
    expect((await lerOS(filhas[1]!)).operacaoStatusV3).toBe("pronta");
  });
});

describe("revisão final C6 · corretivos", () => {
  it("P1-1 · BE-03 recusa quando a entrada de caixa está ligada pelo índice do histórico (PDV F5)", async () => {
    const sid = await novaLoja();
    const clienteId = await novoCliente(sid, "529.982.247-25");
    const osId = await novaOS(sid, 100, { clienteId });
    const caixa = await abrirCaixa(sid);
    await receber(sid, osId, caixa, 100, "dinheiro");
    const [pag] = await pagamentosAtivos(sid, osId);
    for (const o of await opsDaSessao(caixa)) {
      await prisma.caixaOperacao.update({ where: { id: o.id }, data: { payload: { ...(o.payload as Payload), historicoIndex: pag!.index } as Prisma.InputJsonValue } });
    }
    const antes = await fotoFinanceira(sid);
    for (const destino of ["estorno_caixa", "credito_cliente"] as const) {
      const op = opId();
      await autorizar(sid, osId, ACAO_REGULARIZAR_DIFERENCA_V3, [sid, osId, 10, destino, op]);
      await expect(regularizarDiferencaPosPagamentoOSV3({ storeId: sid, osId, descontoAdicional: 10, destino, motivo: MOTIVO, operacaoId: op, sessaoId: caixa, recebidoEsperado: 100, totalEsperado: 100 })).rejects.toThrow(/posição no histórico/);
    }
    expect(await fotoFinanceira(sid)).toBe(antes);
  });

  it("P1-2 · BE-04 com baixa física numa OS já entregue sem baixa registrada: recusa sem escrita; sem movimentação física passa", async () => {
    const sid = await novaLoja();
    const capa = (await prisma.produto.create({ data: { storeId: sid, name: "Capa P1-2", category: "Acessórios", price: 30, precoCusto: 8, stock: 5 } })).id;
    const osId = await novaOS(sid, 150);
    const p = await lerOS(osId);
    await prisma.ordemServico.update({ where: { id: osId }, data: { payload: { ...p, status: "entregue", operacaoStatus: "entregue", operacaoStatusV3: "entregue" } as unknown as Prisma.InputJsonValue } });
    const antes = await lerOS(osId);
    const op = opId();
    await autorizar(sid, osId, ACAO_DELTA_ESTOQUE_POS_ENTREGA_V3, [sid, osId, capa, 1, "sim", "brinde", "", 0, op]);
    await expect(registrarDeltaEstoquePosEntregaOSV3({ storeId: sid, osId, produtoId: capa, nome: "", quantidade: 1, custoUnitario: 0, kind: "brinde", movimentaEstoque: "sim", motivo: MOTIVO, operacaoId: op })).rejects.toThrow(/entregue sem baixa de estoque/);
    expect(await lerOS(osId)).toEqual(antes);
    expect((await prisma.produto.findUniqueOrThrow({ where: { id: capa } })).stock).toBe(5);
    const op2 = opId();
    await autorizar(sid, osId, ACAO_DELTA_ESTOQUE_POS_ENTREGA_V3, [sid, osId, capa, 1, "nao", "brinde", "", 0, op2]);
    expect(await registrarDeltaEstoquePosEntregaOSV3({ storeId: sid, osId, produtoId: capa, nome: "", quantidade: 1, custoUnitario: 0, kind: "brinde", movimentaEstoque: "nao", motivo: MOTIVO, operacaoId: op2 })).toMatchObject({ baixouEstoque: false });
  });

  it("P1-3 · técnico: produção, dados básicos e ações V2 (listOS/status/HUB) respondem sem custo; admin vê", async () => {
    const { definirPrioridadeV3 } = await import("@/lib/operacoes-v3/producao-actions");
    const { listOS, applyOperacaoHubAcao } = await import("@/app/actions/operacoes");
    const sid = await novaLoja();
    const osId = await novaOS(sid, 300, { pecas: [{ id: "pc1", nome: "Tela", quantidade: 1, valorUnitario: 200, custoUnitario: 90 }] });
    sessao.role = "TECNICO";
    expect(JSON.stringify(await definirPrioridadeV3(sid, osId, "alta"))).not.toMatch(/custoUnitario|custoV3/);
    expect(JSON.stringify(await listOS(sid))).not.toMatch(/custoUnitario|custoV3/);
    const hub = await applyOperacaoHubAcao(sid, osId, { kind: "comentario", texto: "QA" } as never).catch((e: Error) => e);
    if (!(hub instanceof Error)) expect(JSON.stringify(hub)).not.toMatch(/custoUnitario|custoV3/);
    // A redação é só da resposta: o custo gravado continua lá.
    expect((await lerOS(osId)).orcamento.pecas[0].custoUnitario).toBe(90);
    sessao.role = "ADMIN";
    expect(JSON.stringify(await listOS(sid))).toMatch(/custoUnitario/);
  });

  it("P2-1 · técnico: peça com produto inexistente na loja não grava custo vindo da tela", async () => {
    const { createOS } = await import("@/app/actions/operacoes");
    const sid = await novaLoja();
    const outra = await novaLoja();
    const deOutraLoja = (await prisma.produto.create({ data: { storeId: outra, name: "Tela outra loja", category: "Telas", price: 300, precoCusto: 50, stock: 1 } })).id;
    sessao.role = "TECNICO";
    const criada = await createOS(sid, {
      clienteId: "", cliente: { nome: "Cliente P2-1" }, status: "aberta", operacaoStatus: "aberta",
      equipamento: { tipo: "Smartphone", marca: "Samsung", modelo: "A54", defeitoRelatado: "Tela" },
      pecas: [
        { id: "x1", nome: "Fantasma", produtoId: "produto-que-nao-existe", quantidade: 1, valorUnitario: 300, custoUnitario: 999 },
        { id: "x2", nome: "Tela outra loja", produtoId: deOutraLoja, quantidade: 1, valorUnitario: 300, custoUnitario: 999 },
      ],
      servicosCatalogo: [], timeline: [],
    } as never);
    expect((await lerOS(criada.id)).pecas.map((p: Payload) => p.custoUnitario)).toEqual([0, 0]);
  });

  it("P2-2 · OS de retorno com autorização sem cobrança antiga, depois cobrada e paga: entrega normal não é bloqueada", async () => {
    const { registrarEntregaV3 } = await import("@/lib/operacoes-v3/entrega-actions");
    const sid = await novaLoja();
    const origem = await novaOS(sid, 300);
    const retornoId = `ret-${SUFIXO}-${++seq}`;
    const po = await lerOS(origem);
    await prisma.ordemServico.update({ where: { id: origem }, data: { payload: { ...po, operacaoStatusV3: "entregue", retornosV3: [{ id: retornoId, status: "aberto", motivo: "Tela", abertoEm: ENTRADA, abertoPor: "QA" }] } as unknown as Prisma.InputJsonValue } });
    const filha = await novaOS(sid, 80);
    const pf = await lerOS(filha);
    const antiga = { versao: 1, categoria: "garantia", motivo: "autorização antiga", autorizadoPorId: sessao.id, autorizadoPorNome: "QA", autorizadoEm: ENTRADA, storeId: sid, status: "ativo" };
    await prisma.ordemServico.update({ where: { id: filha }, data: { payload: { ...pf, vinculoRetornoV3: { osOrigemId: origem, retornoId, motivo: "Tela" }, entregaSemCobrancaV3: antiga } as unknown as Prisma.InputJsonValue } });
    const caixa = await abrirCaixa(sid);
    await receber(sid, filha, caixa, 80, "pix");
    expect(((await registrarEntregaV3(sid, filha, { recebidoPor: "Cliente" })) as Payload).operacaoStatusV3).toBe("entregue");
  });
});

// ─── Integração V3 Premium × A3/004: contrato canônico do supervisor e posse da sessão ──────────
describe("integração A3/004 · Central de Correção no contrato canônico", () => {
  async function supervisorIndividual(storeId: string, actions: string[] = []) {
    const bcrypt = await import("bcryptjs");
    const id = `qa-c6-gerente-${SUFIXO}-${++seq}`;
    await prisma.adminUser.create({ data: { id, email: `${id}@qa.test`, name: "Gerente Individual QA", password: `nao-utilizavel-${SUFIXO}`, role: "GERENTE", active: true } });
    await prisma.adminUserStore.create({ data: { adminUserId: id, storeId } });
    const cred = await prisma.supervisorCredential.create({ data: { adminUserId: id, pinHash: bcrypt.hashSync(`qa-${seq}`, 4) } });
    const grant = await prisma.supervisorStoreGrant.create({ data: { credentialId: cred.id, storeId, actions, grantedById: id } });
    return { id, cred, grant };
  }
  async function tokenIndividual(storeId: string, osId: string, action: string, parts: unknown[], sup: Awaited<ReturnType<typeof supervisorIndividual>>) {
    const hash = createHash("sha256").update(JSON.stringify(parts)).digest("hex").slice(0, 40);
    jar.token = await createPinAuthorizationToken(
      { userId: sessao.id, storeId, supervisorId: sup.id, action, resource: `${osId}:${hash}`, supervisorKind: "store", credentialId: sup.cred.id, credentialVersion: sup.cred.credentialVersion, grantVersion: sup.grant.grantVersion } as never,
      process.env.PIN_AUTHORIZATION_SECRET!,
    );
  }

  it("supervisor INDIVIDUAL vinculado à loja autoriza; o mesmo supervisor não vale em outra loja; vínculo de outra ação recusa", async () => {
    const A = await novaLoja();
    const B = await novaLoja();
    const sup = await supervisorIndividual(A);
    const osA = await novaOS(A, 100);
    const caixaA = await abrirCaixa(A);
    await receber(A, osA, caixaA, 100, "dinheiro");
    const [pagA] = await pagamentosAtivos(A, osA);
    const op = opId();
    await tokenIndividual(A, osA, ACAO_CORRECAO_FORMA_V3, [A, osA, pagA!.id, "pix", op], sup);
    const r = await corrigirFormaRecebimentoOSV3({ storeId: A, osId: osA, pagamentoId: pagA!.id, formaNova: "pix", motivo: MOTIVO, operacaoId: op, sessaoId: caixaA, recebidoEsperado: 100 });
    expect(r).toMatchObject({ valorPreservado: 100 });
    const correcao = ((await lerOS(osA)).correcoesPosFinalizacaoV3 as Payload[]).at(-1)!;
    expect(correcao.supervisorId).toBe(sup.id);

    // Loja B: token individual (assinatura válida) com a credencial da A — sem vínculo na B.
    const osB = await novaOS(B, 80);
    const caixaB = await abrirCaixa(B);
    await receber(B, osB, caixaB, 80, "dinheiro");
    const [pagB] = await pagamentosAtivos(B, osB);
    const opB = opId();
    await tokenIndividual(B, osB, ACAO_CORRECAO_FORMA_V3, [B, osB, pagB!.id, "pix", opB], sup);
    const antesB = await fotoFinanceira(B);
    await expect(corrigirFormaRecebimentoOSV3({ storeId: B, osId: osB, pagamentoId: pagB!.id, formaNova: "pix", motivo: MOTIVO, operacaoId: opB, sessaoId: caixaB, recebidoEsperado: 80 })).rejects.toThrow(/supervisor/i);
    expect(await fotoFinanceira(B)).toBe(antesB);

    // Vínculo restrito a OUTRA ação: recusa (grantVersion sobe ao alterar o vínculo).
    const restrito = await supervisorIndividual(A, ["caixa_os_sessao_compartilhada"]);
    const osA2 = await novaOS(A, 60);
    await receber(A, osA2, caixaA, 60, "dinheiro");
    const [pagA2] = await pagamentosAtivos(A, osA2);
    const opR = opId();
    await tokenIndividual(A, osA2, ACAO_CORRECAO_FORMA_V3, [A, osA2, pagA2!.id, "pix", opR], restrito);
    await expect(corrigirFormaRecebimentoOSV3({ storeId: A, osId: osA2, pagamentoId: pagA2!.id, formaNova: "pix", motivo: MOTIVO, operacaoId: opR, sessaoId: caixaA, recebidoEsperado: 60 })).rejects.toThrow(/supervisor/i);
  });

  it("PIN global em loja NÃO listada (SUPERVISOR_PIN_STORE_IDS): Central recusa sem escrita", async () => {
    const sid = await novaLoja();
    const osId = await novaOS(sid, 90);
    const caixa = await abrirCaixa(sid);
    await receber(sid, osId, caixa, 90, "dinheiro");
    process.env.SUPERVISOR_PIN_STORE_IDS = (process.env.SUPERVISOR_PIN_STORE_IDS ?? "").split(",").filter((s) => s && s !== sid).join(",");
    const [pag] = await pagamentosAtivos(sid, osId);
    const op = opId();
    await autorizar(sid, osId, ACAO_CORRECAO_FORMA_V3, [sid, osId, pag!.id, "pix", op]);
    const antes = await fotoFinanceira(sid);
    await expect(corrigirFormaRecebimentoOSV3({ storeId: sid, osId, pagamentoId: pag!.id, formaNova: "pix", motivo: MOTIVO, operacaoId: op, sessaoId: caixa, recebidoEsperado: 90 })).rejects.toThrow(/supervisor/i);
    expect(await fotoFinanceira(sid)).toBe(antes);
  });

  it("posse da sessão: gaveta de OUTRO operador ou LEGADA (sem autoria) é recusada; snapshot sugere o caixa PRÓPRIO", async () => {
    const sid = await novaLoja();
    const clienteId = await novoCliente(sid, "529.982.247-25");
    const osId = await novaOS(sid, 120, { clienteId });
    const proprio = await abrirCaixa(sid);
    await receber(sid, osId, proprio, 120, "dinheiro");
    // Caixa de outro operador aberto DEPOIS (o "mais recente da loja"): a Central não o sugere.
    const deOutro = await abrirCaixa(sid, `outro-operador-${SUFIXO}`);
    expect((await carregarCentralCorrecaoOSV3(sid, osId)).caixaAtualSessaoId).toBe(proprio);

    const [pag] = await pagamentosAtivos(sid, osId);
    for (const [rotulo, payload] of [["outro", { aberturaV3: { usuarioId: `outro-operador-${SUFIXO}` } }], ["legado", {}]] as const) {
      await prisma.sessaoCaixa.update({ where: { id: proprio }, data: { payload: payload as Prisma.InputJsonValue } });
      const op = opId();
      await autorizar(sid, osId, ACAO_CORRECAO_FORMA_V3, [sid, osId, pag!.id, "pix", op]);
      const antes = await fotoFinanceira(sid);
      await expect(corrigirFormaRecebimentoOSV3({ storeId: sid, osId, pagamentoId: pag!.id, formaNova: "pix", motivo: MOTIVO, operacaoId: op, sessaoId: proprio, recebidoEsperado: 120 }), rotulo).rejects.toThrow(/outro operador|operador registrado/);
      const opD = opId();
      await autorizar(sid, osId, ACAO_REGULARIZAR_DIFERENCA_V3, [sid, osId, 10, "estorno_caixa", opD]);
      await expect(regularizarDiferencaPosPagamentoOSV3({ storeId: sid, osId, descontoAdicional: 10, destino: "estorno_caixa", motivo: MOTIVO, operacaoId: opD, sessaoId: proprio, recebidoEsperado: 120, totalEsperado: 120 }), rotulo).rejects.toThrow(/outro operador|operador registrado/);
      expect(await fotoFinanceira(sid)).toBe(antes);
    }
    expect(await prisma.caixaOperacao.count({ where: { sessaoId: deOutro } })).toBe(0);
  });

  // Homologação da Edição completa na árvore integrada (arquivo com conflito no merge da #448):
  // contrato canônico (#443/#446) + SEC-02 (C1) + reconciliação financeira, num só fluxo.
  async function edicaoComValor(storeId: string, osId: string, novoValor: number) {
    const carregada = await carregarEdicaoCompletaOSV3(storeId, osId);
    const d = validarEdicaoCompletaV3({ ...carregada.dados, problema: carregada.dados.problema || "Tela quebrada", servicos: carregada.dados.servicos.map((s) => ({ ...s, valor: novoValor })) });
    const r = { versao: carregada.versao, operacaoId: crypto.randomUUID(), motivo: "Ajuste de valor combinado com o cliente — QA release" };
    const recurso = `${osId}:${createHash("sha256").update(serializarEdicaoV3([storeId, osId, d, r])).digest("hex")}`;
    return { d, r, recurso };
  }
  async function tokenEdicao(storeId: string, recurso: string, sup: Awaited<ReturnType<typeof supervisorIndividual>>) {
    jar.token = await createPinAuthorizationToken(
      { userId: sessao.id, storeId, supervisorId: sup.id, action: ACAO_EDICAO_OS_V3, resource: recurso, supervisorKind: "store", credentialId: sup.cred.id, credentialVersion: sup.cred.credentialVersion, grantVersion: sup.grant.grantVersion } as never,
      process.env.PIN_AUTHORIZATION_SECRET!,
    );
  }

  it("Edição completa: supervisor INDIVIDUAL da loja altera o valor (título reconciliado, auditoria com o supervisor); replay não duplica; custo preservado", async () => {
    const sid = await novaLoja();
    const sup = await supervisorIndividual(sid);
    const clienteId = await novoCliente(sid, "529.982.247-25");
    const osId = await novaOS(sid, 100, { clienteId });
    const { d, r, recurso } = await edicaoComValor(sid, osId, 120);
    await tokenEdicao(sid, recurso, sup);
    await salvarEdicaoCompletaOSV3(sid, osId, d, r);
    const os = await lerOS(osId);
    expect(((os.edicoesCompletasV3 as Payload[]) ?? []).length).toBe(1);
    expect((os.edicoesCompletasV3 as Payload[])[0]!.supervisorId).toBe(sup.id);
    expect(((os.orcamento as Payload).servicos as Payload[])[0]).toMatchObject({ valor: 120, custoV3: 100 });
    expect(Number((await prisma.ordemServico.findUniqueOrThrow({ where: { id: osId } })).valorTotal)).toBe(120);
    // Reenvio da MESMA operação (resposta perdida): sem 2ª edição.
    await tokenEdicao(sid, recurso, sup);
    await salvarEdicaoCompletaOSV3(sid, osId, d, r);
    expect(((await lerOS(osId)).edicoesCompletasV3 as Payload[]).length).toBe(1);
  });

  it("Edição completa: com recebimento registrado, mudar a cobrança é recusado (vai ao ajuste financeiro) sem escrita", async () => {
    const sid = await novaLoja();
    const sup = await supervisorIndividual(sid);
    const clienteId = await novoCliente(sid, "390.533.447-05");
    const osId = await novaOS(sid, 100, { clienteId });
    const caixa = await abrirCaixa(sid);
    await receber(sid, osId, caixa, 40, "pix");
    const antes = await fotoFinanceira(sid);
    const osAntes = JSON.stringify(await lerOS(osId));
    const { d, r, recurso } = await edicaoComValor(sid, osId, 120);
    await tokenEdicao(sid, recurso, sup);
    await expect(salvarEdicaoCompletaOSV3(sid, osId, d, r)).rejects.toThrow(/ajuste\/compensação/);
    expect(await fotoFinanceira(sid)).toBe(antes);
    expect(JSON.stringify(await lerOS(osId))).toBe(osAntes);
  });

  it("Edição completa: supervisor individual da loja A não autoriza edição na loja B (sem escrita)", async () => {
    const A = await novaLoja();
    const B = await novaLoja();
    const sup = await supervisorIndividual(A);
    const clienteB = await novoCliente(B, "111.444.777-35");
    const osB = await novaOS(B, 100, { clienteId: clienteB });
    const antes = JSON.stringify(await lerOS(osB));
    const { d, r, recurso } = await edicaoComValor(B, osB, 150);
    await tokenEdicao(B, recurso, sup);
    await expect(salvarEdicaoCompletaOSV3(B, osB, d, r)).rejects.toThrow(/[Ss]upervisor/);
    expect(JSON.stringify(await lerOS(osB))).toBe(antes);
  });

  // PRE-RELEASE-CLOSURE-002 · Edição completa no contrato ESTRITO (antes: PIN global valia em qualquer
  // loja com SUPERVISOR_PIN_STORE_IDS vazia). Transição: loja listada segue com o PIN global.
  async function tokenGlobalEdicao(storeId: string, recurso: string) {
    jar.token = await createPinAuthorizationToken(
      { userId: sessao.id, storeId, supervisorId: SUPERVISOR_ID, action: ACAO_EDICAO_OS_V3, resource: recurso },
      process.env.PIN_AUTHORIZATION_SECRET!,
    );
  }

  it("Edição completa: PIN GLOBAL em loja NÃO listada é recusado com orientação; lista vazia também recusa; nada é gravado", async () => {
    const sid = await novaLoja();
    const clienteId = await novoCliente(sid, "153.509.460-56");
    const osId = await novaOS(sid, 100, { clienteId });
    const listaOriginal = process.env.SUPERVISOR_PIN_STORE_IDS;
    try {
      for (const lista of [(listaOriginal ?? "").split(",").filter((s) => s && s !== sid).join(","), ""]) {
        process.env.SUPERVISOR_PIN_STORE_IDS = lista;
        const antes = JSON.stringify(await lerOS(osId));
        const { d, r, recurso } = await edicaoComValor(sid, osId, 130);
        await tokenGlobalEdicao(sid, recurso);
        await expect(salvarEdicaoCompletaOSV3(sid, osId, d, r)).rejects.toThrow(/PIN global não habilitado para esta loja/);
        expect(JSON.stringify(await lerOS(osId))).toBe(antes);
      }
    } finally {
      process.env.SUPERVISOR_PIN_STORE_IDS = listaOriginal;
    }
  });

  it("Edição completa: transição — loja LISTADA continua aceitando o PIN global (operador legítimo não fica bloqueado)", async () => {
    const sid = await novaLoja();
    const clienteId = await novoCliente(sid, "714.602.380-01");
    const osId = await novaOS(sid, 100, { clienteId });
    const { d, r, recurso } = await edicaoComValor(sid, osId, 110);
    await tokenGlobalEdicao(sid, recurso);
    await salvarEdicaoCompletaOSV3(sid, osId, d, r);
    expect(((await lerOS(osId)).edicoesCompletasV3 as Payload[]).at(-1)!.supervisorId).toBe(SUPERVISOR_ID);
  });

  it("Edição completa: política da loja com PIN global DESLIGADO (cutover 004) recusa mesmo listada", async () => {
    const sid = await novaLoja();
    await prisma.supervisorStorePolicy.create({ data: { storeId: sid, legacyGlobalPinAllowed: false } });
    const clienteId = await novoCliente(sid, "248.438.034-80");
    const osId = await novaOS(sid, 100, { clienteId });
    const antes = JSON.stringify(await lerOS(osId));
    const { d, r, recurso } = await edicaoComValor(sid, osId, 140);
    await tokenGlobalEdicao(sid, recurso);
    await expect(salvarEdicaoCompletaOSV3(sid, osId, d, r)).rejects.toThrow(/PIN global não habilitado para esta loja/);
    expect(JSON.stringify(await lerOS(osId))).toBe(antes);
  });
});
