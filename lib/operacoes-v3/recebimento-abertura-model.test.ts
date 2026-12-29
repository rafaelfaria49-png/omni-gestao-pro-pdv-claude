import { describe, expect, it } from "vitest";
import {
  extrairSplitsConfirmadosV3,
  formaPrevistaCoerenteAberturaV3,
  montarConfirmacaoRecebimentoInicialV3,
  normalizarParcelasRecebimentoV3,
  splitInicialVazioV3,
  validarRecebimentoInicialV3,
} from "./recebimento-abertura-model";

describe("recebimento-abertura-model (OMNI-OPERACOES-V3-RECEBIMENTO-SEGURO-P0-001)", () => {
  it("linha inicial nasce vazia (sem PIX/Dinheiro pré-selecionado e sem valor)", () => {
    const vazio = splitInicialVazioV3();
    expect(vazio).toEqual({ forma: "", valor: null });
    expect(extrairSplitsConfirmadosV3([vazio]).ok).toBe(false);
    expect(extrairSplitsConfirmadosV3([vazio], { permitirVazio: true })).toEqual({ ok: true, splits: [] });
  });

  it("modo padrão posterior (Receber na retirada) não exige caixa nem confirmação financeira", () => {
    const r = validarRecebimentoInicialV3({
      recebimento: { modo: "posterior", splits: [] },
      totalOS: 280,
      exigirConfirmacaoExplicita: true,
    });
    expect(r).toEqual({
      ok: true,
      exigeLancamento: false,
      exigeCaixaAberto: false,
      splits: [],
      valorAgora: 0,
      valorAgoraCentavos: 0,
    });
  });

  it("regressão OS-2026-00039: recusa integral_agora sem confirmação explícita linha a linha", () => {
    const r = validarRecebimentoInicialV3({
      recebimento: {
        modo: "integral_agora",
        splits: [{ forma: "pix", valor: 280 }],
      },
      totalOS: 280,
      exigirConfirmacaoExplicita: true,
    });
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.erro).toMatch(/Confirme explicitamente/i);
  });

  it("recusa sinal_agora quando o valor iguala 100% do total da OS (impede quitação integral por engano)", () => {
    const splits = [{ forma: "pix" as const, valor: 280 }];
    const r = validarRecebimentoInicialV3({
      recebimento: {
        modo: "sinal_agora",
        splits,
        confirmacaoExplicita: montarConfirmacaoRecebimentoInicialV3(splits),
      },
      totalOS: 280,
      exigirConfirmacaoExplicita: true,
    });
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.erro).toMatch(/modo sinal\/parcial.*menor que o total/i);

    // Valor estritamente menor que o total (ex.: 279,99) é aceito no modo sinal_agora
    const splitsMenor = [{ forma: "pix" as const, valor: 279.99 }];
    const okMenor = validarRecebimentoInicialV3({
      recebimento: {
        modo: "sinal_agora",
        splits: splitsMenor,
        confirmacaoExplicita: montarConfirmacaoRecebimentoInicialV3(splitsMenor),
      },
      totalOS: 280,
      exigirConfirmacaoExplicita: true,
    });
    expect(okMenor.ok).toBe(true);
    if (okMenor.ok) expect(okMenor.valorAgoraCentavos).toBe(27999);
  });

  it("valida exatamente forma, valor em centavos e parcelamento linha a linha (recusa troca entre formas, centavos ou parcelas)", () => {
    const splits = [
      { forma: "pix" as const, valor: 100.5 },
      { forma: "credito" as const, valor: 179.5, parcelasCartao: 3 },
    ];
    const confCorreta = montarConfirmacaoRecebimentoInicialV3(splits);
    expect(confCorreta.linhasConfirmadas).toEqual([
      { forma: "pix", valorCentavos: 10050 },
      { forma: "credito", valorCentavos: 17950, parcelasCartao: 3 },
    ]);
    expect(confCorreta.valorAgoraCentavosConfirmado).toBe(28000);

    // 1. Confirmação exata passa
    const ok = validarRecebimentoInicialV3({
      recebimento: { modo: "integral_agora", splits, confirmacaoExplicita: confCorreta },
      totalOS: 280,
      exigirConfirmacaoExplicita: true,
    });
    expect(ok.ok).toBe(true);

    // 2. Mesmo total (28000) e mesmas formas (pix + credito), mas valores TROCADOS entre formas -> RECUSADO
    const confTrocada = montarConfirmacaoRecebimentoInicialV3([
      { forma: "pix", valor: 179.5 },
      { forma: "credito", valor: 100.5, parcelasCartao: 3 },
    ]);
    const rTroca = validarRecebimentoInicialV3({
      recebimento: { modo: "integral_agora", splits, confirmacaoExplicita: confTrocada },
      totalOS: 280,
      exigirConfirmacaoExplicita: true,
    });
    expect(rTroca.ok).toBe(false);
    if (!rTroca.ok) expect(rTroca.erro).toMatch(/divergem das linhas enviadas/i);

    // 3. Mesmo valor e forma, mas parcelamento diferente (3x vs 6x ou à vista 1x) -> RECUSADO
    const confParcDif = montarConfirmacaoRecebimentoInicialV3([
      { forma: "pix", valor: 100.5 },
      { forma: "credito", valor: 179.5, parcelasCartao: 6 },
    ]);
    const rParc = validarRecebimentoInicialV3({
      recebimento: { modo: "integral_agora", splits, confirmacaoExplicita: confParcDif },
      totalOS: 280,
      exigirConfirmacaoExplicita: true,
    });
    expect(rParc.ok).toBe(false);
    if (!rParc.ok) expect(rParc.erro).toMatch(/parcelamentos confirmados divergem/i);

    // 4. Diferença de 1 centavo -> RECUSADO
    const rCent = validarRecebimentoInicialV3({
      recebimento: {
        modo: "integral_agora",
        splits,
        confirmacaoExplicita: {
          ...confCorreta,
          linhasConfirmadas: [
            { forma: "pix", valorCentavos: 10051 },
            { forma: "credito", valorCentavos: 17949, parcelasCartao: 3 },
          ],
        },
      },
      totalOS: 280,
      exigirConfirmacaoExplicita: true,
    });
    expect(rCent.ok).toBe(false);
  });

  it("valida parcelamento: permite 1x..18x apenas em crédito e recusa em PIX/Dinheiro/Débito ou fora da faixa", () => {
    expect(normalizarParcelasRecebimentoV3("credito", 1)).toEqual({ ok: true });
    expect(normalizarParcelasRecebimentoV3("credito", 6)).toEqual({ ok: true, parcelasCartao: 6 });
    expect(normalizarParcelasRecebimentoV3("credito", 18)).toEqual({ ok: true, parcelasCartao: 18 });
    expect(normalizarParcelasRecebimentoV3("credito", 0).ok).toBe(false);
    expect(normalizarParcelasRecebimentoV3("credito", 19).ok).toBe(false);
    expect(normalizarParcelasRecebimentoV3("credito", 2.5).ok).toBe(false);
    expect(normalizarParcelasRecebimentoV3("pix", 2).ok).toBe(false);
    expect(normalizarParcelasRecebimentoV3("dinheiro", 1).ok).toBe(false);
  });

  it("recusa forma não selecionada ou sub-centavos nas linhas do rascunho", () => {
    const semForma = extrairSplitsConfirmadosV3([{ forma: "", valor: 280 }]);
    expect(semForma.ok).toBe(false);

    const subCentavo = extrairSplitsConfirmadosV3([{ forma: "pix", valor: 10.005 }]);
    expect(subCentavo.ok).toBe(false);
  });

  it("aceita integral_agora, sinal_agora e misto_agora (inclusive 100% a prazo sem exigir caixa) com centavos exatos", () => {
    const splitsIntegral = [{ forma: "pix" as const, valor: 280 }];
    const okIntegral = validarRecebimentoInicialV3({
      recebimento: {
        modo: "integral_agora",
        splits: splitsIntegral,
        confirmacaoExplicita: montarConfirmacaoRecebimentoInicialV3(splitsIntegral),
      },
      totalOS: 280,
      exigirConfirmacaoExplicita: true,
    });
    expect(okIntegral.ok).toBe(true);
    if (okIntegral.ok) {
      expect(okIntegral.exigeCaixaAberto).toBe(true);
      expect(okIntegral.valorAgoraCentavos).toBe(28000);
    }

    // Misto: R$ 100,25 agora no débito + R$ 179,75 a prazo
    const splitsMisto = [{ forma: "debito" as const, valor: 100.25 }];
    const okMisto = validarRecebimentoInicialV3({
      recebimento: {
        modo: "misto_agora",
        splits: splitsMisto,
        saldoAPrazo: { valor: 179.75, vencimento: "2027-01-15" },
        confirmacaoExplicita: montarConfirmacaoRecebimentoInicialV3(splitsMisto, {
          valor: 179.75,
          vencimento: "2027-01-15",
        }),
      },
      totalOS: 280,
      exigirConfirmacaoExplicita: true,
      hoje: "2026-12-29",
    });
    expect(okMisto.ok).toBe(true);
    if (okMisto.ok) {
      expect(okMisto.exigeCaixaAberto).toBe(true);
      expect(okMisto.saldoAPrazo?.valorCentavos).toBe(17975);
    }

    // 100% a prazo / crediário: não exige caixa aberto
    const okAPrazo = validarRecebimentoInicialV3({
      recebimento: {
        modo: "misto_agora",
        splits: [],
        saldoAPrazo: { valor: 280, vencimento: "2027-01-15" },
        confirmacaoExplicita: montarConfirmacaoRecebimentoInicialV3([], { valor: 280, vencimento: "2027-01-15" }),
      },
      totalOS: 280,
      exigirConfirmacaoExplicita: true,
      hoje: "2026-12-29",
    });
    expect(okAPrazo.ok).toBe(true);
    if (okAPrazo.ok) {
      expect(okAPrazo.exigeCaixaAberto).toBe(false);
      expect(okAPrazo.valorAgoraCentavos).toBe(0);
    }
  });

  it("formaPrevistaCoerenteAberturaV3 elimina contradição de recebimento real gravado com 'a_combinar'", () => {
    expect(formaPrevistaCoerenteAberturaV3("posterior", "a_combinar", [])).toBe("a_combinar");
    expect(formaPrevistaCoerenteAberturaV3("integral_agora", "a_combinar", [{ forma: "pix", valor: 280 }])).toBe("pix");
    expect(
      formaPrevistaCoerenteAberturaV3("integral_agora", "a_combinar", [
        { forma: "pix", valor: 100 },
        { forma: "dinheiro", valor: 180 },
      ]),
    ).toBe("dinheiro");
    expect(formaPrevistaCoerenteAberturaV3("misto_agora", "a_combinar", [])).toBe("crediario");
    expect(formaPrevistaCoerenteAberturaV3("misto_agora", "a_combinar", [{ forma: "debito", valor: 100 }])).toBe("crediario");
  });
});
