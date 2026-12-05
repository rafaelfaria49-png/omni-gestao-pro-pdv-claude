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
import { applyStockMutationTx, type StockLedgerTx } from "@/lib/estoque/stock-ledger-service"
import { z } from "zod"
import { linhasComDisponibilidade, linhasDaVenda } from "@/lib/pdv/trocas/troca-disponibilidade"
import { ehTituloDaVenda, recebimentoDaVenda, titulosDaVendaWhere } from "@/lib/pdv/trocas/troca-recebimento"
import { sumPagamentosHistorico } from "@/lib/vendas/venda-financeiro-resumo"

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

/**
 * Padaria KG: venda com linha por peso só é devolvida pelo motor de trocas (POST /api/ops/trocas),
 * que grava o peso exato com o escritor F8 × KG. Esta rota legada é inteira (Int) — recusa
 * explícita aqui; o trigger do banco também recusa (MANUAL_KG_PARTIAL_RETURN_BLOCKED).
 */
class DevolucaoVendaPorPesoLegadaError extends Error {
  readonly code = "DEVOLUCAO_POR_PESO_USE_TROCAS"
  constructor() {
    super("Venda com produto por peso: use Trocas e devoluções (F8) para devolver informando o peso.")
    this.name = "DevolucaoVendaPorPesoLegadaError"
  }
}

