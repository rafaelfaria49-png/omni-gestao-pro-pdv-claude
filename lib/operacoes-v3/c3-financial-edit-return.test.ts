import { describe, expect, it } from "vitest";
import {
  calcularResumoComercialCorrigidoV3,
  planejarCorrecaoFormaV3,
  planejarDeltaEstoquePosEntregaV3,
  planejarRegularizacaoDiferencaV3,
} from "./correcao-pos-finalizacao-model";
import { computeTotaisNovaOSV3 } from "./nova-os-model";
import {
  isRetornoClassificacaoV3,
  lerRetornosV3,
  RETORNO_CLASSIFICACAO_META_V3,
} from "./pos-venda-model";
import type { OrdemServico } from "@/types/os";

describe("C3 · Composição comercial de brindes (GOAL 004/005 §7)", () => {
  it("calcula exatamente serviço R$ 550 (custo R$ 270) + capinha R$ 8 + película R$ 4", () => {
    const t = computeTotaisNovaOSV3(
      [
        {
          id: "s1",
          categoria: "servico",
          descricao: "Troca de tela",
          quantidade: 1,
          valorUnitario: 550,
          custoUnitario: 270,
          kind: "cobrado",
          baixaEstoque: false,
        },
        {
          id: "g1",
          categoria: "peca",
          descricao: "Capinha Silicone Preta",
          quantidade: 1,
          valorUnitario: 0,
          custoUnitario: 8,
          kind: "brinde",
          baixaEstoque: true,
          movimentaEstoque: "sim",
        },
        {
          id: "g2",
          categoria: "peca",
          descricao: "Película 3D Vidro",
          quantidade: 1,
          valorUnitario: 0,
          custoUnitario: 4,
          kind: "brinde",
          baixaEstoque: true,
          movimentaEstoque: "sim",
        },
      ],
      0,
    );
    expect(t.total).toBe(550);
    expect(t.custo).toBe(282);
    expect(t.lucro).toBe(268);
    expect(Number(((t.lucro / t.total) * 100).toFixed(2))).toBe(48.73);
  });
});

describe("C3 · BE-02 Reclassificação de forma de recebimento", () => {
  it("preserva R$ 300 ao reclassificar Dinheiro → PIX em caixa e período abertos", () => {
    const p = planejarCorrecaoFormaV3({
      valor: 300,
      formaAnterior: "dinheiro",
      formaNova: "pix",
      motivo: "Cliente pagou no PIX comprovante #9920",
      sessaoOriginalAberta: true,
      periodoOriginalFechado: false,
    });
    expect(p.ok).toBe(true);
    if (p.ok) {
      expect(p.valorPreservado).toBe(300);
      expect(p.impactoTotalCaixa).toBe(0);
      expect(p.formaAnterior).toBe("dinheiro");
      expect(p.formaNova).toBe("pix");
    }
  });

  it("bloqueia reclassificação direta quando o caixa original já fechou (exige BE-05)", () => {
    const p = planejarCorrecaoFormaV3({
      valor: 300,
      formaAnterior: "dinheiro",
      formaNova: "pix",
      motivo: "Cliente pagou no PIX ontem",
      sessaoOriginalAberta: false,
      periodoOriginalFechado: false,
    });
    expect(p.ok).toBe(false);
    if (!p.ok) expect(p.codigo).toBe("CAIXA_FECHADO");
  });

  it("bloqueia reclassificação direta quando o período financeiro já está fechado", () => {
    const p = planejarCorrecaoFormaV3({
      valor: 300,
      formaAnterior: "pix",
      formaNova: "credito",
      motivo: "Competência fechada mês passado",
      sessaoOriginalAberta: true,
      periodoOriginalFechado: true,
    });
    expect(p.ok).toBe(false);
    if (!p.ok) expect(p.codigo).toBe("PERIODO_FECHADO");
  });
});

