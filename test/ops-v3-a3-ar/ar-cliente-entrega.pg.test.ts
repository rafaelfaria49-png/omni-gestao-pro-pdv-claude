// @vitest-environment node
//
// OPS-V3-PRODUCT-CLOSURE-A3-001 · D-AR-CLIENTE + Atendimento Rápido → entrega oficial.
// PostgreSQL REAL, local e descartável. Só a SESSÃO (`@/auth`) e `next/cache` são simulados;
// a permissão é a matriz REAL por papel. Falhas são injetadas no delegate do Prisma (uma vez,
// por predicado) — nunca em mock de serviço. Ausência de banco = BLOQUEIO_EXPLICITO_PG (nunca
// skip). Massa sintética (`qa-a3ar-*`), sem dado produtivo.
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

const sessao = vi.hoisted(() => ({
  id: "qa-a3ar-admin",
  name: "Admin QA A3 AR",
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
      storeModules: Object.fromEntries(
        sessao.allowedStoreIds.map((id) => [id, ["service", "finance", "pdv", "cash", "sales"]]),
      ),
    },
  })),
}));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));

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
  const MODELOS = new Set(["ordemServico", "caixaOperacao"]);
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

import { prisma } from "@/lib/prisma";
import { finalizarAtendimentoRapidoV3 } from "@/lib/operacoes-v3/atendimento-rapido-actions";
import { gerarOperacaoIdV3 } from "@/lib/operacoes-v3/recebimento-misto-model";
import { localKeyContaReceberOSV3 } from "@/lib/operacoes-v3/payment-model";
import { projetarStatusV2 } from "@/lib/operacoes-v3/status-machine";
import { operacaoStatusToPrismaStatus } from "@/components/operacoes/lovable/utils/os-status";
import { clientIdForIdempotencyKey, createClient } from "@/lib/cadastros/client-write-service";

function exigirBancoLocal(): void {
  const urls = [process.env.OPS_V3_A3_AR_TEST_DATABASE_URL, process.env.DATABASE_URL, process.env.DIRECT_URL].map((v) => (v ?? "").trim());
  if (urls.some((v) => !v)) {
    throw new Error("BLOQUEIO_EXPLICITO_PG: configure OPS_V3_A3_AR_TEST_DATABASE_URL + DATABASE_URL + DIRECT_URL para o PostgreSQL local descartável.");
  }
  const alvos = urls.map((v) => new URL(v));
  if (alvos.some((u) => !["127.0.0.1", "localhost", "::1", "[::1]"].includes(u.hostname.toLowerCase()))) {
    throw new Error("BLOQUEIO_EXPLICITO_PG: integração só pode usar loopback.");
  }
  const chave = (u: URL) => `${u.hostname}:${u.port}${u.pathname}`;
  if (alvos.some((u) => chave(u) !== chave(alvos[0]!)) || !alvos[0]!.pathname.slice(1).startsWith("ops_v3_a3_ar_qa")) {
    throw new Error("BLOQUEIO_EXPLICITO_PG: as três URLs devem apontar ao MESMO banco descartável ops_v3_a3_ar_qa*.");
  }
}
exigirBancoLocal();

const SUFIXO = Date.now().toString(36);
let seq = 0;
type Payload = Record<string, any>;
const STATUS_COLUNA_ENTREGUE = operacaoStatusToPrismaStatus(projetarStatusV2("entregue"));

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
  const id = `qa-a3ar-${SUFIXO}-${++seq}`;
  await prisma.store.create({ data: { id, name: `Loja QA A3 AR ${seq}` } });
  sessao.allowedStoreIds.push(id);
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
const eventos = (p: Payload, filtro: (e: Payload) => boolean) => (Array.isArray(p.timeline) ? (p.timeline as Payload[]) : []).filter(filtro);
const contexto = (storeId: string) => ({ storeId, principal: null });

const PEDIDO = (nome: string, telefone?: string) => ({
  cliente: { modo: "novo" as const, nome, ...(telefone ? { telefone } : {}) },
  servico: { nome: "Película QA A3", valor: 35 },
  formaPagamento: "pix" as const,
});

