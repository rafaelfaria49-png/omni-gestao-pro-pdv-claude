import "server-only"
import { randomUUID } from "node:crypto"
import {
  alternarRecorrencia, cancelarConta, criarRecorrencia, editarRecorrencia, informarValorDaConta,
} from "@/lib/gastos/recorrencias"
import type { FinanceiroContextoAutorizado } from "@/lib/gastos/types"
import {
  alternarContaFixaInputSchema, cancelarContaInputSchema, criarContaFixaInputSchema, editarContaFixaInputSchema,
  informarValorContaInputSchema, receberContaInputSchema, type OperacaoFeedback,
} from "@/lib/gestor-money/contracts"
import { formatarDataBR } from "@/lib/gestor-money/money"
import { GestorMoneyApiError } from "./auth-boundary"
import { executarPropostaG004, instanteParaDataCivil } from "./operations-adapter"

type Validador<T> = { safeParse: (raw: unknown) => { success: true; data: T } | { success: false; error: { issues: Array<{ message: string }> } } }
function validar<T>(schema: Validador<T>, raw: unknown): T {
  const parsed = schema.safeParse(raw)
  if (!parsed.success) throw new GestorMoneyApiError("validacao_conta_fixa", 422, parsed.error.issues[0]?.message ?? "Dados inválidos.")
  return parsed.data
}
const feito = (operacaoId: string, contratoG004: string, mensagem: string): OperacaoFeedback => ({ ok: true, operacaoId, contratoG004, mensagem })

export async function criarContaFixaReal(ctx: FinanceiroContextoAutorizado, raw: unknown, chave?: string) {
  const row = await criarRecorrencia(ctx, { ...validar(criarContaFixaInputSchema, raw), chave: chave?.trim() || randomUUID() })
  return feito(row.id, "CONTA_FIXA_CRIAR", `${row.descricao} vai se repetir sozinha.`)
}

export async function editarContaFixaReal(ctx: FinanceiroContextoAutorizado, raw: unknown) {
  const { recorrencia, contasAtualizadas } = await editarRecorrencia(ctx, validar(editarContaFixaInputSchema, raw))
  return feito(recorrencia.id, "CONTA_FIXA_EDITAR", contasAtualizadas
    ? "Conta fixa atualizada, inclusive a que já está na lista." : "Conta fixa atualizada para os próximos vencimentos.")
}

export async function alternarContaFixaReal(ctx: FinanceiroContextoAutorizado, raw: unknown) {
  const { recorrencia: r, contasCanceladas } = await alternarRecorrencia(ctx, validar(alternarContaFixaInputSchema, raw))
  return feito(r.id, "CONTA_FIXA_ATIVAR", r.ativo ? `${r.descricao} voltou a se repetir. Próxima: ${formatarDataBR(r.proximoEm.toISOString().slice(0, 10))}.`
    : contasCanceladas ? `${r.descricao} desligada e retirada da lista.` : `${r.descricao} não vai mais se repetir.`)
}

export async function informarValorContaReal(ctx: FinanceiroContextoAutorizado, raw: unknown) {
  const { id } = await informarValorDaConta(ctx, validar(informarValorContaInputSchema, raw))
  return feito(id, "CONTA_VALOR", "Valor da conta atualizado.")
}

export async function cancelarContaReal(ctx: FinanceiroContextoAutorizado, raw: unknown) {
  const p = validar(cancelarContaInputSchema, raw)
  const { canceladas } = await cancelarConta(ctx, p)
  return feito(p.tituloId, "CONTA_CANCELAR", canceladas > 1 ? `${canceladas} parcelas retiradas da lista.` : "Conta retirada da lista.")
}

export async function receberContaReal(ctx: FinanceiroContextoAutorizado, raw: unknown, chave?: string) {
  const p = validar(receberContaInputSchema, raw)
  const { resultado } = await executarPropostaG004(ctx, {
    tipo: "RECEBER_TITULO", tituloId: p.tituloId, moeda: "BRL",
    ...(p.quitar ? { quitar: true } : { quitar: false, valorCentavos: p.valorCentavos }),
    carteiraId: p.carteiraId, formaPagamento: p.formaPagamento, dataPagamento: instanteParaDataCivil(p.dataPagamento),
  }, chave)
  return feito(resultado.operacaoId, "RECEBER_TITULO", "Recebimento registrado na conta escolhida.")
}
