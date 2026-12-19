import { requireModuleApi } from "@/lib/auth/module-access"
import { NextResponse } from "next/server"
import { prisma } from "@/lib/prisma"
import { opsLojaIdFromRequestForWrite } from "@/lib/ops-api-gate"
import { apiGuardEnterpriseOrOps } from "@/lib/auth/api-enterprise-guard"
import { auth } from "@/auth"
import { getOperatorLabelFromSession } from "@/lib/auth/session-operator"
import { z } from "zod"
import { assertEscritaPermitida, ehRecusaPorAssinatura } from "@/lib/saas/escrita-permitida"
import { lerSaasFlags } from "@/lib/saas/flags"

export const runtime = "nodejs"
export const dynamic = "force-dynamic"
export const revalidate = 0

const schema = z.object({
  saldoInicial: z.number().min(0).default(0),
  operador: z.string().max(120).default(""),
  observacao: z.string().max(500).default(""),
  /** Terminal PDV (PDV1, PDV2...) que abre o caixa. Opcional p/ retrocompatibilidade. */
  terminalId: z.string().max(60).optional(),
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
    (p) => p.pdv.abrirCaixa,
    "Sem permissão para abrir o caixa.",
  )
  if (denied) return denied

  const { saldoInicial, observacao } = parsed.data
  const terminalId = parsed.data.terminalId?.trim() || ""
  const session = await auth()
  const operador =
    parsed.data.operador?.trim() ||
    (session?.user ? getOperatorLabelFromSession(session) : "")

  // OPS-V3-A3 · D-CAIXA-1: autoria da abertura = id da sessão autenticada (nunca do corpo).
  // Usada para decidir se o Caixa pode lançar recebimento de OS nesta sessão (própria) ou
  // se precisa da autorização do supervisor (compartilhada). Sessão sem login fica sem autoria.
  const usuarioId = typeof session?.user?.id === "string" ? session.user.id.trim() : ""
  const baseData = {
    storeId: lojaId,
    saldoInicial,
    operador,
    observacao,
    status: "ABERTA" as const,
    ...(usuarioId ? { payload: { aberturaV3: { usuarioId, em: new Date().toISOString() } } } : {}),
  }
  const select = {
    id: true,
    abertaEm: true,
    storeId: true,
    operador: true,
    saldoInicial: true,
  }

  try {
    // Guard de duplicidade: se já há sessão ABERTA para a loja (e terminal, se
    // informado), retorna a existente em vez de criar outra. Idempotência
    // server-first — evita duas sessões abertas simultâneas para o mesmo caixa.
    try {
      const aberta = await prisma.sessaoCaixa.findFirst({
        where: { storeId: lojaId, status: "ABERTA", ...(terminalId ? { terminalId } : {}) },
        orderBy: { abertaEm: "desc" },
        select,
      })
      if (aberta) {
        return NextResponse.json({ ok: true, sessaoId: aberta.id, sessao: aberta, alreadyOpen: true })
      }
    } catch (guardErr) {
      console.warn(
        "[ops/caixa/abrir] guard duplicidade falhou (segue criando):",
        guardErr instanceof Error ? guardErr.message : guardErr,
      )
    }

    // SAAS-002 (§6.3): caixa NOVO só em modo pleno — decidido no banco (assinatura + relógio do
    // banco), não no claim. Corrida com o vencimento é inofensiva: sessão aberta depois de
    // `limitedSince` nunca recebe venda/movimento (ASSINATURA_CAIXA_ABERTO_APOS_LIMITE).
    // Com enforcement efetivo e loja comercial, `abertaEm` é o relógio do BANCO lido na mesma transação da checagem
    // (o default do Prisma é o relógio do servidor da aplicação — P2-07): a comparação com
    // `limitedSince` fica num relógio só. Flag desligada: caminho idêntico ao anterior.
    // Flag desligada: nenhuma transação nem consulta a mais (N-05).
    let abertaEm: Date | undefined
    if (lerSaasFlags().entitlementEnforceEfetivo) {
      try {
        await prisma.$transaction(async (tx) => {
          await assertEscritaPermitida(tx, lojaId, { tipo: "abrir_caixa" })
          // Só loja COMERCIAL (com organização): loja legada segue o caminho de sempre (R-07).
          const [r] = await tx.$queryRaw<{ agora: Date }[]>`SELECT now() AS "agora" FROM "stores" WHERE "id" = ${lojaId} AND "organizationId" IS NOT NULL`
          abertaEm = r?.agora
        })
      } catch (e) {
        if (ehRecusaPorAssinatura(e)) return NextResponse.json({ ok: false, error: e.message, code: e.codigo }, { status: 403, headers: { "Cache-Control": "no-store" } })
        throw e
      }
    }
    if (abertaEm) Object.assign(baseData, { abertaEm })

    let sessao
    if (terminalId) {
      try {
        sessao = await prisma.sessaoCaixa.create({
          data: { ...baseData, terminalId },
          select,
        })
      } catch (terminalErr) {
        // A coluna terminalId pode ainda não existir no banco (migration não aplicada).
        // Retrocompatibilidade: reabre a sessão sem o vínculo de terminal.
        console.warn(
          "[ops/caixa/abrir] terminalId não persistido (fallback):",
          terminalErr instanceof Error ? terminalErr.message : terminalErr,
        )
        sessao = await prisma.sessaoCaixa.create({ data: baseData, select })
      }
    } else {
      sessao = await prisma.sessaoCaixa.create({ data: baseData, select })
    }
    return NextResponse.json({ ok: true, sessaoId: sessao.id, sessao })
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e)
    console.error("[ops/caixa/abrir]", msg)
    return NextResponse.json({ error: "Falha ao abrir sessão de caixa" }, { status: 500 })
  }
}
