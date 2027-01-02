import { z } from "zod"
import { MAX_PARCELAS_CARTAO, parcelasDoCartao } from "@/lib/gastos/recebimentos-contas"

/**
 * Receber uma dívida exige dinheiro entrando. O vale não é baixado por estas rotas, e carnê ou a prazo
 * só trocariam uma dívida por outra: nenhum deles quita título.
 */
const NAO_QUITAM = new Set(["credito_vale", "carne", "a_prazo"])

export const formaQuitaDivida = (forma: string): boolean => !NAO_QUITAM.has(forma.trim().toLowerCase())

export const ERRO_FORMA_NAO_RECEBE = {
  error: "Esta forma não quita dívida. Escolha dinheiro, Pix ou cartão.",
  code: "forma_nao_recebe",
} as const

export const parcelasRecebimentoSchema = z.number().int().min(1).max(MAX_PARCELAS_CARTAO).optional()

/** Parcelas só existem no crédito. */
export const parcelasDoCartaoRecebido = (forma: string, parcelas: unknown): number | undefined =>
  forma.trim().toLowerCase() === "cartao_credito" ? parcelasDoCartao(parcelas) : undefined
