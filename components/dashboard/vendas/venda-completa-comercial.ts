/**
 * Venda Completa Enterprise — lógica comercial PURA (OMNI-COMMERCIAL-ENTERPRISE-EVOLUTION-001 · ADR-0026).
 *
 * - Características da venda NÃO são excludentes (crediário da loja ≠ cartão de crédito parcelado;
 *   garantia, pagamento misto, retroativa, brinde e "originada de orçamento" convivem).
 * - `buildComercialPayload` monta `sale.comercial` ({ retroativa?, brindes? }) espelhando a validação do
 *   servidor (`lib/comercial/venda/contrato.ts`) — o servidor continua sendo a autoridade.
 *
 * Sem React, sem I/O: testável em `venda-completa-comercial.test.ts`.
 */
import { diaCivilValidoV3, hojeNaLojaV3, somarDiasCivisV3 } from "@/lib/operacoes-v3/datas-operacionais-model"
import { RETROACTIVE_SALE_LIMIT_DEFAULT_DAYS, RETROACTIVE_SALE_LIMIT_MAX_DAYS } from "@/lib/capabilities-persistence-v1"
import type { SaleComercialRequest, SaleRegularizacaoOverrides } from "@/lib/operations-store"
import { parseBusinessDateTimeLocal } from "@/lib/pdv/trocas/troca-regularizacao-tempo"
import { reaisLegadoParaCentavos } from "@/lib/comercial/custos/money"
import {
  GARANTIA_CONTRATUAL_MAX_DIAS, GARANTIA_FABRICANTE_MAX_MESES, GARANTIA_FORNECEDOR_MAX_DIAS,
  calcularGarantiaItem, type GarantiaItemPedido,
} from "@/lib/comercial/garantias/contrato"

export const FUSO_COMERCIAL = "America/Sao_Paulo"

export const RETROATIVA_CENARIO_A_TEXTO =
  "A venda será registrada hoje, no caixa de hoje. A data efetiva vale para a competência comercial (relatório comercial); recebimento e garantia contam a partir de hoje, sem reduzir o prazo do consumidor."

export const JUSTIFICATIVA_MIN = 10
export const JUSTIFICATIVA_MAX = 300
export const BRINDE_MOTIVO_MIN = 3
export const BRINDE_MOTIVO_MAX = 160

/** Marca de brinde numa linha do carrinho (preço original guardado para desfazer). */
export type BrindeLinha = {
  motivo: string; precoOriginal: number; descontoOriginal: number
  /** Cortesia do aparelho desta linha do carrinho (com IMEI ou sem IMEI). */
  aparelhoLineId?: string
}

/** Recorte da linha do carrinho que a lógica comercial precisa. */
export type ComercialCartLine = {
  lineId: string
  isAvulso?: boolean
  /** Aparelho individualizado (IMEI). */
  isAparelho?: boolean
  /** Serviço (não é produto de estoque). */
  isServico?: boolean
  garantiaDias?: number
  brinde?: BrindeLinha
  /** Garantia detalhada do item (recurso `sales.detailedWarranty`); nunca em aparelho por IMEI. */
  garantia?: GarantiaLinha
}

/** Garantia detalhada guardada na linha do carrinho (sem `lineIndex`: ele vem do envio). */
export type GarantiaLinha = Omit<GarantiaItemPedido, "lineIndex">

/** Espelho da validação do servidor (`validarGarantiasPedido`) para uma linha. Puro. */
export function validarGarantiaLinha(g: GarantiaLinha): { ok: true; garantia: GarantiaLinha } | ComercialFalha {
  const f = (error: string): ComercialFalha => ({ ok: false, error, field: "garantias" })
  if (typeof g.duravel !== "boolean") return f("Informe se o item é durável (90 dias) ou não durável (30 dias).")
  if (!Number.isInteger(g.contratualDias) || g.contratualDias < 0 || g.contratualDias > GARANTIA_CONTRATUAL_MAX_DIAS) {
    return f(`Prazo contratual deve ser de 0 a ${GARANTIA_CONTRATUAL_MAX_DIAS} dias.`)
  }
  const out: GarantiaLinha = { duravel: g.duravel, contratualDias: g.contratualDias, ...(g.tipo === "peca" ? { tipo: "peca" as const } : {}) }
  if (g.fabricante) {
    const texto = g.fabricante.texto.trim()
    if (texto.length < 2 || !Number.isInteger(g.fabricante.meses) || g.fabricante.meses < 1 || g.fabricante.meses > GARANTIA_FABRICANTE_MAX_MESES) {
      return f("Garantia do fabricante: informe o texto e os meses (1 a 120) conforme o fabricante.")
    }
    out.fabricante = { texto, meses: g.fabricante.meses }
  }
  if (g.fornecedor) {
    const texto = g.fornecedor.texto.trim()
    if (texto.length < 2 || !Number.isInteger(g.fornecedor.dias) || g.fornecedor.dias < 1 || g.fornecedor.dias > GARANTIA_FORNECEDOR_MAX_DIAS) {
      return f("Cobertura do fornecedor: informe o texto e os dias (1 a 1825).")
    }
    out.fornecedor = { texto, dias: g.fornecedor.dias }
  }
  return { ok: true, garantia: out }
}

