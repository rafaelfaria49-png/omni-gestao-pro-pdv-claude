import { requireModuleApi } from "@/lib/auth/module-access"
import { resumoDevolucoesCaixa } from "@/lib/pdv/trocas/troca-caixa"
import { NextResponse } from "next/server"
import { prisma } from "@/lib/prisma"
import { opsLojaIdFromRequestForWrite } from "@/lib/ops-api-gate"
import { apiGuardEnterpriseOrOps } from "@/lib/auth/api-enterprise-guard"
import { storeAdminCashApprovalDenied } from "@/lib/auth/store-admin-cash-guard"
import { gastosDinheiroDaSessao } from "@/lib/caixa/gastos-dinheiro-sessao"
import type { Prisma } from "@/generated/prisma"
import { z } from "zod"
import {
  escolherEscopoVendas,
  financeiroDasVendasWhere,
  somarVendasAtivas,
} from "@/lib/caixa/sessao-vendas-escopo"

export const runtime = "nodejs"
export const dynamic = "force-dynamic"
export const revalidate = 0

const schema = z.object({
  sessaoId: z.string().min(1),
  saldoFinal: z.number().min(0).optional(),
  saldoContado: z.number().min(0).optional(),
  observacao: z.string().max(500).default(""),
  /** Snapshot do ledger diário para auditoria (enviado pelo cliente). */
  payload: z.record(z.unknown()).optional(),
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

  const denied = await apiGuardEnterpriseOrOps(
    lojaId,
    (p) => p.pdv.fecharCaixa,
    "Sem permissão para fechar o caixa.",
  )
  if (denied) return denied

  const { sessaoId, saldoFinal, saldoContado, observacao, payload } = parsed.data

  // Experiência STORE: só a administradora, com a própria senha confirmada para ESTA
  // sessão. Contas internas legadas passam direto (comportamento inalterado).
  const approvalDenied = await storeAdminCashApprovalDenied({ storeId: lojaId, sessaoId })
  if (approvalDenied) return approvalDenied

  try {
    const existing = await prisma.sessaoCaixa.findFirst({
      where: { id: sessaoId, storeId: lojaId, status: "ABERTA" },
      select: { id: true },
    })

    if (!existing) {
      return NextResponse.json(
        { error: "Sessão não encontrada ou já fechada." },
        { status: 404 }
      )
    }

    // Busca observação anterior e horário de abertura para calcular totalVendas server-side
    const prev = await prisma.sessaoCaixa.findUnique({
      where: { id: sessaoId },
      select: { observacao: true, abertaEm: true, terminalId: true },
    })
    const obsMerge =
      observacao.trim() && prev?.observacao?.trim()
        ? `${prev.observacao.trim()}\n[Fechamento] ${observacao.trim()}`
        : observacao.trim() || prev?.observacao?.trim() || ""

    // Calcula totalVendas a partir do ledger financeiro para auditoria fiel.
    // O valor do cliente (localStorage) pode divergir; o server-side é o canônico.
    //
    // O escopo é o MESMO de `sessao-detalhe`: vendas ligadas à sessão por
    // `payload.sessaoId` (janela + terminal só como fallback legado). Usar apenas a
    // janela `abertaEm..agora` deixava de fora venda registrada segundos antes do POST
    // de abertura — e este snapshot é congelado no payload, nunca recalculado depois.
    // Ver `lib/caixa/sessao-vendas-escopo.ts`.
    const agora = new Date()
    const vendasPorSessaoId = await prisma.venda.findMany({
      where: { storeId: lojaId, payload: { path: ["sessaoId"], equals: sessaoId } },
      select: { pedidoId: true, total: true, status: true },
    })
    const { vendas: vendasDaSessao } = escolherEscopoVendas(
      vendasPorSessaoId,
      vendasPorSessaoId.length > 0
        ? []
        : await prisma.venda.findMany({
            where: {
              storeId: lojaId,
              at: { gte: prev?.abertaEm ?? agora, lte: agora },
              ...(prev?.terminalId ? { terminalId: prev.terminalId } : {}),
            },
            select: { pedidoId: true, total: true, status: true },
          }),
    )
    const vendasAtivas = somarVendasAtivas(vendasDaSessao)
    const financeiroWhere = financeiroDasVendasWhere(lojaId, vendasAtivas.pedidoIds)
    const movFinAgg = financeiroWhere
      ? await prisma.movimentacaoFinanceira.aggregate({
          where: financeiroWhere,
          _sum: { valor: true },
          _count: true,
        })
      : { _sum: { valor: null as number | null }, _count: 0 }
    const totalVendasServer = Math.round((movFinAgg._sum.valor ?? 0) * 100) / 100

    // Mescla payload do cliente com totais server-side.
    // O cliente envia o snapshot do ledger diário (localStorage); o servidor sobrepõe
    // o totalVendas com o valor calculado do banco para garantir auditoria correta.
    const payloadFinal: Prisma.InputJsonValue = {
      ...(payload ? (payload as Record<string, unknown>) : {}),
      totalVendasServer,
      totalVendasCount: movFinAgg._count,
      computadoEm: agora.toISOString(),
    }

    // OMNI-PDV-TROCAS-…-P1-002 — devolução × fechamento: a linha da sessão é travada
    // (`FOR UPDATE`, a mesma que `/api/ops/trocas` trava antes de pagar reembolso). Com ela
    // travada, o reembolso em dinheiro da sessão é recalculado no servidor; se o resumo que o
    // operador conferiu não o considerou (devolução feita durante a contagem), o fechamento é
    // recusado para reconferir — nunca grava um "esperado" que ignora dinheiro que saiu.
    const resultado = await prisma.$transaction(async (tx) => {
      const travada = await tx.$queryRaw<Array<{ status: string }>>`
        SELECT "status"::text AS status FROM "sessoes_caixa"
        WHERE "id" = ${sessaoId} AND "storeId" = ${lojaId}
        FOR UPDATE`
      if (!travada[0] || travada[0].status !== "ABERTA") return { erro: "fechada" as const }
      const devs = await tx.devolucaoVenda.findMany({
        where: { storeId: lojaId, sessaoId },
        select: { id: true, tipo: true, valorTotal: true, payload: true },
      })
      const devCaixa = resumoDevolucoesCaixa(devs)
      const resumoCliente = (payload as { resumoFechamento?: { reembolsosDinheiro?: unknown; gastosDinheiro?: unknown } } | undefined)?.resumoFechamento
      const considerado = Number(resumoCliente?.reembolsosDinheiro ?? 0) || 0
      if (Math.abs(considerado - devCaixa.reembolsosDinheiro) > 0.009) {
        return { erro: "desatualizado" as const, devCaixa }
      }
      const gastosDinheiro = await gastosDinheiroDaSessao(tx, lojaId, sessaoId)
      // Tela de versão anterior não manda o campo: fecha como antes e o valor do servidor fica gravado.
      if (typeof resumoCliente?.gastosDinheiro === "number" && Math.abs(resumoCliente.gastosDinheiro - (gastosDinheiro ?? 0)) > 0.009) {
        return { erro: "gastos" as const }
      }
      const sessao = await tx.sessaoCaixa.update({
        where: { id: sessaoId },
        data: {
          status: "FECHADA",
          saldoFinal: saldoFinal ?? null,
          saldoContado: saldoContado ?? null,
          observacao: obsMerge,
          fechadaEm: agora,
          payload: { ...(payloadFinal as Record<string, unknown>), devolucoesCaixaServer: devCaixa, ...(gastosDinheiro === null ? {} : { gastosDinheiroServer: gastosDinheiro }) } as Prisma.InputJsonValue,
        },
        select: { id: true, fechadaEm: true, status: true },
      })
      return { sessao }
      // A troca segura a mesma linha por até 25 s: o fechamento ESPERA em vez de falhar.
    }, { maxWait: 15_000, timeout: 35_000 })
    if ("erro" in resultado) {
      if (resultado.erro === "fechada") {
        return NextResponse.json({ error: "Sessão não encontrada ou já fechada." }, { status: 404 })
      }
      if (resultado.erro === "gastos") {
        return NextResponse.json(
          { error: "Entrou um gasto em dinheiro no Gestor Money durante a contagem. Recarregue o fechamento e confira de novo.", code: "RESUMO_DESATUALIZADO_GASTOS" },
          { status: 409 },
        )
      }
      return NextResponse.json(
        {
          error: "Houve devolução com dinheiro nesta sessão que o resumo não considerou. Recarregue o fechamento e confira de novo.",
          code: "RESUMO_DESATUALIZADO_DEVOLUCAO",
          reembolsosDinheiro: resultado.devCaixa?.reembolsosDinheiro ?? 0,
        },
        { status: 409 },
      )
    }

    return NextResponse.json({ ok: true, sessao: resultado.sessao })
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e)
    console.error("[ops/caixa/fechar]", msg)
    return NextResponse.json({ error: "Falha ao fechar sessão de caixa" }, { status: 500 })
  }
}
