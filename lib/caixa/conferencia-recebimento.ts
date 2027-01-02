/**
 * Recebimentos na Conferência do caixa: achar no título o pagamento que gerou a entrada de
 * caixa, reimprimir o comprovante e estornar. Sem motor novo: leitura em
 * `/api/financeiro/recibo-recebimento` e estorno em `/api/financeiro/contas-receber/
 * estornar-ultimo-pagamento`, que grava título, financeiro e caixa na mesma transação.
 */
import { listarPagamentosTitulo, type PagamentoTitulo } from "@/lib/financeiro/recebimento-hub-client"
import { ASSISTEC_LOJA_HEADER } from "@/lib/assistec-headers"
import { classificarRecebimentoCaixa } from "./recebimentos-sessao"

export type OperacaoRecebimento = { id: string; tipo: string; valor: number; payload?: unknown }

type ContaDaOperacao = { localKey: string; valor: number }

function rec(v: unknown): Record<string, unknown> {
  return v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : {}
}
function str(v: unknown): string {
  return typeof v === "string" ? v.trim() : ""
}

/** Contas que esta entrada de caixa quitou ou abateu (o lote do PDV tem várias). */
export function contasDaOperacao(op: OperacaoRecebimento): ContaDaOperacao[] {
  const p = rec(op.payload)
  if (Array.isArray(p.itens)) {
    return p.itens
      .map((i) => ({ localKey: str(rec(i).localKey), valor: Number(rec(i).valor) || 0 }))
      .filter((c) => c.localKey)
  }
  const localKey = str(p.localKey)
  return localKey ? [{ localKey, valor: Number(op.valor) || 0 }] : []
}

/**
 * Pagamento do título ligado a esta entrada. Primeiro pela identidade gravada; sem ela, só
 * quando UM pagamento ativo tem o mesmo valor. Na dúvida devolve `null`: nada é adivinhado.
 */
export function pagamentoDaOperacao(
  op: OperacaoRecebimento,
  conta: ContaDaOperacao,
  pagamentos: readonly PagamentoTitulo[],
): PagamentoTitulo | null {
  const p = rec(op.payload)
  if (typeof p.historicoIndex === "number") return pagamentos.find((x) => x.index === p.historicoIndex) ?? null
  const localId = str(p.localId)
  const doLote = pagamentos.filter(
    (x) =>
      x.loteId &&
      (x.loteId === str(p.idempotencyKey) || x.loteId === str(p.operacaoId) || localId.endsWith(`:${x.loteId}`)),
  )
  if (doLote.length === 1) return doLote[0]!
  if (doLote.length > 1) return null
  const iguais = pagamentos.filter((x) => !x.estornado && Math.abs(x.valor - conta.valor) < 0.01)
  return iguais.length === 1 ? iguais[0]! : null
}

/** Entradas já devolvidas por inteiro nesta sessão (`refCaixaOperacaoId` dos estornos). */
export function recebimentosEstornados(operacoes: readonly OperacaoRecebimento[]): Set<string> {
  const devolvido = new Map<string, number>()
  for (const op of operacoes) {
    if (op.tipo !== "estorno_recebimento_cr") continue
    const ref = str(rec(op.payload).refCaixaOperacaoId)
    if (ref) devolvido.set(ref, (devolvido.get(ref) ?? 0) + (Number(op.valor) || 0))
  }
  return new Set(
    operacoes
      .filter((op) => op.tipo === "recebimento_cr" && (devolvido.get(op.id) ?? 0) > op.valor - 0.01)
      .map((op) => op.id),
  )
}

export const RECEBIMENTO_SEM_VINCULO =
  "Lançamento antigo, sem ligação com a conta. Estorne pelo Financeiro, em Contas a Receber."
export const RECEBIMENTO_DE_OS = "Recebido na O.S.: estorne pela tela de recebimento da O.S."
export const RECEBIMENTO_JA_ESTORNADO = "Recebimento já estornado"
export const RECEBIMENTO_SESSAO_FECHADA = "Sessão de caixa já fechada"