/** Garantia nova a partir da linha: migra `detail.garantiaDias` legado para `contratualDias`. */
export function garantiaInicialDaLinha(garantiaDiasLegado: number | undefined): GarantiaLinha {
  const d = typeof garantiaDiasLegado === "number" && Number.isFinite(garantiaDiasLegado) ? Math.trunc(garantiaDiasLegado) : 0
  return { duravel: true, contratualDias: Math.min(Math.max(d, 0), GARANTIA_CONTRATUAL_MAX_DIAS) }
}

/**
 * Início da contagem para a PRÉVIA (o servidor decide o definitivo): entrega efetiva da retroativa
 * (ou a data efetiva da venda), senão hoje no fuso da loja.
 */
export function inicioGarantiaPrevia(retroativa: Pick<RetroativaForm, "ativa" | "dataEfetivaVenda" | "dataEfetivaEntrega">, agora: Date): string {
  if (retroativa.ativa) {
    const entrega = retroativa.dataEfetivaEntrega.trim()
    if (diaCivilValidoV3(entrega)) return entrega
    if (diaCivilValidoV3(retroativa.dataEfetivaVenda.trim())) return retroativa.dataEfetivaVenda.trim()
  }
  return hojeNaLojaV3(agora, FUSO_COMERCIAL)
}

export type GarantiaPrevia = { lineId: string; descricao: string; legalDias: number; contratualFim: string | null; coberturaFim: string }

/** Prévia das datas (mesma calculadora do servidor) para o resumo e o comprovante. Puro. */
export function previaGarantias(
  cart: ReadonlyArray<Pick<ComercialCartLine, "lineId" | "isAparelho" | "isServico" | "garantia"> & { descricao: string }>,
  inicio: string,
): GarantiaPrevia[] {
  const out: GarantiaPrevia[] = []
  for (const l of cart) {
    if (!l.garantia || l.isAparelho) continue
    const v = validarGarantiaLinha(l.garantia)
    if (!v.ok) continue
    const c = calcularGarantiaItem({
      inicio, duravel: v.garantia.duravel, contratualDias: v.garantia.contratualDias,
      tipo: l.isServico ? "servico" : v.garantia.tipo === "peca" ? "peca" : "produto",
    })
    out.push({ lineId: l.lineId, descricao: l.descricao, legalDias: c.legal.dias, contratualFim: c.contratualFim, coberturaFim: c.coberturaFim })
  }
  return out
}

/** Texto curto para o comprovante: "Item — legal 90 dias; contratual até X; cobertura até Y". */
export function textoGarantiasCupom(previas: readonly GarantiaPrevia[]): string {
  return previas
    .map((p) => `${p.descricao} — legal ${p.legalDias} dias${p.contratualFim ? `; contratual até ${diaBr(p.contratualFim)}` : ""}; cobertura até ${diaBr(p.coberturaFim)}`)
    .join(" · ")
}

export const RETROATIVA_CENARIO_B_TEXTO =
  "Venda e pagamento aconteceram na data efetiva. A venda é lançada na sessão de caixa ORIGINAL (já fechada) como ajuste auditado: o fechamento original não muda e o caixa de hoje não recebe este valor. Aparelho por IMEI não é regularizado."

export const RETROATIVA_CENARIO_C_TEXTO =
  "O pagamento já está registrado no Financeiro. A venda é registrada hoje e vinculada a essa entrada: nenhuma entrada nova é criada e o caixa de hoje não recebe este valor."

export type ModoRetroativaUi = "pagamento_hoje" | "regularizacao" | "pagamento_existente"

export const MODOS_RETROATIVA: ReadonlyArray<{ modo: ModoRetroativaUi; label: string; texto: string }> = [
  { modo: "pagamento_hoje", label: "Pagamento hoje", texto: RETROATIVA_CENARIO_A_TEXTO },
  { modo: "regularizacao", label: "Venda e pagamento na data efetiva (regularização)", texto: RETROATIVA_CENARIO_B_TEXTO },
  { modo: "pagamento_existente", label: "Pagamento já registrado", texto: RETROATIVA_CENARIO_C_TEXTO },
]

/** Sessão de caixa FECHADA escolhida para a regularização (cenário B). */
export type SessaoFechadaOpcao = { id: string; abertaEm: string; fechadaEm: string; operador?: string | null; terminalId?: string | null }

