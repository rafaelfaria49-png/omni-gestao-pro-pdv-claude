/**
 * Reversões de venda com aparelho individualizado (OMNI-APARELHOS-ENDTOEND-001).
 *
 * - Cancelamento (rota canônica de cancelar venda): na MESMA transação, a garantia vira
 *   `cancelada` e a unidade volta a `em_revisao`. O cancelamento canônico exclui essas
 *   linhas da reposição comercial; somente a liberação posterior credita a unidade.
 * - Troca / devolução pelo motor canônico (`lib/pdv/trocas/troca-service.ts`): pela unidade
 *   exata (`devolverAparelhosDaVendaTx`) — garantia `devolvida`, unidade `devolvido` (avaliação
 *   antes de revender), sem crédito de estoque.
 * - Rota legada de devolução, devolução local do terminal e correção de itens: seguem
 *   fail-closed para linhas de aparelho (não são o caminho canônico).
 *
 * A detecção usa `Venda.payload.lines[].deviceSale`: vendas comuns nunca consultam as
 * tabelas novas (seguro mesmo antes da migration existir no banco).
 */
import type { Prisma } from "@/generated/prisma"

export type LinhaAparelhoVenda = { inventoryId: string; produtoId: string; aparelhoId: string }

export function linhasAparelhoDoPayload(payload: unknown): LinhaAparelhoVenda[] {
  const lines = payload && typeof payload === "object" ? (payload as { lines?: unknown }).lines : null
  if (!Array.isArray(lines)) return []
  const out: LinhaAparelhoVenda[] = []
  for (const l of lines) {
    if (!l || typeof l !== "object") continue
    const r = l as Record<string, unknown>
    const ds = r.deviceSale as Record<string, unknown> | undefined
    if (!ds || typeof ds.aparelhoId !== "string") continue
    out.push({ inventoryId: String(r.inventoryId ?? ""), produtoId: String(r.produtoId ?? ""), aparelhoId: ds.aparelhoId })
  }
  return out
}

export const APARELHO_REVERSAO_NAO_INTEGRADA = {
  code: "APARELHO_DEVOLUCAO_NAO_INTEGRADA",
  message:
    "Esta venda tem aparelho por IMEI. Devolução e correção de itens de aparelho ainda não estão integradas neste fluxo. "
    + "Próximo passo: para devolver ou trocar o aparelho, use PDV → Troca / Devolução (F8) (devolve a unidade exata e encerra o termo de garantia); "
    + "para corrigir itens, cancele a venda inteira e registre-a de novo.",
} as const

export const APARELHO_CORRECAO_NAO_INTEGRADA = {
  code: "APARELHO_CORRECAO_NAO_INTEGRADA",
  message: "Correção e reparcelamento de venda com aparelho por IMEI ainda não possuem integração transacional. "
    + "Próximo passo: para corrigir, o gerente cancela a venda inteira (a garantia é cancelada e o aparelho volta à revisão) e a registra de novo; "
    + "para devolver ou trocar o aparelho, use PDV → Troca / Devolução (F8).",
} as const

/** Algum item tocado pela operação é linha de aparelho? (comparação por inventoryId OU produtoId). */
export function operacaoTocaAparelho(payload: unknown, inventoryIds: Iterable<string>): boolean {
  const linhas = linhasAparelhoDoPayload(payload)
  if (linhas.length === 0) return false
  const alvo = new Set(Array.from(inventoryIds).map((s) => s.trim()).filter(Boolean))
  return linhas.some((l) => alvo.has(l.inventoryId) || alvo.has(l.produtoId))
}

/** Cancelamento recusado: a unidade não está mais como a venda a deixou (ex.: recomprada). */
export class AparelhoCancelamentoBloqueadoError extends Error {
  readonly code = "APARELHO_CANCELAMENTO_BLOQUEADO"
  constructor(message: string) {
    super(message)
    this.name = "AparelhoCancelamentoBloqueadoError"
  }
}

/** Devolução de modelo serializado sem passar pela unidade (fail-closed). */
export class AparelhoDevolucaoBloqueadaError extends Error {
  readonly code = APARELHO_REVERSAO_NAO_INTEGRADA.code
  constructor() {
    super(APARELHO_REVERSAO_NAO_INTEGRADA.message)
    this.name = "AparelhoDevolucaoBloqueadaError"
  }
}

export async function cancelarAparelhosDaVendaTx(
  tx: Prisma.TransactionClient,
  args: { storeId: string; vendaId: string; pedidoId: string; operador: string; payload: unknown },
): Promise<number> {
  const linhas = linhasAparelhoDoPayload(args.payload)
  if (linhas.length === 0) return 0
  const vinculos = await tx.aparelhoVenda.findMany({
    where: { storeId: args.storeId, vendaId: args.vendaId },
    select: { id: true, aparelhoId: true, numeroGarantia: true, status: true },
  })
  // Pré-validação de TODAS as unidades antes de qualquer escrita. O retorno preserva a
  // identidade, mas exige nova liberação do gerente antes de voltar ao saldo comercial.
  const travadas: Array<{ v: (typeof vinculos)[number]; de: string }> = []
  for (const linha of linhas) {
    const v = vinculos.find((x) => x.aparelhoId === linha.aparelhoId)
    const rows = await tx.$queryRaw<Array<{ status: string; produtoId: string }>>`
      SELECT "status", "produtoId" FROM "aparelhos_fisicos" WHERE "id" = ${linha.aparelhoId} AND "storeId" = ${args.storeId} FOR UPDATE`
    const u = rows[0]
    if (!v || v.status !== "ativa" || !u || u.status !== "vendido" || (linha.produtoId && u.produtoId !== linha.produtoId)) {
      throw new AparelhoCancelamentoBloqueadoError(
        "O aparelho desta venda já mudou de situação (recompra, revisão ou outra operação). Cancelamento bloqueado para não desalinhar estoque e garantia; nada foi alterado. "
        + "Próximo passo: confira o histórico da unidade em Cadastros HUB → Aparelhos — se ela já voltou por troca, devolução ou recompra, o valor do aparelho já foi tratado nesse fluxo; "
        + "os demais itens seguem por PDV → Troca / Devolução (F8).",
      )
    }
    travadas.push({ v, de: u.status })
  }
  for (const { v, de } of travadas) {
    await tx.aparelhoVenda.update({ where: { id: v.id }, data: { status: "cancelada" } })
    await tx.aparelhoFisico.update({ where: { id: v.aparelhoId }, data: { status: "em_revisao", version: { increment: 1 } } })
    await tx.aparelhoEvento.create({
      data: {
        storeId: args.storeId,
        aparelhoId: v.aparelhoId,
        tipo: "venda_cancelada",
        deStatus: de,
        paraStatus: "em_revisao",
        operador: args.operador,
        idempotencyKey: `venda-cancelada:${args.vendaId}:${v.aparelhoId}`,
        dados: { pedidoId: args.pedidoId, numeroGarantia: v.numeroGarantia },
      },
    })
  }
  return travadas.length
}

