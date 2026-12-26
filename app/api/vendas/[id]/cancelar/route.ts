import { AparelhoCancelamentoBloqueadoError, cancelarAparelhosDaVendaTx, linhasAparelhoDoPayload } from "@/lib/aparelhos/sale-reversal"
import { bloqueioReversaoCenarioDTx } from "@/lib/comercial/venda/regularizacao-aparelho"
import { cancelarTitulosAparelhosTx, titulosDaVendaAparelhoWhere } from "@/lib/aparelhos/sale-reversal-finance"
import { requireModuleApi } from "@/lib/auth/module-access"
/**
 * POST /api/vendas/[id]/cancelar
 *
 * Cancela (estorna) uma venda PDV de forma profissional:
 * - Exige DUAS camadas de autorização (GOAL 007A): permissão normal
 *   (`pdv.cancelarVenda`) E step-up de supervisor válido, verificado no SERVIDOR.
 *   Step-up complementa a permissão — nunca a substitui.
 * - Recusa venda cuja Conta a Receber já esteja quitada (o recebimento precisa ser
 *   regularizado no Financeiro antes; `cancelContaReceber` não cancela título pago).
 * - Valida que não está já cancelada
 * - Avisa se houver devoluções parciais vinculadas
 * - Exige motivo
 * - Registra auditoria
 * - Estorna movimentação financeira quando aplicável
 * - Respeita período financeiro fechado
 */
import { NextResponse } from "next/server"
import { prisma, prismaEnsureConnected } from "@/lib/prisma"
import { opsLojaIdFromRequest, requireOpsSubscription } from "@/lib/ops-api-gate"
import { estornarMovimentacaoPorReferencia } from "@/lib/financeiro/services/movimentacoes-service"
import { recalcularSaldoCarteira } from "@/lib/financeiro/services/carteiras-service"
import { cancelContaReceber } from "@/lib/financeiro/services/contas-receber-service"
import { consultarTitulosDaVenda, travarTitulosDaVenda, VinculoTituloVendaInvalido } from "@/lib/vendas/titulos-da-venda"
import { verificarPeriodoFechado } from "@/lib/financeiro/services/fechamento-service"
import { requireEnterpriseWith } from "@/lib/auth/guard-enterprise"
import { exigirSupervisorNaEscrita, SupervisorNaoAutorizadoParaEscrita } from "@/lib/auth/supervisor-credentials"
import { ESTORNO_STEP_UP_ACTION } from "@/lib/vendas/estorno-step-up-contract"
import { getOperatorLabelFromSession } from "@/lib/auth/session-operator"
import { isVirtualSaleLine } from "@/lib/os-pdv-virtual-lines"
import { assertVendaFiscalCancelavel } from "@/lib/fiscal/venda-fiscal-state-machine"
// Boundary canônico de estoque (CAD-R2-009, da main): reposição compensatória com
// lock + ownership + ledger na mesma transação, e idempotência por chave estável.
import { StockIdempotency } from "@/lib/estoque/stock-ledger-contract"
import { atomicFixtureConfigured, commandDigest, openOptionalAtomicStockTx } from "@/lib/estoque/position/atomic-stock"
import { applyStockMutationTx, STOCK_SOURCE_CANCELAR_SEM_IMEI, type StockLedgerTx } from "@/lib/estoque/stock-ledger-service"
import { linhasPendentesDoPayload } from "@/lib/aparelhos/pendencia-imei"
// Guards de autorização e elegibilidade do estorno (pacote 007A/007B).
import { requireEstornoStepUp } from "@/lib/vendas/guard-estorno-venda"
import { avaliarRecebiveisParaEstorno } from "@/lib/vendas/estorno-recebivel-guard"
import { avaliarSessaoParaEstorno } from "@/lib/vendas/estorno-sessao-guard"
import { sumPagamentosHistorico } from "@/lib/vendas/venda-financeiro-resumo"
import { auth } from "@/auth"
import { dadosFinanceirosEmpresa } from "@/lib/gastos/financeiro-scope"
import { enqueueSaleLoyaltyCancellationInTx } from "@/lib/loyalty/server/sale-hook"
import { triggerLoyaltyQueueBestEffort } from "@/lib/loyalty/server/queue-trigger"