/** Entrada financeira já registrada escolhida para o vínculo (cenário C). */
export type PagamentoExistenteOpcao = { id: string; descricao: string; valor: number; createdAt: string; carteira?: string | null }

/** Forma do pagamento já registrado (para o rótulo/características da venda; o valor é o da entrada). */
export type FormaPagamentoExistente = "dinheiro" | "pix" | "cartao_debito" | "cartao_credito"
export const FORMAS_PAGAMENTO_EXISTENTE: ReadonlyArray<{ forma: FormaPagamentoExistente; label: string }> = [
  { forma: "pix", label: "PIX" },
  { forma: "dinheiro", label: "Dinheiro" },
  { forma: "cartao_debito", label: "Cartão débito" },
  { forma: "cartao_credito", label: "Cartão crédito" },
]

export type RetroativaForm = {
  ativa: boolean
  dataEfetivaVenda: string
  dataEfetivaEntrega: string
  justificativa: string
  /** Ausente = "pagamento_hoje" (cenário A, rascunhos antigos). */
  modo?: ModoRetroativaUi
  /** Cenário B: horário original da venda (`HH:mm`, fuso da loja). */
  horaOriginal?: string
  /** Cenário B: sessão original fechada. */
  sessao?: SessaoFechadaOpcao | null
  /** Cenário C: entrada financeira a vincular. */
  pagamentoExistente?: PagamentoExistenteOpcao | null
  /** Cenário C: forma em que o pagamento foi recebido. */
  formaPagamentoExistente?: FormaPagamentoExistente
}

export function modoRetroativa(form: Pick<RetroativaForm, "modo">): ModoRetroativaUi {
  return form.modo === "regularizacao" || form.modo === "pagamento_existente" ? form.modo : "pagamento_hoje"
}

export const RETROATIVA_FORM_VAZIA: RetroativaForm = {
  ativa: false,
  dataEfetivaVenda: "",
  dataEfetivaEntrega: "",
  justificativa: "",
}

/** Lê a retroativa de um rascunho local (dado não confiável): forma inválida = nada. */
export function retroativaFormDoRascunho(raw: unknown): RetroativaForm | null {
  if (!raw || typeof raw !== "object") return null
  const o = raw as Record<string, unknown>
  const s = (v: unknown) => (typeof v === "string" ? v : "")
  const form: RetroativaForm = {
    ativa: o.ativa === true,
    dataEfetivaVenda: s(o.dataEfetivaVenda).slice(0, 10),
    dataEfetivaEntrega: s(o.dataEfetivaEntrega).slice(0, 10),
    justificativa: s(o.justificativa).slice(0, JUSTIFICATIVA_MAX),
  }
  // B/C: só o modo, o horário e a forma voltam do rascunho. Sessão e pagamento escolhidos são
  // reconsultados no servidor (podem ter mudado: entrada vinculada por outra venda, etc.).
  if (o.modo === "regularizacao" || o.modo === "pagamento_existente") form.modo = o.modo
  if (form.modo === "regularizacao" && /^\d{2}:\d{2}$/.test(s(o.horaOriginal))) form.horaOriginal = s(o.horaOriginal)
  if (form.modo === "pagamento_existente" && FORMAS_PAGAMENTO_EXISTENTE.some((f) => f.forma === o.formaPagamentoExistente)) {
    form.formaPagamentoExistente = o.formaPagamentoExistente as FormaPagamentoExistente
  }
  return form
}

export type ComercialFalha = { ok: false; error: string; field?: string }

// ── Brindes ──────────────────────────────────────────────────────────────────

/** Brinde só em produto do estoque: nunca avulso, aparelho por IMEI ou serviço. */
export function linhaPodeSerBrinde(line: Pick<ComercialCartLine, "isAvulso" | "isAparelho" | "isServico">): boolean {
  return line.isAvulso !== true && line.isAparelho !== true && line.isServico !== true
}

/** Liga o brinde: preço 0 e desconto 0, guardando os originais. Idempotente. */
export function aplicarBrinde<T extends { price: number; discountPct: number; brinde?: BrindeLinha }>(line: T): T {
  if (line.brinde) return line
  return { ...line, price: 0, discountPct: 0, brinde: { motivo: "", precoOriginal: line.price, descontoOriginal: line.discountPct } }
}

/** Desliga o brinde: restaura preço e desconto originais. */
export function removerBrinde<T extends { price: number; discountPct: number; brinde?: BrindeLinha }>(line: T): T {
  if (!line.brinde) return line
  const { brinde, ...rest } = line
  return { ...(rest as T), price: brinde.precoOriginal, discountPct: brinde.descontoOriginal }
}

// ── Retroativa ───────────────────────────────────────────────────────────────

