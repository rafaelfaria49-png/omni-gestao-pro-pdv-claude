import { describe, expect, it } from "vitest"
import {
  MODOS_RETROATIVA,
  garantiaInicialDaLinha,
  inicioGarantiaPrevia,
  previaGarantias,
  textoGarantiasCupom,
  RETROATIVA_FORM_VAZIA,
  USADO_FORM_VAZIO,
  centavosDoTexto,
  modoRetroativa,
  pagamentoDoVinculo,
  pagamentosRestantesUsado,
  planoUsadoNaVenda,
  liquidacaoUsadoPrevia,
  textosLiquidacaoUsado,
  validarUsadoForm,
  aplicarBrinde,
  buildComercialPayload,
  derivarCaracteristicas,
  limiteDiasDoOverride,
  limitesRetroativa,
  linhaPodeSerBrinde,
  removerBrinde,
  retroativaFormDoRascunho,
  rotuloTipoCupom,
  rotulosCaracteristicas,
  tipoVendaLegado,
  validarRetroativa,
  type BrindeLinha,
  type BuildComercialInput,
  type ComercialCartLine,
  type RetroativaForm,
} from "./venda-completa-comercial"

// 2026-11-27 15:00 em São Paulo (UTC-3) — "hoje" da loja = 2026-11-27.
const AGORA = new Date("2026-11-27T18:00:00.000Z")

const base = (over: Partial<BuildComercialInput> = {}): BuildComercialInput => ({
  cart: [],
  sentLineIds: [],
  sentUnitPrices: [],
  retroativa: RETROATIVA_FORM_VAZIA,
  recursos: { retroativa: true, brindes: true },
  podeRetroativa: true,
  agora: AGORA,
  limiteDias: null,
  ...over,
})

const brinde = (motivo: string) => ({ motivo, precoOriginal: 25, descontoOriginal: 10 })

describe("buildComercialPayload — venda comum", () => {
  it("sem brinde e sem retroativa não envia `comercial`", () => {
    const r = buildComercialPayload(base({ cart: [{ lineId: "a" }], sentLineIds: ["a"], sentUnitPrices: [10] }))
    expect(r).toEqual({ ok: true })
  })
})

describe("buildComercialPayload — brindes", () => {
  it("lineIndex = índice na lista REALMENTE enviada (linha filtrada fora não desloca o brinde)", () => {
    const cart: ComercialCartLine[] = [
      { lineId: "a" },
      { lineId: "filtrada" },
      { lineId: "b", brinde: brinde("cortesia") },
    ]
    // "filtrada" não foi enviada: o brinde "b" é o índice 1 do saleLines, não 2 do carrinho.
    const r = buildComercialPayload(base({ cart, sentLineIds: ["a", "b"], sentUnitPrices: [10, 0] }))
    expect(r).toEqual({ ok: true, comercial: { brindes: [{ lineIndex: 1, motivo: "cortesia" }] } })
  })

  it("exige preço zero na linha enviada", () => {
    const cart: ComercialCartLine[] = [{ lineId: "b", brinde: brinde("cortesia") }]
    const r = buildComercialPayload(base({ cart, sentLineIds: ["b"], sentUnitPrices: [5] }))
    expect(r.ok).toBe(false)
  })

  it("recusa linha de brinde ausente do envio", () => {
    const cart: ComercialCartLine[] = [{ lineId: "b", brinde: brinde("cortesia") }]
    expect(buildComercialPayload(base({ cart, sentLineIds: [], sentUnitPrices: [] })).ok).toBe(false)
  })

  it("motivo com menos de 3 caracteres é recusado (trim)", () => {
    const cart: ComercialCartLine[] = [{ lineId: "b", brinde: brinde("  ok ") }]
    const r = buildComercialPayload(base({ cart, sentLineIds: ["b"], sentUnitPrices: [0] }))
    expect(r).toMatchObject({ ok: false, field: "brindes" })
  })

  it("avulso, aparelho e serviço não podem ser brinde", () => {
    for (const extra of [{ isAvulso: true }, { isAparelho: true }, { isServico: true }]) {
      const cart: ComercialCartLine[] = [{ lineId: "b", ...extra, brinde: brinde("cortesia") }]
      expect(buildComercialPayload(base({ cart, sentLineIds: ["b"], sentUnitPrices: [0] })).ok).toBe(false)
      expect(linhaPodeSerBrinde(extra)).toBe(false)
    }
    expect(linhaPodeSerBrinde({})).toBe(true)
  })

  it("recurso desligado com brinde marcado falha (nunca envia em silêncio)", () => {
    const cart: ComercialCartLine[] = [{ lineId: "b", brinde: brinde("cortesia") }]
    const r = buildComercialPayload(base({ cart, sentLineIds: ["b"], sentUnitPrices: [0], recursos: { retroativa: true, brindes: false } }))
    expect(r.ok).toBe(false)
  })
})