// ─── D-AR-CLIENTE ─────────────────────────────────────────────────────────────
describe("D-AR-CLIENTE · cliente novo idempotente por loja + operação", () => {
  it("falha ANTES do recebimento + reenvio da MESMA operação: um único cliente, reaproveitado pela OS nova", async () => {
    const sid = await novaLoja();
    await abrirCaixa(sid);
    const operacaoId = gerarOperacaoIdV3();
    injetar.falha = { modelo: "caixaOperacao", metodos: ["create"], quando: () => true, erro: "QA: falha injetada no caixa" };
    await expect(finalizarAtendimentoRapidoV3(sid, { ...PEDIDO("Maria Reenvio QA"), operacaoId })).rejects.toThrow(/falha injetada no caixa/);
    expect(await prisma.cliente.count({ where: { storeId: sid } })).toBe(1);

    const r = await finalizarAtendimentoRapidoV3(sid, { ...PEDIDO("Maria Reenvio QA"), operacaoId });
    const clientes = await prisma.cliente.findMany({ where: { storeId: sid }, select: { id: true, name: true } });
    expect(clientes).toHaveLength(1);
    expect(clientes[0]!.id).toBe(clientIdForIdempotencyKey(sid, `atendimento-rapido:${operacaoId}`));
    const { payload } = await lerOS(r.osId);
    expect(payload.cliente?.id).toBe(clientes[0]!.id);
    expect(await prisma.caixaOperacao.count({ where: { storeId: sid } })).toBe(1);
  });

  it("com telefone: o reenvio não esbarra no próprio cliente como 'duplicata' (antes exigia revisão)", async () => {
    const sid = await novaLoja();
    await abrirCaixa(sid);
    const operacaoId = gerarOperacaoIdV3();
    injetar.falha = { modelo: "caixaOperacao", metodos: ["create"], quando: () => true, erro: "QA: falha injetada no caixa" };
    await expect(finalizarAtendimentoRapidoV3(sid, { ...PEDIDO("João Telefone QA", "11987654321"), operacaoId })).rejects.toThrow(/falha injetada/);
    const r = await finalizarAtendimentoRapidoV3(sid, { ...PEDIDO("João Telefone QA", "11987654321"), operacaoId });
    expect(r.valorRecebido).toBe(35);
    expect(await prisma.cliente.count({ where: { storeId: sid } })).toBe(1);
  });

  it("concorrência: dois creates simultâneos da MESMA operação → um cliente, mesmo id para ambos", async () => {
    const sid = await novaLoja();
    const chave = `atendimento-rapido:${gerarOperacaoIdV3()}`;
    const [a, b] = await Promise.all([
      createClient(contexto(sid), { nome: "Ana Corrida QA", telefone: "11911112222" }, { idempotencyKey: chave }),
      createClient(contexto(sid), { nome: "Ana Corrida QA", telefone: "11911112222" }, { idempotencyKey: chave }),
    ]);
    expect(a).toMatchObject({ ok: true });
    expect(b).toMatchObject({ ok: true });
    expect(a.ok && b.ok && a.id === b.id).toBe(true);
    expect(await prisma.cliente.count({ where: { storeId: sid } })).toBe(1);
  });

  it("nunca funde clientes distintos: mesma operação com OUTRO nome/telefone é recusada, sem 2º cadastro nem alteração", async () => {
    const sid = await novaLoja();
    const chave = `atendimento-rapido:${gerarOperacaoIdV3()}`;
    const primeiro = await createClient(contexto(sid), { nome: "Carla Original QA" }, { idempotencyKey: chave });
    expect(primeiro.ok).toBe(true);
    const outroNome = await createClient(contexto(sid), { nome: "Carlos Diferente QA" }, { idempotencyKey: chave });
    expect(outroNome).toMatchObject({ ok: false, code: "IDENTITY_CONFLICT" });
    const outroTel = await createClient(contexto(sid), { nome: "Carla Original QA", telefone: "11900000000" }, { idempotencyKey: chave });
    expect(outroTel).toMatchObject({ ok: false, code: "IDENTITY_CONFLICT" });
    const clientes = await prisma.cliente.findMany({ where: { storeId: sid }, select: { name: true, phone: true } });
    expect(clientes).toEqual([{ name: "Carla Original QA", phone: null }]);
  });

  it("isolamento: a mesma operação em lojas diferentes gera clientes distintos, cada um na sua loja", async () => {
    const s1 = await novaLoja();
    const s2 = await novaLoja();
    const chave = `atendimento-rapido:${gerarOperacaoIdV3()}`;
    const a = await createClient(contexto(s1), { nome: "Bruno Loja QA" }, { idempotencyKey: chave });
    const b = await createClient(contexto(s2), { nome: "Bruno Loja QA" }, { idempotencyKey: chave });
    expect(a.ok && b.ok && a.id !== b.id).toBe(true);
    expect(await prisma.cliente.count({ where: { storeId: s1 } })).toBe(1);
    expect(await prisma.cliente.count({ where: { storeId: s2 } })).toBe(1);
  });

  it("chave inválida é recusada; sem chave o cadastro segue o fluxo de sempre (id gerado, nada muda)", async () => {
    const sid = await novaLoja();
    expect(await createClient(contexto(sid), { nome: "Chave Ruim QA" }, { idempotencyKey: "x" })).toMatchObject({ ok: false, code: "VALIDATION" });
    // Todo operacaoId aceito pela V3 (inclui ".") gera chave válida.
    expect(clientIdForIdempotencyKey(sid, "atendimento-rapido:op.qa.2026-12-07_x")).toMatch(/^cli_op_/);
    const sem = await createClient(contexto(sid), { nome: "Sem Chave QA" });
    expect(sem.ok && !sem.id.startsWith("cli_op_")).toBe(true);
    expect(await prisma.cliente.count({ where: { storeId: sid } })).toBe(1);
  });
});