/** `limiteDias` do override `sales.retroactive` (null = default do servidor). */
export function limiteDiasDoOverride(override: unknown): number | null {
  if (!override || typeof override !== "object") return null
  const v = (override as { limiteDias?: unknown }).limiteDias
  return typeof v === "number" && Number.isFinite(v) ? v : null
}

/** Mesmo clamp do servidor: [1, 365], default 30. */
export function limiteDiasEfetivo(limiteDias: number | null | undefined): number {
  return Math.min(Math.max(limiteDias ?? RETROACTIVE_SALE_LIMIT_DEFAULT_DAYS, 1), RETROACTIVE_SALE_LIMIT_MAX_DAYS)
}

/** Faixa aceita no fuso da loja: venda em [hoje − limite, ontem]; entrega até hoje. */
export function limitesRetroativa(agora: Date, limiteDias: number | null | undefined) {
  const hoje = hojeNaLojaV3(agora, FUSO_COMERCIAL)
  const limite = limiteDiasEfetivo(limiteDias)
  return { hoje, ontem: somarDiasCivisV3(hoje, -1), minVenda: somarDiasCivisV3(hoje, -limite), limiteDias: limite }
}

/** Contexto da venda para B/C (aparelho no carrinho, total). Ausente = só os campos do formulário. */
export type RetroativaContextoVenda = { temAparelho?: boolean; totalVenda?: number }

export type RetroativaValidada = {
  ok: true
  retroativa: NonNullable<SaleComercialRequest["retroativa"]>
  /** Só no cenário B: instante e sessão originais do registro. */
  regularizacao?: SaleRegularizacaoOverrides
}

const brlTexto = (centavos: number) =>
  new Intl.NumberFormat("pt-BR", { style: "currency", currency: "BRL" }).format(centavos / 100)

export function validarRetroativa(
  form: RetroativaForm,
  agora: Date,
  limiteDias: number | null | undefined,
  ctx: RetroativaContextoVenda = {},
): RetroativaValidada | ComercialFalha {
  const { hoje, minVenda, limiteDias: limite } = limitesRetroativa(agora, limiteDias)
  const venda = form.dataEfetivaVenda.trim()
  if (!diaCivilValidoV3(venda)) return { ok: false, error: "Informe a data efetiva da venda.", field: "dataEfetivaVenda" }
  if (venda >= hoje) {
    return { ok: false, error: "A data efetiva precisa ser anterior a hoje. Para hoje, registre a venda normalmente.", field: "dataEfetivaVenda" }
  }
  if (venda < minVenda) return { ok: false, error: `A loja permite registrar vendas de até ${limite} dias atrás.`, field: "dataEfetivaVenda" }
  const entrega = form.dataEfetivaEntrega.trim()
  if (entrega && (!diaCivilValidoV3(entrega) || entrega < venda || entrega > hoje)) {
    return { ok: false, error: "A entrega efetiva deve estar entre a data da venda e hoje.", field: "dataEfetivaEntrega" }
  }
  const justificativa = form.justificativa.trim().slice(0, JUSTIFICATIVA_MAX)
  if (justificativa.length < JUSTIFICATIVA_MIN) {
    return { ok: false, error: `Justifique o registro retroativo (mínimo ${JUSTIFICATIVA_MIN} caracteres).`, field: "justificativa" }
  }
  const comum = { dataEfetivaVenda: venda, ...(entrega ? { dataEfetivaEntrega: entrega } : {}), justificativa }
  const modo = modoRetroativa(form)

  if (modo === "regularizacao") {
    // Espelho de `validarComercialVenda` (servidor): sem aparelho, sessão fechada, horário no dia e na sessão.
    if (ctx.temAparelho) {
      return { ok: false, error: "Venda de aparelho não é regularizada em caixa antigo: use \"Pagamento hoje\" (a garantia conta da entrega efetiva).", field: "modo" }
    }
    const hora = (form.horaOriginal ?? "").trim()
    const parsed = /^\d{2}:\d{2}$/.test(hora) ? parseBusinessDateTimeLocal(`${venda}T${hora}`, FUSO_COMERCIAL) : null
    if (!parsed || !parsed.ok || parsed.dia !== venda) return { ok: false, error: "Informe o horário original da venda.", field: "horaOriginal" }
    const sessao = form.sessao
    if (!sessao?.id) return { ok: false, error: "Selecione a sessão de caixa (já fechada) em que a venda foi recebida.", field: "sessao" }
    const abre = Date.parse(sessao.abertaEm)
    const fecha = Date.parse(sessao.fechadaEm)
    if (!Number.isFinite(abre) || !Number.isFinite(fecha) || parsed.timestampMs < abre || parsed.timestampMs > fecha) {
      return { ok: false, error: "O horário informado está fora do período da sessão de caixa selecionada.", field: "horaOriginal" }
    }
    return { ok: true, retroativa: { modo, ...comum }, regularizacao: { at: parsed.iso, sessaoId: sessao.id } }
  }

  if (modo === "pagamento_existente") {
    const pe = form.pagamentoExistente
    if (!pe?.id) return { ok: false, error: "Selecione o pagamento já registrado a vincular.", field: "pagamentoExistente" }
    if (ctx.totalVenda !== undefined) {
      const total = reaisLegadoParaCentavos(ctx.totalVenda)
      const valor = reaisLegadoParaCentavos(pe.valor)
      if (total !== valor) {
        return {
          ok: false,
          error: `O total da venda (${brlTexto(total)}) precisa ser igual ao pagamento escolhido (${brlTexto(valor)}).`,
          field: "pagamentoExistente",
        }
      }
    }
    return { ok: true, retroativa: { modo, ...comum, pagamentoExistente: { tipo: "movimentacao_financeira", id: pe.id } } }
  }

  // Cenário A: venda registrada agora, no caixa de hoje; a data efetiva é competência comercial.
  return { ok: true, retroativa: { modo: "pagamento_hoje", ...comum } }
}

