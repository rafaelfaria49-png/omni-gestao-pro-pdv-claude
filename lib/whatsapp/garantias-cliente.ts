/**
 * WhatsApp HUB · garantia das OS do cliente da conversa. Somente leitura.
 *
 * A regra é a de Operações (`lerGarantiaV3`): aqui só se resume o resultado. O conteúdo da OS não sai do servidor.
 */
import { hydrateOSRows, type PrismaOSRow } from "@/lib/operacoes/services/hydration-service"
import { diaNaLojaV3 } from "@/lib/operacoes-v3/datas-operacionais-model"
import { lerGarantiaV3, type GarantiaSituacaoV3 } from "@/lib/operacoes-v3/pos-venda-model"
import { prisma } from "@/lib/prisma"
import type { OrdemServico } from "@/types/os"

/** `ate` é o dia do vencimento na loja (AAAA-MM-DD). */
type Prazo = { situacao: GarantiaSituacaoV3; ate: string | null }
/** `servicos` só vem quando cada serviço da OS tem uma garantia diferente. */
export type GarantiaDaOs = Prazo & { osId: string; servicos: (Prazo & { descricao: string })[] }

export function resumirGarantia(os: OrdemServico, agora = new Date()): GarantiaDaOs {
  const g = lerGarantiaV3(os, agora)
  const dia = (iso?: string) => diaNaLojaV3(iso) || null
  return {
    osId: os.id,
    situacao: g.situacao,
    ate: dia(g.vencimento),
    servicos: g.condicoesDistintas ? (g.coberturas ?? []).map((c) => ({ descricao: c.descricao, situacao: c.situacao, ate: dia(c.vencimento) })) : [],
  }
}

export async function garantiasDaConversa(storeId: string, conversationId: string): Promise<GarantiaDaOs[]> {
  const conversa = await prisma.whatsAppConversation.findFirst({ where: { id: conversationId, storeId }, select: { clienteId: true } })
  return conversa?.clienteId ? (await ordensDoCliente(storeId, conversa.clienteId)).map((os) => resumirGarantia(os)) : []
}

/** As últimas OS do cliente, sem as canceladas e sem valores. */
export async function ordensDoCliente(storeId: string, clienteId: string): Promise<OrdemServico[]> {
  const linhas = await prisma.ordemServico.findMany({
    where: { storeId, clienteId, status: { not: "Cancelada" } },
    select: {
      id: true, storeId: true, numero: true, clienteId: true, defeito: true, status: true, payload: true, createdAt: true, updatedAt: true,
      equipamento: true, garantiasOperacionais: { orderBy: { createdAt: "desc" } },
    },
    orderBy: { createdAt: "desc" },
    take: 15,
  })
  // Uma a uma: uma OS antiga com dado estranho não esconde a garantia das outras.
  return linhas.flatMap((l) => {
    try {
      return hydrateOSRows<OrdemServico>([{ ...l, valorTotal: 0, valorBase: 0 } as PrismaOSRow]).map((os) => ({ ...os, id: l.id }))
    } catch {
      console.warn("[whatsapp/warranties] OS ilegível")
      return []
    }
  })
}
