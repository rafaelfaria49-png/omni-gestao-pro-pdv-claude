// @vitest-environment node
//
// OPS-V3-PREMIUM-PRODUCTION-INTEGRATION-C1-C5-001 · C5 — travas das correções da revisão independente.
import { beforeEach, describe, expect, it, vi } from "vitest";

const guard = vi.hoisted(() => ({ calls: 0 }));
vi.mock("next/headers", () => ({ cookies: vi.fn(async () => ({ get: () => undefined })) }));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("@/auth", () => ({ auth: vi.fn(async () => null) }));
vi.mock("@/lib/auth/session-entitlement", () => ({ getSessionEntitlement: vi.fn(async () => ({ ok: false })) }));
vi.mock("@/lib/auth/guard-enterprise", () => ({
  requireEnterpriseWith: vi.fn(async () => {
    guard.calls += 1;
    return { ok: false, error: "nao deveria chegar aqui" };
  }),
}));

import {
  corrigirFormaRecebimentoOSV3,
  lancarAjusteCompensatorioCaixaFechadoOSV3,
  registrarDeltaEstoquePosEntregaOSV3,
  regularizarDiferencaPosPagamentoOSV3,
} from "./correcao-pos-finalizacao-actions";
import { CORRECAO_POS_FINALIZACAO_ESCRITA_V3 } from "./correcao-pos-finalizacao-model";
import { redigirCustosOSV3 } from "./cost-privacy";

const base = { storeId: "loja-qa", osId: "os-qa", motivo: "Motivo suficientemente longo", operacaoId: "op-qa-12345678" };

describe("C5 · Central de Correção pós-finalização é fail-closed no servidor", () => {
  beforeEach(() => {
    guard.calls = 0;
  });

  it("a flag de escrita está desligada por padrão (só liga com OPS_V3_CENTRAL_CORRECAO_ESCRITA=1)", () => {
    const antes = process.env.OPS_V3_CENTRAL_CORRECAO_ESCRITA;
    delete process.env.OPS_V3_CENTRAL_CORRECAO_ESCRITA;
    expect(CORRECAO_POS_FINALIZACAO_ESCRITA_V3.habilitada).toBe(false);
    process.env.OPS_V3_CENTRAL_CORRECAO_ESCRITA = "true";
    expect(CORRECAO_POS_FINALIZACAO_ESCRITA_V3.habilitada).toBe(false);
    process.env.OPS_V3_CENTRAL_CORRECAO_ESCRITA = "1";
    expect(CORRECAO_POS_FINALIZACAO_ESCRITA_V3.habilitada).toBe(true);
    if (antes === undefined) delete process.env.OPS_V3_CENTRAL_CORRECAO_ESCRITA;
    else process.env.OPS_V3_CENTRAL_CORRECAO_ESCRITA = antes;
  });

  it("os quatro writers recusam antes de qualquer guarda, PIN ou acesso ao banco", async () => {
    const msg = CORRECAO_POS_FINALIZACAO_ESCRITA_V3.motivo;
    const pag = { ...base, pagamentoId: "idx:0", formaNova: "pix" as const, sessaoId: "sessao-qa", recebidoEsperado: 300 };
    await expect(corrigirFormaRecebimentoOSV3(pag)).rejects.toThrow(msg);
    await expect(
      regularizarDiferencaPosPagamentoOSV3({ ...base, descontoAdicional: 10, destino: "estorno_caixa", sessaoId: "sessao-qa", recebidoEsperado: 300, totalEsperado: 300 }),
    ).rejects.toThrow(msg);
    await expect(
      registrarDeltaEstoquePosEntregaOSV3({
        ...base,
        produtoId: "prod-1",
        nome: "Capinha",
        quantidade: 1,
        custoUnitario: 5,
        kind: "brinde",
        movimentaEstoque: "sim",
      }),
    ).rejects.toThrow(msg);
    await expect(
      lancarAjusteCompensatorioCaixaFechadoOSV3(pag),
    ).rejects.toThrow(msg);
    expect(guard.calls).toBe(0);
  });
});