// ── Payload ──────────────────────────────────────────────────────────────────

export type BuildComercialInput = {
  cart: readonly ComercialCartLine[]
  /** `lineId` de cada linha EXATAMENTE na ordem do `saleLines` enviado ao motor. */
  sentLineIds: readonly string[]
  /** `unitPrice` de cada linha enviada (mesma ordem de `sentLineIds`). */
  sentUnitPrices: readonly number[]
  retroativa: RetroativaForm
  recursos: { retroativa: boolean; brindes: boolean; /** `sales.detailedWarranty` operacional. */ garantias?: boolean }
  podeRetroativa: boolean
  agora: Date
  limiteDias: number | null | undefined
  /** Total da venda (reais) — cenário C exige igualdade com a entrada vinculada. */
  totalVenda?: number
}

/**
 * `sale.comercial` da venda, ou `undefined` (venda comum: nenhum campo novo no corpo).
 * `lineIndex` aponta para o índice da linha no `saleLines` REALMENTE enviado.
 */
export function buildComercialPayload(
  input: BuildComercialInput,
): { ok: true; comercial?: SaleComercialRequest; regularizacao?: SaleRegularizacaoOverrides } | ComercialFalha {
  const comercial: SaleComercialRequest = {}
  let regularizacao: SaleRegularizacaoOverrides | undefined

  const comBrinde = input.cart.filter((l) => l.brinde)
  if (comBrinde.length > 0) {
    if (!input.recursos.brindes) return { ok: false, error: "Brindes estão desligados nesta unidade. Remova a marcação de brinde." }
    const brindes: NonNullable<SaleComercialRequest["brindes"]> = []
    for (const line of comBrinde) {
      if (!linhaPodeSerBrinde(line)) {
        return { ok: false, error: "Brinde precisa ser um produto do estoque (não avulso, serviço nem aparelho por IMEI).", field: "brindes" }
      }
      const motivo = (line.brinde?.motivo ?? "").trim().slice(0, BRINDE_MOTIVO_MAX)
      if (motivo.length < BRINDE_MOTIVO_MIN) return { ok: false, error: "Informe o motivo do brinde (mínimo 3 caracteres).", field: "brindes" }
      const lineIndex = input.sentLineIds.indexOf(line.lineId)
      if (lineIndex < 0) return { ok: false, error: "Linha do brinde não está entre os itens enviados.", field: "brindes" }
      if (input.sentUnitPrices[lineIndex] !== 0) {
        return { ok: false, error: "Brinde é entregue sem cobrança: o preço da linha deve ser zero.", field: "brindes" }
      }
      const aparelhoLineId = line.brinde?.aparelhoLineId
      const aparelhoLineIndex = aparelhoLineId ? input.sentLineIds.indexOf(aparelhoLineId) : -1
      if (aparelhoLineId && aparelhoLineIndex < 0) return { ok: false, error: "O aparelho da cortesia não está mais na venda. Escolha outro aparelho ou remova o vínculo.", field: "brindes" }
      brindes.push({ lineIndex, motivo, ...(aparelhoLineIndex >= 0 ? { aparelhoLineIndex } : {}) })
    }
    comercial.brindes = brindes
  }

  if (input.retroativa.ativa) {
    if (!input.recursos.retroativa) return { ok: false, error: "Venda retroativa está desligada nesta unidade." }
    if (!input.podeRetroativa) return { ok: false, error: "Somente gerente ou proprietário registra venda retroativa." }
    const r = validarRetroativa(input.retroativa, input.agora, input.limiteDias, {
      temAparelho: input.cart.some((l) => l.isAparelho === true),
      totalVenda: input.totalVenda,
    })
    if (!r.ok) return r
    comercial.retroativa = r.retroativa
    regularizacao = r.regularizacao
  }

  // Garantias por item (recurso `sales.detailedWarranty`): `lineIndex` no `saleLines` REALMENTE enviado.
  const comGarantia = input.cart.filter((l) => l.garantia && l.isAparelho !== true)
  if (comGarantia.length > 0) {
    if (input.recursos.garantias !== true) {
      return { ok: false, error: "Garantias por item estão desligadas nesta unidade. Remova as garantias detalhadas.", field: "garantias" }
    }
    const garantias: GarantiaItemPedido[] = []
    for (const line of comGarantia) {
      const lineIndex = input.sentLineIds.indexOf(line.lineId)
      if (lineIndex < 0) return { ok: false, error: "Linha da garantia não está entre os itens enviados.", field: "garantias" }
      const v = validarGarantiaLinha(line.garantia!)
      if (!v.ok) return v
      garantias.push({ lineIndex, ...v.garantia })
    }
    comercial.garantias = garantias.sort((a, b) => a.lineIndex - b.lineIndex)
  }

  if (!comercial.brindes && !comercial.retroativa && !comercial.garantias) return { ok: true }
  return regularizacao ? { ok: true, comercial, regularizacao } : { ok: true, comercial }
}

