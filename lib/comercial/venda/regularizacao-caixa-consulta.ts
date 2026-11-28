import "server-only"
import { prisma } from "@/lib/prisma"
import { comercialInstalado } from "@/lib/comercial/instalacao"
import { resumoSessaoComRegularizacoes } from "./regularizacao-caixa"

export type AjusteRetroativoView = {
  id: string
  tipo: string
  pedidoId: string
  formaPagamento: string
  valorCentavos: number
  dataEfetiva: string
  registradoEm: string
  operador: string
  justificativa: string
}

/**
 * Ajustes retroativos auditados de UMA sessão (revisão P2-4): o fechamento original nunca muda; a
 * conferência mostra o total encerrado, os ajustes posteriores e o total histórico regularizado.
 * Sem a migration comercial: lista vazia (nenhuma consulta às tabelas novas).
 */
export async function ajustesRetroativosDaSessao(storeId: string, sessao: { id: string; saldoFinal: number | null }) {
  if (!(await comercialInstalado(prisma))) return { instalado: false as const, itens: [] as AjusteRetroativoView[], ...resumoSessaoComRegularizacoes(sessao.saldoFinal, []) }
  const regs = await prisma.caixaRegularizacao.findMany({
    where: { storeId, sessaoId: sessao.id },
    orderBy: { registradoEm: "asc" },
    select: { id: true, tipo: true, pedidoId: true, formaPagamento: true, valorCentavos: true, dataEfetiva: true, registradoEm: true, operador: true, justificativa: true },
  })
  return {
    instalado: true as const,
    itens: regs.map((r) => ({ ...r, registradoEm: r.registradoEm.toISOString() })),
    ...resumoSessaoComRegularizacoes(sessao.saldoFinal, regs),
  }
}