describe("C5 · SEC-02 — snapshots de política de orçamento também são redigidos", () => {
  it("remove custo de orcamentoHistorico[].orcamento e mantém valores comerciais", () => {
    const os = {
      id: "os-1",
      orcamentoHistorico: [
        {
          revisadoEm: "2026-12-01T10:00:00.000Z",
          totalAnterior: 300,
          totalNovo: 290,
          orcamento: {
            total: 300,
            custoTotal: 120,
            servicos: [{ id: "s1", valor: 200, custoV3: 80 }],
            pecas: [{ id: "p1", valorUnitario: 100, custoUnitario: 40 }],
          },
        },
      ],
      orcamentoRevisaoAtual: { totalAnterior: 300, totalNovo: 290, custoTotal: 120 },
    };
    const r = redigirCustosOSV3(os, false) as typeof os;
    const snap = r.orcamentoHistorico[0]!.orcamento as Record<string, any>;
    expect(snap.custoTotal).toBeUndefined();
    expect(snap.servicos[0].custoV3).toBeUndefined();
    expect(snap.pecas[0].custoUnitario).toBeUndefined();
    expect(snap.servicos[0].valor).toBe(200);
    expect((r.orcamentoRevisaoAtual as Record<string, unknown>).custoTotal).toBeUndefined();
    expect(JSON.stringify(r)).not.toMatch(/custo/i);
    // Quem pode ver custos recebe o objeto intacto.
    expect(redigirCustosOSV3(os, true)).toBe(os);
  });
});

describe("C5 · contrato real de /api/catalogo/aparelhos/search no autocomplete da Nova OS", () => {
  it("aceita o formato PLANO devolvido pela API (antes derrubava o HUB lendo `model.canonicalName`)", async () => {
    const { normalizarResultadosModeloV3 } = await import("@/components/operacoes-v3/components/DeviceCatalogAutocompleteV3");
    const r = normalizarResultadosModeloV3([
      { modelKey: "samsung_galaxy_a54", brand: "Samsung", canonicalName: "Samsung Galaxy A54", aliases: ["A54"], source: "global" },
      { model: { modelKey: "loja_x", brand: "Moto", canonicalName: "Moto X Loja", source: "loja" } },
      { brand: "sem chave" },
      null,
    ]);
    expect(r).toEqual([
      { model: { modelKey: "samsung_galaxy_a54", canonicalName: "Samsung Galaxy A54", brand: "Samsung", commercialLine: undefined, source: "global" }, aliases: ["A54"] },
      { model: { modelKey: "loja_x", canonicalName: "Moto X Loja", brand: "Moto", commercialLine: undefined, source: "loja" }, aliases: undefined },
    ]);
    expect(normalizarResultadosModeloV3(undefined)).toEqual([]);
  });
});

describe("C5 · modelo escolhido no catálogo não repete a marca", () => {
  it("remove o prefixo da marca do nome canônico, preservando os demais casos", async () => {
    const { modeloSemPrefixoMarcaV3 } = await import("@/components/operacoes-v3/components/DeviceCatalogAutocompleteV3");
    expect(modeloSemPrefixoMarcaV3("Samsung Galaxy A54", "Samsung")).toBe("Galaxy A54");
    expect(modeloSemPrefixoMarcaV3("Apple iPhone 13", "apple")).toBe("iPhone 13");
    expect(modeloSemPrefixoMarcaV3("Redmi Note 12", "Xiaomi")).toBe("Redmi Note 12");
    expect(modeloSemPrefixoMarcaV3("Samsung", "Samsung")).toBe("Samsung");
    expect(modeloSemPrefixoMarcaV3("Moto G84", "")).toBe("Moto G84");
  });
});