describe("C3 · BE-03 Cenário comercial pós-pagamento (GOAL 005 §10)", () => {
  it("OS R$ 300 paga + custo R$ 100 + capinha R$ 6 + película R$ 4 + desconto R$ 10 → total R$ 290, custo R$ 110, lucro R$ 180, dif R$ 10", () => {
    const r = calcularResumoComercialCorrigidoV3({
      totalAnterior: 300,
      descontoAdicional: 10,
      totalRecebido: 300,
      custoBase: 100,
      custosBrindesAdicionais: [6, 4],
    });
    expect(r.totalCorrigido).toBe(290);
    expect(r.custoTotal).toBe(110);
    expect(r.lucroBrutoEstimado).toBe(180);
    expect(r.diferencaARegularizar).toBe(10);
    expect(r.saldoAReceber).toBe(0);
  });

  it("permite gerar ClienteCredito mesmo com caixa fechado, mas bloqueia estorno em caixa fechado", () => {
    const cred = planejarRegularizacaoDiferencaV3({
      totalAnterior: 300,
      descontoAdicional: 10,
      totalRecebido: 300,
      destino: "credito_cliente",
      motivo: "Desconto comercial autorizado após retirada",
      caixaAtualAberto: false,
    });
    expect(cred.ok).toBe(true);
    if (cred.ok) {
      expect(cred.novoTotal).toBe(290);
      expect(cred.valorDiferenca).toBe(10);
    }

    const est = planejarRegularizacaoDiferencaV3({
      totalAnterior: 300,
      descontoAdicional: 10,
      totalRecebido: 300,
      destino: "estorno_caixa",
      motivo: "Desconto comercial autorizado após retirada",
      caixaAtualAberto: false,
    });
    expect(est.ok).toBe(false);
    if (!est.ok) expect(est.codigo).toBe("CAIXA_FECHADO");
  });
});

describe("C3 · BE-04 Delta físico de estoque pós-entrega (PR #437)", () => {
  it("baixa física exige produtoId real quando movimentaEstoque === 'sim'", () => {
    const semProd = planejarDeltaEstoquePosEntregaV3({
      produtoId: "",
      quantidade: 1,
      movimentaEstoque: "sim",
      motivo: "Entrega posterior de capinha de brinde",
    });
    expect(semProd.ok).toBe(false);

    const comProd = planejarDeltaEstoquePosEntregaV3({
      produtoId: "prod_cap_1",
      quantidade: 1,
      movimentaEstoque: "sim",
      motivo: "Entrega posterior de capinha de brinde",
    });
    expect(comProd.ok).toBe(true);
    if (comProd.ok) expect(comProd.deveBaixarEstoqueFisico).toBe(true);
  });

  it("movimentaEstoque === 'nao' contabiliza custo sem movimentar estoque físico", () => {
    const soCusto = planejarDeltaEstoquePosEntregaV3({
      produtoId: undefined,
      quantidade: 1,
      movimentaEstoque: "nao",
      motivo: "Ajuste apenas de custo comercial do brinde",
    });
    expect(soCusto.ok).toBe(true);
    if (soCusto.ok) expect(soCusto.deveBaixarEstoqueFisico).toBe(false);
  });
});

describe("C3 · BE-06 Classificação pós-avaliação de retornos", () => {
  it("suporta as 5 classificações e inicia retornos legados em aguardando_analise", () => {
    expect(isRetornoClassificacaoV3("aguardando_analise")).toBe(true);
    expect(isRetornoClassificacaoV3("garantia_procedente")).toBe(true);
    expect(isRetornoClassificacaoV3("defeito_nao_relacionado")).toBe(true);
    expect(isRetornoClassificacaoV3("dano_posterior")).toBe(true);
    expect(isRetornoClassificacaoV3("novo_servico_cobrado")).toBe(true);
    expect(RETORNO_CLASSIFICACAO_META_V3.aguardando_analise.exigeJustificativa).toBe(false);
    expect(RETORNO_CLASSIFICACAO_META_V3.garantia_procedente.exigeJustificativa).toBe(true);
    expect(RETORNO_CLASSIFICACAO_META_V3.dano_posterior.exigeJustificativa).toBe(true);

    const os = {
      id: "os1",
      retornosV3: [{ id: "r1", osOriginalId: "os1", motivo: "Touch falhando", criadoEm: "2026-12-01T10:00:00Z", status: "aberto" }],
    } as unknown as OrdemServico;
    const ret = lerRetornosV3(os);
    expect(ret[0]?.classificacao).toBe("aguardando_analise");
  });
});
