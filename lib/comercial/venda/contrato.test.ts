import { describe, expect, it } from "vitest"
import { caracteristicasDaVenda, dataCompetenciaComercial, validarComercialVenda, type ContextoComercial } from "./contrato"

// 2026-11-27 15:00 em São Paulo (UTC-3).
const AGORA = new Date("2026-11-27T18:00:00.000Z")
const ctx = (p: Partial<ContextoComercial> = {}): ContextoComercial => ({
  agora: AGORA, operador: "gerente@loja", recursos: { retroativa: true, brindes: true }, limiteDias: 30, podeRetroativa: true, sessao: null, ...p,
})
const linhas = [
  { inventoryId: "p1", produtoId: "p1", quantity: 1, unitPrice: 2500 },
  { inventoryId: "p2", produtoId: "p2", quantity: 1, unitPrice: 0 },
]
const retro = (o: Record<string, unknown>) => ({ at: AGORA.toISOString(), lines: linhas, paymentBreakdown: { dinheiro: 2500 }, comercial: { retroativa: { modo: "pagamento_hoje", dataEfetivaVenda: "2026-11-25", justificativa: "Venda de quarta-feira paga hoje", ...o } } })

describe("venda retroativa — cenário A (pagamento hoje)", () => {
  it("aceita data passada dentro do limite e grava campos do servidor", () => {
    const r = validarComercialVenda(retro({}), ctx())
    expect(r.ok).toBe(true)
    if (!r.ok) return
    expect(r.allowClosedOriginalSession).toBe(false)
    expect(r.comercial.retroativa).toMatchObject({
      modo: "pagamento_hoje", dataEfetivaVenda: "2026-11-25", dataEfetivaEntrega: "2026-11-25",
      registradoEm: AGORA.toISOString(), operador: "gerente@loja", fuso: "America/Sao_Paulo", limiteDias: 30,
    })
    expect(r.comercial.caracteristicas.retroativa).toBe(true)
  })
  it("recusa hoje, futuro, fora do limite, entrega antes da venda e sem justificativa", () => {
    expect(validarComercialVenda(retro({ dataEfetivaVenda: "2026-11-27" }), ctx())).toMatchObject({ code: "RETROATIVA_NAO_PASSADA" })
    expect(validarComercialVenda(retro({ dataEfetivaVenda: "2026-12-01" }), ctx())).toMatchObject({ code: "RETROATIVA_NAO_PASSADA" })
    expect(validarComercialVenda(retro({ dataEfetivaVenda: "2026-10-01" }), ctx())).toMatchObject({ code: "RETROATIVA_FORA_DO_LIMITE" })
    expect(validarComercialVenda(retro({ dataEfetivaVenda: "2026-10-01" }), ctx({ limiteDias: 90 })).ok).toBe(true)
    expect(validarComercialVenda(retro({ dataEfetivaEntrega: "2026-11-24" }), ctx())).toMatchObject({ code: "RETROATIVA_ENTREGA_INVALIDA" })
    expect(validarComercialVenda(retro({ dataEfetivaEntrega: "2026-11-28" }), ctx())).toMatchObject({ code: "RETROATIVA_ENTREGA_INVALIDA" })
    expect(validarComercialVenda(retro({ justificativa: "curta" }), ctx())).toMatchObject({ code: "RETROATIVA_JUSTIFICATIVA" })
  })
  it("entrega efetiva distinta da venda é preservada (cenário 23)", () => {
    const r = validarComercialVenda(retro({ dataEfetivaEntrega: "2026-11-26" }), ctx())
    expect(r.ok && r.comercial.retroativa?.dataEfetivaEntrega).toBe("2026-11-26")
  })
  it("recurso desligado ou sem permissão de gerente → 403", () => {
    expect(validarComercialVenda(retro({}), ctx({ recursos: { retroativa: false, brindes: true } }))).toMatchObject({ status: 403, code: "RETROATIVA_DESATIVADA" })
    expect(validarComercialVenda(retro({}), ctx({ podeRetroativa: false }))).toMatchObject({ status: 403, code: "RETROATIVA_SEM_PERMISSAO" })
  })
  it("competência comercial usa a data efetiva; sem retroativa, o dia do registro", () => {
    const r = validarComercialVenda(retro({}), ctx())
    expect(r.ok && dataCompetenciaComercial({ comercial: r.comercial }, AGORA)).toBe("2026-11-25")
    expect(dataCompetenciaComercial({}, AGORA)).toBe("2026-11-27")
    expect(dataCompetenciaComercial({ comercial: { versao: 1, retroativa: { dataEfetivaVenda: "lixo" } } }, AGORA)).toBe("2026-11-27")
  })
})

