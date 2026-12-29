import { describe, expect, it } from "vitest";
import {
  extrairSplitsConfirmadosV3,
  formaPrevistaCoerenteAberturaV3,
  montarConfirmacaoRecebimentoInicialV3,
  splitInicialVazioV3,
  validarRecebimentoInicialV3,
} from "./recebimento-abertura-model";

describe("recebimento-abertura-model (OMNI-OPERACOES-V3-RECEBIMENTO-SEGURO-P0-001)", () => {
  it("linha inicial nasce sem forma pré-selecionada e sem valor preenchido", () => {
    expect(splitInicialVazioV3()).toEqual({ forma: "", valor: null });
  });

  it("modo padrão posterior (Receber na retirada) não exige caixa nem confirmação financeira", () => {
    const res = validarRecebimentoInicialV3({
      recebimento: { modo: "posterior" },
      totalOS: 280,
      exigirConfirmacaoExplicita: true,
    });
    expect(res).toEqual({
      ok: true,
      exigeLancamento: false,
      exigeCaixaAberto: false,
      splits: [],
      valorAgora: 0,
    });
  });

  it("bloqueia quitação/recebimento antecipado sem confirmação explícita (previne incidente OS-2026-00039)", () => {
    const semConf = validarRecebimentoInicialV3({
      recebimento: {
        modo: "integral_agora",
        splits: [{ forma: "pix", valor: 280 }],
      },
      totalOS: 280,
      exigirConfirmacaoExplicita: true,
    });
    expect(semConf.ok).toBe(false);
    if (!semConf.ok) expect(semConf.erro).toMatch(/Confirme explicitamente/i);
  });

  it("bloqueia divergência entre valor/forma confirmados e splits enviados", () => {
    const divValor = validarRecebimentoInicialV3({
      recebimento: {
        modo: "integral_agora",
        splits: [{ forma: "pix", valor: 280 }],
        confirmacaoExplicita: { confirmado: true, valorAgoraConfirmado: 100, formasConfirmadas: ["pix"] },
      },
      totalOS: 280,
      exigirConfirmacaoExplicita: true,
    });
    expect(divValor.ok).toBe(false);

    const divForma = validarRecebimentoInicialV3({
      recebimento: {
        modo: "integral_agora",
        splits: [{ forma: "pix", valor: 280 }],
        confirmacaoExplicita: { confirmado: true, valorAgoraConfirmado: 280, formasConfirmadas: ["dinheiro"] },
      },
      totalOS: 280,
      exigirConfirmacaoExplicita: true,
    });
    expect(divForma.ok).toBe(false);
  });

  it("extrairSplitsConfirmadosV3 rejeita forma vazia ou valor zero sem fallback silencioso", () => {
    expect(extrairSplitsConfirmadosV3([{ forma: "", valor: 280 }]).ok).toBe(false);
    expect(extrairSplitsConfirmadosV3([{ forma: "pix", valor: 0 }]).ok).toBe(false);
    expect(extrairSplitsConfirmadosV3([{ forma: "pix", valor: null }]).ok).toBe(false);
    expect(extrairSplitsConfirmadosV3([{ forma: "pix", valor: 280 }])).toEqual({
      ok: true,
      splits: [{ forma: "pix", valor: 280 }],
    });
  });

  it("aceita integral_agora, sinal_agora e misto_agora (inclusive 100% a prazo sem exigir caixa) quando confirmados", () => {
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
      expect(okIntegral.valorAgora).toBe(280);
    }

    // Misto: R$ 100 agora no débito + R$ 180 a prazo
    const splitsMisto = [{ forma: "debito" as const, valor: 100 }];
    const okMisto = validarRecebimentoInicialV3({
      recebimento: {
        modo: "misto_agora",
        splits: splitsMisto,
        saldoAPrazo: { valor: 180, vencimento: "2027-01-15" },
        confirmacaoExplicita: montarConfirmacaoRecebimentoInicialV3(splitsMisto, { valor: 180, vencimento: "2027-01-15" }),
      },
      totalOS: 280,
      exigirConfirmacaoExplicita: true,
      hoje: "2026-12-29",
    });
    expect(okMisto.ok).toBe(true);
    if (okMisto.ok) {
      expect(okMisto.exigeCaixaAberto).toBe(true);
      expect(okMisto.saldoAPrazo?.valor).toBe(180);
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
      expect(okAPrazo.valorAgora).toBe(0);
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
