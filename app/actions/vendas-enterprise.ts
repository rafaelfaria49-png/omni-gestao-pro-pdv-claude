"use server"
import { requireModuleAction, requirePlatformAction } from "@/lib/auth/module-access"

import { prisma } from "@/lib/prisma"
import { assertEscritaPermitida, ehRecusaPorAssinatura, type TxEscrita } from "@/lib/saas/escrita-permitida"

type ItemDetalhe = {
  inventoryId: string
  nome?: string
  imei?: string
  serial?: string
  garantiaDias?: number
  observacao?: string
}

type EnterpriseEnrichInput = {
  pedidoId: string
  storeId: string
  clienteId?: string
  clienteNome?: string
  clienteDocument?: string
  clienteTelefone?: string
  clienteEmail?: string
  observacoesVenda?: string
  tipoVenda?: string
  /**
   * Características não excludentes da venda (crediário, cartão de crédito, garantia, misto,
   * retroativa, brinde, originada de orçamento). Informativo; `tipoVenda` segue por compat.
   */
  caracteristicas?: Record<string, boolean>
  enderecoEntrega?: {
    logradouro?: string
    numero?: string
    bairro?: string
    cidade?: string
    uf?: string
    cep?: string
  }
  linhasDetalhe?: ItemDetalhe[]
}

const MAX_RETRIES = 6
const RETRY_DELAY_MS = 700

/**
 * Enriquece o payload JSONB de uma Venda já persistida com dados enterprise
 * (IMEI, serial, garantia por item, dados completos do cliente).
 * Usa retry porque `/api/ops/venda-persist` é fire-and-forget e pode chegar
 * alguns centésimos depois da transação local.
 */
export async function enrichVendaEnterprise(
  input: EnterpriseEnrichInput
): Promise<{ ok: boolean }> {
  // SAAS-002: grava no payload da venda — mesma regra da própria venda (classe de caixa no gate e,
  // na transação, a sessão gravada na venda precisa estar na janela do §6.3).
  await requireModuleAction(input.storeId, "sales", "operacao_caixa")

  const { pedidoId, storeId, ...enterpriseData } = input
  if (!pedidoId || !storeId) return { ok: false }

  for (let attempt = 0; attempt < MAX_RETRIES; attempt++) {
    if (attempt > 0) {
      await new Promise<void>((resolve) => setTimeout(resolve, RETRY_DELAY_MS))
    }

    const venda = await prisma.venda.findFirst({
      where: { pedidoId, storeId },
      select: { id: true, payload: true, terminalId: true },
    })

    if (!venda) continue

    const payloadAtual = (venda.payload as Record<string, unknown>) ?? {}
    const novoPayload: Record<string, unknown> = {
      ...payloadAtual,
      enterprise: {
        ...enterpriseData,
        enrichedAt: new Date().toISOString(),
      },
    }

    const sessaoGravada = typeof payloadAtual.sessaoId === "string" && payloadAtual.sessaoId.trim() ? payloadAtual.sessaoId.trim() : null
    // Recusa da assinatura = mesmo contrato de "venda não encontrada" ({ ok: false }): as telas chamam
    // com `void` e a venda em si já foi gravada (R-08).
    try {
      await prisma.$transaction(async (tx) => {
        await assertEscritaPermitida(tx as unknown as TxEscrita, storeId, {
          tipo: "movimento_caixa", acao: "venda", sessaoId: sessaoGravada, terminalId: venda.terminalId, aceitaSessaoFechada: true,
        })
        await tx.venda.update({
          where: { id: venda.id },
          data: { payload: novoPayload as never },
        })
      })
    } catch (e) {
      if (ehRecusaPorAssinatura(e)) return { ok: false }
      throw e
    }

    return { ok: true }
  }

  return { ok: false }
}