export type AcoesRecebimento = Record<"reimprimir" | "estornar", { habilitada: boolean; motivo?: string }>

export function avaliarAcoesRecebimento(op: OperacaoRecebimento, input: { estornado: boolean; sessaoAberta: boolean }): AcoesRecebimento {
  const semVinculo = contasDaOperacao(op).length === 0
  const nao = (motivo: string) => ({ habilitada: false, motivo })
  return {
    reimprimir: input.estornado ? nao(RECEBIMENTO_JA_ESTORNADO) : semVinculo ? nao(RECEBIMENTO_SEM_VINCULO) : { habilitada: true },
    estornar: input.estornado
      ? nao(RECEBIMENTO_JA_ESTORNADO)
      : classificarRecebimentoCaixa(op)?.origem === "os"
        ? nao(RECEBIMENTO_DE_OS)
        : semVinculo
          ? nao(RECEBIMENTO_SEM_VINCULO)
          : !input.sessaoAberta
            ? nao(RECEBIMENTO_SESSAO_FECHADA)
            : { habilitada: true },
  }
}

const NAO_IDENTIFICADO = "Não deu para identificar este pagamento na conta. Use o Financeiro, em Contas a Receber."

/** Localiza o pagamento de UMA conta da entrada (reimpressão usa a primeira). */
export async function localizarPagamento(
  fetchImpl: typeof fetch,
  storeId: string,
  op: OperacaoRecebimento,
  conta: ContaDaOperacao,
): Promise<{ ok: true; pagamento: PagamentoTitulo } | { ok: false; mensagem: string }> {
  const r = await listarPagamentosTitulo({ fetchImpl, storeId, lojaHeader: ASSISTEC_LOJA_HEADER, localKey: conta.localKey })
  if (!r.ok) return r
  const pagamento = pagamentoDaOperacao(op, conta, r.pagamentos)
  return pagamento ? { ok: true, pagamento } : { ok: false, mensagem: NAO_IDENTIFICADO }
}

/**
 * Estorna as contas desta entrada, uma por vez (cada uma é atômica no servidor). O índice do
 * pagamento vai no pedido: repetir depois de uma falha nunca estorna outro pagamento.
 */
export async function estornarRecebimento(input: {
  fetchImpl: typeof fetch
  storeId: string
  op: OperacaoRecebimento
  motivo: string
  autorizadoPor: string
}): Promise<{ ok: true } | { ok: false; mensagem: string; estornadas: number }> {
  const contas = contasDaOperacao(input.op)
  if (contas.length === 0) return { ok: false, mensagem: RECEBIMENTO_SEM_VINCULO, estornadas: 0 }
  let estornadas = 0
  const falha = (mensagem: string) => ({
    ok: false as const,
    estornadas,
    mensagem: contas.length > 1 && estornadas > 0 ? `${estornadas} de ${contas.length} contas estornadas. ${mensagem}` : mensagem,
  })
  for (const conta of contas) {
    const achado = await localizarPagamento(input.fetchImpl, input.storeId, input.op, conta)
    if (!achado.ok) return falha(achado.mensagem)
    if (!achado.pagamento.estornado) {
      try {
        const res = await input.fetchImpl.call(undefined, "/api/financeiro/contas-receber/estornar-ultimo-pagamento", {
          method: "POST",
          credentials: "include",
          headers: { "Content-Type": "application/json", [ASSISTEC_LOJA_HEADER]: input.storeId },
          body: JSON.stringify({
            localKey: conta.localKey,
            pagamentoIndex: achado.pagamento.index,
            motivo: `${input.motivo.trim()} [autorizado por ${input.autorizadoPor}]`,
          }),
        })
        const j = (await res.json().catch(() => null)) as { ok?: boolean; error?: string; code?: string } | null
        if ((!res.ok || !j?.ok) && j?.code !== "pagamento_ja_estornado") return falha(j?.error || `Falha ao estornar (HTTP ${res.status}).`)
      } catch {
        return falha("Sem conexão com o servidor.")
      }
    }
    estornadas += 1
  }
  return { ok: true }
}