describe("aplicarBrinde / removerBrinde", () => {
  it("zera preço e desconto e restaura os originais", () => {
    const line: { lineId: string; price: number; discountPct: number; brinde?: BrindeLinha } = { lineId: "x", price: 25, discountPct: 10 }
    const g = aplicarBrinde(line)
    expect(g.price).toBe(0)
    expect(g.discountPct).toBe(0)
    expect(g.brinde).toEqual({ motivo: "", precoOriginal: 25, descontoOriginal: 10 })
    expect(aplicarBrinde(g)).toBe(g)
    const back = removerBrinde(g)
    expect(back).toEqual({ lineId: "x", price: 25, discountPct: 10 })
    expect("brinde" in back).toBe(false)
  })
})

describe("retroativa — limites e validação (espelho do servidor)", () => {
  const form = (over: Partial<typeof RETROATIVA_FORM_VAZIA> = {}) => ({
    ativa: true, dataEfetivaVenda: "2026-11-20", dataEfetivaEntrega: "", justificativa: "Venda feita no papel", ...over,
  })

  it("faixa = [hoje − limite, ontem] no fuso da loja; default 30 dias; clamp 1..365", () => {
    expect(limitesRetroativa(AGORA, null)).toEqual({ hoje: "2026-11-27", ontem: "2026-11-26", minVenda: "2026-10-28", limiteDias: 30 })
    expect(limitesRetroativa(AGORA, 7).minVenda).toBe("2026-11-20")
    expect(limitesRetroativa(AGORA, 0).limiteDias).toBe(1)
    expect(limitesRetroativa(AGORA, 9999).limiteDias).toBe(365)
    // 01:00 UTC do dia 28 ainda é dia 27 em São Paulo.
    expect(limitesRetroativa(new Date("2026-11-28T01:00:00.000Z"), null).hoje).toBe("2026-11-27")
  })

  it("lê limiteDias do override", () => {
    expect(limiteDiasDoOverride({ enabled: true, limiteDias: 10 })).toBe(10)
    expect(limiteDiasDoOverride(true)).toBeNull()
    expect(limiteDiasDoOverride(undefined)).toBeNull()
  })

  it("aceita ontem e o limite exato; recusa hoje e além do limite", () => {
    expect(validarRetroativa(form({ dataEfetivaVenda: "2026-11-26" }), AGORA, 7).ok).toBe(true)
    expect(validarRetroativa(form({ dataEfetivaVenda: "2026-11-20" }), AGORA, 7).ok).toBe(true)
    expect(validarRetroativa(form({ dataEfetivaVenda: "2026-11-19" }), AGORA, 7)).toMatchObject({ ok: false, field: "dataEfetivaVenda" })
    expect(validarRetroativa(form({ dataEfetivaVenda: "2026-11-27" }), AGORA, 7)).toMatchObject({ ok: false, field: "dataEfetivaVenda" })
    expect(validarRetroativa(form({ dataEfetivaVenda: "" }), AGORA, 7).ok).toBe(false)
  })

  it("entrega entre a venda e hoje; justificativa ≥ 10", () => {
    expect(validarRetroativa(form({ dataEfetivaEntrega: "2026-11-27" }), AGORA, null).ok).toBe(true)
    expect(validarRetroativa(form({ dataEfetivaEntrega: "2026-11-19" }), AGORA, null)).toMatchObject({ ok: false, field: "dataEfetivaEntrega" })
    expect(validarRetroativa(form({ dataEfetivaEntrega: "2026-11-28" }), AGORA, null)).toMatchObject({ ok: false, field: "dataEfetivaEntrega" })
    expect(validarRetroativa(form({ justificativa: " curta    " }), AGORA, null)).toMatchObject({ ok: false, field: "justificativa" })
  })

  it("monta só o cenário A (pagamento hoje), sem entrega quando vazia", () => {
    const r = buildComercialPayload(base({ retroativa: form() }))
    expect(r).toEqual({
      ok: true,
      comercial: { retroativa: { modo: "pagamento_hoje", dataEfetivaVenda: "2026-11-20", justificativa: "Venda feita no papel" } },
    })
  })

  it("sem permissão ou recurso desligado: falha em vez de enviar", () => {
    expect(buildComercialPayload(base({ retroativa: form(), podeRetroativa: false })).ok).toBe(false)
    expect(buildComercialPayload(base({ retroativa: form(), recursos: { retroativa: false, brindes: true } })).ok).toBe(false)
  })

  it("rascunho local não confiável é saneado", () => {
    expect(retroativaFormDoRascunho(null)).toBeNull()
    expect(retroativaFormDoRascunho({ ativa: "sim", dataEfetivaVenda: 5 })).toEqual({
      ativa: false, dataEfetivaVenda: "", dataEfetivaEntrega: "", justificativa: "",
    })
  })
})

