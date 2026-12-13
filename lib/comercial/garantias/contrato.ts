/**
 * Garantias detalhadas por item da venda (OMNI-COMMERCIAL-ENTERPRISE-EVOLUTION-001 · VC-07).
 *
 * Módulo PURO (sem I/O, sem React): usado pelo contrato comercial da venda no servidor e pelo
 * editor da Venda Completa (pré-visualização). O servidor recalcula tudo; o cliente só informa.
 *
 * Modelo (mesma leitura de `lib/aparelhos/warranty.ts` — itens REQUEREM VALIDAÇÃO JURÍDICA,
 * ver docs/modules/APARELHOS.md):
 * - LEGAL (CDC art. 26): nunca opcional, nunca reduzida. Produto/serviço DURÁVEL 90 dias (inciso II);
 *   NÃO DURÁVEL 30 dias (inciso I). Conta da ENTREGA EFETIVA (§1º); vício oculto conta de quando o
 *   defeito ficar evidenciado (§3º) — por isso o prazo impresso é sempre "estimado".
 * - CONTRATUAL (CDC art. 50): complementar e ADITIVA. Leitura mais favorável ao consumidor: os
 *   prazos SOMAM — a contratual corre da entrega e a legal corre após o fim da contratual.
 * - FABRICANTE: informativa (texto + meses), nunca presumida e nunca estende/reduz a legal.
 * - FORNECEDOR: cobertura do fornecedor à loja (interna), informada ao cliente como referência;
 *   não é obrigação perante o consumidor e não altera nenhum prazo.
 * Aparelho por IMEI NÃO entra aqui: tem termo próprio (`AparelhoVenda`).
 *
 * Datas de calendário (America/Sao_Paulo). Contagem CC art. 132: exclui o dia do começo e inclui
 * o do vencimento → fim = início + N dias.
 */
import { addDaysKey, formatDateKeyBr, isDateKey } from "@/lib/aparelhos/warranty"

export const GARANTIA_LEGAL_DURAVEL_DIAS = 90 as const
export const GARANTIA_LEGAL_NAO_DURAVEL_DIAS = 30 as const
export const GARANTIA_CONTRATUAL_MAX_DIAS = 1825 as const
export const GARANTIA_FABRICANTE_MAX_MESES = 120 as const
export const GARANTIA_FORNECEDOR_MAX_DIAS = 1825 as const
export const GARANTIAS_MAX_ITENS = 100 as const

export const TEXTO_VICIO_OCULTO =
  "Prazo estimado não nega direito por vício oculto — CDC art. 26 §3º: o prazo começa quando o defeito ficar evidenciado."

/** produto = mercadoria · servico = mão de obra · peca = peça aplicada/vendida com serviço. */
export type TipoItemGarantia = "produto" | "servico" | "peca"

/** O que a venda informa (cliente → servidor). */
export type GarantiaItemPedido = {
  lineIndex: number
  duravel: boolean
  contratualDias: number
  fabricante?: { texto: string; meses: number }
  fornecedor?: { texto: string; dias: number }
  /** Só refina linha de produto como peça (ex.: peça vendida para o cliente aplicar). Serviço segue serviço. */
  tipo?: "peca"
}

/** O que o servidor grava em `payload.comercial.garantias[]` (canônico, calculado). */
export type GarantiaItemV1 = {
  lineIndex: number
  tipo: TipoItemGarantia
  descricao: string
  duravel: boolean
  /** Entrega efetiva (YYYY-MM-DD): início de toda contagem. */
  inicio: string
  legal: { dias: number; base: "CDC art. 26, I" | "CDC art. 26, II" }
  contratualDias: number
  /** Fim da contratual (null = sem adicional). */
  contratualFim: string | null
  /** Fim da legal na leitura somada (corre após a contratual). */
  legalFim: string
  /** Fim de toda a cobertura (contratual + legal). */
  coberturaFim: string
  totalDias: number
  fabricante?: { texto: string; meses: number }
  fornecedor?: { texto: string; dias: number }
  /** Textos imprimíveis — nunca negam direito legal. */
  textos: string[]
}

export type GarantiaCalculoEntrada = {
  inicio: string
  duravel: boolean
  contratualDias: number
  tipo?: TipoItemGarantia
  descricao?: string
  fabricante?: { texto: string; meses: number }
  fornecedor?: { texto: string; dias: number }
}

export function legalDiasDe(duravel: boolean): number {
  return duravel ? GARANTIA_LEGAL_DURAVEL_DIAS : GARANTIA_LEGAL_NAO_DURAVEL_DIAS
}