/** Replay legítimo = mesma venda e mesmos itens/quantidades. */
function isMesmaDevolucaoLegada(
  existing: { vendaLocalId: string; itens: Array<{ inventoryId: string | null; quantidade: number | null }> },
  data: { vendaLocalId: string; itens: Array<{ inventoryId?: string; quantidade: number }> },
): boolean {
  if ((existing.vendaLocalId || "") !== (data.vendaLocalId || "")) return false
  const assinatura = (rows: Array<{ inventoryId?: string | null; quantidade: number | null }>) =>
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
  const session = await auth()
  const operadorFinal =
    data.operador?.trim() || (session?.user ? getOperatorLabelFromSession(session) : "")

  // ── Idempotência: se já existir, retornar como sucesso ──────────────────────
  const existing = await prisma.devolucaoVenda.findUnique({
    where: { storeId_localId: { storeId: lojaId, localId: data.localId } },
    select: { id: true, localId: true, vendaLocalId: true, itens: { select: { inventoryId: true, quantidade: true } } },
  })
  if (existing) {
    // OMNI-PDV-TROCAS-…-P1-001: o `localId` legado (DEV-AAAA-NNNN) é um contador POR
    // NAVEGADOR — dois terminais geram o mesmo número. Só é replay se for a MESMA
    // devolução (mesma venda e mesmos itens); senão é colisão e nada pode ser dado como
    // sincronizado (antes, o servidor respondia ok e a devolução sumia em silêncio).
    if (!isMesmaDevolucaoLegada(existing, data)) {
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

    const devolucao = await prisma.$transaction(async (tx) => {
      // 0. Valor autoritativo — quando a venda de origem existe no banco, o valor
      // devolvido e o crédito emitido são RECALCULADOS dos itens persistidos
      // (unitário = lineTotal/quantidade da venda original × qtd devolvida) e o
      // crédito é limitado ao valor efetivamente devolvido — o client nunca é
      // autoridade financeira. Só substitui quando TODAS as linhas resolvem na
      // venda original; caso contrário (venda legada fora do banco), mantém os
      // valores do client com warning.
      let creditoEfetivo = data.tipo === "somente_estoque" ? 0 : data.creditoEmitido
      if (data.vendaLocalId) {
        // Mesmo lock do fluxo novo (`/api/ops/trocas`): devoluções da mesma venda em série.
        await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`pdv-devolucao:${lojaId}:${data.vendaLocalId}`}))`
        const vendaOrigem = await tx.venda.findFirst({
          where: { pedidoId: data.vendaLocalId, storeId: lojaId },
          select: {
            total: true,
            payload: true,
            contaReceberTituloId: true,
            itens: { select: { inventoryId: true, nome: true, quantidade: true, precoUnitario: true, lineTotal: true }, orderBy: { id: "asc" } },
          },
        })
        if (vendaOrigem) {
          const marcadorKg = (vendaOrigem.payload as { manualKgSale?: unknown } | null)?.manualKgSale
          if (marcadorKg != null || vendaOrigem.itens.some((iv) => iv.quantidade === null)) {
            throw new DevolucaoVendaPorPesoLegadaError()
          }
          // Quantidade é autoridade do SERVIDOR: devoluções já persistidas desta venda
          // (inclusive as do fluxo novo) — nunca o `qtyReturned` do navegador.
          const anteriores = await tx.devolucaoVenda.findMany({
            where: { storeId: lojaId, vendaLocalId: data.vendaLocalId },
            select: { id: true, localId: true, tipo: true, at: true, payload: true, itens: { select: { inventoryId: true, nome: true, quantidade: true } } },
          })
          const disp = linhasComDisponibilidade(linhasDaVenda(vendaOrigem.payload, vendaOrigem.itens), anteriores).linhas
          const livrePorChave = new Map<string, number>()
          for (const l of disp) {
            for (const k of new Set([l.inventoryId, l.produtoId].filter(Boolean))) {
              livrePorChave.set(k, (livrePorChave.get(k) ?? 0) + l.disponivel)
            }
          }
          for (const it of data.itens) {
            const k = (it.inventoryId ?? "").trim()
            if (!k) continue
            const livre = livrePorChave.get(k)
            if (livre !== undefined && it.quantidade > livre) {
              throw new DevolucaoAcimaDoDisponivelError(it.nome || k, livre)
            }
            if (livre !== undefined) livrePorChave.set(k, livre - it.quantidade)
          }
          // OMNI-PDV-TROCAS-…-P1-002: só devolve dinheiro/crédito do que foi RECEBIDO.
          if (data.tipo !== "somente_estoque") {
            const titulos = (
              await tx.contaReceberTitulo.findMany({
                where: titulosDaVendaWhere(lojaId, data.vendaLocalId, vendaOrigem.contaReceberTituloId),
                select: { id: true, localKey: true, status: true, valor: true, payload: true },
              })
            ).filter((t) => ehTituloDaVenda(t, data.vendaLocalId, vendaOrigem.contaReceberTituloId))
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
            const orig = vendaOrigem.itens.find((iv) => iv.inventoryId === it.inventoryId)
            if (!orig || orig.quantidade === null || orig.quantidade <= 0) {
              todasResolvidas = false
              break
            }
            totalCalc += (orig.lineTotal / orig.quantidade) * it.quantidade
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
          payload: data.payload ? (data.payload as Prisma.InputJsonValue) : undefined,
          itens: {
            create: data.itens.map((it) => ({
              inventoryId: it.inventoryId ?? null,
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
      for (const it of data.itens) {
        const rawInvId = (it.inventoryId ?? "").trim()
        if (!rawInvId || isVirtualSaleLine(rawInvId)) continue
        const qty = Math.max(0, Math.round(it.quantidade))
        if (qty <= 0) continue

        const produto = await tx.produto.findFirst({
          where: { storeId: lojaId, OR: [{ id: rawInvId }, { sku: rawInvId }, { barcode: rawInvId }] },
          select: { id: true, metadata: true },
        })
        if (!produto) continue
        // Modelo de aparelho por IMEI: saldo só volta pela unidade (devolução não integrada) — fail-closed.
        if (isSerializedDeviceProduct(produto.metadata)) throw new AparelhoDevolucaoBloqueadaError()

        const jaExiste = await tx.movimentacaoEstoque.findFirst({
          where: { storeId: lojaId, documento: data.localId, produtoId: produto.id, origem: "devolucao" },
          select: { id: true },
        })
        if (jaExiste) continue

        const dev = await applyStockMutationTx(
          tx as unknown as StockLedgerTx,
          { storeId: lojaId, principal: null, source: "ops-devolucao", operatorLabel: ledgerOperator },
          {
            kind: "entrada",
            produtoId: produto.id,
            quantidade: qty,
            origem: "devolucao",
            documento: data.localId,
            motivo: data.motivo?.trim() || `Devolução ${data.localId}`,
            idempotencyKey: StockIdempotency.devolucao(data.localId, produto.id),
          },
        )
        if (!dev.ok) {
          if (dev.code === "NOT_FOUND") continue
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

      return dev
    })

    // 4. Integração financeira — saída por devolução (fora da tx para não bloquear)
    // Só cria movimentação se há valor devolvido real (não apenas troca de estoque).
    // Vale-Troca NÃO é dinheiro novo: a saída financeira representa o valor que
    // sai do caixa/financeiro pela devolução (reembolso real), nunca entrada
    // simulada do vale; devolução parcial movimenta somente o valor devolvido.
    // OMNI-PDV-TROCAS-…-P1-001: só reembolso (`devolucao`) tira dinheiro. Vale-troca e
    // troca criam crédito (passivo), não saída — antes a saída era lançada também para
    // eles e o financeiro registrava dinheiro saindo que nunca saiu.
    if (valorTotalEfetivo > 0 && data.tipo === "devolucao") {
      try {
        await createSaida({
          storeId: lojaId,
          valor: valorTotalEfetivo,
          descricao: `Devolução PDV — ${data.localId}${data.clienteNome ? ` | ${data.clienteNome}` : ""}`,
          origem: "devolucao_pdv",
          referenciaId: devolucao.id,
        })
      } catch (finErr) {
        // Financeiro não deve bloquear a devolução
        console.warn("[ops/devolucao] Falha ao criar movimentação financeira:", finErr)
      }
    }

    return NextResponse.json({ ok: true, devolucaoId: devolucao.id, devolucao })
  } catch (e) {
    if (e instanceof AparelhoDevolucaoBloqueadaError || e instanceof DevolucaoAcimaDoDisponivelError || e instanceof VendaComSaldoEmAbertoError || e instanceof DevolucaoVendaPorPesoLegadaError) {
      return NextResponse.json({ error: e.message, code: e.code }, { status: 409 })
    }
    const msg = e instanceof Error ? e.message : String(e)
    // Barreira do banco (venda KG por SQL/cliente legado): recusa definitiva, não erro de servidor.
    if (/MANUAL_KG_PARTIAL_RETURN_BLOCKED|F8_KG_[A-Z_]+|MANUAL_KG_COMPATIBLE_WRITER_REQUIRED/.test(msg)) {
      return NextResponse.json({ error: new DevolucaoVendaPorPesoLegadaError().message, code: "DEVOLUCAO_POR_PESO_USE_TROCAS" }, { status: 409 })
    }
    console.error("[ops/devolucao]", msg)
    return NextResponse.json({ error: "Falha ao persistir devolução" }, { status: 500 })
  }
}