// ─── Atendimento Rápido → entrega oficial + garantia ───────────────────────────
describe("Atendimento Rápido conclui pela entrega OFICIAL", () => {
  it("sucesso: liberação + entrega oficial (guarda financeira, termo de garantia v1, evento único), coluna entregue", async () => {
    const sid = await novaLoja();
    await abrirCaixa(sid);
    const operacaoId = gerarOperacaoIdV3();
    const r = await finalizarAtendimentoRapidoV3(sid, { ...PEDIDO("Entrega Oficial QA"), operacaoId });
    const { payload, coluna } = await lerOS(r.osId);
    expect(payload.operacaoStatusV3).toBe("entregue");
    expect(coluna).toBe(STATUS_COLUNA_ENTREGUE);
    expect(payload.entregaV3).toMatchObject({ entreguePor: sessao.name, recebidoPor: "Entrega Oficial QA" });
    expect(payload.retirada).toMatchObject({ confirmado: true });
    expect(payload.termosGarantiaV3).toHaveLength(1);
    expect(payload.termosGarantiaV3[0]).toMatchObject({ origem: "registrarEntregaV3" });
    const entregas = eventos(payload, (e) => e.tipo === "entrega_cliente");
    expect(entregas).toHaveLength(1);
    expect(entregas[0]!.metadata).toMatchObject({ para: "entregue", decisaoFinanceira: expect.stringMatching(/^ALLOW/) });
    const liberacao = eventos(payload, (e) => e.metadata?.atendimentoRapido === true);
    expect(liberacao).toHaveLength(1);
    expect(liberacao[0]!.metadata).toMatchObject({ para: "pronta" });
    expect(payload.atendimentoRapidoV3).toMatchObject({ operacaoId, servico: "Película QA A3", valor: 35 });
    expect(pagamentosDo(await titulo(sid, r.osId))).toEqual([35]);

    // Reenvio após o sucesso: mesma OS, nada de 2ª entrega, 2º termo ou 2ª cobrança.
    const again = await finalizarAtendimentoRapidoV3(sid, { ...PEDIDO("Entrega Oficial QA"), operacaoId });
    expect(again.osId).toBe(r.osId);
    const depois = (await lerOS(r.osId)).payload;
    expect(eventos(depois, (e) => e.tipo === "entrega_cliente")).toHaveLength(1);
    expect(depois.termosGarantiaV3).toHaveLength(1);
    expect(depois.entregaV3).toEqual(payload.entregaV3);
    expect(await prisma.caixaOperacao.count({ where: { storeId: sid } })).toBe(1);
  });

  it("falha NA entrega oficial: OS fica liberada com o dinheiro (nunca cancelada); reenvio entrega uma única vez", async () => {
    const sid = await novaLoja();
    await abrirCaixa(sid);
    const operacaoId = gerarOperacaoIdV3();
    injetar.falha = {
      modelo: "ordemServico",
      metodos: ["update"],
      quando: (a) => (a.data?.payload as Payload | undefined)?.operacaoStatusV3 === "entregue",
      erro: "QA: falha injetada na entrega oficial",
    };
    await expect(finalizarAtendimentoRapidoV3(sid, { ...PEDIDO("Retomada QA"), operacaoId })).rejects.toThrow(/O pagamento foi registrado na OS/);
    const [os] = await prisma.ordemServico.findMany({ where: { storeId: sid }, select: { id: true } });
    const meio = (await lerOS(os!.id)).payload;
    expect(meio.operacaoStatusV3).toBe("pronta");
    expect(meio.entregaV3).toBeUndefined();
    expect(meio.termosGarantiaV3 ?? []).toHaveLength(0);
    expect(meio.atendimentoRapidoV3).toMatchObject({ operacaoId, conclusaoPendente: true });

    const r = await finalizarAtendimentoRapidoV3(sid, { ...PEDIDO("Retomada QA"), operacaoId });
    expect(r.osId).toBe(os!.id);
    const fim = await lerOS(os!.id);
    expect(fim.payload.operacaoStatusV3).toBe("entregue");
    expect(fim.coluna).toBe(STATUS_COLUNA_ENTREGUE);
    expect(fim.payload.atendimentoRapidoV3).not.toHaveProperty("conclusaoPendente");
    expect(eventos(fim.payload, (e) => e.metadata?.atendimentoRapido === true)).toHaveLength(1);
    expect(eventos(fim.payload, (e) => e.tipo === "entrega_cliente")).toHaveLength(1);
    expect(fim.payload.termosGarantiaV3).toHaveLength(1);
    expect(await prisma.caixaOperacao.count({ where: { storeId: sid } })).toBe(1);
    expect(await prisma.cliente.count({ where: { storeId: sid } })).toBe(1);
  });
});