describe("venda retroativa — cenário B (regularização em caixa fechado)", () => {
  const sessaoFechada = { id: "s1", status: "FECHADA", abertaEm: new Date("2026-11-25T11:00:00Z"), fechadaEm: new Date("2026-11-25T22:00:00Z") }
  const venda = (at: string, extra: Record<string, unknown> = {}) => ({
    ...retro({ modo: "regularizacao" }), at, sessaoId: "s1", ...extra,
  })
  it("aceita instante dentro da sessão original fechada e libera o lançamento na sessão original", () => {
    const r = validarComercialVenda(venda("2026-11-25T15:30:00Z"), ctx({ sessao: sessaoFechada }))
    expect(r).toMatchObject({ ok: true, allowClosedOriginalSession: true })
    expect(r.ok && r.comercial.retroativa?.sessaoOriginalId).toBe("s1")
  })
  it("recusa sem sessão, sessão aberta, horário fora da sessão ou de outro dia", () => {
    expect(validarComercialVenda(venda("2026-11-25T15:30:00Z"), ctx())).toMatchObject({ code: "REGULARIZACAO_SEM_SESSAO" })
    expect(validarComercialVenda(venda("2026-11-25T15:30:00Z"), ctx({ sessao: { ...sessaoFechada, status: "ABERTA", fechadaEm: null } }))).toMatchObject({ code: "REGULARIZACAO_SESSAO_ABERTA" })
    expect(validarComercialVenda(venda("2026-11-25T23:30:00Z"), ctx({ sessao: sessaoFechada }))).toMatchObject({ code: "REGULARIZACAO_FORA_DA_SESSAO" })
    expect(validarComercialVenda(venda("2026-11-26T15:30:00Z"), ctx({ sessao: sessaoFechada }))).toMatchObject({ code: "REGULARIZACAO_HORARIO" })
  })
  it("venda com aparelho não regulariza em caixa antigo", () => {
    const comAparelho = venda("2026-11-25T15:30:00Z", { lines: [{ ...linhas[0], deviceSale: { version: 1, aparelhoId: "a" } }] })
    expect(validarComercialVenda(comAparelho, ctx({ sessao: sessaoFechada }))).toMatchObject({ code: "RETROATIVA_APARELHO" })
  })
})

describe("cenário C — pagamento já registrado", () => {
  const c = (extra: Record<string, unknown> = {}) => ({
    at: AGORA.toISOString(), lines: linhas, paymentBreakdown: { pix: 2500 },
    comercial: { retroativa: { modo: "pagamento_existente", dataEfetivaVenda: "2026-11-25", justificativa: "Pix recebido antes do registro", pagamentoExistente: { tipo: "movimentacao_financeira", id: "mov-1" } } },
    ...extra,
  })
  it("aceita sem sessão de caixa e recusa quando a venda tenta entrar numa sessão (revisão final P2-1)", () => {
    expect(validarComercialVenda(c(), ctx())).toMatchObject({ ok: true })
    expect(validarComercialVenda(c({ sessaoId: "sessao-hoje" }), ctx())).toMatchObject({ ok: false, code: "RETROATIVA_PAGAMENTO_COM_SESSAO" })
  })
})

