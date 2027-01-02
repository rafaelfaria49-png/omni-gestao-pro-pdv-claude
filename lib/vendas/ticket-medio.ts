import { prisma } from "@/lib/prisma"
import { devolvidoEmVendasParciais } from "@/lib/vendas/devolvido-parcial"

/**
 * Ticket médio com a mesma conta do Histórico de Vendas: o que foi vendido, sem canceladas
 * e devolvidas e já sem o que voltou das devoluções parciais, dividido pelas vendas que contam.
 */
export async function ticketMedioDasVendas(
  storeId: string,
  at: { gte: Date; lt: Date },
): Promise<{ ticketMedio: number; vendas: number }> {
  const [bruto, parciais] = await Promise.all([
    prisma.venda.aggregate({
      where: { storeId, at, status: { notIn: ["cancelada", "devolvida"] } },
      _sum: { total: true },
      _count: { id: true },
    }),
    devolvidoEmVendasParciais(storeId, { at }),
  ])
  const vendas = bruto._count.id
  const liquido = (bruto._sum.total ?? 0) - parciais.reduce((s, p) => s + p.devolvido, 0)
  return { ticketMedio: vendas > 0 ? Math.round((liquido / vendas) * 100) / 100 : 0, vendas }
}
