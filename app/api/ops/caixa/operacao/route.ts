import { requireModuleApi } from "@/lib/auth/module-access"
import { NextResponse } from "next/server"
import { prisma } from "@/lib/prisma"
import { opsLojaIdFromRequestForWrite } from "@/lib/ops-api-gate"
import { apiGuardEnterpriseOrOps } from "@/lib/auth/api-enterprise-guard"
import { storeAdminCashApprovalDenied } from "@/lib/auth/store-admin-cash-guard"
import { auth } from "@/auth"
import { getOperatorLabelFromSession } from "@/lib/auth/session-operator"
import { verificarPeriodoFechado } from "@/lib/financeiro/services/fechamento-service"
import { lerSessaoCaixaParaAtualizacao } from "@/lib/financeiro/services/recebimento-lote-service"
import { assertEscritaPermitida, ehRecusaPorAssinatura } from "@/lib/saas/escrita-permitida"
import { createEntrada, createSaida } from "@/lib/financeiro/services/movimentacoes-service"
import type { EnterprisePermissions } from "@/lib/auth/enterprise-permissions"
import type { Prisma } from "@/generated/prisma"
import {
  autorizarSessaoCaixaNaTx,
  CODIGO_SESSAO_CAIXA_NAO_AUTORIZADA,
  SessaoCaixaNaoAutorizadaV3,
  supervisorDoTokenParaSessaoCaixa,
} from "@/lib/caixa/sessao-caixa-autorizada"
import { z } from "zod"

export const runtime = "nodejs"
export const dynamic = "force-dynamic"
export const revalidate = 0

const schema = z.object({
  sessaoId: z.string().min(1),
  tipo: z.enum(["sangria", "suprimento", "devolucao"]),
  valor: z.number().min(0.01),
  motivo: z.string().trim().min(1, "Motivo obrigatório.").max(500),
  operador: z.string().max(120).default(""),
  payload: z.record(z.unknown()).optional(),
  /** Id idempotente gerado no cliente — permite retry seguro (sem duplicar a operação). */
  localId: z.string().max(120).optional(),
})

export async function POST(req: Request) {
  const moduleDenied = await requireModuleApi(req, "cash")
  if (moduleDenied) return moduleDenied

  const lojaId = opsLojaIdFromRequestForWrite(req)
  if (!lojaId) {
    return NextResponse.json(
      { error: "Unidade obrigatória: envie o header x-assistec-loja-id." },
      { status: 400 },
    )
  }

  let body: unknown
  try {
    body = await req.json()
  } catch {
    return NextResponse.json({ error: "JSON inválido" }, { status: 400 })
  }

  const parsed = schema.safeParse(body)
  if (!parsed.success) {
    return NextResponse.json({ error: parsed.error.message }, { status: 422 })
  }

  const { sessaoId, tipo, valor, motivo, operador, payload, localId } = parsed.data

  const permCheck: (p: EnterprisePermissions) => boolean =
    tipo === "devolucao" ? (p) => p.pdv.devolucao : (p) => p.pdv.abrirCaixa
  const forbidden =
    tipo === "devolucao"
      ? "Sem permissão para registrar devolução no caixa."
      : "Sem permissão para sangria ou suprimento de caixa."

  const denied = await apiGuardEnterpriseOrOps(lojaId, permCheck, forbidden)
  if (denied) return denied

  // Sangria/suprimento saem do Caixa Seguro: na experiência STORE exigem a aprovação da
  // administradora para esta sessão. Devolução segue o fluxo próprio do PDV.
  if (tipo === "sangria" || tipo === "suprimento") {
    const approvalDenied = await storeAdminCashApprovalDenied({ storeId: lojaId, sessaoId })
    if (approvalDenied) return approvalDenied
  }

  const session = await auth()
  const operadorLabel =
    operador?.trim() || (session?.user ? getOperatorLabelFromSession(session) : "")

  try {
    const lock = await verificarPeriodoFechado(lojaId, new Date())
    if (lock.fechado) {
      return NextResponse.json(
        { error: "Período financeiro fechado. Reabra o fechamento para registrar operações de caixa.", code: "periodo_fechado" },
        { status: 409 },
      )
    }

    const supervisorDoToken = await supervisorDoTokenParaSessaoCaixa(session, lojaId, sessaoId)
    return await prisma.$transaction(async (tx) => {
      const sessao = await lerSessaoCaixaParaAtualizacao(tx, lojaId, sessaoId)
      if (sessao?.status !== "ABERTA") {
        return NextResponse.json(
          { error: "Sessão de caixa não encontrada ou já fechada." },
          { status: 404 },
        )
      }

      // A trava da sessão também serializa o replay por localId nesta sessão.
      if (localId) {
        const jaRegistrada = await tx.caixaOperacao.findFirst({
          where: { storeId: lojaId, sessaoId, payload: { path: ["localId"], equals: localId } },
          select: { id: true, tipo: true, valor: true, at: true },
        })
        if (jaRegistrada) return NextResponse.json({ ok: true, operacao: jaRegistrada, deduped: true })
      }

      await autorizarSessaoCaixaNaTx(tx, { storeId: lojaId, sessaoId, usuarioId: session?.user?.id, supervisorDoToken })
      // SAAS-002 (§6.3): depois do replay (operação já registrada devolve a mesma, sem recusar) e
      // ANTES de gravar. Modo limitado: só na sessão aberta antes do limite, dentro de 24 h.
      await assertEscritaPermitida(tx, lojaId, { tipo: "movimento_caixa", acao: tipo, sessaoId })
      const payloadFinal = { ...payload, ...(localId ? { localId } : {}) }
      const op = await tx.caixaOperacao.create({
        data: {
          sessaoId,
          storeId: lojaId,
          tipo,
          valor,
          motivo,
          operador: operadorLabel,
          payload: Object.keys(payloadFinal).length ? (payloadFinal as Prisma.InputJsonValue) : undefined,
        },
        select: { id: true, tipo: true, valor: true, at: true },
      })

      if (tipo === "sangria" || tipo === "suprimento") {
        const lancar = tipo === "sangria" ? createSaida : createEntrada
        const origem = tipo === "sangria" ? "sangria_pdv" : "suprimento_pdv"
        const descBase = tipo === "sangria" ? "Sangria de caixa PDV" : "Suprimento de caixa PDV"
        await lancar({
          db: tx,
          storeId: lojaId,
          valor,
          descricao: `${descBase} — ${motivo.slice(0, 120)}`,
          origem,
          referenciaId: op.id,
        })
      }

      return NextResponse.json({ ok: true, operacao: op })
    })
  } catch (e) {
    if (ehRecusaPorAssinatura(e)) {
      return NextResponse.json({ ok: false, error: e.message, code: e.codigo, regularizavel: e.regularizavel }, { status: 403, headers: { "Cache-Control": "no-store" } })
    }
    if (e instanceof SessaoCaixaNaoAutorizadaV3) {
      return NextResponse.json({ error: e.message, code: CODIGO_SESSAO_CAIXA_NAO_AUTORIZADA }, { status: 403 })
    }
    const msg = e instanceof Error ? e.message : String(e)
    console.error("[ops/caixa/operacao]", msg)
    return NextResponse.json({ error: "Falha ao registrar operação de caixa" }, { status: 500 })
  }
}
