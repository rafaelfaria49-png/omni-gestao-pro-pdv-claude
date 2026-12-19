/**
 * Venda de aparelho por IMEI SEM a unidade identificada (PDV-APARELHO-IMEI-OPCIONAL-001).
 *
 * Regra de negócio (Founder, 2026-12-19): escolher o IMEI na venda é OPCIONAL. Sem IMEI, a venda
 * finaliza normalmente e a linha fica com uma pendência de identificação:
 * - o estoque comercial do modelo sai UMA vez, pela baixa canônica do PDV (como qualquer produto);
 * - nenhuma unidade física é vinculada (nunca um IMEI arbitrário);
 * - a GARANTIA nasce na venda (número GAR, prazo contratual escolhido, datas da venda): o termo pode
 *   ser impresso na hora com "IMEI pendente" e a identificação posterior PRESERVA número, prazo e datas;
 * - o operador responsável e o momento ficam carimbados pelo servidor (o cliente nunca escreve isto);
 * - a identificação posterior vincula a unidade exata, emite a garantia e grava `deviceSale` na linha,
 *   SEM nova baixa de estoque (o saldo já saiu na venda).
 *
 * Só tipos e funções puras — seguro para o bundle do navegador.
 */

export const APARELHO_PENDENTE_KEY = "aparelhoPendente" as const
/** Pedido do PDV numa linha sem IMEI (o servidor valida e decide; nunca é a pendência em si). */
export const IMEI_PENDENTE_PEDIDO_KEY = "imeiPendente" as const
export type ImeiPendentePedido = { contratualDias?: number }

/** Garantia reservada na venda sem IMEI (calculada pelo servidor; imutável). */
export type GarantiaPendenteV1 = {
  numeroGarantia: string
  contratualDias: number
  dataVenda: string
  dataEntrega: string
  contratualFim: string | null
  legalFim: string
  coberturaFim: string
  politicaVersao: number
  /** Snapshot do termo provisório (mesmo formato do termo da venda com IMEI, IMEI em branco). */
  snapshot: unknown
}

export type AparelhoPendenteV1 = {
  version: 1
  /** Rótulo do operador que finalizou a venda sem IMEI (derivado da sessão no servidor). */
  operador: string
  /** ISO do momento em que o servidor registrou a pendência. */
  registradoEm: string
  /** Preenchidos quando a unidade é identificada depois (a pendência fica como trilha). */
  identificadoEm?: string
  identificadoPor?: string
  aparelhoId?: string
  /** Ausente em pendências antigas ou venda sem cliente: a garantia nasce na identificação. */
  garantia?: GarantiaPendenteV1
}

function parseGarantiaPendente(raw: unknown): GarantiaPendenteV1 | undefined {
  if (!isRec(raw) || typeof raw.numeroGarantia !== "string" || typeof raw.contratualDias !== "number") return undefined
  if (typeof raw.dataEntrega !== "string" || typeof raw.coberturaFim !== "string" || typeof raw.dataVenda !== "string") return undefined
  return {
    numeroGarantia: raw.numeroGarantia,
    contratualDias: raw.contratualDias,
    dataVenda: raw.dataVenda,
    dataEntrega: raw.dataEntrega,
    contratualFim: typeof raw.contratualFim === "string" ? raw.contratualFim : null,
    legalFim: typeof raw.legalFim === "string" ? raw.legalFim : raw.coberturaFim,
    coberturaFim: raw.coberturaFim,
    politicaVersao: typeof raw.politicaVersao === "number" ? raw.politicaVersao : 0,
    snapshot: raw.snapshot,
  }
}

type Rec = Record<string, unknown>
const isRec = (v: unknown): v is Rec => !!v && typeof v === "object" && !Array.isArray(v)

export function parseAparelhoPendente(raw: unknown): AparelhoPendenteV1 | null {
  if (!isRec(raw) || raw.version !== 1) return null
  if (typeof raw.operador !== "string" || typeof raw.registradoEm !== "string") return null
  return {
    version: 1,
    operador: raw.operador,
    registradoEm: raw.registradoEm,
    ...(typeof raw.identificadoEm === "string" ? { identificadoEm: raw.identificadoEm } : {}),
    ...(typeof raw.identificadoPor === "string" ? { identificadoPor: raw.identificadoPor } : {}),
    ...(typeof raw.aparelhoId === "string" ? { aparelhoId: raw.aparelhoId } : {}),
    ...(parseGarantiaPendente(raw.garantia) ? { garantia: parseGarantiaPendente(raw.garantia)! } : {}),
  }
}

