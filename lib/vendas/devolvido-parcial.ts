import type { Prisma } from "@/generated/prisma"
import { prisma } from "@/lib/prisma"

/**
 * Quanto voltou ao cliente em cada venda parcialmente devolvida do recorte (nunca mais que a venda).
 * Vendas canceladas e devolvidas por inteiro não passam por aqui: já ficam fora do faturamento.
 */
export async function devolvidoEmVendasParciais(
  storeId: string,
  where: Omit<Prisma.VendaWhereInput, "storeId" | "status">,
): Promise<Array<{ at: Date; devolvido: number }>> {
  const vendas = await prisma.venda.findMany({
    where: { ...where, storeId, status: "parcialmente_devolvida" },
    select: { pedidoId: true, total: true, at: true },
  })
  if (vendas.length === 0) return []
  const somas = await prisma.devolucaoVenda.groupBy({
    by: ["vendaLocalId"],
    where: { storeId, vendaLocalId: { in: vendas.map((v) => v.pedidoId) } },
    _sum: { valorTotal: true },
  })
  const porVenda = new Map(somas.map((s) => [s.vendaLocalId, s._sum.valorTotal ?? 0]))
  return vendas.map((v) => ({ at: v.at, devolvido: Math.min(Math.max(0, porVenda.get(v.pedidoId) ?? 0), v.total) }))
}