/**
 * Cenário C: a venda é paga INTEIRA pela entrada vinculada — uma única forma à vista com o total
 * (o motor confere a soma e liga a entrada em vez de criar outra). Sem a prazo, carnê ou vale.
 */
export function pagamentoDoVinculo(forma: FormaPagamentoExistente | undefined, total: number): { type: FormaPagamentoExistente; value: number } {
  return { type: forma ?? "pix", value: Math.round(total * 100) / 100 }
}

// ── Usado como parte do pagamento (recurso `sales.tradeIn`) ─────────────────

/**
 * Plano da negociação (espelho de `planoNegociacao` do servidor), em centavos inteiros:
 * o usado abate até o total da venda; a sobra fica a favor do cliente; o resto é o que ele paga.
 */
export function planoUsadoNaVenda(totalVendaReais: number, valorUsadoCentavos: number) {
  const totalCentavos = reaisLegadoParaCentavos(totalVendaReais)
  const usado = Number.isSafeInteger(valorUsadoCentavos) && valorUsadoCentavos > 0 ? valorUsadoCentavos : 0
  const creditoAplicadoCentavos = Math.min(totalCentavos, usado)
  return {
    totalCentavos,
    valorUsadoCentavos: usado,
    creditoAplicadoCentavos,
    diferencaClienteCentavos: usado - creditoAplicadoCentavos,
    aReceberCentavos: totalCentavos - creditoAplicadoCentavos,
  }
}

export type FormaRestanteUsado = "dinheiro" | "pix" | "cartaoDebito" | "cartaoCredito"
export const FORMAS_RESTANTE_USADO: ReadonlyArray<{ forma: FormaRestanteUsado; label: string }> = [
  { forma: "pix", label: "PIX" },
  { forma: "dinheiro", label: "Dinheiro" },
  { forma: "cartaoDebito", label: "Cartão débito" },
  { forma: "cartaoCredito", label: "Cartão crédito" },
]

/**
 * `paymentBreakdown` do restante (SEM `creditoVale` — o servidor calcula o crédito do usado).
 * As formas precisam somar exatamente o "a receber" do plano; vazio quando o usado cobre tudo.
 */
export function pagamentosRestantesUsado(
  aReceberCentavos: number,
  valores: Partial<Record<FormaRestanteUsado, number>>,
): { ok: true; paymentBreakdown: Partial<Record<FormaRestanteUsado, number>> } | ComercialFalha {
  const paymentBreakdown: Partial<Record<FormaRestanteUsado, number>> = {}
  let soma = 0
  for (const { forma } of FORMAS_RESTANTE_USADO) {
    const v = valores[forma]
    if (v === undefined || v === 0) continue
    if (!Number.isFinite(v) || v < 0) return { ok: false, error: "Valor de pagamento inválido.", field: forma }
    const c = reaisLegadoParaCentavos(v)
    if (c <= 0) continue
    paymentBreakdown[forma] = c / 100
    soma += c
  }
  if (soma !== aReceberCentavos) {
    return { ok: false, error: `As formas de pagamento devem somar ${brlTexto(aReceberCentavos)} (informado: ${brlTexto(soma)}).`, field: "pagamentos" }
  }
  return { ok: true, paymentBreakdown }
}

/**
 * Liquidação da negociação por lado (espelho de `LiquidacaoNegociacao` do servidor):
 * cliente (venda quitada ou com saldo a prazo em Contas a Receber) × loja (diferença devida ao cliente).
 */
