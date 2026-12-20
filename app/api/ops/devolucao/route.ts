import { APARELHO_REVERSAO_NAO_INTEGRADA, AparelhoDevolucaoBloqueadaError, linhasAparelhoDoPayload, operacaoTocaAparelho } from "@/lib/aparelhos/sale-reversal"
import { bloqueioReversaoCenarioDTx } from "@/lib/comercial/venda/regularizacao-aparelho"
import { isSerializedDeviceProduct } from "@/lib/aparelhos/serialized-product"
import { requireModuleApi } from "@/lib/auth/module-access"
import { NextResponse } from "next/server"
import { prisma } from "@/lib/prisma"
import { opsLojaIdFromRequestForWrite } from "@/lib/ops-api-gate"
import { apiGuardEnterpriseOrOps } from "@/lib/auth/api-enterprise-guard"
import { auth } from "@/auth"
import { getOperatorLabelFromSession } from "@/lib/auth/session-operator"
import { createSaida } from "@/lib/financeiro/services/movimentacoes-service"
import { verificarPeriodoFechado } from "@/lib/financeiro/services/fechamento-service"
import { isVirtualSaleLine } from "@/lib/os-pdv-virtual-lines"
import type { Prisma } from "@/generated/prisma"
import { StockIdempotency } from "@/lib/estoque/stock-ledger-contract"
import { atomicFixtureConfigured, commandDigest, openOptionalAtomicStockTx } from "@/lib/estoque/position/atomic-stock"
import { applyStockMutationTx, type StockLedgerTx } from "@/lib/estoque/stock-ledger-service"
import { z } from "zod"
import { linhasComDisponibilidade, linhasDaVenda } from "@/lib/pdv/trocas/troca-disponibilidade"
import { recebimentoDaVenda } from "@/lib/pdv/trocas/troca-recebimento"
import { consultarTitulosDaVenda, VinculoTituloVendaInvalido } from "@/lib/vendas/titulos-da-venda"
import { sumPagamentosHistorico } from "@/lib/vendas/venda-financeiro-resumo"
import { enqueueSaleLoyaltyPartialReturnInTx } from "@/lib/loyalty/server/sale-hook"
import { triggerLoyaltyQueueBestEffort } from "@/lib/loyalty/server/queue-trigger"

export const runtime = "nodejs"
export const dynamic = "force-dynamic"
export const revalidate = 0

function arredonda2(n: number): number {
  return Math.round((Number.isFinite(n) ? n : 0) * 100) / 100
}

class VendaComSaldoEmAbertoError extends Error {
  readonly code = "VENDA_COM_SALDO_EM_ABERTO"
  constructor(saldo: number) {
    super(`Venda com ${saldo.toFixed(2)} ainda a receber (a prazo/carnê): devolução financeira bloqueada até a quitação.`)
    this.name = "VendaComSaldoEmAbertoError"
  }
}

class DevolucaoAcimaDoDisponivelError extends Error {
  readonly code = "DEVOLUCAO_ACIMA_DO_DISPONIVEL"
  constructor(nome: string, disponivel: number) {
    super(`${nome}: quantidade acima do disponível para devolução (disponível: ${disponivel}).`)
    this.name = "DevolucaoAcimaDoDisponivelError"
  }
}

class DevolucaoEfeitoAmbiguo extends Error {
  readonly code = "DEVOLUCAO_EFEITO_AMBIGUO"
  constructor() { super("Selecione reembolso ou emissão de crédito para esta devolução.") }
}

class DevolucaoIdempotenciaConflito extends Error {
  readonly code = "DEVOLUCAO_LOCAL_ID_COLISAO"
  constructor() { super("Este número de devolução já pertence a outro pedido ou conteúdo.") }
}

