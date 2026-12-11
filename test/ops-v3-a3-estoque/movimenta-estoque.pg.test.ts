// @vitest-environment node
//
// OPS-V3-PRODUCT-CLOSURE-A3-001 · D-ESTOQUE — PostgreSQL REAL, local e descartável.
// `movimentaEstoqueV3` explícito ("sim" / "nao" / ausente) pelos caminhos OFICIAIS da V3:
// baixa (`consumirEstoqueOSV3ComResultado`), replay idempotente, cancelamento
// (`aplicarTransicaoStatusV3 → cancelada`, que restaura pelo ledger) e o legado
// `baixaEstoqueV3: false` (NÃO é escolha explícita → baixa como sempre). Só a SESSÃO (`@/auth`)
// e `next/cache` são simulados. Ausência de banco = BLOQUEIO_EXPLICITO_PG (nunca skip).
// Massa sintética (`qa-a3e-*`), sem dado produtivo.
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

const sessao = vi.hoisted(() => ({ id: "qa-a3e-admin", name: "Admin QA A3E", role: "ADMIN", allowedStoreIds: [] as string[] }));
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

import type { Prisma } from "@/generated/prisma";
import { prisma } from "@/lib/prisma";
import { consumirEstoqueOSV3ComResultado } from "@/lib/operacoes-v3/acoes-resultado-actions";
import { aplicarTransicaoStatusV3 } from "@/lib/operacoes-v3/status-actions";
import { materiaisDaOS } from "@/lib/comercial/os-custos-estoque";

function exigirBancoLocal(): void {
  const urls = [process.env.OPS_V3_A3_ESTOQUE_TEST_DATABASE_URL, process.env.DATABASE_URL, process.env.DIRECT_URL].map((v) => (v ?? "").trim());
  if (urls.some((v) => !v)) {
    throw new Error("BLOQUEIO_EXPLICITO_PG: configure OPS_V3_A3_ESTOQUE_TEST_DATABASE_URL + DATABASE_URL + DIRECT_URL para o PostgreSQL local descartável.");
  }
  const alvos = urls.map((v) => new URL(v));
  if (alvos.some((u) => !["127.0.0.1", "localhost", "::1", "[::1]"].includes(u.hostname.toLowerCase()))) {
    throw new Error("BLOQUEIO_EXPLICITO_PG: integração só pode usar loopback.");
  }
  const chave = (u: URL) => `${u.hostname}:${u.port}${u.pathname}`;
  if (alvos.some((u) => chave(u) !== chave(alvos[0]!)) || !alvos[0]!.pathname.slice(1).startsWith("ops_v3_a3_estoque_qa")) {
    throw new Error("BLOQUEIO_EXPLICITO_PG: as três URLs devem apontar ao MESMO banco descartável ops_v3_a3_estoque_qa*.");
  }
}
exigirBancoLocal();

const SUFIXO = Date.now().toString(36);
const ENTRADA = "2026-09-18T12:00:00.000Z";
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

async function novaLoja(): Promise<string> {
  const id = `qa-a3e-${SUFIXO}-${++seq}`;
  await prisma.store.create({ data: { id, name: `Loja QA A3E ${seq}` } });
  sessao.allowedStoreIds.push(id);
  return id;
}
async function produto(storeId: string, nome: string, stock: number): Promise<string> {
  return (await prisma.produto.create({ data: { storeId, name: nome, price: 100, stock } })).id;
}
const saldo = async (id: string) => (await prisma.produto.findUniqueOrThrow({ where: { id }, select: { stock: true } })).stock;
const movimentos = (storeId: string) => prisma.movimentacaoEstoque.count({ where: { storeId } });

/** OS em execução, orçamento aprovado com as peças dadas (fonte única do adapter). */
async function novaOS(storeId: string, pecas: Payload[]): Promise<string> {
  const n = ++seq;
  const id = `os-qa-a3e-${SUFIXO}-${n}`;
  const total = pecas.reduce((s, p) => s + p.quantidade * p.valorUnitario, 0);
  await prisma.ordemServico.create({
    data: {
      id, storeId, numero: `OS-QA-A3E-${n}`, equipamento: "Motorola G84", defeito: "Tela", status: "EmAnalise", valorTotal: total,
      payload: {
        id, codigo: `OS-QA-A3E-${n}`, storeId, criadoEm: ENTRADA,
        cliente: { nome: `Cliente QA A3E ${n}`, telefone: "11999990000" },
        equipamento: { tipo: "Smartphone", marca: "Motorola", modelo: "G84" },
        status: "em_execucao", operacaoStatus: "em_execucao", operacaoStatusV3: "em_execucao", valorTotal: total,
        orcamento: { id: `orc-${n}`, status: "aprovado", sintetizado: false, criadoEm: ENTRADA, respondidoEm: ENTRADA, servicos: [], pecas, desconto: 0, total },
        aberturaV3: { versao: 1, recepcao: { recebidoPor: "Balcão QA", dataEntrada: ENTRADA } },
        timeline: [],
      } as unknown as Prisma.InputJsonValue,
    },
  });
  return id;
}
const peca = (produtoId: string, extra: Payload = {}) => ({ id: `pc-${produtoId}`, produtoId, nome: "Peça QA", quantidade: 1, valorUnitario: 100, custoUnitario: 40, ...extra });