/** Classifica a linha da venda pelo `itemType` já existente (sem inventar categoria). */
export function tipoItemDaLinha(line: { itemType?: unknown; serviceId?: unknown }): TipoItemGarantia {
  if (line.itemType === "servico" || line.itemType === "ordem_servico" || (typeof line.serviceId === "string" && line.serviceId)) return "servico"
  return "produto"
}

/**
 * Calculadora pura. Lança em entrada inválida (o contrato valida antes; a UI também).
 * Fabricante e fornecedor NUNCA entram em `legalFim`/`coberturaFim`.
 */
export function calcularGarantiaItem(e: GarantiaCalculoEntrada): Omit<GarantiaItemV1, "lineIndex"> {
  if (!isDateKey(e.inicio)) throw new Error("inicio inválido")
  if (!Number.isInteger(e.contratualDias) || e.contratualDias < 0 || e.contratualDias > GARANTIA_CONTRATUAL_MAX_DIAS) {
    throw new Error("contratualDias inválido")
  }
  const legalDias = legalDiasDe(e.duravel)
  const base = e.duravel ? "CDC art. 26, II" as const : "CDC art. 26, I" as const
  const contratualFim = e.contratualDias > 0 ? addDaysKey(e.inicio, e.contratualDias) : null
  const totalDias = e.contratualDias + legalDias
  const coberturaFim = addDaysKey(e.inicio, totalDias)
  const tipo = e.tipo ?? "produto"
  const descricao = (e.descricao ?? "").trim().slice(0, 160)
  const objeto = tipo === "servico" ? "serviço" : tipo === "peca" ? "peça" : "produto"
  const natureza = e.duravel ? "durável" : "não durável"
  const textos: string[] = [
    `Garantia legal: ${legalDias} dias para ${objeto} ${natureza} (${base}), contados da entrega efetiva em ${formatDateKeyBr(e.inicio)}.`,
  ]
  if (contratualFim) {
    textos.push(
      `Garantia contratual (CDC art. 50): ${e.contratualDias} dias, complementar à legal, de ${formatDateKeyBr(e.inicio)} a ${formatDateKeyBr(contratualFim)}. ` +
      `A garantia legal corre após o fim da contratual: cobertura estimada até ${formatDateKeyBr(coberturaFim)}.`,
    )
  } else {
    textos.push(`Cobertura estimada até ${formatDateKeyBr(coberturaFim)}.`)
  }
  if (e.fabricante) {
    textos.push(
      `Garantia do fabricante (informativa): ${e.fabricante.texto} — ${e.fabricante.meses} ${e.fabricante.meses === 1 ? "mês" : "meses"}, ` +
      "conforme as condições do fabricante. Não substitui nem reduz a garantia legal.",
    )
  }
  if (e.fornecedor) {
    textos.push(
      `Cobertura do fornecedor à loja (informativa): ${e.fornecedor.texto} — ${e.fornecedor.dias} dias. Não altera os prazos acima perante o consumidor.`,
    )
  }
  textos.push(TEXTO_VICIO_OCULTO)
  return {
    tipo, descricao, duravel: e.duravel, inicio: e.inicio,
    legal: { dias: legalDias, base },
    contratualDias: e.contratualDias, contratualFim, legalFim: coberturaFim, coberturaFim, totalDias,
    ...(e.fabricante ? { fabricante: { ...e.fabricante } } : {}),
    ...(e.fornecedor ? { fornecedor: { ...e.fornecedor } } : {}),
    textos,
  }
}

// ─── Validação do pedido (usada pelo contrato comercial) ─────────────────────

export type GarantiaPedidoFail = { ok: false; status: number; code: string; error: string; field: string }

const fail = (status: number, code: string, error: string): GarantiaPedidoFail => ({ ok: false, status, code, error, field: "comercial.garantias" })
const txt = (v: unknown, max: number) => (typeof v === "string" ? v.trim().slice(0, max) : "")

type LinhaGarantiaLike = { name?: unknown; itemType?: unknown; serviceId?: unknown; deviceSale?: unknown }

/**
 * Valida `comercial.garantias` (lista bruta do cliente) contra as linhas da venda e devolve os
 * itens CANÔNICOS calculados a partir de `inicio` (entrega efetiva decidida pelo servidor).
 * Todas as recusas aqui são ESTRUTURAIS (dependem só do conteúdo da venda).
 */