describe("derivarCaracteristicas — não excludentes", () => {
  const cart: ComercialCartLine[] = [{ lineId: "a" }]

  it("cartão de crédito parcelado NÃO é crediário da loja", () => {
    const c = derivarCaracteristicas({ cart, payments: [{ type: "cartao_credito", value: 100 }], retroativa: false, origemOrcamento: false })
    expect(c.cartaoCredito).toBe(true)
    expect(c.crediarioLoja).toBe(false)
    expect(c.pagamentoMisto).toBe(false)
    expect(tipoVendaLegado(c)).toBe("comum")
  })

  it("a prazo/carnê = crediário; misto com mais de uma forma", () => {
    const c = derivarCaracteristicas({
      cart, payments: [{ type: "dinheiro", value: 20 }, { type: "a_prazo", value: 80 }], retroativa: false, origemOrcamento: false,
    })
    expect(c.crediarioLoja).toBe(true)
    expect(c.pagamentoMisto).toBe(true)
    expect(derivarCaracteristicas({ cart, payments: [{ type: "carne", value: 10 }], retroativa: false, origemOrcamento: false }).crediarioLoja).toBe(true)
    // Forma com valor zero não conta para "misto".
    expect(derivarCaracteristicas({ cart, payments: [{ type: "pix", value: 10 }, { type: "dinheiro", value: 0 }], retroativa: false, origemOrcamento: false }).pagamentoMisto).toBe(false)
  })

  it("garantia por dias na linha ou aparelho; brinde; tudo junto", () => {
    const c = derivarCaracteristicas({
      cart: [{ lineId: "a", garantiaDias: 90 }, { lineId: "b", brinde: brinde("cortesia") }],
      payments: [{ type: "a_prazo", value: 50 }, { type: "cartao_credito", value: 50 }],
      retroativa: true,
      origemOrcamento: true,
    })
    expect(rotulosCaracteristicas(c)).toEqual([
      "A prazo (crediário da loja)", "Cartão de crédito", "Pagamento misto", "Com garantia", "Retroativa", "Com brinde", "Originada de orçamento",
    ])
    expect(tipoVendaLegado(c)).toBe("orcamento")
    expect(derivarCaracteristicas({ cart: [{ lineId: "x", isAparelho: true }], payments: [], retroativa: false, origemOrcamento: false }).comGarantia).toBe(true)
  })

  it("rótulo do cupom: características combinadas, data efetiva, ausente na venda comum", () => {
    const comum = derivarCaracteristicas({ cart, payments: [{ type: "pix", value: 1 }], retroativa: false, origemOrcamento: false })
    expect(rotuloTipoCupom(comum)).toBeUndefined()
    const retro = derivarCaracteristicas({ cart: [{ lineId: "a", garantiaDias: 30 }], payments: [], retroativa: true, origemOrcamento: false })
    expect(rotuloTipoCupom(retro, "2026-11-20")).toBe("Com garantia · Retroativa (data efetiva 20/11/2026)")
    expect(tipoVendaLegado(retro)).toBe("garantia")
  })
})

// ── Modos B/C e usado como parte do pagamento ───────────────────────────────