describe("D-ESTOQUE · movimentaEstoqueV3 pelos caminhos oficiais da V3", () => {
  it("\"sim\" baixa, \"nao\" não toca saldo nem ledger, ausente e o antigo baixaEstoqueV3:false seguem o legado; replay não baixa de novo", async () => {
    const sid = await novaLoja();
    const [pSim, pNao, pAusente, pLegadoFalse] = await Promise.all([
      produto(sid, "Tela (sim)", 10),
      produto(sid, "Bateria (nao)", 10),
      produto(sid, "Conector (ausente)", 10),
      produto(sid, "Alto-falante (legado false)", 10),
    ]);
    const osId = await novaOS(sid, [
      peca(pSim, { movimentaEstoqueV3: "sim" }),
      peca(pNao, { movimentaEstoqueV3: "nao" }),
      peca(pAusente),
      peca(pLegadoFalse, { baixaEstoqueV3: false }),
    ]);

    const r = await consumirEstoqueOSV3ComResultado(sid, osId);
    expect(r).toMatchObject({ ok: true });
    expect(await Promise.all([pSim, pNao, pAusente, pLegadoFalse].map(saldo))).toEqual([9, 10, 9, 9]);
    expect(await movimentos(sid)).toBe(3);

    // Custo comercial da peça "nao" continua na linha (separado da movimentação física).
    const p = (await prisma.ordemServico.findUniqueOrThrow({ where: { id: osId }, select: { payload: true } })).payload as Payload;
    expect(p.orcamento.pecas.find((x: Payload) => x.produtoId === pNao)).toMatchObject({ custoUnitario: 40, movimentaEstoqueV3: "nao" });
    expect(p.estoqueConsumido).toBe(true);

    // Replay: idempotente pelo ledger oficial.
    expect(await consumirEstoqueOSV3ComResultado(sid, osId)).toMatchObject({ ok: true, valor: { status: "already_consumed" } });
    expect(await Promise.all([pSim, pNao, pAusente, pLegadoFalse].map(saldo))).toEqual([9, 10, 9, 9]);
    expect(await movimentos(sid)).toBe(3);
  });

  it("cancelamento restaura SÓ o que foi baixado: a peça \"nao\" nunca entra no estoque", async () => {
    const sid = await novaLoja();
    const pSim = await produto(sid, "Tela (sim)", 5);
    const pNao = await produto(sid, "Bateria (nao)", 5);
    const osId = await novaOS(sid, [peca(pSim, { movimentaEstoqueV3: "sim", quantidade: 2 }), peca(pNao, { movimentaEstoqueV3: "nao", quantidade: 3 })]);

    expect(await consumirEstoqueOSV3ComResultado(sid, osId)).toMatchObject({ ok: true });
    expect([await saldo(pSim), await saldo(pNao)]).toEqual([3, 5]);

    await aplicarTransicaoStatusV3(sid, osId, "cancelada", { motivo: "Cliente desistiu (QA A3)" } as never);
    expect([await saldo(pSim), await saldo(pNao)]).toEqual([5, 5]);
    const movs = await prisma.movimentacaoEstoque.findMany({ where: { storeId: sid }, select: { produtoId: true } });
    expect(movs.every((m) => m.produtoId === pSim)).toBe(true);
  });

  it("OS só com peças \"nao\": baixa manual explica o motivo; estoque intacto e nenhum movimento", async () => {
    const sid = await novaLoja();
    const pNao = await produto(sid, "Bateria (nao)", 4);
    const osId = await novaOS(sid, [peca(pNao, { movimentaEstoqueV3: "nao" })]);
    expect(await consumirEstoqueOSV3ComResultado(sid, osId)).toEqual({
      ok: false,
      mensagem: "As peças desta OS estão marcadas para não movimentar o estoque. Nada a baixar.",
    });
    expect(await saldo(pNao)).toBe(4);
    expect(await movimentos(sid)).toBe(0);
  });

  it("custo comercial separado da movimentação: peça \"nao\" custa pela linha, sem ledger; cancelada não custa", async () => {
    const sid = await novaLoja();
    const pSim = await produto(sid, "Tela (sim)", 5);
    const pNao = await produto(sid, "Bateria (nao)", 5);
    const osId = await novaOS(sid, [peca(pSim, { movimentaEstoqueV3: "sim" }), peca(pNao, { movimentaEstoqueV3: "nao", quantidade: 2 })]);
    const ler = async () => (await prisma.ordemServico.findUniqueOrThrow({ where: { id: osId }, select: { payload: true } })).payload;

    const antes = await materiaisDaOS(prisma, sid, osId, await ler());
    expect(antes.materiais.find((m) => m.fonte === "sem_movimento_os")).toMatchObject({ produtoId: pNao, quantidade: 2, valorCentavos: 8000, custoStatus: "estimado" });
    expect(antes.materiais.filter((m) => m.fonte === "previsto_os").map((m) => m.produtoId)).toEqual([pSim]);

    await consumirEstoqueOSV3ComResultado(sid, osId);
    const depois = await materiaisDaOS(prisma, sid, osId, await ler());
    expect(depois.materiais.map((m) => [m.fonte, m.produtoId]).sort()).toEqual([["consumo_os", pSim], ["sem_movimento_os", pNao]].sort());

    await aplicarTransicaoStatusV3(sid, osId, "cancelada", { motivo: "Cliente desistiu (QA A3)" } as never);
    expect((await materiaisDaOS(prisma, sid, osId, await ler())).materiais).toEqual([]);
  });
});