/** Replay legítimo = mesma venda, efeito e itens. Documentos anteriores conservam a leitura compatível. */
function isMesmaDevolucaoLegada(
  existing: { vendaLocalId: string; tipo: string; payload: Prisma.JsonValue; itens: Array<{ inventoryId: string | null; quantidade: number }> },
  data: { vendaLocalId: string; tipo: string; itens: Array<{ inventoryId?: string; quantidade: number }> },
  intent: string,
): boolean {
  if ((existing.vendaLocalId || "") !== (data.vendaLocalId || "") || existing.tipo !== data.tipo) return false
  const stored = existing.payload && typeof existing.payload === "object" && !Array.isArray(existing.payload)
    ? existing.payload.atomicReturnDigest : null
  if (atomicFixtureConfigured() && typeof stored === "string") return stored === intent
  const assinatura = (rows: Array<{ inventoryId?: string | null; quantidade: number }>) =>
    rows
      .map((r) => `${(r.inventoryId ?? "").trim()}×${r.quantidade}`)
      .sort()
      .join("|")
  return assinatura(existing.itens) === assinatura(data.itens)
}

const itemSchema = z.object({
  inventoryId: z.string().optional(),
  nome: z.string().default(""),
  quantidade: z.number().int().min(1),
  valorUnitario: z.number().min(0).default(0),
  valorTotal: z.number().min(0).default(0),
})

const schema = z.object({
  localId: z.string().min(1),
  vendaLocalId: z.string().default(""),
  sessaoId: z.string().optional(),
  tipo: z.enum(["vale_credito", "somente_estoque", "troca", "devolucao"]),
  valorTotal: z.number().min(0).default(0),
  creditoEmitido: z.number().min(0).default(0),
  clienteNome: z.string().default(""),
  clienteDoc: z.string().default(""),
  operador: z.string().default(""),
  motivo: z.string().default(""),
  observacao: z.string().default(""),
  itens: z.array(itemSchema).min(1),
  /** Snapshot JSON da devolução para auditoria. */
  payload: z.record(z.unknown()).optional(),
})

