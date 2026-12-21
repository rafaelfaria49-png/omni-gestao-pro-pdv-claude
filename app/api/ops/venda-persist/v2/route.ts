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
  InsufficientStockError,
  FractionalQuantityError,
  UnresolvedProductError,
  CaixaSessaoInvalidaError,
  CaixaOriginalFechadoError,
  CreditoValeInsuficienteError,
  PedidoIdDeOutraLojaError,
  PedidoIdConflitoMesmaLojaError,
  InvalidClientSaleIdError,
  ClientSaleIdReusedError,
  SalePaymentsMismatchError,
  InvalidSaleLinesError,
  StockLedgerBusinessError,
  type SalePayload,
} from "@/lib/ops-upsert-venda"
import { persistSaleV2 } from "@/lib/vendas/sale-writer-v2"
import { prepararComercialDaVenda } from "@/lib/comercial/venda/servidor"
import { isLoyaltyError } from "@/lib/loyalty/contracts"
import { prepareSaleLoyaltyContext } from "@/lib/loyalty/server/sale-hook"
import { triggerLoyaltyQueueBestEffort } from "@/lib/loyalty/server/queue-trigger"
import { handleEvent } from "@/lib/automation/automation-engine"
import { dispatchSaleAutomationIfCreated } from "@/lib/vendas/sale-automation-dispatch"
import {
  isSaleNumberingError,
  SALE_NUMBERING_ERROR_CODES,
} from "@/lib/vendas/server-sale-numbering"
import { resolveSaleNumberingWriter } from "@/lib/vendas/sale-numbering-runtime-gate"
import { parseClientSaleId, SALE_WRITER_FLOW } from "@/lib/vendas/sale-identity-contracts"

export const runtime = "nodejs"
export const dynamic = "force-dynamic"
export const revalidate = 0

function jsonError(error: string, code: string, status: number, extra?: Record<string, unknown>) {
  return NextResponse.json({ error, code, ...extra }, { status })
}

export async function GET(req: Request) {
  const moduleDenied = await requireModuleApi(req, "sales")
  if (moduleDenied) return moduleDenied

  const lojaId = opsLojaIdFromRequestForWrite(req)
  if (!lojaId) {
    return NextResponse.json(
      { error: "Unidade obrigatória: envie o header x-assistec-loja-id ou query storeId / lojaId." },
      { status: 400 },
    )
  }
  const denied = await apiGuardEnterpriseOrOps(
    lojaId,
    (p) => p.hubs.vendas,
    "Sem permissão para registrar vendas.",
  )
  if (denied) return denied

  const gate = resolveSaleNumberingWriter()
  return NextResponse.json({
    ok: true,
    writer: gate.writer,
    reason: gate.reason,
  })
}