/** Devolução recusada: a unidade/garantia não está como a venda a deixou (já devolvida, recomprada…). */
export class AparelhoDevolucaoUnidadeError extends Error {
  readonly code = "APARELHO_DEVOLUCAO_BLOQUEADA"
  constructor(message: string) {
    super(message)
    this.name = "AparelhoDevolucaoUnidadeError"
  }
}

/**
 * Devolução (troca / vale / reembolso) de aparelho PELA UNIDADE FÍSICA exata, dentro da
 * transação da troca (que já segura o lock da venda). Por unidade, em ordem de `aparelhoId`:
 * lock FOR UPDATE → exige garantia `ativa` desta venda e unidade `vendido` → garantia
 * `devolvida` (encerra o termo desta venda; revenda futura emite outro) → unidade
 * `vendido → devolvido` → evento `venda_devolvida`.
 *
 * NUNCA credita estoque: `devolvido` não conta no saldo comercial (`contaNoEstoque`) e o
 * `Produto.stock` já saiu na venda. A volta à venda exige avaliação/liberação do gerente pelas
 * transições existentes. Reenvio da mesma operação (evento com a mesma chave) é no-op.
 */
export async function devolverAparelhosDaVendaTx(
  tx: Prisma.TransactionClient,
  args: {
    storeId: string
    vendaId: string
    pedidoId: string
    operador: string
    operationId: string
    linhas: Array<{ lineIndex: number; aparelhoId: string; produtoId?: string }>
    motivo?: string
  },
): Promise<number> {
  const ordenadas = [...args.linhas].sort((a, b) => (a.aparelhoId < b.aparelhoId ? -1 : a.aparelhoId > b.aparelhoId ? 1 : 0))
  if (new Set(ordenadas.map((l) => l.aparelhoId)).size !== ordenadas.length) {
    throw new AparelhoDevolucaoUnidadeError("A mesma unidade aparece mais de uma vez na devolução.")
  }
  let devolvidas = 0
  for (const linha of ordenadas) {
    const idempotencyKey = `venda-devolvida:${args.operationId}:${linha.aparelhoId}`
    const rows = await tx.$queryRaw<Array<{ status: string; produtoId: string }>>`
      SELECT "status", "produtoId" FROM "aparelhos_fisicos" WHERE "id" = ${linha.aparelhoId} AND "storeId" = ${args.storeId} FOR UPDATE`
    const u = rows[0]
    const jaFeito = await tx.aparelhoEvento.findUnique({
      where: { storeId_idempotencyKey: { storeId: args.storeId, idempotencyKey } },
      select: { id: true },
    })
    if (jaFeito) continue
    const v = await tx.aparelhoVenda.findFirst({
      where: { storeId: args.storeId, vendaId: args.vendaId, aparelhoId: linha.aparelhoId },
      select: { id: true, status: true, numeroGarantia: true },
    })
    if (!u || !v || v.status !== "ativa" || u.status !== "vendido" || (linha.produtoId && u.produtoId !== linha.produtoId)) {
      throw new AparelhoDevolucaoUnidadeError(
        "Este aparelho já não está como a venda o deixou (já devolvido, recomprado, cancelado ou em outra operação). Devolução bloqueada para não desalinhar estoque e garantia; nada foi alterado. "
        + "Próximo passo: confira o histórico da unidade em Cadastros HUB → Aparelhos — se já foi devolvida ou recomprada, não há nova devolução a fazer; "
        + "para defeito, atenda pelo termo em Cadastros HUB → Aparelhos → Garantias.",
      )
    }
    await tx.aparelhoVenda.update({ where: { id: v.id }, data: { status: "devolvida" } })
    await tx.aparelhoFisico.update({ where: { id: linha.aparelhoId }, data: { status: "devolvido", version: { increment: 1 } } })
    await tx.aparelhoEvento.create({
      data: {
        storeId: args.storeId,
        aparelhoId: linha.aparelhoId,
        tipo: "venda_devolvida",
        deStatus: u.status,
        paraStatus: "devolvido",
        operador: args.operador,
        idempotencyKey,
        dados: {
          pedidoId: args.pedidoId,
          vendaId: args.vendaId,
          operationId: args.operationId,
          lineIndex: linha.lineIndex,
          numeroGarantia: v.numeroGarantia,
          garantia: "encerrada_por_devolucao",
          ...(args.motivo ? { motivo: args.motivo.slice(0, 500) } : {}),
        },
      },
    })
    devolvidas += 1
  }
  return devolvidas
}