describe("retroativa — modos A/B/C", () => {
  const baseForm: RetroativaForm = { ativa: true, dataEfetivaVenda: "2026-11-20", dataEfetivaEntrega: "", justificativa: "Venda feita no papel" }
  // Sessão de 20/11 das 09:00 às 18:00 em São Paulo (UTC-3).
  const sessao = { id: "sess-20", abertaEm: "2026-11-20T12:00:00.000Z", fechadaEm: "2026-11-20T21:00:00.000Z" }

  it("três modos; ausente = pagamento hoje", () => {
    expect(MODOS_RETROATIVA.map((m) => m.modo)).toEqual(["pagamento_hoje", "regularizacao", "pagamento_existente"])
    expect(modoRetroativa({})).toBe("pagamento_hoje")
    expect(modoRetroativa({ modo: "regularizacao" })).toBe("regularizacao")
  })

  it("B: horário no fuso da loja vira o instante ISO e a sessão escolhida", () => {
    const r = validarRetroativa({ ...baseForm, modo: "regularizacao", horaOriginal: "11:30", sessao }, AGORA, null)
    expect(r).toEqual({
      ok: true,
      retroativa: { modo: "regularizacao", dataEfetivaVenda: "2026-11-20", justificativa: "Venda feita no papel" },
      regularizacao: { at: "2026-11-20T14:30:00.000Z", sessaoId: "sess-20" },
    })
  })

  it("B: exige horário, sessão e horário dentro da sessão; bloqueia aparelho", () => {
    expect(validarRetroativa({ ...baseForm, modo: "regularizacao", sessao }, AGORA, null)).toMatchObject({ ok: false, field: "horaOriginal" })
    expect(validarRetroativa({ ...baseForm, modo: "regularizacao", horaOriginal: "11:30" }, AGORA, null)).toMatchObject({ ok: false, field: "sessao" })
    expect(validarRetroativa({ ...baseForm, modo: "regularizacao", horaOriginal: "19:00", sessao }, AGORA, null)).toMatchObject({ ok: false, field: "horaOriginal" })
    expect(validarRetroativa({ ...baseForm, modo: "regularizacao", horaOriginal: "11:30", sessao }, AGORA, null, { temAparelho: true }))
      .toMatchObject({ ok: false, field: "modo" })
  })

  it("B pelo payload: devolve `regularizacao` junto do `comercial`; aparelho no carrinho recusa", () => {
    const form = { ...baseForm, modo: "regularizacao" as const, horaOriginal: "11:30", sessao }
    expect(buildComercialPayload(base({ retroativa: form }))).toMatchObject({ ok: true, regularizacao: { sessaoId: "sess-20" } })
    expect(buildComercialPayload(base({ retroativa: form, cart: [{ lineId: "a", isAparelho: true }], sentLineIds: ["a"], sentUnitPrices: [10] })).ok).toBe(false)
  })

  it("C: exige o pagamento escolhido e total igual ao valor (centavos exatos)", () => {
    const pe = { id: "mov-1", descricao: "Pix", valor: 150.1, createdAt: "2026-11-20T15:00:00.000Z" }
    expect(validarRetroativa({ ...baseForm, modo: "pagamento_existente" }, AGORA, null)).toMatchObject({ ok: false, field: "pagamentoExistente" })
    expect(validarRetroativa({ ...baseForm, modo: "pagamento_existente", pagamentoExistente: pe }, AGORA, null, { totalVenda: 150 }))
      .toMatchObject({ ok: false, field: "pagamentoExistente" })
    const r = buildComercialPayload(base({ retroativa: { ...baseForm, modo: "pagamento_existente", pagamentoExistente: pe }, totalVenda: 150.1 }))
    expect(r).toEqual({
      ok: true,
      comercial: {
        retroativa: {
          modo: "pagamento_existente", dataEfetivaVenda: "2026-11-20", justificativa: "Venda feita no papel",
          pagamentoExistente: { tipo: "movimentacao_financeira", id: "mov-1" },
        },
      },
    })
    expect(pagamentoDoVinculo(undefined, 150.1)).toEqual({ type: "pix", value: 150.1 })
    expect(pagamentoDoVinculo("dinheiro", 10)).toEqual({ type: "dinheiro", value: 10 })
  })

  it("rascunho: modo/horário voltam; sessão e pagamento escolhidos NÃO (reconsulta no servidor)", () => {
    const r = retroativaFormDoRascunho({ ...baseForm, modo: "regularizacao", horaOriginal: "11:30", sessao })
    expect(r).toMatchObject({ modo: "regularizacao", horaOriginal: "11:30" })
    expect(r && "sessao" in r).toBe(false)
    const c = retroativaFormDoRascunho({ ...baseForm, modo: "pagamento_existente", pagamentoExistente: { id: "x" }, formaPagamentoExistente: "dinheiro" })
    expect(c).toMatchObject({ modo: "pagamento_existente", formaPagamentoExistente: "dinheiro" })
    expect(c && "pagamentoExistente" in c).toBe(false)
  })
})

