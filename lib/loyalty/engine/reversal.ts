/**
 * Cancelamento, devolução e origem da OS no Omni Loyalty. Puro.
 *
 * A carteira nunca fica negativa. O estorno sai primeiro do lote que a venda gerou; o que já foi
 * usado sai do saldo disponível (FEFO); o que faltar é PERDA_ABSORVIDA registrada (§2: a carência
 * de 7 dias reduz, mas não elimina, esse risco).
 */
import type { Centavos } from "../contracts/rules"
import type { LotSnapshot } from "../contracts/quote"
import { fefoOrder, lotTiming } from "./wallet"

export type ReversalPlan = {
  fromSourceLot: Centavos
  fromOtherLots: { lotId: string; centavos: Centavos }[]
  lossCentavos: Centavos
}

export function planCreditReversal(args: { amountCentavos: Centavos; sourceLot: Pick<LotSnapshot, "lotId" | "remainingCentavos"> | null; otherLots: readonly LotSnapshot[]; now: Date }): ReversalPlan {
  let left = Math.max(0, args.amountCentavos)
  const fromSourceLot = Math.min(left, args.sourceLot?.remainingCentavos ?? 0)
  left -= fromSourceLot
  const fromOtherLots: { lotId: string; centavos: Centavos }[] = []
  const candidates = fefoOrder(args.otherLots.filter((l) => l.lotId !== args.sourceLot?.lotId && l.remainingCentavos > 0 && lotTiming(l, args.now) === "DISPONIVEL"))
  for (const l of candidates) {
    if (left <= 0) break
    const take = Math.min(left, l.remainingCentavos)
    fromOtherLots.push({ lotId: l.lotId, centavos: take })
    left -= take
  }
  return { fromSourceLot, fromOtherLots, lossCentavos: left }
}

/** Devolução parcial: estorna a fração devolvida do cashback da linha (meio para cima; total = tudo). */
export function proportionalReversal(lineCashbackCentavos: Centavos, quantity: number, returnedQuantity: number): Centavos {
  if (quantity <= 0 || returnedQuantity <= 0) return 0
  if (returnedQuantity >= quantity) return lineCashbackCentavos
  return Math.floor((lineCashbackCentavos * returnedQuantity * 2 + quantity) / (2 * quantity))
}

/**
 * OS gera UM acúmulo, quando quitada E entregue e não cancelada, por qualquer dos caminhos de
 * pagamento (PDV, recebimento misto, F9). A data efetiva é a MAIOR das duas; ela também escolhe a
 * versão de regras (a versão antiga continua valendo para documentos antigos).
 */
export function osAccrualEffectiveAt(os: { quitadaAt: string | null; entregueAt: string | null; canceladaAt?: string | null }): string | null {
  if (os.canceladaAt || !os.quitadaAt || !os.entregueAt) return null
  return Date.parse(os.quitadaAt) >= Date.parse(os.entregueAt) ? os.quitadaAt : os.entregueAt
}
