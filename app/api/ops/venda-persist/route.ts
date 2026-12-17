import { requireModuleApi } from "@/lib/auth/module-access"
import { NextResponse } from "next/server"
import { TituloReceberAlteradoError } from "@/lib/financeiro/services/contas-receber-service"
import { VinculoTituloVendaInvalido } from "@/lib/vendas/titulos-da-venda"
import { ProductCommercialInvalidError, ProductWeightNotOperationalError } from "@/lib/cadastros/product-commercial-contract"
import { prisma, prismaEnsureConnected } from "@/lib/prisma"
import { opsLojaIdFromRequestForWrite } from "@/lib/ops-api-gate"
import { apiGuardEnterpriseOrOps } from "@/lib/auth/api-enterprise-guard"
import { auth } from "@/auth"
import { getOperatorLabelFromSession } from "@/lib/auth/session-operator"
import {
  upsertVendaInTransaction,
  InsufficientStockError,
  FractionalQuantityError,
  UnresolvedProductError,
  CaixaSessaoInvalidaError,
  CaixaOriginalFechadoError,
  CreditoValeInsuficienteError,
  PedidoIdDeOutraLojaError,
  PedidoIdConflitoMesmaLojaError,
  VendaCreateUniqueConflictError,
  SalePaymentsMismatchError,
  InvalidSaleLinesError,
  StockLedgerBusinessError,
  classifyExistingVendaReplay,
  VENDA_REPLAY_SELECT,
  type SalePayload,
} from "@/lib/ops-upsert-venda"
import { handleEvent } from "@/lib/automation/automation-engine"
import { dispatchSaleAutomationIfCreated } from "@/lib/vendas/sale-automation-dispatch"
import { prepararComercialDaVenda } from "@/lib/comercial/venda/servidor"
import { isLoyaltyError } from "@/lib/loyalty/contracts"
import { prepareSaleLoyaltyContext } from "@/lib/loyalty/server/sale-hook"
import { triggerLoyaltyQueueBestEffort } from "@/lib/loyalty/server/queue-trigger"

export const runtime = "nodejs"
export const dynamic = "force-dynamic"
export const revalidate = 0