export async function POST(req: Request) {
  const moduleDenied = await requireModuleApi(req, "sharedPayment")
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
    (p) => p.pdv.devolucao,
    "Sem permissão para registrar devoluções.",
  )
  if (denied) return denied

  const data = parsed.data
  const intent = commandDigest({
    vendaLocalId: data.vendaLocalId, tipo: data.tipo, sessaoId: data.sessaoId ?? null,
    valorTotal: data.valorTotal, creditoEmitido: data.creditoEmitido, clienteDoc: data.clienteDoc.replace(/\D/g, ""),
    motivo: data.motivo.trim(), itens: data.itens.map((item) => [item.inventoryId?.trim() ?? "", item.quantidade,
      item.valorUnitario, item.valorTotal]).sort((left, right) => JSON.stringify(left).localeCompare(JSON.stringify(right), "en")),
  })
  const session = await auth()
  const operadorFinal =
    data.operador?.trim() || (session?.user ? getOperatorLabelFromSession(session) : "")

  // ── Idempotência: se já existir, retornar como sucesso ──────────────────────
  const returnIdentity = { storeId_localId: { storeId: lojaId, localId: data.localId } }
  const returnSelect = { id: true, localId: true, vendaLocalId: true, tipo: true, payload: true,
    itens: { select: { inventoryId: true, quantidade: true } } } as const
  const existing = await prisma.devolucaoVenda.findUnique({ where: returnIdentity, select: returnSelect })
  if (existing) {
    // OMNI-PDV-TROCAS-…-P1-001: o `localId` legado (DEV-AAAA-NNNN) é um contador POR
    // NAVEGADOR — dois terminais geram o mesmo número. Só é replay se for a MESMA
    // devolução (mesma venda e mesmos itens); senão é colisão e nada pode ser dado como
    // sincronizado (antes, o servidor respondia ok e a devolução sumia em silêncio).
    if (!isMesmaDevolucaoLegada(existing, data, intent)) {
      console.warn(
        "[ops/devolucao] local-id-colisao",
        JSON.stringify({ lojaId, localId: data.localId, vendaExistente: existing.vendaLocalId, vendaRecebida: data.vendaLocalId }),
      )
      return NextResponse.json(
        {
          error: "Este número de devolução já pertence a outra devolução (outro terminal). Refaça pela tela de Trocas.",
          code: "DEVOLUCAO_LOCAL_ID_COLISAO",
        },
        { status: 409 },
      )
    }
    return NextResponse.json({ ok: true, devolucaoId: existing.id, idempotente: true })
  }

  const lock = await verificarPeriodoFechado(lojaId, new Date())
  if (lock.fechado) {
    return NextResponse.json(
      { error: "Período financeiro fechado. Reabra o fechamento para registrar devoluções.", code: "periodo_fechado" },
      { status: 409 },
    )
  }

  // ── Validar sessão se fornecida ─────────────────────────────────────────────
  if (data.sessaoId) {
    const sessao = await prisma.sessaoCaixa.findFirst({
      where: { id: data.sessaoId, storeId: lojaId },
      select: { id: true, status: true },
    })
    if (!sessao) {
      return NextResponse.json({ error: "Sessão de caixa não encontrada." }, { status: 404 })
    }
    // Aviso (não bloqueia): caixa fechado com override
    if (sessao.status === "FECHADA") {
      console.warn(`[ops/devolucao] sessão ${data.sessaoId} já fechada — devolução permitida com override`)
    }
  }

  try {
    // Valor autoritativo — pode ser recalculado DENTRO da transação (passo 0) e
    // é usado fora dela pela integração financeira (createSaida).
    let valorTotalEfetivo = data.valorTotal
    // Aparelho por IMEI: devolução ainda não integrada (F8) — fail-closed, nada é gravado.
    if (data.vendaLocalId) {
      const origem = await prisma.venda.findFirst({ where: { pedidoId: data.vendaLocalId, storeId: lojaId }, select: { id: true, payload: true } })
      if (origem && operacaoTocaAparelho(origem.payload, data.itens.map((i) => i.inventoryId ?? ""))) {
        return NextResponse.json({ error: APARELHO_REVERSAO_NAO_INTEGRADA.message, code: APARELHO_REVERSAO_NAO_INTEGRADA.code }, { status: 409 })
      }
      // Cenário D (aparelho regularizado depois da venda, sem linha no payload): fail-closed.
      const bloqueioD = origem
        ? await bloqueioReversaoCenarioDTx(prisma, {
          storeId: lojaId, vendaId: origem.id, aparelhoIdsNoPayload: linhasAparelhoDoPayload(origem.payload).map((l) => l.aparelhoId),
        }, "troca_devolucao")
        : null
      if (bloqueioD) return NextResponse.json({ error: bloqueioD, code: "APARELHO_REGULARIZADO_FORA_DA_VENDA" }, { status: 409 })
    }

    const result = await prisma.$transaction(async (tx) => {
      const atomicScope = await openOptionalAtomicStockTx(tx, lojaId)
      if (atomicScope) {
        const replay = await tx.devolucaoVenda.findUnique({ where: returnIdentity, select: returnSelect })
        if (replay) {
          if (!isMesmaDevolucaoLegada(replay, data, intent)) throw new DevolucaoIdempotenciaConflito()
          return { devolucaoId: replay.id, idempotente: true as const }
        }
        if (!data.vendaLocalId) throw new DevolucaoAcimaDoDisponivelError(data.localId, 0)
        if (data.tipo === "devolucao" && data.creditoEmitido > 0) throw new DevolucaoEfeitoAmbiguo()
      }
      // 0. Valor autoritativo — quando a venda de origem existe no banco, o valor
      // devolvido e o crédito emitido são RECALCULADOS dos itens persistidos
      // (unitário = lineTotal/quantidade da venda original × qtd devolvida) e o
      // crédito é limitado ao valor efetivamente devolvido — o client nunca é
      // autoridade financeira. Só substitui quando TODAS as linhas resolvem na
      // venda original; caso contrário (venda legada fora do banco), mantém os
      // valores do client com warning.
      const physicalReferences = new Map<string, string>()
      let creditoEfetivo = data.tipo === "somente_estoque" ? 0 : data.creditoEmitido
      let loyaltyReturnContext: {
        vendaId: string
        payload: unknown
        originalLines: Array<{ lineIndex: number; quantity: number }>
        returnedLines: Array<{ lineIndex: number; returnedQuantity: number }>
      } | null = null
      if (data.vendaLocalId) {
        // Mesmo lock do fluxo novo (`/api/ops/trocas`): devoluções da mesma venda em série.
        await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`pdv-devolucao:${lojaId}:${data.vendaLocalId}`}))`
        const vendaOrigem = await tx.venda.findFirst({
          where: { pedidoId: data.vendaLocalId, storeId: lojaId },
          select: {
            id: true,
            total: true,
            status: true,
            payload: true,
            contaReceberTituloId: true,
            itens: { select: { inventoryId: true, nome: true, quantidade: true, precoUnitario: true, lineTotal: true }, orderBy: { id: "asc" } },
          },
        })
        if (atomicScope && !vendaOrigem) throw new DevolucaoAcimaDoDisponivelError(data.vendaLocalId, 0)
        if (vendaOrigem) {
          if (vendaOrigem.status === "cancelada") throw new DevolucaoAcimaDoDisponivelError(data.vendaLocalId, 0)
          // Quantidade é autoridade do SERVIDOR: devoluções já persistidas desta venda
          // (inclusive as do fluxo novo) — nunca o `qtyReturned` do navegador.
          const anteriores = await tx.devolucaoVenda.findMany({
            where: { storeId: lojaId, vendaLocalId: data.vendaLocalId },
            select: { id: true, localId: true, tipo: true, at: true, payload: true, itens: { select: { inventoryId: true, nome: true, quantidade: true } } },
          })
          const linhasOrig = linhasDaVenda(vendaOrigem.payload, vendaOrigem.itens)
          const disp = linhasComDisponibilidade(linhasOrig, anteriores).linhas
          const mappedByLine = new Map<number, number>()
          const availByLine = new Map(disp.map((l) => [l.lineIndex, l.disponivel]))
          for (const it of data.itens) {
            const k = (it.inventoryId ?? "").trim()
            let rem = it.quantidade
            for (const l of disp) {
              if (rem <= 0) break
              const matches = k
                ? l.inventoryId === k || l.produtoId === k || l.name === it.nome
                : l.name === it.nome
              if (!matches) continue
              const avail = availByLine.get(l.lineIndex) ?? 0
              if (avail <= 0) continue
              const take = Math.min(rem, avail)
              mappedByLine.set(l.lineIndex, (mappedByLine.get(l.lineIndex) ?? 0) + take)
              availByLine.set(l.lineIndex, avail - take)
              rem -= take
            }
          }
          const mappedReturned = [...mappedByLine.entries()].map(([lineIndex, returnedQuantity]) => ({
            lineIndex,
            returnedQuantity,
          }))
          loyaltyReturnContext = {
            vendaId: vendaOrigem.id,
            payload: vendaOrigem.payload,
            originalLines: linhasOrig.map((l) => ({ lineIndex: l.lineIndex, quantity: l.quantity })),
            returnedLines: mappedReturned,
          }
          const livrePorChave = new Map<string, number>()
          const physicalItems = new Set(vendaOrigem.itens.filter((item) => item.quantidade > 0).map((item) => item.inventoryId))
          const aliases = new Map<string, string>()
          for (const l of disp) {
            const canonical = l.produtoId || l.inventoryId
            if (!canonical) continue
            for (const alias of [l.inventoryId, l.produtoId]) {
              if (!alias) continue
              if (aliases.has(alias) && aliases.get(alias) !== canonical) throw new DevolucaoAcimaDoDisponivelError(alias, 0)
              aliases.set(alias, canonical)
            }
            livrePorChave.set(canonical, (livrePorChave.get(canonical) ?? 0) + l.disponivel)
          }
          for (const it of data.itens) {
            const k = (it.inventoryId ?? "").trim()
            if (!k) continue
            const canonical = aliases.get(k) ?? k
            const livre = livrePorChave.get(canonical)
            if ((atomicScope && !isVirtualSaleLine(k) && (livre === undefined || !physicalItems.has(canonical))) ||
              (livre !== undefined && it.quantidade > livre)) {
              throw new DevolucaoAcimaDoDisponivelError(it.nome || k, livre ?? 0)
            }
            if (livre !== undefined) {
              livrePorChave.set(canonical, livre - it.quantidade)
              if (atomicScope && !isVirtualSaleLine(k)) physicalReferences.set(k, canonical)
            }
          }
          // OMNI-PDV-TROCAS-…-P1-002: só devolve dinheiro/crédito do que foi RECEBIDO.
          if (data.tipo !== "somente_estoque") {
            const titulos = await consultarTitulosDaVenda(tx, {
              storeId: lojaId, pedidoId: data.vendaLocalId, contaReceberTituloId: vendaOrigem.contaReceberTituloId,
            })
            const rec = recebimentoDaVenda(
              vendaOrigem.total,
              (vendaOrigem.payload as { paymentBreakdown?: unknown } | null)?.paymentBreakdown,
              titulos.map((t) => ({ status: t.status, valor: t.valor, pago: sumPagamentosHistorico(t.payload) })),
            )
            if (rec.saldoAberto > 0.009) throw new VendaComSaldoEmAbertoError(rec.saldoAberto)
          }
          let totalCalc = 0
          let todasResolvidas = true
          for (const it of data.itens) {
            const sourceId = (it.inventoryId ?? "").trim()
            const canonical = aliases.get(sourceId) ?? sourceId
            const originals = vendaOrigem.itens.filter((iv) => iv.inventoryId === canonical && iv.quantidade > 0)
            const orig = originals[0]
            if (originals.length > 1 && new Set(originals.map((line) => line.lineTotal / line.quantidade)).size > 1) {
              throw new DevolucaoAcimaDoDisponivelError(it.nome || "", 0)
            }
            if (!orig) {
              todasResolvidas = false
              break
            }
            totalCalc += (orig.lineTotal / orig.quantidade) * it.quantidade
          }
          if (atomicScope && !todasResolvidas && data.tipo !== "somente_estoque") {
            throw new DevolucaoAcimaDoDisponivelError(data.vendaLocalId, 0)
          }
          if (todasResolvidas) {
            valorTotalEfetivo = arredonda2(totalCalc)
            if (creditoEfetivo > valorTotalEfetivo) {
              console.warn(
                "[ops/devolucao] credito-emitido-reduzido-ao-valor-devolvido",
                JSON.stringify({ localId: data.localId, venda: data.vendaLocalId, creditoEmitido: data.creditoEmitido, valorDevolvido: valorTotalEfetivo }),
              )
              creditoEfetivo = valorTotalEfetivo
            }
            if (Math.abs(valorTotalEfetivo - data.valorTotal) > 0.01) {
              console.warn(
                "[ops/devolucao] valor-total-divergente-do-client",
                JSON.stringify({ localId: data.localId, client: data.valorTotal, servidor: valorTotalEfetivo }),
              )
            }
          }
        }
      }

      // 1. Criar documento de devolução
      const dev = await tx.devolucaoVenda.create({
        data: {
          storeId: lojaId,
          localId: data.localId,
          vendaLocalId: data.vendaLocalId,
          sessaoId: data.sessaoId ?? null,
          tipo: data.tipo,
          valorTotal: valorTotalEfetivo,
          creditoEmitido: creditoEfetivo,
          clienteNome: data.clienteNome,
          clienteDoc: data.clienteDoc,
          operador: operadorFinal,
          motivo: data.motivo,
          observacao: data.observacao,
          payload: atomicScope
            ? ({ ...data.payload, atomicReturnDigest: intent } as Prisma.InputJsonValue)
            : data.payload ? (data.payload as Prisma.InputJsonValue) : undefined,
          itens: {
            create: data.itens.map((it) => ({
              inventoryId: physicalReferences.get(it.inventoryId?.trim() ?? "") ?? it.inventoryId ?? null,
              nome: it.nome,
              quantidade: it.quantidade,
              valorUnitario: it.valorUnitario,
              valorTotal: it.valorTotal,
            })),
          },
        },
        include: { itens: true },
      })

      // 2. Estoque REAL — devolve itens ao estoque + ledger auditável.
      // CAD-R2-009: cada devolução gera ENTRADA compensatória pelo boundary
      // canônico (lock + ownership + depósito + ledger na MESMA transação).
      // Nunca "seta stock de volta": movimento compensatório com idempotência
      // por (devolução, produto). Guarda legado por (documento, produto,
      // origem) cobre devoluções pré-009 sem chave.
      // CAD-R2-009 §5: ledger usa SOMENTE rótulo server-derived da sessão;
      // `data.operador` (input do client) permanece no documento, fora da
      // autoridade de estoque.
      const ledgerOperator = (session?.user ? getOperatorLabelFromSession(session) : "").trim() || null
      const physicalQuantities = new Map<string, number>()
      for (const it of data.itens) {
        const rawInvId = (it.inventoryId ?? "").trim()
        if (!rawInvId || isVirtualSaleLine(rawInvId)) continue
        const qty = it.quantidade
        if (!Number.isInteger(qty)) throw new DevolucaoAcimaDoDisponivelError(it.nome || rawInvId, 0)
        if (qty <= 0) continue

        const canonicalProductId = physicalReferences.get(rawInvId)
        if (atomicScope && !canonicalProductId) throw new DevolucaoAcimaDoDisponivelError(it.nome || rawInvId, 0)
        const produto = await tx.produto.findFirst({
          where: canonicalProductId
            ? { storeId: lojaId, id: canonicalProductId }
            : { storeId: lojaId, OR: [{ id: rawInvId }, { sku: rawInvId }, { barcode: rawInvId }] },
          select: { id: true, metadata: true },
        })
        if (!produto) {
          if (atomicScope) throw new DevolucaoAcimaDoDisponivelError(it.nome || rawInvId, 0)
          continue
        }
        // Modelo de aparelho por IMEI: saldo só volta pela unidade (devolução não integrada) — fail-closed.
        if (isSerializedDeviceProduct(produto.metadata)) throw new AparelhoDevolucaoBloqueadaError()

        physicalQuantities.set(produto.id, (physicalQuantities.get(produto.id) ?? 0) + qty)
      }
      for (const [produtoId, qty] of [...physicalQuantities].sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0)) {
        const jaExiste = await tx.movimentacaoEstoque.findFirst({
          where: { storeId: lojaId, documento: data.localId, produtoId, origem: "devolucao" },
          select: { id: true },
        })
        if (jaExiste) continue

        const dev = await applyStockMutationTx(
          tx as unknown as StockLedgerTx,
          { storeId: lojaId, principal: null, source: "ops-devolucao", operatorLabel: ledgerOperator },
          {
            kind: "entrada",
            produtoId,
            quantidade: qty,
            origem: "devolucao",
            documento: data.localId,
            motivo: data.motivo?.trim() || `Devolução ${data.localId}`,
            idempotencyKey: StockIdempotency.devolucao(data.localId, produtoId),
          },
        )
        if (!dev.ok) {
          if (dev.code === "NOT_FOUND" && !atomicScope) continue
          throw new Error(`[ops/devolucao] devolução ao estoque falhou: ${dev.code} ${dev.message}`)
        }
      }

      // 3. Status da Venda — parcialmente_devolvida / devolvida (com base no total devolvido).
      // Agrega as quantidades de todas as devoluções da venda (inclui a recém-criada) e
      // compara com o total vendido. Best-effort: venda pode não existir no banco.
      if (data.vendaLocalId) {
        const venda = await tx.venda.findFirst({
          where: { pedidoId: data.vendaLocalId, storeId: lojaId },
          select: { id: true, status: true, itens: { select: { quantidade: true } } },
        })
        if (venda && venda.status !== "cancelada") {
          const totalVendido = venda.itens.reduce((s, i) => s + (i.quantidade || 0), 0)
          const devs = await tx.devolucaoVenda.findMany({
            where: { storeId: lojaId, vendaLocalId: data.vendaLocalId },
            select: { itens: { select: { quantidade: true } } },
          })
          const totalDevolvido = devs.reduce(
            (s, d) => s + d.itens.reduce((a, i) => a + (i.quantidade || 0), 0),
            0,
          )
          const novoStatus =
            totalVendido > 0 && totalDevolvido >= totalVendido
              ? "devolvida"
              : totalDevolvido > 0
                ? "parcialmente_devolvida"
                : venda.status
          if (novoStatus !== venda.status) {
            await tx.venda.update({ where: { id: venda.id }, data: { status: novoStatus } })
          }
        }
      }

      // 4. Crédito persistente — cria ClienteCredito quando vale é emitido.
      // Uma devolução gera crédito UMA única vez: o guard de idempotência por
      // [storeId, localId] no topo já devolve replay antes daqui, e o crédito é
      // criado na MESMA transação do documento de devolução.
      if (creditoEfetivo > 0 && data.tipo !== "somente_estoque") {
        const docNorm = data.clienteDoc.replace(/\D/g, "")
        if (docNorm) {
          await tx.clienteCredito.create({
            data: {
              storeId: lojaId,
              clienteDoc: docNorm,
              clienteNome: data.clienteNome,
              devolucaoId: dev.id,
              vendaOrigemId: data.vendaLocalId,
              valorOriginal: arredonda2(creditoEfetivo),
              saldoAtual: arredonda2(creditoEfetivo),
              status: "ativo",
            },
          })
        }
      }

      if (valorTotalEfetivo > 0 && data.tipo === "devolucao") {
        await createSaida({
          storeId: lojaId, valor: valorTotalEfetivo,
          descricao: "Devolução PDV — " + data.localId + (data.clienteNome ? " | " + data.clienteNome : ""),
          origem: "devolucao_pdv", referenciaId: dev.id, db: tx,
        })
      }

      // 5. Omni Loyalty (C5): estorno proporcional por linha original (idempotente por devolucao:{id}).
      // Devolução `somente_estoque` (sem impacto financeiro) nunca restaura cashback (P2-2).
      let loyaltyReturnEnqueued = false
      if (data.tipo !== "somente_estoque" && loyaltyReturnContext && loyaltyReturnContext.returnedLines.length > 0) {
        const rev = await enqueueSaleLoyaltyPartialReturnInTx(tx, {
          storeId: lojaId,
          vendaId: loyaltyReturnContext.vendaId,
          payload: loyaltyReturnContext.payload,
          originalLines: loyaltyReturnContext.originalLines,
          returnedLines: loyaltyReturnContext.returnedLines,
          devolucaoId: dev.id,
          now: new Date(),
        })
        loyaltyReturnEnqueued = rev.enqueued
      }

      return { devolucaoId: dev.id, devolucao: dev, loyaltyReturnEnqueued }
    })

    if ("loyaltyReturnEnqueued" in result && result.loyaltyReturnEnqueued) {
      await triggerLoyaltyQueueBestEffort(lojaId, { workerTag: "ops-devolucao" })
    }

    const { loyaltyReturnEnqueued: _omit, ...responsePayload } = result as typeof result & { loyaltyReturnEnqueued?: boolean }
    return NextResponse.json({ ok: true, ...responsePayload })
  } catch (e) {
    if (e instanceof DevolucaoIdempotenciaConflito || e instanceof DevolucaoEfeitoAmbiguo) {
      return NextResponse.json({ error: e.message, code: e.code }, { status: 409 })
    }
    if (e instanceof AparelhoDevolucaoBloqueadaError || e instanceof DevolucaoAcimaDoDisponivelError || e instanceof VendaComSaldoEmAbertoError || e instanceof VinculoTituloVendaInvalido) {
      return NextResponse.json({ error: e.message, code: e.code }, { status: 409 })
    }
    const msg = e instanceof Error ? e.message : String(e)
    console.error("[ops/devolucao]", msg)
    return NextResponse.json({ error: "Falha ao persistir devolução" }, { status: 500 })
  }
}