describe("usado como parte do pagamento — plano e pagamentos", () => {
  it("iPhone 13 por 2.500 com usado de 1.000: só 1.500 a receber", () => {
    expect(planoUsadoNaVenda(2500, 100_000)).toEqual({
      totalCentavos: 250_000, valorUsadoCentavos: 100_000, creditoAplicadoCentavos: 100_000, diferencaClienteCentavos: 0, aReceberCentavos: 150_000,
    })
  })

  it("usado vale mais que a compra: abate tudo e sobra a favor do cliente", () => {
    expect(planoUsadoNaVenda(800, 100_000)).toMatchObject({ creditoAplicadoCentavos: 80_000, diferencaClienteCentavos: 20_000, aReceberCentavos: 0 })
  })

  it("formas do restante somam exatamente o a receber (sem creditoVale)", () => {
    expect(pagamentosRestantesUsado(150_000, { pix: 1000, dinheiro: 500 })).toEqual({ ok: true, paymentBreakdown: { pix: 1000, dinheiro: 500 } })
    expect(pagamentosRestantesUsado(150_000, { pix: 1000 })).toMatchObject({ ok: false, field: "pagamentos" })
    expect(pagamentosRestantesUsado(0, {})).toEqual({ ok: true, paymentBreakdown: {} })
    expect(pagamentosRestantesUsado(100, { pix: Number.NaN })).toMatchObject({ ok: false })
  })

  it("valor em texto pt-BR e validação local do usado", () => {
    expect(centavosDoTexto("1.234,56")).toBe(123_456)
    expect(centavosDoTexto("1000")).toBe(100_000)
    expect(centavosDoTexto("abc")).toBeNull()
    const ok = { ...USADO_FORM_VAZIO, marca: "Apple", modelo: "iPhone 11", imei1: "356938035643809", valorAvaliado: "1.000,00" }
    expect(validarUsadoForm(ok)).toEqual({ ok: true, valorUsadoCentavos: 100_000 })
    expect(validarUsadoForm({ ...ok, imei1: "" })).toMatchObject({ ok: false, field: "imei1" })
    expect(validarUsadoForm({ ...ok, valorAvaliado: "0" })).toMatchObject({ ok: false, field: "valorAvaliado" })
    expect(validarUsadoForm({ ...ok, documentoOrigemTipo: "nota_fiscal" })).toMatchObject({ ok: false, field: "documentoOrigemNumero" })
  })
})

describe("usado — liquidação por lado (venda quitada × diferença a pagar ao cliente)", () => {
  it("usado vale mais e a diferença vai para Contas a Pagar: venda quitada E diferença pendente, sem pagamento", () => {
    const l = liquidacaoUsadoPrevia(planoUsadoNaVenda(2500, 300_000), "conta_pagar")
    expect(l).toEqual({ cliente: { status: "quitada", recebidoAgoraCentavos: 0, aPrazoCentavos: 0 }, loja: { status: "pendente_contas_a_pagar", valorCentavos: 50_000 } })
    const t = textosLiquidacaoUsado(l)
    expect(t.cliente).toBe("Venda quitada pelo cliente.")
    expect(t.loja?.replace(/\s/g, " ")).toMatch(/^Diferença a pagar ao cliente: R\$ 500,00 — pendente \(Contas a Pagar\)\./)
    expect(t.loja).toContain("Nenhum pagamento ao cliente foi feito")
  })

  it("diferença como crédito na loja e sem diferença", () => {
    expect(textosLiquidacaoUsado(liquidacaoUsadoPrevia(planoUsadoNaVenda(2500, 300_000), "credito_loja")).loja).toMatch(/creditada na loja/)
    expect(textosLiquidacaoUsado(liquidacaoUsadoPrevia(planoUsadoNaVenda(2500, 100_000), "conta_pagar"))).toEqual({ cliente: "Venda quitada pelo cliente.", loja: null })
  })

  it("cliente ainda deve (a prazo pelo motor): venda NÃO aparece quitada", () => {
    const t = textosLiquidacaoUsado({
      cliente: { status: "saldo_a_prazo", recebidoAgoraCentavos: 50_000, aPrazoCentavos: 100_000 },
      loja: { status: "sem_diferenca", valorCentavos: 0, tituloId: null },
    })
    expect(t.cliente.replace(/\s/g, " ")).toBe("Venda com saldo do cliente a prazo: R$ 1.000,00 pendente em Contas a Receber.")
    expect(t.loja).toBeNull()
  })
})