export async function POST(req: Request) {
  const moduleDenied = await requireModuleApi(req, "sales")
  if (moduleDenied) return moduleDenied

  const lojaId = opsLojaIdFromRequestForWrite(req)
  if (!lojaId) {
    return NextResponse.json(
      { error: "Unidade obrigatória: envie o header x-assistec-loja-id ou query storeId / lojaId." },
      { status: 400 },
    )
  }

  const gate = resolveSaleNumberingWriter()
  if (gate.writer !== SALE_WRITER_FLOW.V2) {
    return jsonError(
      "Writer V1 ativo. Use /api/ops/venda-persist.",
      "SALE_WRITER_V1_ACTIVE",
      409,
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

  const bodyObj = body as {
    clientSaleId?: unknown
    allowClosedOriginalSession?: unknown
    retroactiveClosedSession?: unknown
  }
  const parsedClientSaleId = parseClientSaleId(bodyObj.clientSaleId ?? sale.clientSaleId)
  if (!parsedClientSaleId.ok) {
    return jsonError("clientSaleId obrigatório.", "CLIENT_SALE_ID_REQUIRED", 400, {
      reason: parsedClientSaleId.reason,
    })
  }

  const allowClosedOriginalSession =
    bodyObj.allowClosedOriginalSession === true || bodyObj.retroactiveClosedSession === true
  // COMPAT-PROFISSIONAL-001: o PDV marca só a tentativa de finalização (nunca o reenvio da fila).
  const finalizacaoAoVivo = (body as { tentativa?: unknown }).tentativa === "finalize"

  const denied = await apiGuardEnterpriseOrOps(
    lojaId,
    (p) => p.hubs.vendas,
    "Sem permissão para registrar vendas.",
  )
  if (denied) return denied

  const session = await auth()
  const operadorLabel = session?.user ? getOperatorLabelFromSession(session) : undefined

  // ADR-0026: `comercial` (retroativa/brindes) é validado aqui; o cru do cliente nunca é gravado.
  const comercial = await prepararComercialDaVenda({
    storeId: lojaId, sale, operadorLabel, identidade: { clientSaleId: parsedClientSaleId.clientSaleId },
  })
  if (!comercial.ok) {
    return jsonError(comercial.error, comercial.code, comercial.status, comercial.field ? { field: comercial.field } : undefined)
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
      return jsonError(
        loyaltyPrepError.message,
        loyaltyPrepError.code,
        409,
        loyaltyPrepError.details ? { details: loyaltyPrepError.details } : undefined,
      )
    }
    throw loyaltyPrepError
  }

  try {
    await prismaEnsureConnected()
    const result = await persistSaleV2({
      storeId: lojaId,
      sale,
      clientSaleId: parsedClientSaleId.clientSaleId,
      operadorLabel,
      options: {
        enforceStock: true,
        requireCaixaSession: true,
        allowClosedOriginalSession: allowClosedOriginalSession || comercial.allowClosedOriginalSession,
        finalizacaoAoVivo,
        comercial: comercial.comercial,
        loyaltyContext,
      },
    })
    // Automação definitiva nasce SOMENTE do create durável (CORREÇÃO-01):
    // a dedupe é a unique (storeId, clientSaleId) — replay/retry/aba
    // concorrente perdedora/reload nunca redisparam. Falha aqui NUNCA desfaz
    // a venda nem muda este resultado (persistência financeira é autoridade
    // primária). Ressalva B: crash entre commit e dispatch = under-delivery
    // honesto, nunca duplicação (sem outbox nesta fase).
    if (!result.replayed) {
      try {
        await dispatchSaleAutomationIfCreated(
          { replayed: result.replayed, storeId: lojaId, venda: result.venda, sale },
          handleEvent,
          (automationError) => {
            console.error(
              "[ops/venda-persist/v2] automacao-pos-commit-falhou",
              JSON.stringify({
                lojaId,
                pedidoId: result.venda.pedidoId,
                error: automationError instanceof Error ? automationError.message : String(automationError),
              }),
            )
          },
        )
      } catch (automationError) {
        console.error(
          "[ops/venda-persist/v2] automacao-pos-commit-falhou",
          JSON.stringify({
            lojaId,
            pedidoId: result.venda.pedidoId,
            error: automationError instanceof Error ? automationError.message : String(automationError),
          }),
        )
      }
    }
    if (!result.replayed && result.loyalty?.accrualStatus === "ENFILEIRADO") {
      await triggerLoyaltyQueueBestEffort(lojaId, { workerTag: "venda-persist-v2" })
    }
    return NextResponse.json({
      ok: true,
      replayed: result.replayed,
      venda: result.venda,
      ...(result.loyalty ? { loyalty: result.loyalty } : {}),
    })
  } catch (e) {
    if (isLoyaltyError(e)) {
      return jsonError(e.message, e.code, 409, e.details ? { details: e.details } : undefined)
    }
    if (e instanceof VinculoTituloVendaInvalido || e instanceof TituloReceberAlteradoError) {
      return NextResponse.json({ ok: false, error: e.message, code: e.code }, { status: 409 })
    }
    if (e instanceof InvalidClientSaleIdError) {
      return jsonError(e.message, e.code, 400, { reason: e.reason })
    }
    if (e instanceof ClientSaleIdReusedError) {
      return jsonError(e.message, e.code, 409)
    }
    if (e instanceof PedidoIdDeOutraLojaError) {
      console.warn(
        "[ops/venda-persist/v2] pedido-id-de-outra-loja",
        JSON.stringify({ lojaIdSolicitante: lojaId, ownerStoreId: e.ownerStoreId }),
      )
      return jsonError(e.message, e.code, 409)
    }
    if (e instanceof PedidoIdConflitoMesmaLojaError) {
      return jsonError(e.message, e.code, 409)
    }
    if (e instanceof CaixaSessaoInvalidaError) {
      return jsonError(e.message, e.code, 409)
    }
    if (e instanceof CaixaOriginalFechadoError) {
      return jsonError(e.message, e.code, 409)
    }
    if (e instanceof UnresolvedProductError) {
      return jsonError(e.message, e.code, 409, { inventoryIds: e.inventoryIds })
    }
    // Invariante linhas × total (PDV-MOTOR-INTEGRITY-N1): mesmo contrato
    // fail-closed da rota V1 — falha de negócio (409), nunca 500.
    if (e instanceof SalePaymentsMismatchError) {
      console.warn("[ops/venda-persist/v2] pagamentos-total-divergente", JSON.stringify({ lojaId }))
      return jsonError(e.message, e.code, 409)
    }
    if (e instanceof InvalidSaleLinesError) {
      console.warn("[ops/venda-persist/v2] linhas-venda-invalidas", JSON.stringify({ lojaId }))
      return jsonError(e.message, e.code, 409)
    }
    // Quantidade fracionada (FRACTIONAL-SALE-HARD-BLOCK-005): mesmo contrato
    // fail-closed da rota V1 — falha de negócio (409), nunca 500.
    if (e instanceof ProductWeightNotOperationalError || e instanceof ProductCommercialInvalidError) {
      return jsonError(e.message, e.code, 409)
    }
    if (e instanceof FractionalQuantityError) {
      console.warn("[ops/venda-persist/v2] quantidade-fracionada", JSON.stringify({ lojaId }))
      return jsonError(e.message, e.code, 409)
    }
    if (e instanceof InsufficientStockError) {
      return NextResponse.json(
        { error: "Estoque insuficiente", detail: e.message, code: e.code },
        { status: 409 },
      )
    }
    if (e instanceof CreditoValeInsuficienteError) {
      return NextResponse.json(
        { error: e.message, code: e.code, detail: e.detail },
        { status: 409 },
      )
    }
    if (e instanceof StockLedgerBusinessError) {
      console.warn(
        "[ops/venda-persist/v2] stock-ledger",
        JSON.stringify({
          lojaId,
          code: e.code,
          produtoId: e.produtoId ?? null,
          ...(e.details
            ? {
                produtoNome: e.details.produtoNome,
                stock: e.details.stock,
                somaDepositos: e.details.somaDepositos,
                gap: e.details.gap,
                depositoId: e.details.depositoId,
                depositoQuantidade: e.details.depositoQuantidade,
                requestedQty: e.details.requestedQty,
                driftReason: e.details.driftReason,
                depositCount: e.details.depositCount,
                lastLedgerEstoqueDepois: e.details.lastLedgerEstoqueDepois,
                authority: e.details.authority,
              }
            : {}),
        }),
      )
      return jsonError(e.message, e.code, 409, e.details ? { ...e.details } : { produtoId: e.produtoId })
    }
    if (isSaleNumberingError(e)) {
      const code = SALE_NUMBERING_ERROR_CODES.includes(e.code) ? e.code : "SALE_NUMBERING_INVARIANT_BROKEN"
      return jsonError(e.message, code, 409)
    }
    const msg = e instanceof Error ? e.message : String(e)
    if (msg.includes("STOCK_INVARIANT_DRIFT")) {
      return jsonError(msg, "STOCK_INVARIANT_DRIFT", 409)
    }
    const code =
      e && typeof e === "object" && "code" in e && typeof (e as { code: unknown }).code === "string"
        ? (e as { code: string }).code
        : undefined
    console.error("[ops/venda-persist/v2]", lojaId, msg, code ?? "")
    return NextResponse.json({ error: msg, ...(code ? { code } : {}) }, { status: 500 })
  }
}