export const runtime = "nodejs"
export const dynamic = "force-dynamic"
export const revalidate = 0

class VendaMudouDuranteCancelamentoError extends Error {
  readonly code = "VENDA_ALTERADA_DURANTE_CANCELAMENTO"
  constructor() {
    super("A venda recebeu uma troca ou devolução enquanto era cancelada. Recarregue e tente de novo.")
    this.name = "VendaMudouDuranteCancelamentoError"
  }
}

function arredonda2(n: number): number {
  return Math.round((Number.isFinite(n) ? n : 0) * 100) / 100
}

class TituloCancelamentoRecusado extends Error {
  constructor(readonly localKey: string, readonly reason: string) {
    super("A situação de uma parcela impede o cancelamento da venda. Revise a cobrança e tente novamente.")
  }
}

export async function POST(
  req: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  const moduleDenied = await requireModuleApi(req, "sales")
  if (moduleDenied) return moduleDenied

  const storeId = opsLojaIdFromRequest(req)
  if (!storeId) return NextResponse.json({ error: "storeId obrigatório" }, { status: 400 })
  const { id: rawId } = await params
  const pedidoId = rawId?.trim()

  // ── CAMADA 1 — sessão + permissão de papel (inalterada) ───────────────────────
  const session = await auth()
  const sessionUserId = session?.user?.id
  if (session?.user) {
    const guard = await requireEnterpriseWith(
      storeId,
      (p) => p.pdv.cancelarVenda,
      "Sem permissão para cancelar vendas.",
    )
    if (!guard.ok) {
      return NextResponse.json({ ok: false, error: guard.error }, { status: guard.status })
    }
  } else {
    const sub = await requireOpsSubscription()
    if (!sub.ok) return sub.res
  }

  // ── CAMADA 2 — step-up de supervisor, verificado no SERVIDOR (GOAL 007A) ──────
  // Corre ANTES de qualquer leitura/escrita da venda: quem não provou a co-assinatura
  // não chega nem a saber se a venda existe. `sessionUserId` é obrigatório porque a
  // autorização é vinculada a quem a pediu — o PDV legado (sem sessão NextAuth) não tem
  // a quem vincular o token e, por isso, deixa de poder estornar por esta rota.
  if (!sessionUserId) {
    return NextResponse.json(
      {
        ok: false,
        error:
          "Estorno exige sessão de utilizador com autorização de supervisor. Entre com a sua conta e refaça a autorização.",
        code: "step_up_session_required",
      },
      { status: 403 },
    )
  }
  // O alvo do step-up é ESTA venda: autorização emitida para outra não passa.
  const stepUp = await requireEstornoStepUp(sessionUserId, storeId, pedidoId)
  if (!stepUp.ok) {
    return NextResponse.json(
      { ok: false, error: stepUp.error, code: stepUp.code },
      { status: stepUp.status },
    )
  }

  if (!pedidoId) {
    return NextResponse.json({ ok: false, error: "ID da venda obrigatório" }, { status: 400 })
  }

  let body: unknown
  try {
    body = await req.json()
  } catch {
    return NextResponse.json({ ok: false, error: "JSON inválido" }, { status: 400 })
  }

  const { motivo, canceladaPor, forcar } = body as {
    motivo?: string
    canceladaPor?: string
    forcar?: boolean
  }

  if (!motivo?.trim()) {
    return NextResponse.json({ ok: false, error: "Motivo do cancelamento é obrigatório" }, { status: 400 })
  }

  try {
    await prismaEnsureConnected()

    const venda = await prisma.venda.findFirst({
      where: { pedidoId, storeId },
      include: {
        itens: true,
      },
    })

    if (!venda) {
      return NextResponse.json({ ok: false, error: "Venda não encontrada" }, { status: 404 })
    }
    const vendaComAparelho = linhasAparelhoDoPayload(venda.payload).length > 0

    const cancellationIntent = commandDigest({ pedidoId, motivo: motivo.trim(), forcar: forcar === true })
    const lerRecibo = (stored: unknown) => {
      const data = stored && typeof stored === "object" && !Array.isArray(stored) ? stored as Record<string, unknown> : {}
      const receipt = data.atomicCancellation as { intent?: string; result?: Record<string, unknown> } | undefined
      return receipt?.intent === cancellationIntent ? receipt.result : undefined
    }
    if (venda.status === "cancelada") {
      const replay = atomicFixtureConfigured() ? lerRecibo(venda.payload) : undefined
      if (replay) return NextResponse.json({ ...replay, idempotente: true })
      return NextResponse.json(
        { ok: false, error: "Esta venda já foi cancelada anteriormente" },
        { status: 409 }
      )
    }

    // Gate fiscal (GOAL_003): NAO_FISCAL (todas as vendas atuais) → no-op; estados
    // fiscais bloqueados (EMITINDO/AUTORIZADA/EM_CONTINGENCIA/CANCELADA/BLOQUEADA)
    // impedem o cancelamento operacional puro.
    const fiscalGate = assertVendaFiscalCancelavel(venda)
    if (!fiscalGate.ok) {
      return NextResponse.json({ ok: false, error: fiscalGate.error, code: fiscalGate.code }, { status: fiscalGate.status })
    }

    // ── Guard de sessão de caixa (GOAL 007B · INVARIANTE 3) ─────────────────────
    // Antes de qualquer mutação. A reconciliação da gaveta deste fluxo depende de a
    // venda sair dos agregados da sessão que está sendo conferida; numa sessão já
    // fechada isso não acontece e o dinheiro sairia sem contrapartida.
    const sessaoIdDaVenda =
      venda.payload && typeof venda.payload === "object" && !Array.isArray(venda.payload)
        ? ((venda.payload as Record<string, unknown>).sessaoId as string | undefined)
        : undefined
    const sessaoDaVenda = sessaoIdDaVenda?.trim()
      ? await prisma.sessaoCaixa.findFirst({
          where: { id: sessaoIdDaVenda.trim(), storeId },
          select: { status: true },
        })
      : null
    const veredictoSessao = avaliarSessaoParaEstorno({
      sessaoId: sessaoIdDaVenda,
      sessao: sessaoDaVenda,
    })
    if (veredictoSessao.bloqueado) {
      return NextResponse.json(
        { ok: false, error: veredictoSessao.motivo, code: veredictoSessao.code },
        { status: 409 },
      )
    }

    // ── Guard de recebíveis (GOAL 007A · BLOCKER-2) ─────────────────────────────
    // Corre ANTES de qualquer mutação. Venda com título já quitado não passa por aqui:
    // `cancelContaReceber` recusa título pago, e deixar seguir produzia venda cancelada
    // convivendo com título PAGO. Parcialmente pago segue para compensação.
    const titulosDaVenda = vendaComAparelho
      ? await prisma.contaReceberTitulo.findMany({
        where: titulosDaVendaAparelhoWhere(storeId, pedidoId, venda.contaReceberTituloId),
        select: { status: true, valor: true, payload: true },
      })
      : await consultarTitulosDaVenda(prisma, venda)
    const veredito = avaliarRecebiveisParaEstorno(
      titulosDaVenda.map((t) => ({
        status: t.status,
        valor: t.valor,
        pago: sumPagamentosHistorico(t.payload),
      })),
    )
    if (veredito.bloqueado) {
      return NextResponse.json(
        {
          ok: false,
          error: veredito.motivo,
          code: veredito.code,
          titulosQuitados: veredito.titulosQuitados,
        },
        { status: 409 },
      )
    }

    // Verificar se há devoluções vinculadas (com itens para o netting de estoque)
    const devolucoes = await prisma.devolucaoVenda.findMany({
      where: { storeId, vendaLocalId: pedidoId },
      select: {
        id: true,
        tipo: true,
        valorTotal: true,
        itens: { select: { inventoryId: true, quantidade: true } },
      },
    })

    // OMNI-PDV-TROCAS-…-P1-001: a venda nascida de uma troca imediata consome o crédito da
    // própria troca; cancelá-la devolveria esse crédito a um titular que pode nem existir
    // (troca sem CPF). A reversão dela é pela tela de Troca/Devolução, não pelo cancelamento.
    const payloadVenda = venda.payload && typeof venda.payload === "object" && !Array.isArray(venda.payload) ? (venda.payload as Record<string, unknown>) : {}
    if (payloadVenda.trocaOrigem && typeof payloadVenda.trocaOrigem === "object") {
      return NextResponse.json(
        { ok: false, error: "Esta venda foi gerada por uma troca. Para desfazer, registre a devolução dela em Troca/Devolução.", code: "VENDA_DE_TROCA" },
        { status: 409 },
      )
    }

    const hasPartialReturn = devolucoes.length > 0 && venda.status !== "devolvida"

    if (hasPartialReturn && !forcar) {
      return NextResponse.json(
        {
          ok: false,
          error: "Esta venda possui devoluções registradas. Confirme o cancelamento com forcar=true.",
          devolucoes: devolucoes.length,
          requireConfirm: true,
        },
        { status: 409 }
      )
    }

    const lock = await verificarPeriodoFechado(storeId, new Date())
    if (lock.fechado) {
      return NextResponse.json(
        { ok: false, error: "Período financeiro fechado. Reabra o fechamento para cancelar vendas.", code: "periodo_fechado" },
        { status: 409 },
      )
    }

    const now = new Date()
    const operadorCancelamento = canceladaPor?.trim() || "Operador"
    // Operador para a trilha de auditoria das movimentações (preferir sessão NextAuth).
    const operadorLedger =
      (session?.user ? getOperatorLabelFromSession(session) : "") || operadorCancelamento
    // sessaoId apenas como metadata no estorno — NÃO reabrimos sessão fechada (risco documentado).
    const sessaoIdVenda =
      venda.payload && typeof venda.payload === "object"
        ? ((venda.payload as Record<string, unknown>).sessaoId as string | undefined)
        : undefined

    let estoqueRepostoCount = 0
    let estornoVendaRealizado = false
    let titulosCancelados = 0
    /** Trilha do estorno de Crédito/Vale (lida na resposta e persistida no payload). */
    const estornoCreditoTrail: Array<{
      usoId: string
      creditoId: string
      valor: number
      saldoAntes: number
      saldoDepois: number
    }> = []

    let estornoReceber = false
    let loyaltyCancelEnqueued = false
    const respostaCancelamento = () => ({
      ok: true,
      cancelada: true,
      pedidoId,
      canceladaEm: now.toISOString(),
      canceladaPor: operadorCancelamento,
      motivoCancelamento: motivo.trim(),
      estoqueReposto: estoqueRepostoCount,
      estornoVenda: estornoVendaRealizado,
      estornoFinanceiro: estornoReceber || estornoVendaRealizado,
      titulosAprazoCancelados: titulosCancelados,
      titulosAprazoRecusados: [],
      // Autorizador vem do TOKEN assinado, não de texto enviado pelo cliente (007A §5).
      autorizadoPor: { supervisorId: stepUp.supervisorId, nome: stepUp.supervisorNome },
      devolucoesMantidas: devolucoes.length,
      // Estorno do crédito/vale consumido (parcela de Crédito/Vale do pagamento).
      estornoCreditoVale: {
        usos: estornoCreditoTrail.length,
        valor:
          Math.round(estornoCreditoTrail.reduce((s, e) => s + e.valor, 0) * 100) / 100,
      },
    })

    const replay = await prisma.$transaction(async (tx) => {
      const atomicScope = await openOptionalAtomicStockTx(tx, storeId)
      // Mesmo lock das devoluções/trocas (`/api/ops/trocas`, `/api/ops/devolucao`): uma troca
      // que comitasse entre a leitura acima e este ponto não entraria no netting.
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`pdv-devolucao:${storeId}:${pedidoId}`}))`
      const devolucoesAgora = await tx.devolucaoVenda.count({ where: { storeId, vendaLocalId: pedidoId } })
      const statusAgora = await tx.venda.findUnique({ where: { id: venda.id }, select: { status: true, payload: true } })
      if (atomicScope && statusAgora?.status === "cancelada") {
        const prior = lerRecibo(statusAgora.payload)
        if (prior) return prior
      }
      if (devolucoesAgora !== devolucoes.length || statusAgora?.status !== venda.status ||
        JSON.stringify(statusAgora.payload) !== JSON.stringify(venda.payload)) {
        throw new VendaMudouDuranteCancelamentoError()
      }
      await exigirSupervisorNaEscrita(tx, stepUp.ref, { storeId, action: ESTORNO_STEP_UP_ACTION, expiraEmSegundos: stepUp.expiraEmSegundos })
      if (vendaComAparelho) {
        titulosCancelados = await cancelarTitulosAparelhosTx(tx, { storeId, pedidoId, tituloId: venda.contaReceberTituloId,
          motivo: motivo.trim(), operador: operadorLedger })
      }
      // 0. Estorno do Crédito/Vale consumido (PDV-TROCAS-VALE-HARDENING-PRE-PUBLISH-002).
      // Restaura EXATAMENTE a soma dos `UsoCreditoCliente` desta venda — numa compra
      // mista, somente a parcela de crédito/vale. Nada entra nem sai do caixa: vale
      // não é dinheiro (nenhuma MovimentacaoFinanceira é criada aqui). Idempotente:
      // o guard de status no topo (409 p/ já cancelada) impede que um replay rode
      // esta transação de novo, então o crédito nunca é devolvido duas vezes.
      const usosCredito = await tx.usoCreditoCliente.findMany({
        where: { storeId, vendaId: pedidoId },
        select: { id: true, creditoId: true, valor: true },
      })
      for (const uso of usosCredito) {
        // Incremento atômico condicionado à loja — sem write-down de outras lojas.
        const upd = await tx.clienteCredito.updateMany({
          where: { id: uso.creditoId, storeId },
          data: { saldoAtual: { increment: uso.valor } },
        })
        if (upd.count === 0) continue
        const credito = await tx.clienteCredito.findUnique({
          where: { id: uso.creditoId },
          select: { saldoAtual: true, status: true },
        })
        const saldoDepois = arredonda2(credito?.saldoAtual ?? 0)
        const saldoAntes = arredonda2(saldoDepois - uso.valor)
        // Vale com saldo restaurado volta a ser utilizável (ex.: zerado → ativo).
        if (credito && credito.status !== "ativo" && saldoDepois > 0.001) {
          await tx.clienteCredito.update({
            where: { id: uso.creditoId },
            data: { status: "ativo" },
          })
        }
        estornoCreditoTrail.push({
          usoId: uso.id,
          creditoId: uso.creditoId,
          valor: arredonda2(uso.valor),
          saldoAntes,
          saldoDepois,
        })
      }

      // 1. Marca a venda como cancelada — o payload ganha a trilha de estorno do vale.
      const payloadAtual =
        venda.payload && typeof venda.payload === "object" && !Array.isArray(venda.payload)
          ? (venda.payload as Record<string, unknown>)
          : {}
      await tx.venda.update({
        where: { id: venda.id },
        data: {
          status: "cancelada",
          canceladaEm: now,
          canceladaPor: operadorCancelamento,
          motivoCancelamento: motivo.trim(),
          ...(estornoCreditoTrail.length > 0
            ? {
                payload: {
                  ...payloadAtual,
                  estornoCreditoVale: {
                    at: now.toISOString(),
                    operador: operadorLedger,
                    usos: estornoCreditoTrail,
                  },
                },
              }
            : {}),
        },
      })

      // 1b. Aparelho por IMEI (OMNI-APARELHOS-ENDTOEND-001): garantia cancelada e a unidade
      // volta a revisão, sem reposição comercial automática. Vendas sem
      // aparelho não consultam as tabelas de aparelhos.
      // Cenário D (aparelho regularizado depois da venda): sem linha de aparelho no payload o
      // cancelamento genérico deixaria a garantia ativa — recusa explícita (fail-closed).
      const bloqueioD = await bloqueioReversaoCenarioDTx(tx, { storeId, vendaId: venda.id, aparelhoIdsNoPayload: linhasAparelhoDoPayload(venda.payload).map((l) => l.aparelhoId) }, "cancelamento")
      if (bloqueioD) throw new AparelhoCancelamentoBloqueadoError(bloqueioD)
      await cancelarAparelhosDaVendaTx(tx, { storeId, vendaId: venda.id, pedidoId, operador: operadorLedger, payload: venda.payload })
      // Unidades identificadas voltam pela revisão do módulo (nunca pela reposição comercial).
      const unidadesEmRevisao = new Map<string, number>()
      for (const l of linhasAparelhoDoPayload(venda.payload)) unidadesEmRevisao.set(l.produtoId, (unidadesEmRevisao.get(l.produtoId) ?? 0) + 1)
      // PDV-APARELHO-IMEI-OPCIONAL-001: linha vendida sem IMEI só tirou saldo comercial — repõe.
      const produtosSemImei = new Set(linhasPendentesDoPayload(venda.payload).map((l) => l.produtoId))

      // Resolução de produto (id|sku|barcode) com cache por inventoryId.
      const resolveCache = new Map<string, string | null>()
      const resolveProdutoId = async (rawInvId: string): Promise<string | null> => {
        if (resolveCache.has(rawInvId)) return resolveCache.get(rawInvId) ?? null
        const p = await tx.produto.findFirst({
          where: { storeId, OR: [{ id: rawInvId }, { sku: rawInvId }, { barcode: rawInvId }] },
          select: { id: true },
        })
        const id = p?.id ?? null
        resolveCache.set(rawInvId, id)
        return id
      }

      // 2. Reposição de estoque — repõe o LÍQUIDO (vendido − já devolvido na Fase 0),
      // evitando duplicidade de entrada quando a venda já tem devoluções. origem "cancelamento_pdv".
      const soldByProdutoId = new Map<string, number>()
      for (const it of venda.itens) {
        const raw = (it.inventoryId ?? "").trim()
        if (!raw || isVirtualSaleLine(raw)) continue
        const q = Math.max(0, Math.round(it.quantidade))
        if (q <= 0) continue
        const pid = await resolveProdutoId(raw)
        if (!pid) continue
        soldByProdutoId.set(pid, (soldByProdutoId.get(pid) ?? 0) + q)
      }
      const returnedByProdutoId = new Map<string, number>()
      for (const dev of devolucoes) {
        for (const it of dev.itens) {
          const raw = (it.inventoryId ?? "").trim()
          if (!raw || isVirtualSaleLine(raw)) continue
          const q = Math.max(0, Math.round(it.quantidade))
          if (q <= 0) continue
          const pid = await resolveProdutoId(raw)
          if (!pid) continue
          returnedByProdutoId.set(pid, (returnedByProdutoId.get(pid) ?? 0) + q)
        }
      }
      for (const [produtoId, sold] of soldByProdutoId) {
        // Unidade por IMEI identificada só retorna ao saldo após conferência e liberação no módulo.
        const net = sold - (returnedByProdutoId.get(produtoId) ?? 0) - (unidadesEmRevisao.get(produtoId) ?? 0)
        if (net <= 0) continue
        // Idempotência era dupla (CAD-R2-009): guarda legado por
        // (documento, produto, origem) cobre reposições pré-009 sem chave;
        // o boundary dedupeia retries pela chave estável.
        const jaExiste = await tx.movimentacaoEstoque.findFirst({
          where: { storeId, documento: pedidoId, produtoId, origem: "cancelamento_pdv" },
          select: { id: true },
        })
        if (jaExiste) continue
        // CAD-R2-009: reposição compensatória pelo boundary canônico (lock +
        // ownership + depósito + ledger na MESMA transação do cancelamento).
        // Nunca "seta stock de volta": cria movimento de entrada compensatório.
        // operadorLedger aqui é SOMENTE o rótulo server-derived da sessão;
        // `canceladaPor` (input do client) NÃO entra no contexto confiável.
        const ledgerOperator = (session?.user ? getOperatorLabelFromSession(session) : "").trim() || null
        const repo = await applyStockMutationTx(
          tx as unknown as StockLedgerTx,
          { storeId, principal: null, source: produtosSemImei.has(produtoId) ? STOCK_SOURCE_CANCELAR_SEM_IMEI : "vendas-cancelar", operatorLabel: ledgerOperator },
          {
            kind: "entrada",
            produtoId,
            quantidade: net,
            origem: "cancelamento_pdv",
            documento: pedidoId,
            motivo: `Cancelamento venda ${pedidoId}`,
            idempotencyKey: StockIdempotency.cancelamento(pedidoId, produtoId),
          },
        )
        if (!repo.ok) {
          // Produto excluído entre a resolução e a reposição: legado pulava.
          if (repo.code === "NOT_FOUND") continue
          throw new Error(`[vendas/cancelar] reposição de estoque falhou: ${repo.code} ${repo.message}`)
        }
        if (!repo.idempotente) estoqueRepostoCount += 1
      }

      // 3. Estorno financeiro à vista — reverte o valor LÍQUIDO da entrada de venda
      // (origem "venda") descontando o que já foi estornado por devoluções. Idempotente.
      const jaEstornado = await tx.movimentacaoFinanceira.findFirst({
        where: { storeId, referenciaId: pedidoId, tipo: "saida", origem: "cancelamento_pdv" },
        select: { id: true },
      })
      if (!jaEstornado) {
        const entradas = await tx.movimentacaoFinanceira.findMany({
          where: { storeId, referenciaId: pedidoId, tipo: "entrada", origem: "venda" },
          select: { valor: true },
        })
        const valorEntrada = arredonda2(entradas.reduce((s, m) => s + (m.valor ?? 0), 0))
        let valorJaRefund = 0
        const devIds = devolucoes.map((d) => d.id)
        if (devIds.length > 0) {
          const refunds = await tx.movimentacaoFinanceira.findMany({
            where: { storeId, referenciaId: { in: devIds }, tipo: "saida", origem: "devolucao_pdv" },
            select: { valor: true },
          })
          valorJaRefund = arredonda2(refunds.reduce((s, m) => s + (m.valor ?? 0), 0))
          // Vale-troca e troca devolvem o valor ao cliente como CRÉDITO (sem saída de caixa
          // desde OMNI-PDV-TROCAS-…-P1-001). Esse valor já saiu da venda: sem descontá-lo, o
          // cancelamento estornaria em dinheiro o que o cliente já levou em produto ou vale.
          // Devolução legada que tenha saída própria já foi contada acima (não soma duas vezes).
          const comSaida = new Set((await tx.movimentacaoFinanceira.findMany({
            where: { storeId, referenciaId: { in: devIds }, tipo: "saida", origem: "devolucao_pdv" },
            select: { referenciaId: true },
          })).map((m) => m.referenciaId))
          const emCredito = devolucoes
            .filter((d) => (d.tipo === "troca" || d.tipo === "vale_credito") && !comSaida.has(d.id))
            .reduce((s, d) => s + (d.valorTotal ?? 0), 0)
          valorJaRefund = arredonda2(valorJaRefund + emCredito)
        }
        const valorEstorno = arredonda2(Math.max(0, valorEntrada - valorJaRefund))
        if (valorEstorno > 0) {
          await tx.movimentacaoFinanceira.create({
            data: {
              ...await dadosFinanceirosEmpresa(tx, storeId, valorEstorno),
              storeId,
              tipo: "saida",
              valor: valorEstorno,
              descricao: `Estorno cancelamento venda ${pedidoId}${sessaoIdVenda ? ` | sessão ${sessaoIdVenda}` : ""}`,
              origem: "cancelamento_pdv",
              referenciaId: pedidoId,
            },
          })
          estornoVendaRealizado = true
        }
      }

      // A mesma transação preserva a autorização durante a compensação das parcelas.
      const titulosAprazo = vendaComAparelho ? [] : await travarTitulosDaVenda(tx, venda, { compensar: true })
      const carteirasParaRecalcular = new Set<string>()
      for (const titulo of titulosAprazo) {
        // Cancelar verifica e trava o título antes que o estorno ao razão trave a carteira.
        const res = await cancelContaReceber({ db: tx, storeId, id: titulo.id, motivo: motivo.trim(), userLabel: operadorCancelamento })
        if (!res.ok) {
          if (res.reason === "titulo_estornado") continue
          throw new TituloCancelamentoRecusado(titulo.localKey ?? titulo.id, res.reason)
        }
        const estorno = await estornarMovimentacaoPorReferencia(storeId, titulo.id, "receber", { db: tx, carteirasParaRecalcular })
        if (!estorno.ok) throw new TituloCancelamentoRecusado(titulo.localKey ?? titulo.id, estorno.reason)
        if (estorno.action === "created") estornoReceber = true
        titulosCancelados += 1
      }
      for (const carteiraId of [...carteirasParaRecalcular].sort()) {
        await recalcularSaldoCarteira(carteiraId, storeId, tx)
      }
      // 4. Omni Loyalty (C5): estorno total de pontos/cashback/benefícios e restauração do resgate (idempotente).
      const loyaltyRev = await enqueueSaleLoyaltyCancellationInTx(tx, {
        storeId,
        vendaId: venda.id,
        payload: venda.payload,
        cancelId: venda.id,
        now,
      })
      if (loyaltyRev.enqueued) loyaltyCancelEnqueued = true
      if (atomicScope) {
        const current = await tx.venda.findUniqueOrThrow({ where: { id: venda.id }, select: { payload: true } })
        const payload = current.payload && typeof current.payload === "object" && !Array.isArray(current.payload) ? current.payload : {}
        await tx.venda.update({ where: { id: venda.id }, data: {
          payload: { ...payload, atomicCancellation: { intent: cancellationIntent, result: respostaCancelamento() } },
        } })
      }
      return null
    })

    if (!replay && loyaltyCancelEnqueued) {
      await triggerLoyaltyQueueBestEffort(storeId, { workerTag: "venda-cancelar" })
    }

    return NextResponse.json(replay ? { ...replay, idempotente: true } : respostaCancelamento())
  } catch (e) {
    if (e instanceof TituloCancelamentoRecusado) {
      return NextResponse.json({ ok: false, error: e.message, code: "titulo_nao_cancelado", titulosAprazoRecusados: [{ localKey: e.localKey, reason: e.reason }] }, { status: 409 })
    }
    if (e instanceof VinculoTituloVendaInvalido) {
      return NextResponse.json({ ok: false, error: e.message, code: e.code }, { status: 409 })
    }
    if (e instanceof SupervisorNaoAutorizadoParaEscrita) {
      return NextResponse.json({ ok: false, error: e.message, code: "step_up_required" }, { status: 403 })
    }
    if (e instanceof AparelhoCancelamentoBloqueadoError || e instanceof VendaMudouDuranteCancelamentoError) {
      return NextResponse.json({ ok: false, error: e.message, code: e.code }, { status: 409 })
    }
    const msg = e instanceof Error ? e.message : String(e)
    console.error("[vendas/cancelar]", msg)
    return NextResponse.json(
      { ok: false, error: "Falha ao cancelar venda", detail: process.env.NODE_ENV === "development" ? msg : undefined },
      { status: 503 }
    )
  }
}
