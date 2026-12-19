/**
 * PDV-APARELHO-IMEI-OPCIONAL-001 — saldo LIVRE de um modelo por IMEI.
 *
 * `Produto.stock` do modelo = unidades disponíveis + reservadas − vendas sem IMEI ainda não
 * identificadas. Uma unidade RESERVADA por outro atendimento já tem dono: a venda sem IMEI e uma
 * nova reserva só podem usar o que sobra. Trava o produto (FOR UPDATE) na transação do chamador —
 * mesma ordem do motor de venda (unidades → produto) — para que duas vendas concorrentes não
 * enxerguem o mesmo saldo.
 */
import type { Prisma } from "@/generated/prisma"

export async function saldoLivreDoModeloTx(
  tx: Prisma.TransactionClient,
  storeId: string,
  produtoId: string,
  ignorarAparelhoIds: readonly string[] = [],
): Promise<{ stock: number; reservadasPorOutros: number; livre: number }> {
  const rows = await tx.$queryRaw<Array<{ stock: number }>>`
    SELECT "stock" FROM "estoque_produtos" WHERE "id" = ${produtoId} AND "storeId" = ${storeId} FOR UPDATE`
  const stock = Number(rows[0]?.stock ?? 0)
  const reservadasPorOutros = await tx.aparelhoFisico.count({
    where: {
      storeId,
      produtoId,
      status: "reservado",
      reservadoAte: { gt: new Date() },
      ...(ignorarAparelhoIds.length > 0 ? { id: { notIn: [...ignorarAparelhoIds] } } : {}),
    },
  })
  return { stock, reservadasPorOutros, livre: stock - reservadasPorOutros }
}