export type LiquidacaoUsado = {
  cliente: { status: "quitada" | "saldo_a_prazo"; recebidoAgoraCentavos: number; aPrazoCentavos: number }
  loja: { status: "sem_diferenca" | "credito_loja" | "pendente_contas_a_pagar"; valorCentavos: number; tituloId?: string | null }
}

/** Prévia na tela (o restante da negociação é sempre à vista nesta tela; o servidor devolve a situação real). */
export function liquidacaoUsadoPrevia(
  plano: Pick<ReturnType<typeof planoUsadoNaVenda>, "aReceberCentavos" | "diferencaClienteCentavos">,
  destino: UsadoForm["diferencaAFavorDoCliente"],
): LiquidacaoUsado {
  const d = plano.diferencaClienteCentavos
  return {
    cliente: { status: "quitada", recebidoAgoraCentavos: plano.aReceberCentavos, aPrazoCentavos: 0 },
    loja: d <= 0
      ? { status: "sem_diferenca", valorCentavos: 0 }
      : { status: destino === "conta_pagar" ? "pendente_contas_a_pagar" : "credito_loja", valorCentavos: d },
  }
}

/**
 * Textos da liquidação para a tela e o cupom. Separa SEMPRE o lado do cliente (venda quitada) do lado
 * da loja (diferença a pagar ao cliente pendente em Contas a Pagar) — nunca sugere pagamento feito.
 */
export function textosLiquidacaoUsado(l: LiquidacaoUsado): { cliente: string; loja: string | null } {
  const cliente = l.cliente.status === "saldo_a_prazo"
    ? `Venda com saldo do cliente a prazo: ${brlTexto(l.cliente.aPrazoCentavos)} pendente em Contas a Receber.`
    : "Venda quitada pelo cliente."
  const loja = l.loja.status === "pendente_contas_a_pagar"
    ? `Diferença a pagar ao cliente: ${brlTexto(l.loja.valorCentavos)} — pendente (Contas a Pagar). Nenhum pagamento ao cliente foi feito nesta venda; o pagamento é feito no Financeiro.`
    : l.loja.status === "credito_loja"
      ? `Diferença a favor do cliente: ${brlTexto(l.loja.valorCentavos)} — creditada na loja (saldo do cliente).`
      : null
  return { cliente, loja }
}

export const DOC_ORIGEM_USADO = [
  { tipo: "declaracao_procedencia", label: "Declaração de procedência" },
  { tipo: "nota_fiscal", label: "Nota fiscal" },
  { tipo: "recibo", label: "Recibo" },
  { tipo: "outro", label: "Outro" },
] as const
export type DocOrigemUsado = (typeof DOC_ORIGEM_USADO)[number]["tipo"]

export const CONDICOES_USADO = [
  { condicao: "usado", label: "Usado" },
  { condicao: "seminovo", label: "Seminovo" },
  { condicao: "recondicionado", label: "Recondicionado" },
  { condicao: "novo_aberto", label: "Novo (caixa aberta)" },
  { condicao: "novo_lacrado", label: "Novo lacrado" },
] as const
export type CondicaoUsado = (typeof CONDICOES_USADO)[number]["condicao"]

export type UsadoForm = {
  marca: string
  modelo: string
  armazenamento: string
  cor: string
  condicao: CondicaoUsado
  imei1: string
  serial: string
  /** Checklist livre da avaliação (tela, bateria, câmeras, botões…). */
  checklist: string
  observacoes: string
  /** Valor avaliado em reais (texto do input; aceita "1.234,56"). */
  valorAvaliado: string
  documentoOrigemTipo: DocOrigemUsado
  documentoOrigemNumero: string
  diferencaAFavorDoCliente: "credito_loja" | "conta_pagar"
}

export const USADO_FORM_VAZIO: UsadoForm = {
  marca: "", modelo: "", armazenamento: "", cor: "", condicao: "usado", imei1: "", serial: "", checklist: "", observacoes: "",
  valorAvaliado: "", documentoOrigemTipo: "declaracao_procedencia", documentoOrigemNumero: "", diferencaAFavorDoCliente: "credito_loja",
}

/** Texto "1.234,56" / "1234.56" → centavos inteiros; null quando inválido. */
export function centavosDoTexto(raw: string): number | null {
  const s = raw.trim().replace(/^R\$\s*/i, "")
  if (!s) return null
  const norm = s.includes(",") ? s.replace(/\./g, "").replace(",", ".") : s
  if (!/^\d+(\.\d{1,2})?$/.test(norm)) return null
  const [int, frac = ""] = norm.split(".")
  const c = Number(int) * 100 + Number((frac + "00").slice(0, 2))
  return Number.isSafeInteger(c) ? c : null
}