/** Pedido do PDV para a linha sem IMEI (prazo contratual escolhido). Puro; o servidor valida. */
export function parseImeiPendentePedido(line: unknown): ImeiPendentePedido {
  if (!isRec(line) || !isRec(line[IMEI_PENDENTE_PEDIDO_KEY])) return {}
  const d = (line[IMEI_PENDENTE_PEDIDO_KEY] as Rec).contratualDias
  return typeof d === "number" ? { contratualDias: d } : {}
}

/** Linha ainda aguardando identificação (pendência registrada e sem unidade vinculada). */
export function linhaAguardandoIdentificacao(line: unknown): boolean {
  if (!isRec(line)) return false
  const p = parseAparelhoPendente(line[APARELHO_PENDENTE_KEY])
  return !!p && !p.identificadoEm && (line.deviceSale === undefined || line.deviceSale === null)
}

export type LinhaPendenteDoPayload = { index: number; produtoId: string; inventoryId: string; name: string; unitPrice: number; pendencia: AparelhoPendenteV1 }

export function linhasPendentesDoPayload(payload: unknown): LinhaPendenteDoPayload[] {
  const lines = isRec(payload) ? payload.lines : null
  if (!Array.isArray(lines)) return []
  const out: LinhaPendenteDoPayload[] = []
  lines.forEach((line, index) => {
    if (!linhaAguardandoIdentificacao(line)) return
    const r = line as Rec
    out.push({
      index,
      produtoId: typeof r.produtoId === "string" ? r.produtoId : "",
      inventoryId: typeof r.inventoryId === "string" ? r.inventoryId : "",
      name: typeof r.name === "string" ? r.name : "",
      unitPrice: typeof r.unitPrice === "number" ? r.unitPrice : 0,
      pendencia: parseAparelhoPendente(r[APARELHO_PENDENTE_KEY])!,
    })
  })
  return out
}

/** Todas as linhas com pendência registrada (identificadas ou não), para documentos da venda. */
export function linhasComPendencia(payload: unknown): Array<{ index: number; line: Rec; pendencia: AparelhoPendenteV1 }> {
  const lines = isRec(payload) ? payload.lines : null
  if (!Array.isArray(lines)) return []
  const out: Array<{ index: number; line: Rec; pendencia: AparelhoPendenteV1 }> = []
  lines.forEach((line, index) => {
    if (!isRec(line)) return
    const p = parseAparelhoPendente(line[APARELHO_PENDENTE_KEY])
    if (p) out.push({ index, line, pendencia: p })
  })
  return out
}

/** O cliente nunca escreve a pendência: remove qualquer valor recebido antes do motor. */
export function semPendenciaDoCliente<T>(line: T): T {
  if (!isRec(line) || !(APARELHO_PENDENTE_KEY in line)) return line
  const { [APARELHO_PENDENTE_KEY]: _ignorado, ...rest } = line as Rec
  return rest as T
}

export const AVISO_VENDA_SEM_IMEI = {
  title: "Aparelho sem IMEI",
  description: "A venda pode ser finalizada e o termo de garantia sai na hora, com o IMEI pendente. Vincule o IMEI depois em Cadastros HUB → Aparelhos → Vendas sem IMEI — a garantia original é mantida.",
} as const

const TRINTA_DIAS_MS = 30 * 86_400_000

/**
 * Data da venda para a garantia (regra PDV-APARELHO-IMEI-OPCIONAL-001): a garantia conta desde a
 * venda ORIGINAL, não do dia da identificação. `registradoEm` é o relógio do servidor quando a
 * venda foi gravada; `at` é o relógio do terminal (pode ser anterior numa venda offline
 * sincronizada depois). Vale a mais antiga das duas, limitada a 30 dias antes do registro.
 */
export function dataVendaParaGarantia(at: Date, registradoEm: string): Date {
  const reg = new Date(registradoEm)
  if (Number.isNaN(reg.getTime())) return at
  if (Number.isNaN(at.getTime()) || at.getTime() > reg.getTime()) return reg
  return at.getTime() < reg.getTime() - TRINTA_DIAS_MS ? reg : at
}

/** Linha sem IMEI do carrinho/venda em espera (`true` legado → sem prazo escolhido = padrão da loja). */
export function normalizarImeiPendente(v: unknown): ImeiPendentePedido {
  return isRec(v) && typeof v.contratualDias === "number" ? { contratualDias: v.contratualDias } : {}
}
