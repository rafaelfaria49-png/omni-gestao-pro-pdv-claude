// @vitest-environment node
//
// OPS-V3-PRODUCT-CLOSURE-A3-001 · P-4 — leitura da OS sem escrita de garantia.
// PostgreSQL REAL, local e descartável (massa `qa-a3gar-*`). Só a SESSÃO (`@/auth`) e
// `next/cache` são simulados. Ausência de banco = BLOQUEIO_EXPLICITO_PG (nunca skip).
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

const sessao = vi.hoisted(() => ({
  id: "qa-a3gar-admin",
  name: "Admin QA A3 Garantia",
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

import type { Prisma } from "@/generated/prisma";
import { prisma } from "@/lib/prisma";
import { getOrdem } from "@/app/actions/ordens";
import { reemitirTermoGarantiaLegadoV3 } from "@/lib/operacoes-v3/garantia-actions";
import { assinaturaGarantiasServicosV3 } from "@/lib/operacoes-v3/garantia-servicos-model";
import { lerVersoesTermoGarantiaV3 } from "@/lib/operacoes-v3/garantia-termos-model";

function exigirBancoLocal(): void {
  const urls = [process.env.OPS_V3_A3_GARANTIA_TEST_DATABASE_URL, process.env.DATABASE_URL, process.env.DIRECT_URL].map((v) => (v ?? "").trim());
  if (urls.some((v) => !v)) {
    throw new Error("BLOQUEIO_EXPLICITO_PG: configure OPS_V3_A3_GARANTIA_TEST_DATABASE_URL + DATABASE_URL + DIRECT_URL para o PostgreSQL local descartável.");
  }
  const alvos = urls.map((v) => new URL(v));
  if (alvos.some((u) => !["127.0.0.1", "localhost", "::1", "[::1]"].includes(u.hostname.toLowerCase()))) {
    throw new Error("BLOQUEIO_EXPLICITO_PG: integração só pode usar loopback.");
  }
  const chave = (u: URL) => `${u.hostname}:${u.port}${u.pathname}`;
  if (alvos.some((u) => chave(u) !== chave(alvos[0]!)) || !alvos[0]!.pathname.slice(1).startsWith("ops_v3_a3_garantia_qa")) {
    throw new Error("BLOQUEIO_EXPLICITO_PG: as três URLs devem apontar ao MESMO banco descartável ops_v3_a3_garantia_qa*.");
  }
}
exigirBancoLocal();

const SUFIXO = Date.now().toString(36);
let seq = 0;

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

describe("P-4 · getOrdem é leitura pura", () => {
  it("garantia `ativa` vencida é LIDA como expirada, mas nada é gravado; a vigente segue ativa", async () => {
    const sid = `qa-a3gar-${SUFIXO}-${++seq}`;
    await prisma.store.create({ data: { id: sid, name: `Loja QA A3 Garantia ${seq}` } });
    sessao.allowedStoreIds.push(sid);
    const osId = `os-qa-a3gar-${SUFIXO}-${seq}`;
    await prisma.ordemServico.create({
      data: {
        id: osId, storeId: sid, numero: `OS-QA-GAR-${seq}`, equipamento: "Moto G", defeito: "Bateria", status: "Entregue", valorTotal: 100,
        payload: { id: osId, codigo: `OS-QA-GAR-${seq}`, storeId: sid, status: "entregue", operacaoStatusV3: "entregue", cliente: { nome: "Cliente Garantia" }, timeline: [] } as unknown as Prisma.InputJsonValue,
      },
    });
    const vencida = await prisma.garantiaOrdemServico.create({
      data: { storeId: sid, ordemServicoId: osId, prazoDias: 90, dataInicio: new Date("2026-01-01T12:00:00.000Z"), dataFim: new Date("2026-04-01T12:00:00.000Z"), status: "ativa" },
    });
    const vigente = await prisma.garantiaOrdemServico.create({
      data: { storeId: sid, ordemServicoId: osId, prazoDias: 90, dataInicio: new Date(), dataFim: new Date(Date.now() + 90 * 86_400_000), status: "ativa" },
    });
    const antes = await prisma.garantiaOrdemServico.findMany({ where: { storeId: sid }, orderBy: { id: "asc" } });

    const os = (await getOrdem(sid, osId)) as unknown as { garantiasOperacionais?: Array<{ id: string; status: string }> } | null;
    expect(os).not.toBeNull();
    const porId = Object.fromEntries((os!.garantiasOperacionais ?? []).map((g) => [g.id, g.status]));
    expect(porId[vencida.id]).toBe("expirada");
    expect(porId[vigente.id]).toBe("ativa");

    const depois = await prisma.garantiaOrdemServico.findMany({ where: { storeId: sid }, orderBy: { id: "asc" } });
    expect(depois).toEqual(antes);
  });
});

describe("P-4 · writers persistem a expiração (a leitura não grava mais)", () => {
  it("reemissão do termo legado: garantia `ativa` já vencida vira `expirada` e não entra no termo", async () => {
    const sid = `qa-a3gar-${SUFIXO}-${++seq}`;
    await prisma.store.create({ data: { id: sid, name: `Loja QA A3 Garantia ${seq}` } });
    sessao.allowedStoreIds.push(sid);
    const osId = `os-qa-a3gar-${SUFIXO}-${seq}`;
    const payload = {
      id: osId, codigo: `OS-QA-GAR-${seq}`, storeId: sid, status: "entregue", operacaoStatusV3: "entregue",
      cliente: { nome: "Cliente Termo" }, timeline: [], entregaV3: { entregueEm: "2026-01-01T12:00:00.000Z" },
    };
    await prisma.ordemServico.create({
      data: { id: osId, storeId: sid, numero: `OS-QA-GAR-${seq}`, equipamento: "Moto G", defeito: "Bateria", status: "Entregue", valorTotal: 100, payload: payload as unknown as Prisma.InputJsonValue },
    });
    const vencida = await prisma.garantiaOrdemServico.create({
      data: { storeId: sid, ordemServicoId: osId, prazoDias: 90, dataInicio: new Date("2026-01-01T12:00:00.000Z"), dataFim: new Date("2026-04-01T12:00:00.000Z"), status: "ativa" },
    });

    await reemitirTermoGarantiaLegadoV3(sid, osId, { motivo: "QA A3 P-4", esperado: assinaturaGarantiasServicosV3(payload) });

    expect((await prisma.garantiaOrdemServico.findUniqueOrThrow({ where: { id: vencida.id } })).status).toBe("expirada");
    const salvo = (await prisma.ordemServico.findUniqueOrThrow({ where: { id: osId }, select: { payload: true } })).payload;
    const versoes = lerVersoesTermoGarantiaV3(salvo as object);
    expect(versoes).toHaveLength(1);
    expect((versoes[0]!.documento.coberturas ?? []).map((c) => c.linhaId)).not.toContain(vencida.id);
  });
});