describe("garantias por item — payload, migração e prévia", () => {
  const g = { duravel: true, contratualDias: 90 }

  it("lineIndex = índice no saleLines enviado; aparelho fica fora", () => {
    const cart: ComercialCartLine[] = [
      { lineId: "a" },
      { lineId: "ap", isAparelho: true, garantia: g },
      { lineId: "b", garantia: { ...g, fabricante: { texto: " Rede autorizada ", meses: 12 } } },
    ]
    const r = buildComercialPayload(base({ cart, sentLineIds: ["a", "ap", "b"], sentUnitPrices: [10, 100, 20], recursos: { retroativa: true, brindes: true, garantias: true } }))
    expect(r).toEqual({
      ok: true,
      comercial: { garantias: [{ lineIndex: 2, duravel: true, contratualDias: 90, fabricante: { texto: "Rede autorizada", meses: 12 } }] },
    })
  })

  it("recurso desligado ou dados inválidos: falha em vez de enviar", () => {
    const cart: ComercialCartLine[] = [{ lineId: "a", garantia: g }]
    expect(buildComercialPayload(base({ cart, sentLineIds: ["a"], sentUnitPrices: [10] }))).toMatchObject({ ok: false, field: "garantias" })
    const on = { retroativa: true, brindes: true, garantias: true }
    expect(buildComercialPayload(base({ cart: [{ lineId: "a", garantia: { ...g, contratualDias: 5000 } }], sentLineIds: ["a"], sentUnitPrices: [10], recursos: on })).ok).toBe(false)
    expect(buildComercialPayload(base({ cart: [{ lineId: "a", garantia: { ...g, fornecedor: { texto: "x", dias: 30 } } }], sentLineIds: ["a"], sentUnitPrices: [10], recursos: on })).ok).toBe(false)
    expect(buildComercialPayload(base({ cart, sentLineIds: [], sentUnitPrices: [], recursos: on })).ok).toBe(false)
  })

  it("migra detail.garantiaDias para contratualDias (com clamp)", () => {
    expect(garantiaInicialDaLinha(30)).toEqual({ duravel: true, contratualDias: 30 })
    expect(garantiaInicialDaLinha(undefined)).toEqual({ duravel: true, contratualDias: 0 })
    expect(garantiaInicialDaLinha(99999).contratualDias).toBe(1825)
  })

  it("prévia: início = entrega efetiva da retroativa, senão hoje; datas da calculadora do servidor", () => {
    expect(inicioGarantiaPrevia({ ativa: false, dataEfetivaVenda: "", dataEfetivaEntrega: "" }, AGORA)).toBe("2026-11-27")
    expect(inicioGarantiaPrevia({ ativa: true, dataEfetivaVenda: "2026-11-20", dataEfetivaEntrega: "" }, AGORA)).toBe("2026-11-20")
    expect(inicioGarantiaPrevia({ ativa: true, dataEfetivaVenda: "2026-11-20", dataEfetivaEntrega: "2026-11-22" }, AGORA)).toBe("2026-11-22")
    const p = previaGarantias([{ lineId: "a", descricao: "Capinha", garantia: { duravel: true, contratualDias: 30 } }], "2026-11-27")
    expect(p).toEqual([{ lineId: "a", descricao: "Capinha", legalDias: 90, contratualFim: "2026-12-27", coberturaFim: "2027-03-27" }])
    expect(textoGarantiasCupom(p)).toBe("Capinha — legal 90 dias; contratual até 27/12/2026; cobertura até 27/03/2027")
    expect(previaGarantias([{ lineId: "s", descricao: "Película", isServico: true, garantia: { duravel: false, contratualDias: 0 } }], "2026-11-27"))
      .toEqual([{ lineId: "s", descricao: "Película", legalDias: 30, contratualFim: null, coberturaFim: "2026-12-27" }])
  })

  it("garantia detalhada marca a característica 'Com garantia'", () => {
    const c = derivarCaracteristicas({ cart: [{ lineId: "a", garantia: g }], payments: [], retroativa: false, origemOrcamento: false })
    expect(c.comGarantia).toBe(true)
  })
})