export async function POST(req: Request) {
  const moduleDenied = await requireModuleApi(req, "sales")
  if (moduleDenied) return moduleDenied

  const lojaId = opsLojaIdFromRequestForWrite(req)
  if (!lojaId) {
    return NextResponse.json(
      { error: "Unidade obrigatória: envie o header x-assistec-loja-id ou query storeId / lojaId." },
      { status: 400 }
    )
  }

  let body: unknown
  try {
    body = await req.json()
  } catch {
    return NextResponse.json({ error: "JSON inválido" }, { status: 400 })
  }

  const sale = (body as { sale?: SalePayload }).sale
  if (!sale || typeof sale !== "object") {
    return NextResponse.json({ error: "sale obrigatório" }, { status: 400 })
  }

  // Flag explícito e manual (nunca inferido/automático) para sincronizar uma venda
  // pendente cuja `sessaoId` original existe e é desta loja, mas já está `FECHADA`
  // (fechamento diário já rodou). Aceita os dois nomes por compatibilidade com o PDV.
  // Sem esse flag, esse cenário falha com 409 `CAIXA_ORIGINAL_FECHADO` (ver
  // `lib/ops-upsert-venda.ts#CaixaOriginalFechadoError`).
  const bodyObj = body as { allowClosedOriginalSession?: unknown; retroactiveClosedSession?: unknown }
  const allowClosedOriginalSession =
    bodyObj.allowClosedOriginalSession === true || bodyObj.retroactiveClosedSession === true
  // COMPAT-PROFISSIONAL-001: o PDV marca só a tentativa de finalização (nunca o reenvio da fila).
  const finalizacaoAoVivo = (body as { tentativa?: unknown }).tentativa === "finalize"

  const pedidoId = typeof sale.id === "string" && sale.id.trim() ? sale.id.trim() : ""
  if (!pedidoId) {
    return NextResponse.json({ error: "sale.id inválido" }, { status: 400 })
  }

  const denied = await apiGuardEnterpriseOrOps(
    lojaId,
    (p) => p.hubs.vendas,
    "Sem permissão para registrar vendas.",
  )
  if (denied) return denied

  // Resolve o operador a partir da sessão NextAuth — mais confiável que o cashierId do cliente.
  const session = await auth()
  const operadorLabel = session?.user ? getOperatorLabelFromSession(session) : undefined

  // ADR-0026: `comercial` (retroativa/brindes) é validado aqui; o cru do cliente nunca é gravado.
  const comercial = await prepararComercialDaVenda({ storeId: lojaId, sale, operadorLabel, identidade: { pedidoId } })
  if (!comercial.ok) {
    return NextResponse.json({ error: comercial.error, code: comercial.code, ...(comercial.field ? { field: comercial.field } : {}) }, { status: comercial.status })
  }

  let loyaltyContext: Awaited<ReturnType<typeof prepareSaleLoyaltyContext>> = null
  try {
    loyaltyContext = await prepareSaleLoyaltyContext({
      storeId: lojaId,
      rawLoyaltyRequest: sale.loyaltyRequest,
      actorUserId: session?.user?.id,
    })
  } catch (loyaltyPrepError) {
    if (isLoyaltyError(loyaltyPrepError)) {
      return NextResponse.json(
        { ok: false, error: loyaltyPrepError.message, code: loyaltyPrepError.code, ...(loyaltyPrepError.details ? { details: loyaltyPrepError.details } : {}) },
        { status: 409 },
      )
    }
    throw loyaltyPrepError
  }

  try {
    await prismaEnsureConnected()
    const result = await prisma.$transaction(
      async (tx) => {
        return upsertVendaInTransaction(tx, lojaId, sale, operadorLabel, {
          enforceStock: true,
          requireCaixaSession: true,
          allowClosedOriginalSession: allowClosedOriginalSession || comercial.allowClosedOriginalSession,
          finalizacaoAoVivo,
          comercial: comercial.comercial,
          loyaltyContext,
        })
      },
      // `DATABASE_URL` usa `connection_limit=1` (pooler Supabase) — vendas com muitas
      // linhas + parcelamento à prazo fazem várias idas ao banco dentro da mesma
      // transação e podem esperar a única conexão ficar livre. Os defaults do Prisma
      // (maxWait 2s / timeout 5s) estouravam nesse cenário e o Postgres já tinha
      // encerrado a transação quando a próxima query rodava, gerando
      // "Transaction not found... refere-se a uma transação antiga já encerrada".
      { maxWait: 15_000, timeout: 20_000 },
    )

    // Automação definitiva nasce SOMENTE do create durável (CORREÇÃO-01):
    // a dedupe é a unique de `pedidoId` + fingerprint fail-closed — replay
    // (aba concorrente perdedora, retry, reenvio) nunca redispara. Falha aqui
    // NUNCA desfaz a venda nem muda este resultado. Ressalva B: crash entre
    // commit e dispatch = under-delivery honesto, nunca duplicação.
    if (!result.replayed) {
      try {
        await dispatchSaleAutomationIfCreated(
          { replayed: result.replayed, storeId: lojaId, venda: result.venda, sale },
          handleEvent,
          (automationError) => {
            console.error(
              "[ops/venda-persist] automacao-pos-commit-falhou",
              JSON.stringify({
                lojaId,
                pedidoId,
                error: automationError instanceof Error ? automationError.message : String(automationError),
              }),
            )
          },
        )
      } catch (automationError) {
        console.error(
          "[ops/venda-persist] automacao-pos-commit-falhou",
          JSON.stringify({
            lojaId,
            pedidoId,
            error: automationError instanceof Error ? automationError.message : String(automationError),
          }),
        )
      }
    }

    if (!result.replayed && result.loyalty?.accrualStatus === "ENFILEIRADO") {
      await triggerLoyaltyQueueBestEffort(lojaId, { workerTag: "venda-persist-v1" })
    }

    return NextResponse.json({
      ok: true,
      replayed: result.replayed,
      venda: result.venda,
      ...(result.loyalty ? { loyalty: result.loyalty } : {}),
    })
  } catch (e) {
    if (isLoyaltyError(e)) {
      return NextResponse.json(
        { ok: false, error: e.message, code: e.code, ...(e.details ? { details: e.details } : {}) },
        { status: 409 },
      )
    }
    if (e instanceof VinculoTituloVendaInvalido || e instanceof TituloReceberAlteradoError) {
      return NextResponse.json({ ok: false, error: e.message, code: e.code }, { status: 409 })
    }
    let error: unknown = e

    // A transação que perdeu a unique de `pedidoId` já foi revertida integralmente.
    // Releitura obrigatoriamente FORA dela: classifica o vencedor sem tentar update.
    if (e instanceof VendaCreateUniqueConflictError) {
      try {
        const winner = await prisma.venda.findUnique({
          where: { pedidoId },
          select: VENDA_REPLAY_SELECT,
        })
        if (winner) {
          try {
            const replay = classifyExistingVendaReplay(lojaId, sale, winner)
            return NextResponse.json({
              ok: true,
              replayed: true,
              venda: replay.venda,
              ...(replay.loyalty ? { loyalty: replay.loyalty } : {}),
            })
          } catch (classificationError) {
            error = classificationError
          }
        }
      } catch (lookupError) {
        error = lookupError
      }
    }

    // Quantidade fracionada (FRACTIONAL-SALE-HARD-BLOCK-005): venda por peso/
    // fração ainda não suportada (ItemVenda/estoque são inteiros). Falha de
    // negócio explícita (409), não erro de servidor. Nada foi gravado — o guard
    // roda antes de qualquer efeito na transação. O PDV mantém `syncPending` e
    // orienta o operador a informar quantidade inteira.
    if (error instanceof ProductWeightNotOperationalError || error instanceof ProductCommercialInvalidError) {
      return NextResponse.json({ error: error.message, code: error.code }, { status: 409 })
    }
    if (error instanceof FractionalQuantityError) {
      console.warn(
        "[ops/venda-persist] quantidade-fracionada",
        JSON.stringify({ lojaId, pedidoId, quantity: error.quantity, lineIndex: error.lineIndex ?? null }),
      )
      return NextResponse.json({ error: error.message, code: error.code }, { status: 409 })
    }
    // Colisão de `pedidoId` entre lojas (PDV-PEDIDO-ID-COLISAO-MULTILOJA-FIX-001): o
    // número já pertence a uma venda de OUTRA loja. Fail-closed — nada foi gravado e a
    // venda da outra loja permanece intacta. Não é contornável por reenvio nem por
    // sincronização retroativa; a saída é renumeração administrada (GOAL próprio).
    // Log estruturado sem payload nem dados do cliente.
    if (error instanceof PedidoIdDeOutraLojaError) {
      console.warn(
        "[ops/venda-persist] pedido-id-de-outra-loja",
        JSON.stringify({
          lojaIdSolicitante: lojaId,
          pedidoId,
          ownerStoreId: error.ownerStoreId,
          terminalId: sale.terminalId ?? null,
          bloqueio: "fail-closed",
        }),
      )
      return NextResponse.json({ error: error.message, code: error.code }, { status: 409 })
    }
    if (error instanceof PedidoIdConflitoMesmaLojaError) {
      console.warn(
        "[ops/venda-persist] pedido-id-conflito-mesma-loja",
        JSON.stringify({
          lojaId,
          pedidoId,
          terminalId: sale.terminalId ?? null,
          bloqueio: "fail-closed",
        }),
      )
      return NextResponse.json({ error: error.message, code: error.code }, { status: 409 })
    }
    // Caixa servidor obrigatório (P1 OPS-SALE-SAFETY-P1-001): venda com entrada no caixa
    // sem `SessaoCaixa` ABERTA válida é falha de negócio (409), não erro de servidor.
    // Nada foi gravado (validação dentro da transação). O PDV mantém `syncPending` e
    // mostra o toast — o operador abre o caixa e usa "Reenviar sync".
    if (error instanceof CaixaSessaoInvalidaError) {
      console.warn(
        "[ops/venda-persist] caixa-fechado",
        JSON.stringify({ lojaId, pedidoId, sessaoId: sale.sessaoId ?? null, terminalId: sale.terminalId ?? null }),
      )
      return NextResponse.json({ error: error.message, code: error.code }, { status: 409 })
    }
    // Venda pendente antiga cuja sessão de caixa original existe e é desta loja, mas já
    // foi fechada. Nunca sincroniza sozinha no caixa atual (ver
    // PDV-VENDA-PENDENTE-DIA-ANTERIOR-SYNC-AUDIT-001) — exige `allowClosedOriginalSession`
    // explícito (ação manual do operador/gerente confirmando o lançamento retroativo).
    if (error instanceof CaixaOriginalFechadoError) {
      console.warn(
        "[ops/venda-persist] caixa-original-fechado",
        JSON.stringify({ lojaId, pedidoId, sessaoId: sale.sessaoId ?? null, allowClosedOriginalSession }),
      )
      return NextResponse.json({ error: error.message, code: error.code }, { status: 409 })
    }
    // Produto físico não resolvido (P1): item sem casamento em `Produto` não pode gerar
    // venda/financeiro sem baixa de estoque. Nada foi gravado (transação revertida).
    if (error instanceof UnresolvedProductError) {
      console.warn(
        "[ops/venda-persist] produto-nao-resolvido",
        JSON.stringify({ lojaId, pedidoId, inventoryIds: error.inventoryIds }),
      )
      return NextResponse.json(
        { error: error.message, code: error.code, inventoryIds: error.inventoryIds },
        { status: 409 },
      )
    }
    // Crédito/Vale fail-closed (PDV-TROCAS-VALE-HARDENING-PRE-PUBLISH-002): venda
    // contabilizando creditoVale sem saldo efetivamente debitado NÃO conclui — a
    // transação inteira reverte. 409 com code específico: o client mantém a venda
    // `syncPending` (syncBlockedCode) e o operador reaplica o pagamento e reenvia.
    if (error instanceof CreditoValeInsuficienteError) {
      console.warn(
        "[ops/venda-persist] credito-vale-insuficiente",
        JSON.stringify({ lojaId, ...error.detail }),
      )
      return NextResponse.json(
        { error: error.message, code: error.code, detail: error.detail },
        { status: 409 },
      )
    }
    // Anti-negativo (DT-B): saldo insuficiente é falha de negócio explícita (409),
    // não erro de servidor. O cliente PDV mantém a venda em `syncPending` e mostra o
    // toast com `detail`, permitindo reabrir o caixa/ajustar estoque e reenviar.
    if (error instanceof InsufficientStockError) {
      console.warn(
        "[ops/venda-persist] estoque-insuficiente",
        JSON.stringify({
          lojaId,
          pedidoId,
          produtoId: error.produtoId,
          disponivel: error.disponivel,
          solicitado: error.solicitado,
        }),
      )
      return NextResponse.json(
        { error: "Estoque insuficiente", detail: error.message, code: error.code },
        { status: 409 },
      )
    }
    if (error instanceof StockLedgerBusinessError) {
      console.warn(
        "[ops/venda-persist] stock-ledger",
        JSON.stringify({
          lojaId,
          pedidoId,
          code: error.code,
          produtoId: error.produtoId ?? null,
          ...(error.details
            ? {
                produtoNome: error.details.produtoNome,
                stock: error.details.stock,
                somaDepositos: error.details.somaDepositos,
                gap: error.details.gap,
                depositoId: error.details.depositoId,
                depositoQuantidade: error.details.depositoQuantidade,
                requestedQty: error.details.requestedQty,
                driftReason: error.details.driftReason,
                depositCount: error.details.depositCount,
                lastLedgerEstoqueDepois: error.details.lastLedgerEstoqueDepois,
                authority: error.details.authority,
              }
            : {}),
        }),
      )
      return NextResponse.json(
        { error: error.message, code: error.code, ...(error.details ?? { produtoId: error.produtoId }) },
        { status: 409 },
      )
    }
    // Invariante linhas × total (PDV-MOTOR-INTEGRITY-N1): request incoerente
    // (cobrança ≠ total, venda sem itens, linha inválida) é falha de negócio
    // (409), nunca erro de servidor. Nada foi gravado — os guards rodam antes
    // de qualquer efeito na transação. Vale para V1 e V2 (mesmo núcleo).
    if (error instanceof SalePaymentsMismatchError) {
      console.warn(
        "[ops/venda-persist] pagamentos-total-divergente",
        JSON.stringify({ lojaId, pedidoId, ...error.detail }),
      )
      return NextResponse.json({ error: error.message, code: error.code }, { status: 409 })
    }
    if (error instanceof InvalidSaleLinesError) {
      console.warn(
        "[ops/venda-persist] linhas-venda-invalidas",
        JSON.stringify({ lojaId, pedidoId }),
      )
      return NextResponse.json({ error: error.message, code: error.code }, { status: 409 })
    }
    const msg = error instanceof Error ? error.message : String(error)
    if (msg.includes("STOCK_INVARIANT_DRIFT")) {
      return NextResponse.json(
        { error: msg, code: "STOCK_INVARIANT_DRIFT" },
        { status: 409 },
      )
    }
    // Extrai code do PrismaClientKnownRequestError (P2002 unique, P2003 FK, P2025 not found, etc.)
    const code =
      error && typeof error === "object" && "code" in error && typeof (error as { code: unknown }).code === "string"
        ? (error as { code: string }).code
        : undefined
    const meta =
      error && typeof error === "object" && "meta" in error ? (error as { meta: unknown }).meta : undefined
    console.error(
      "[ops/venda-persist] erro",
      JSON.stringify({ lojaId, pedidoId, code, msg, meta }),
    )
    return NextResponse.json(
      { error: "Falha ao salvar venda no servidor", detail: msg, code },
      { status: 503 },
    )
  }
}