// Integração V3 Premium: a intermitência do teste de concorrência acima era uma corrida real —
// T2 checava o replay ANTES do commit de T1 e classificava DEPOIS, vendo o próprio cliente
// idempotente como duplicata (IDENTITY_REVIEW_REQUIRED). Reprodução determinística da janela.
describe("D-AR-CLIENTE · corrida determinística (replay antes, classificação depois)", () => {
  it("a 2ª transação pausada logo após o replay devolve o MESMO cliente, sem pedir revisão", async () => {
    const sid = await novaLoja();
    const chave = `atendimento-rapido:${gerarOperacaoIdV3()}`;
    let liberarT2!: () => void;
    const t1Commitou = new Promise<void>((r) => (liberarT2 = r));
    let pausou = false;
    const dbT2 = {
      $transaction: (fn: (tx: unknown) => Promise<unknown>) =>
        prisma.$transaction(async (tx) =>
          fn(
            new Proxy(tx, {
              get(alvo, prop) {
                const v = Reflect.get(alvo, prop);
                if (prop !== "cliente") return v;
                return new Proxy(v as object, {
                  get(c, p) {
                    const f = Reflect.get(c, p) as (...a: unknown[]) => Promise<unknown>;
                    if (p !== "findFirst" || pausou) return f.bind(c);
                    return async (...a: unknown[]) => {
                      const r = await f.apply(c, a);
                      pausou = true;
                      await t1Commitou;
                      return r;
                    };
                  },
                });
              },
            }),
          ),
        ),
    };
    const p2 = createClient(contexto(sid), { nome: "Ana Corrida QA", telefone: "11911112222" }, { idempotencyKey: chave }, { db: dbT2 } as never);
    while (!pausou) await new Promise((r) => setTimeout(r, 10));
    const r1 = await createClient(contexto(sid), { nome: "Ana Corrida QA", telefone: "11911112222" }, { idempotencyKey: chave });
    liberarT2();
    const r2 = await p2;
    expect(r1).toMatchObject({ ok: true });
    expect(r2).toMatchObject({ ok: true });
    expect(r1.ok && r2.ok && r1.id === r2.id).toBe(true);
    expect(await prisma.cliente.count({ where: { storeId: sid } })).toBe(1);
  });
});