export function validarGarantiasPedido(raw: unknown, lines: readonly LinhaGarantiaLike[], inicio: string):
  | { ok: true; garantias: GarantiaItemV1[] }
  | GarantiaPedidoFail {
  if (!Array.isArray(raw) || raw.length === 0 || raw.length > GARANTIAS_MAX_ITENS) {
    return fail(400, "GARANTIAS_INVALIDAS", "Lista de garantias por item inválida.")
  }
  const vistos = new Set<number>()
  const out: GarantiaItemV1[] = []
  for (const g of raw as unknown[]) {
    const o = (g && typeof g === "object" && !Array.isArray(g) ? g : {}) as Record<string, unknown>
    const idx = o.lineIndex
    if (typeof idx !== "number" || !Number.isInteger(idx) || idx < 0 || idx >= lines.length || vistos.has(idx)) {
      return fail(400, "GARANTIA_LINHA_INVALIDA", "Garantia aponta para uma linha inexistente ou repetida.")
    }
    vistos.add(idx)
    const line = lines[idx] ?? {}
    if (line.deviceSale !== undefined && line.deviceSale !== null) {
      return fail(422, "GARANTIA_APARELHO", "Aparelho por IMEI tem termo de garantia próprio; não use a garantia por item.")
    }
    if (typeof o.duravel !== "boolean") {
      return fail(400, "GARANTIA_DURAVEL_OBRIGATORIO", "Informe se o item é durável (90 dias) ou não durável (30 dias).")
    }
    const contratual = o.contratualDias === undefined || o.contratualDias === null ? 0 : o.contratualDias
    if (typeof contratual !== "number" || !Number.isInteger(contratual) || contratual < 0) {
      return fail(400, "GARANTIA_CONTRATUAL_INVALIDA", "Prazo contratual deve ser um número inteiro de dias, zero ou maior.")
    }
    if (contratual > GARANTIA_CONTRATUAL_MAX_DIAS) {
      return fail(422, "GARANTIA_CONTRATUAL_ACIMA_DO_LIMITE", `Prazo contratual acima do máximo de ${GARANTIA_CONTRATUAL_MAX_DIAS} dias.`)
    }
    let fabricante: GarantiaItemPedido["fabricante"]
    if (o.fabricante !== undefined && o.fabricante !== null) {
      const f = (typeof o.fabricante === "object" && !Array.isArray(o.fabricante) ? o.fabricante : {}) as Record<string, unknown>
      const texto = txt(f.texto, 200)
      const meses = f.meses
      if (texto.length < 2 || typeof meses !== "number" || !Number.isInteger(meses) || meses < 1 || meses > GARANTIA_FABRICANTE_MAX_MESES) {
        return fail(400, "GARANTIA_FABRICANTE_INVALIDA", "Garantia do fabricante: informe o texto e os meses (1 a 120) conforme o fabricante.")
      }
      fabricante = { texto, meses }
    }
    let fornecedor: GarantiaItemPedido["fornecedor"]
    if (o.fornecedor !== undefined && o.fornecedor !== null) {
      const f = (typeof o.fornecedor === "object" && !Array.isArray(o.fornecedor) ? o.fornecedor : {}) as Record<string, unknown>
      const texto = txt(f.texto, 200)
      const dias = f.dias
      if (texto.length < 2 || typeof dias !== "number" || !Number.isInteger(dias) || dias < 1 || dias > GARANTIA_FORNECEDOR_MAX_DIAS) {
        return fail(400, "GARANTIA_FORNECEDOR_INVALIDA", "Cobertura do fornecedor: informe o texto e os dias (1 a 1825).")
      }
      fornecedor = { texto, dias }
    }
    out.push({
      lineIndex: idx,
      ...calcularGarantiaItem({
        inicio, duravel: o.duravel, contratualDias: contratual, tipo: tipoItemDaLinha(line) === "produto" && o.tipo === "peca" ? "peca" : tipoItemDaLinha(line), descricao: txt(line.name, 160),
        ...(fabricante ? { fabricante } : {}), ...(fornecedor ? { fornecedor } : {}),
      }),
    })
  }
  return { ok: true, garantias: out.sort((a, b) => a.lineIndex - b.lineIndex) }
}

/** Leitura tolerante do que está gravado em `Venda.payload.comercial.garantias` (pós-venda). */
export function lerGarantiasGravadas(payload: unknown): GarantiaItemV1[] {
  const c = payload && typeof payload === "object" ? (payload as { comercial?: { versao?: unknown; garantias?: unknown } }).comercial : undefined
  if (!c || c.versao !== 1 || !Array.isArray(c.garantias)) return []
  return (c.garantias as unknown[]).filter((g): g is GarantiaItemV1 => {
    const o = g as Partial<GarantiaItemV1> | null
    return !!o && typeof o === "object" && typeof o.lineIndex === "number" && isDateKey(o.inicio) && isDateKey(o.coberturaFim)
  })
}