describe("brindes", () => {
  const comBrinde = (b: unknown, lines: Array<Record<string, unknown>> = linhas) => ({ lines, paymentBreakdown: { pix: 2500 }, comercial: { brindes: b } })
  it("linha de preço zero, produto do estoque e motivo → registrado", () => {
    const r = validarComercialVenda(comBrinde([{ lineIndex: 1, motivo: "Película de cortesia" }]), ctx())
    expect(r.ok && r.comercial.brindes).toEqual([{ lineIndex: 1, motivo: "Película de cortesia", produtoRef: "p2", quantidade: 1 }])
    expect(r.ok && r.comercial.caracteristicas.comBrinde).toBe(true)
  })
  it("recusa linha cobrada, avulsa, aparelho, repetida, sem motivo ou recurso desligado", () => {
    expect(validarComercialVenda(comBrinde([{ lineIndex: 0, motivo: "Cortesia" }]), ctx())).toMatchObject({ code: "BRINDE_COM_PRECO" })
    expect(validarComercialVenda(comBrinde([{ lineIndex: 0, motivo: "Cortesia" }], [{ ...linhas[1], isAvulso: true }]), ctx())).toMatchObject({ code: "BRINDE_AVULSO" })
    expect(validarComercialVenda(comBrinde([{ lineIndex: 0, motivo: "Cortesia" }], [{ ...linhas[1], deviceSale: {} }]), ctx())).toMatchObject({ code: "BRINDE_APARELHO" })
    expect(validarComercialVenda(comBrinde([{ lineIndex: 1, motivo: "a" }]), ctx())).toMatchObject({ code: "BRINDE_MOTIVO_OBRIGATORIO" })
    expect(validarComercialVenda(comBrinde([{ lineIndex: 1, motivo: "Cortesia" }, { lineIndex: 1, motivo: "Cortesia" }]), ctx())).toMatchObject({ code: "BRINDE_LINHA_INVALIDA" })
    expect(validarComercialVenda(comBrinde([{ lineIndex: 9, motivo: "Cortesia" }]), ctx())).toMatchObject({ code: "BRINDE_LINHA_INVALIDA" })
    expect(validarComercialVenda(comBrinde([{ lineIndex: 1, motivo: "Cortesia" }]), ctx({ recursos: { retroativa: true, brindes: false } }))).toMatchObject({ status: 403 })
  })
})

describe("características não exclusivas (Venda Comum / Garantia / A Prazo não são excludentes)", () => {
  it("a prazo + garantia + misto ao mesmo tempo; cartão de crédito não é crediário", () => {
    const c = caracteristicasDaVenda({
      lines: [{ quantity: 1, unitPrice: 100, warrantyDays: 90 }],
      paymentBreakdown: { dinheiro: 50, aPrazo: 50 },
    }, { retroativa: false, comBrinde: false })
    expect(c).toMatchObject({ aPrazo: true, crediarioLoja: true, comGarantia: true, pagamentoMisto: true, cartaoCredito: false })
    const cartao = caracteristicasDaVenda({ lines: [], paymentBreakdown: { cartaoCredito: 100 } }, { retroativa: false, comBrinde: false })
    expect(cartao).toMatchObject({ aPrazo: false, crediarioLoja: false, cartaoCredito: true, pagamentoMisto: false })
  })
  it("comercial malformado é recusado", () => {
    expect(validarComercialVenda({ comercial: "x" }, ctx())).toMatchObject({ code: "COMERCIAL_INVALIDO" })
    expect(validarComercialVenda({ comercial: [1] }, ctx())).toMatchObject({ code: "COMERCIAL_INVALIDO" })
  })
})

