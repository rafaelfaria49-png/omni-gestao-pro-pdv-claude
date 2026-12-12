import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

// OPS-V3-PREMIUM-PRODUCTION-POLISH-001 — regra canônica da garantia NO SERVIDOR, contra o
// cadastro real (`servicos`) num PostgreSQL LOCAL DESCARTÁVEL. Massa sintética; o cadastro é só lido.
const guard = vi.hoisted(() => ({ ok: true as boolean, calls: 0 }));
vi.mock("@/lib/auth/guard-enterprise", () => ({
  requireEnterpriseWith: vi.fn(async () => {
    guard.calls += 1;
    return guard.ok ? { ok: true } : { ok: false, error: "Sem permissão para alterar o padrão da garantia na abertura." };
  }),
}));

import { PrismaClient } from "@/generated/prisma";
import { prepararGarantiasAberturaV3 } from "@/lib/operacoes-v3/garantia-abertura-server";
import { novaOSDraftVazioV3, type NovaOSItemV3 } from "@/lib/operacoes-v3/nova-os-model";

function bancoDescartavel(): string {
  const urls = [process.env.OPS_V3_POLISH_TEST_DATABASE_URL, process.env.DATABASE_URL, process.env.DIRECT_URL].map((v) => (v ?? "").trim());
  if (urls.some((v) => !v)) throw new Error("BLOQUEIO_EXPLICITO_PG: configure OPS_V3_POLISH_TEST_DATABASE_URL + DATABASE_URL + DIRECT_URL (PostgreSQL local descartável).");
  const alvos = urls.map((v) => new URL(v));
  if (alvos.some((u) => !["127.0.0.1", "localhost", "::1", "[::1]"].includes(u.hostname))) throw new Error("BLOQUEIO_EXPLICITO_PG: só loopback.");
  const chave = (u: URL) => `${u.hostname}:${u.port}${u.pathname}`;
  if (alvos.some((u) => chave(u) !== chave(alvos[0]!)) || !alvos[0]!.pathname.slice(1).startsWith("ops_v3_polish_qa")) {
    throw new Error("BLOQUEIO_EXPLICITO_PG: as três URLs devem apontar ao MESMO banco descartável ops_v3_polish_qa*.");
  }
  return urls[0]!;
}

const SUFIXO = Date.now().toString(36);
const LOJA = `pol-gar-${SUFIXO}`;
const ATOR = { id: "qa-polish", nome: "Operador QA" };
let prisma: PrismaClient;
const ids: Record<string, string> = {};

function servico(id: string, extra: Partial<NovaOSItemV3> = {}): NovaOSItemV3 {
  return { id, categoria: "servico", descricao: id, quantidade: 1, custoUnitario: 0, valorUnitario: 100, kind: "cobrado", baixaEstoque: false, ...extra };
}
function draft(itens: NovaOSItemV3[]) {
  return { ...novaOSDraftVazioV3(), itens };
}