export const VALOR_MAXIMO_USADO_CENTAVOS = 20_000_000

/** Validação local do usado (o servidor revalida: IMEI por Luhn, cliente com CPF, política de aprovação). */
export function validarUsadoForm(form: UsadoForm): { ok: true; valorUsadoCentavos: number } | ComercialFalha {
  if (!form.marca.trim()) return { ok: false, error: "Informe a marca do usado.", field: "marca" }
  if (!form.modelo.trim()) return { ok: false, error: "Informe o modelo do usado.", field: "modelo" }
  if (!form.imei1.trim() && !form.serial.trim()) {
    return { ok: false, error: "Informe o IMEI ou o número de série do usado.", field: "imei1" }
  }
  const centavos = centavosDoTexto(form.valorAvaliado) ?? 0
  if (centavos <= 0) return { ok: false, error: "Informe o valor avaliado do usado.", field: "valorAvaliado" }
  if (centavos > VALOR_MAXIMO_USADO_CENTAVOS) return { ok: false, error: "Valor avaliado acima do limite (R$ 200.000,00).", field: "valorAvaliado" }
  if (form.documentoOrigemTipo !== "declaracao_procedencia" && !form.documentoOrigemNumero.trim()) {
    return { ok: false, error: "Informe o número do documento de origem do usado.", field: "documentoOrigemNumero" }
  }
  return { ok: true, valorUsadoCentavos: centavos }
}

// ── Características (chips) ─────────────────────────────────────────────────

export type CaracteristicasVendaCompleta = {
  crediarioLoja: boolean
  cartaoCredito: boolean
  comGarantia: boolean
  pagamentoMisto: boolean
  retroativa: boolean
  comBrinde: boolean
  origemOrcamento: boolean
}

export function derivarCaracteristicas(input: {
  cart: readonly ComercialCartLine[]
  /** Formas de pagamento (vazio antes do modal de pagamento). */
  payments: readonly { type: string; value: number }[]
  retroativa: boolean
  origemOrcamento: boolean
}): CaracteristicasVendaCompleta {
  const pagas = input.payments.filter((p) => Number.isFinite(p.value) && p.value > 0)
  const tipos = new Set(pagas.map((p) => p.type))
  return {
    // Crediário da loja (a prazo/carnê) NUNCA se confunde com parcelamento no cartão.
    crediarioLoja: tipos.has("a_prazo") || tipos.has("carne"),
    cartaoCredito: tipos.has("cartao_credito"),
    comGarantia: input.cart.some((l) => l.isAparelho === true || (l.garantiaDias ?? 0) > 0 || !!l.garantia),
    pagamentoMisto: tipos.size > 1,
    retroativa: input.retroativa,
    comBrinde: input.cart.some((l) => !!l.brinde),
    origemOrcamento: input.origemOrcamento,
  }
}

const ROTULOS: { key: keyof CaracteristicasVendaCompleta; label: string }[] = [
  { key: "crediarioLoja", label: "A prazo (crediário da loja)" },
  { key: "cartaoCredito", label: "Cartão de crédito" },
  { key: "pagamentoMisto", label: "Pagamento misto" },
  { key: "comGarantia", label: "Com garantia" },
  { key: "retroativa", label: "Retroativa" },
  { key: "comBrinde", label: "Com brinde" },
  { key: "origemOrcamento", label: "Originada de orçamento" },
]

export function rotulosCaracteristicas(c: CaracteristicasVendaCompleta): string[] {
  return ROTULOS.filter((r) => c[r.key]).map((r) => r.label)
}

/** `YYYY-MM-DD` → `DD/MM/AAAA` (texto cru quando inválido). */
export function diaBr(dia: string): string {
  return diaCivilValidoV3(dia) ? `${dia.slice(8, 10)}/${dia.slice(5, 7)}/${dia.slice(0, 4)}` : dia
}

/** Rótulo do cupom (o antigo "Tipo"): características combinadas; ausente = venda comum. */
export function rotuloTipoCupom(c: CaracteristicasVendaCompleta, dataEfetivaVenda?: string): string | undefined {
  const r = rotulosCaracteristicas(c).map((label) =>
    label === "Retroativa" && dataEfetivaVenda ? `Retroativa (data efetiva ${diaBr(dataEfetivaVenda)})` : label,
  )
  return r.length > 0 ? r.join(" · ") : undefined
}

/** Compat com `payload.enterprise.tipoVenda` legado ("comum" | "garantia" | "a_prazo" | "orcamento"). */
export function tipoVendaLegado(c: CaracteristicasVendaCompleta): "comum" | "garantia" | "a_prazo" | "orcamento" {
  if (c.origemOrcamento) return "orcamento"
  if (c.crediarioLoja) return "a_prazo"
  if (c.comGarantia) return "garantia"
  return "comum"
}