describe("garantias detalhadas por item (VC-07)", () => {
  const linhasG = [
    { inventoryId: "p1", produtoId: "p1", name: "Fone", quantity: 1, unitPrice: 200, itemType: "produto" },
    { inventoryId: "a1", name: "iPhone", quantity: 1, unitPrice: 3000, deviceSale: { version: 1, aparelhoId: "a" } },
  ]
  const comG = (g: unknown, extra: Record<string, unknown> = {}) => ({ at: AGORA.toISOString(), lines: linhasG, paymentBreakdown: { pix: 3200 }, comercial: { garantias: g, ...extra } })
  const ctxG = (p: Partial<ContextoComercial> = {}) => ctx({ recursos: { retroativa: true, brindes: true, garantias: true }, ...p })
  it("grava datas canônicas do servidor a partir de hoje na loja e marca comGarantia", () => {
    const r = validarComercialVenda(comG([{ lineIndex: 0, duravel: true, contratualDias: 90 }]), ctxG())
    expect(r.ok).toBe(true)
    if (!r.ok) return
    expect(r.comercial.garantias).toHaveLength(1)
    expect(r.comercial.garantias?.[0]).toMatchObject({ lineIndex: 0, inicio: "2026-11-27", contratualFim: "2027-02-25", coberturaFim: "2027-05-26", legal: { dias: 90 } })
    expect(r.comercial.caracteristicas.comGarantia).toBe(true)
  })
  it("venda retroativa: início = entrega efetiva", () => {
    const r = validarComercialVenda(comG([{ lineIndex: 0, duravel: false, contratualDias: 0 }], {
      retroativa: { modo: "pagamento_hoje", dataEfetivaVenda: "2026-11-20", dataEfetivaEntrega: "2026-11-22", justificativa: "Venda da semana passada paga hoje" },
    }), ctxG())
    expect(r.ok && r.comercial.garantias?.[0]).toMatchObject({ inicio: "2026-11-22", coberturaFim: "2026-12-22" })
  })
  it("recurso desligado (ou flag ausente) → 403 contextual", () => {
    expect(validarComercialVenda(comG([{ lineIndex: 0, duravel: true }]), ctx())).toMatchObject({ status: 403, code: "GARANTIAS_DESATIVADAS" })
    expect(validarComercialVenda(comG([{ lineIndex: 0, duravel: true }]), ctxG({ recursos: { retroativa: true, brindes: true, garantias: false } }))).toMatchObject({ code: "GARANTIAS_DESATIVADAS" })
  })
  it("aparelho mantém termo próprio; linha inválida e contratual acima do teto recusadas", () => {
    expect(validarComercialVenda(comG([{ lineIndex: 1, duravel: true }]), ctxG())).toMatchObject({ code: "GARANTIA_APARELHO", field: "comercial.garantias" })
    expect(validarComercialVenda(comG([{ lineIndex: 5, duravel: true }]), ctxG())).toMatchObject({ code: "GARANTIA_LINHA_INVALIDA" })
    expect(validarComercialVenda(comG([{ lineIndex: 0, duravel: true, contratualDias: 2000 }]), ctxG())).toMatchObject({ code: "GARANTIA_CONTRATUAL_ACIMA_DO_LIMITE" })
  })
  it("códigos novos estão na partição certa (estrutural × contextual), sem sobreposição", async () => {
    const { COMERCIAL_REJECTION_CODES, COMERCIAL_CONTEXTUAL_REJECTION_CODES } = await import("./contrato")
    const estruturais = new Set<string>(COMERCIAL_REJECTION_CODES)
    const contextuais = new Set<string>(COMERCIAL_CONTEXTUAL_REJECTION_CODES)
    for (const c of ["GARANTIAS_INVALIDAS", "GARANTIA_LINHA_INVALIDA", "GARANTIA_APARELHO", "GARANTIA_DURAVEL_OBRIGATORIO",
      "GARANTIA_CONTRATUAL_INVALIDA", "GARANTIA_CONTRATUAL_ACIMA_DO_LIMITE", "GARANTIA_FABRICANTE_INVALIDA", "GARANTIA_FORNECEDOR_INVALIDA"]) {
      expect(estruturais.has(c)).toBe(true)
    }
    expect(contextuais.has("GARANTIAS_DESATIVADAS")).toBe(true)
    for (const c of estruturais) expect(contextuais.has(c)).toBe(false)
  })
  it("sem garantias no pedido nada é acrescentado", () => {
    const r = validarComercialVenda({ lines: linhasG, paymentBreakdown: { pix: 3200 }, comercial: {} }, ctxG())
    expect(r.ok && r.comercial.garantias).toBeUndefined()
  })
})