describe("POLISH-001 — garantia na abertura (servidor × cadastro real)", () => {
  beforeAll(async () => {
    prisma = new PrismaClient({ datasourceUrl: bancoDescartavel() });
    await prisma.store.create({ data: { id: LOJA, name: `Loja QA ${SUFIXO}` } });
    const cad = async (nome: string, warrantyDays: number) => (await prisma.servico.create({ data: { storeId: LOJA, name: nome, warrantyDays } })).id;
    ids.tela0 = await cad("Troca de tela", 0);
    ids.soft0 = await cad("Formatação de software", 0);
    ids.bat180 = await cad("Troca de bateria", 180);
    ids.con30 = await cad("Conector de carga", 30);
    ids.avulso0 = await cad("Serviço especial", 0);
  });
  afterAll(async () => {
    await prisma.servico.deleteMany({ where: { storeId: LOJA } });
    await prisma.store.delete({ where: { id: LOJA } });
    await prisma.$disconnect();
  });
  beforeEach(() => {
    guard.ok = true;
    guard.calls = 0;
  });

  it("0 dias no cadastro NÃO é renúncia: durável 90 legal, não durável 30 legal, sem exigir permissão", async () => {
    const r = await prepararGarantiasAberturaV3(LOJA, draft([
      servico("a", { catalogoServicoId: ids.tela0 }),
      servico("b", { catalogoServicoId: ids.soft0 }),
    ]), ATOR);
    expect(r.draft.itens.map((i) => [i.garantiaModeloId, i.garantiaDias])).toEqual([["tela", 90], ["software", 30]]);
    expect(r.auditoria).toHaveLength(0);
    expect(guard.calls).toBe(0);
  });

  it("contratual superior preservado; prazo cadastrado abaixo do legal sobe ao piso", async () => {
    const r = await prepararGarantiasAberturaV3(LOJA, draft([
      servico("a", { catalogoServicoId: ids.bat180 }),
      servico("b", { catalogoServicoId: ids.con30 }),
    ]), ATOR);
    expect(r.draft.itens.map((i) => [i.garantiaModeloId, i.garantiaDias])).toEqual([["bateria", 180], ["conector", 90]]);
    expect(guard.calls).toBe(0);
  });

  it("sem classificação ⇒ a definir (0, nada presumido) e a abertura NÃO é bloqueada", async () => {
    const r = await prepararGarantiasAberturaV3(LOJA, draft([
      servico("a", { catalogoServicoId: ids.avulso0 }),
      servico("Serviço avulso"),
    ]), ATOR);
    expect(r.draft.itens.map((i) => [i.garantiaModeloId, i.garantiaDias])).toEqual([["nao_definida", 0], ["nao_definida", 0]]);
    expect(guard.calls).toBe(0);
  });

  it("resolver 'a definir' com modelo publicado no prazo legal não exige permissão", async () => {
    const r = await prepararGarantiasAberturaV3(LOJA, draft([servico("a", { catalogoServicoId: ids.avulso0, garantiaModeloId: "software", garantiaDias: 30 })]), ATOR);
    expect(r.draft.itens[0]).toMatchObject({ garantiaModeloId: "software", garantiaDias: 30 });
    expect(guard.calls).toBe(0);
  });

  it("reduzir abaixo do legal exige motivo; com motivo exige permissão e é auditado", async () => {
    const reduzida = servico("a", { catalogoServicoId: ids.tela0, garantiaModeloId: "sem_garantia", garantiaDias: 0 });
    await expect(prepararGarantiasAberturaV3(LOJA, draft([reduzida]), ATOR)).rejects.toThrow(/Informe o motivo/);
    guard.ok = false;
    await expect(prepararGarantiasAberturaV3(LOJA, draft([{ ...reduzida, garantiaMotivo: "Tentativa de reparo" }]), ATOR)).rejects.toThrow(/Sem permissão/);
    guard.ok = true;
    const r = await prepararGarantiasAberturaV3(LOJA, draft([{ ...reduzida, garantiaMotivo: "Tentativa de reparo" }]), ATOR);
    expect(r.draft.itens[0]).toMatchObject({ garantiaModeloId: "sem_garantia", garantiaDias: 0 });
    expect(r.auditoria[0]).toMatchObject({ antes: { modeloId: "tela", prazoDias: 90 }, depois: { modeloId: "sem_garantia", prazoDias: 0 }, motivo: "Tentativa de reparo" });
  });

  it("item manual com contratual maior não exige permissão; caller legado com prazo explícito é preservado", async () => {
    const r = await prepararGarantiasAberturaV3(LOJA, draft([
      servico("Troca de tela", { garantiaModeloId: "tela", garantiaDias: 180 }),
      servico("Serviço legado", { garantiaDias: 45 }),
      servico("Troca de tela rápida", { garantiaDias: 0 }),
    ]), ATOR);
    expect(r.draft.itens.map((i) => [i.garantiaModeloId, i.garantiaDias])).toEqual([["tela", 180], [undefined, 45], ["tela", 90]]);
    expect(guard.calls).toBe(0);
  });

  it("serviço de outra loja é recusado (isolamento) e o cadastro nunca é alterado", async () => {
    await expect(prepararGarantiasAberturaV3("outra-loja", draft([servico("a", { catalogoServicoId: ids.tela0 })]), ATOR)).rejects.toThrow(/não encontrado nesta loja/);
    const cad = await prisma.servico.findMany({ where: { storeId: LOJA }, orderBy: { name: "asc" }, select: { name: true, warrantyDays: true } });
    expect(cad).toEqual([
      { name: "Conector de carga", warrantyDays: 30 },
      { name: "Formatação de software", warrantyDays: 0 },
      { name: "Serviço especial", warrantyDays: 0 },
      { name: "Troca de bateria", warrantyDays: 180 },
      { name: "Troca de tela", warrantyDays: 0 },
    ]);
  });
});
