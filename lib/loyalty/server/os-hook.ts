/**
 * C8 / C3 — Hooks transacionais do Omni Loyalty para Ordem de Serviço (Assistência Técnica).
 *
 * Regras canônicas:
 * - Um único acúmulo por OS (`sourceKey = os:{osId}`), deduplicado no PostgreSQL entre os 3 caminhos
 *   de recebimento (PDV de Serviço / Caixa, Recebimento Misto, F9 / Recebimento em Lote) e a Entrega.
 * - Exige OS **quitada integralmente** (sem saldo em aberto nem parcela a prazo pendente) **E entregue**.
 * - Data efetiva = maior entre quitação e entrega (`osAccrualEffectiveAt`).
 * - Cancelamento, estorno de recebimento ou reabertura após entrega enfileira estorno idempotente.
 * - Com a flag da loja desligada: no-op absoluto (zero consultas/escritas).
 */
import "server-only"

import type { ContaReceberTitulo, Prisma } from "@/generated/prisma"
import { isLoyaltyError, loyaltyKeys } from "../contracts"
import { isLoyaltyEnabledForStore } from "../flags"
import { enqueueOsAccrual, enqueueReversal } from "./accrual"
import type { Tx } from "./db"
import { loyaltyLog } from "./events"
import { loadActiveContext } from "./program"
import { parseFinanceiroLocalKey } from "@/lib/financeiro/contracts/local-key"
import { normalizeReceberStatus, RECEBER_STATUS } from "@/lib/financeiro/contracts/status"
import { sumPagamentosFromHistoricoPayload } from "@/lib/financeiro/services/contas-receber-service"
import { localKeyContaReceberOSV3 } from "@/lib/operacoes-v3/payment-model"
import { statusV3FromOS } from "@/lib/operacoes-v3/status-machine"
import type { OrdemServico } from "@/types/os"

function isRecord(v: unknown): v is Record<string, unknown> {
  return Boolean(v && typeof v === "object" && !Array.isArray(v))
}

export function extractOsIdFromTitulo(
  titulo: Pick<ContaReceberTitulo, "localKey" | "payload">,
  expectedStoreId?: string,
): string | null {
  if (isRecord(titulo.payload)) {
    const fromPayload = titulo.payload.ordemServicoId
    if (typeof fromPayload === "string" && fromPayload.trim()) return fromPayload.trim()
  }
  const lk = (titulo.localKey ?? "").trim()
  if (!lk) return null
  const parsed = parseFinanceiroLocalKey(lk)
  if (parsed.type === "os_faturamento" || parsed.type === "receber_os") {
    if (expectedStoreId && parsed.storeId && parsed.storeId !== expectedStoreId) return null
    if (parsed.ordemServicoId) return parsed.ordemServicoId
  }
  if (lk.startsWith("os-faturamento:")) {
    const parts = lk.split(":")
    const last = parts[parts.length - 1]?.trim()
    if (last) return last
  }
  return null
}

function extractQuitadaAtFromTitulo(titulo: Pick<ContaReceberTitulo, "payload" | "updatedAt">, fallbackIso: string): string {
  if (isRecord(titulo.payload) && Array.isArray(titulo.payload.historico)) {
    for (let i = titulo.payload.historico.length - 1; i >= 0; i -= 1) {
      const entry = titulo.payload.historico[i]
      if (!isRecord(entry)) continue
      const tipo = String(entry.tipo ?? "").toLowerCase()
      if (tipo === "pagamento" || tipo === "liquidacao") {
        const at = entry.at ?? entry.data ?? entry.criadoEm
        if (typeof at === "string" && !Number.isNaN(Date.parse(at))) return new Date(at).toISOString()
      }
    }
  }
  if (titulo.updatedAt instanceof Date && !Number.isNaN(titulo.updatedAt.getTime())) {
    return titulo.updatedAt.toISOString()
  }
  return fallbackIso
}

function extractEntregueAt(payload: Record<string, unknown>): string | null {
  const entregaV3 = isRecord(payload.entregaV3) ? payload.entregaV3 : null
  const candidates = [entregaV3?.entregueEm, payload.entregueEm]
  for (const c of candidates) {
    if (typeof c === "string" && c.trim() && !Number.isNaN(Date.parse(c))) {
      return new Date(c).toISOString()
    }
  }
  return null
}

function extractOsClienteId(payload: Record<string, unknown>): string | null {
  if (typeof payload.clienteId === "string" && payload.clienteId.trim()) return payload.clienteId.trim()
  if (isRecord(payload.cliente) && typeof payload.cliente.id === "string" && payload.cliente.id.trim()) {
    return payload.cliente.id.trim()
  }
  return null
}

function isServiceEligibleForOsAccrual(
  payload: Record<string, unknown>,
  osEligibility?: { eligibleServiceKeywords?: string[]; excludedServiceKeywords?: string[] },
): boolean {
  if (!osEligibility) return true
  const parts: string[] = []
  if (typeof payload.defeito === "string") parts.push(payload.defeito)
  if (typeof payload.solucao === "string") parts.push(payload.solucao)
  if (typeof payload.observacoes === "string") parts.push(payload.observacoes)
  if (Array.isArray(payload.servicos)) {
    for (const s of payload.servicos) {
      if (isRecord(s) && typeof s.descricao === "string") parts.push(s.descricao)
    }
  }
  const desc = parts.join(" ").toLowerCase()
  const excluded = osEligibility.excludedServiceKeywords ?? []
  if (excluded.some((k) => k.trim() && desc.includes(k.trim().toLowerCase()))) return false
  const eligible = osEligibility.eligibleServiceKeywords ?? []
  if (eligible.length === 0) return true
  return eligible.some((k) => k.trim() && desc.includes(k.trim().toLowerCase()))
}

/**
 * Enfileira acúmulo da OS (`os:{osId}`) DENTRO da transação quando e SOMENTE quando:
 * 1. Loja habilitada e programa ativo com versão vigente;
 * 2. Cliente da OS é membro ATIVO do Clube;
 * 3. OS está ENTREGUE (não cancelada) E QUITADA integralmente (saldo <= 0,009 e recebido > 0).
 */
export async function syncOsLoyaltyAccrualInTx(
  tx: Prisma.TransactionClient,
  args: {
    storeId: string
    osId: string
    osPayload?: Record<string, unknown> | null
    titulo?: Pick<ContaReceberTitulo, "id" | "localKey" | "status" | "valor" | "payload" | "updatedAt"> | null
    actorUserId: string
    now?: Date
    env?: Record<string, string | undefined>
  },
): Promise<{ enqueued: boolean; reason?: string; requestId?: string | null }> {
  const env = args.env ?? process.env
  if (!isLoyaltyEnabledForStore(args.storeId, env)) {
    return { enqueued: false, reason: "LOYALTY_DISABLED" }
  }

  const now = args.now ?? new Date()
  let payload = args.osPayload ?? null
  if (!payload) {
    const row = await tx.ordemServico.findFirst({
      where: { id: args.osId, storeId: args.storeId },
      select: { payload: true },
    })
    payload = isRecord(row?.payload) ? row.payload : null
  }
  if (!payload) return { enqueued: false, reason: "OS_NOT_FOUND" }

  const status = statusV3FromOS(payload as unknown as OrdemServico)
  if (status === "cancelada") return { enqueued: false, reason: "OS_CANCELADA" }
  if (status !== "entregue") return { enqueued: false, reason: "OS_NAO_ENTREGUE" }

  const entregueAt = extractEntregueAt(payload)
  if (!entregueAt) return { enqueued: false, reason: "SEM_DATA_ENTREGA" }

  let titulo = args.titulo ?? null
  if (!titulo) {
    titulo = await tx.contaReceberTitulo.findUnique({
      where: { storeId_localKey: { storeId: args.storeId, localKey: localKeyContaReceberOSV3(args.storeId, args.osId) } },
      select: { id: true, localKey: true, status: true, valor: true, payload: true, updatedAt: true },
    })
  }
  if (!titulo) return { enqueued: false, reason: "SEM_TITULO_QUITADO" }

  const statusNorm = normalizeReceberStatus(titulo.status)
  const recebido = sumPagamentosFromHistoricoPayload(titulo.payload)
  const totalTitulo = Number(titulo.valor ?? 0)
  const saldoAberto = Math.max(0, Math.round((totalTitulo - recebido) * 100) / 100)
  if (statusNorm !== RECEBER_STATUS.PAGO || !(recebido > 0.009) || saldoAberto > 0.009) {
    return { enqueued: false, reason: "OS_NAO_QUITADA" }
  }

  const clienteId = extractOsClienteId(payload)
  if (!clienteId) return { enqueued: false, reason: "OS_SEM_CLIENTE_ID" }

  const loyaltyTx = tx as unknown as Tx
  let ctx: Awaited<ReturnType<typeof loadActiveContext>>
  try {
    ctx = await loadActiveContext(loyaltyTx, args.storeId, now, env)
  } catch {
    return { enqueued: false, reason: "PROGRAM_NOT_ACTIVE" }
  }

  if (!isServiceEligibleForOsAccrual(payload, ctx.rules.osEligibility)) {
    return { enqueued: false, reason: "SERVICO_INELEGIVEL" }
  }

  const member = await loyaltyTx.loyaltyMember.findFirst({
    where: { storeId: args.storeId, programId: ctx.program.id, clienteId },
    select: { id: true, status: true },
  })
  if (!member || member.status !== "ATIVO") {
    return { enqueued: false, reason: "CLIENTE_NAO_MEMBRO" }
  }

  const paidCentavos = Math.round(recebido * 100)
  const servicoCat = ctx.rules.categories.find((c) => c.kind === "SERVICO")
  if (!servicoCat) return { enqueued: false, reason: "SEM_CATEGORIA_SERVICO" }

  const quitadaAt = extractQuitadaAtFromTitulo(titulo, now.toISOString())

  let res: Awaited<ReturnType<typeof enqueueOsAccrual>>
  try {
    res = await enqueueOsAccrual(loyaltyTx, {
      storeId: args.storeId,
      osId: args.osId,
      memberId: member.id,
      lines: [
        {
          lineIndex: 0,
          produtoId: null,
          categoryCode: servicoCat.code,
          quantity: 1,
          netCentavos: paidCentavos,
          costCentavos: null,
        },
      ],
      payments: { paidNowCentavos: paidCentavos, deferredCentavos: 0 },
      actor: { userId: args.actorUserId || "os-operador" },
      quitadaAt,
      entregueAt,
      canceladaAt: null,
      osTotalCentavos: paidCentavos,
      env,
    })
  } catch (err) {
    // Recusas comerciais esperadas do Clube (ex.: OS retroativa antes da 1ª versão, técnico = cliente da OS, membro bloqueado)
    // nunca podem abortar nem fazer rollback da entrega/recebimento operacional da OS (P1-2).
    if (
      isLoyaltyError(err) &&
      (err.code === "LOYALTY_DISABLED" ||
        err.code === "PROGRAM_NOT_ACTIVE" ||
        err.code === "SELF_BENEFIT_FORBIDDEN" ||
        err.code === "MEMBER_BLOCKED")
    ) {
      loyaltyLog("info", "os_accrual_skipped_business_guard", {
        storeId: args.storeId,
        osId: args.osId,
        code: err.code,
      })
      return { enqueued: false, reason: err.code }
    }
    throw err
  }

  return {
    enqueued: res.status === "ENFILEIRADO",
    reason: res.status === "ENFILEIRADO" ? undefined : res.reason,
    requestId: res.status === "ENFILEIRADO" ? res.requestId : null,
  }
}

/**
 * Ponte para o caminho F9 / Recebimento em Lote: se o título quitado pertence a uma OS,
 * tenta enfileirar o acúmulo (deduplicado por `os:{osId}`).
 */
export async function syncOsLoyaltyFromSettledTituloInTx(
  tx: Prisma.TransactionClient,
  args: {
    storeId: string
    titulo: Pick<ContaReceberTitulo, "id" | "localKey" | "status" | "valor" | "payload" | "updatedAt">
    actorUserId: string
    now?: Date
    env?: Record<string, string | undefined>
  },
): Promise<{ enqueued: boolean; reason?: string; requestId?: string | null }> {
  const env = args.env ?? process.env
  if (!isLoyaltyEnabledForStore(args.storeId, env)) {
    return { enqueued: false, reason: "LOYALTY_DISABLED" }
  }
  const osId = extractOsIdFromTitulo(args.titulo)
  if (!osId) return { enqueued: false, reason: "TITULO_NAO_OS" }
  return syncOsLoyaltyAccrualInTx(tx, {
    storeId: args.storeId,
    osId,
    titulo: args.titulo,
    actorUserId: args.actorUserId,
    now: args.now,
    env,
  })
}

/**
 * Enfileira estorno do acúmulo da OS em cancelamento, estorno de recebimento ou reabertura
 * após entrega. Idempotente por `cancelamento:os:{osId}:{reversalId}`.
 */
export async function enqueueOsLoyaltyReversalInTx(
  tx: Prisma.TransactionClient,
  args: {
    storeId: string
    osId: string
    reversalId: string
    now?: Date
  },
): Promise<{ enqueued: boolean; requestId?: string | null }> {
  const loyaltyTx = tx as unknown as Tx
  if (!loyaltyTx?.loyaltyAccrualRequest || typeof loyaltyTx.loyaltyAccrualRequest.findUnique !== "function") {
    return { enqueued: false }
  }
  const sourceKey = loyaltyKeys.os(args.osId)
  const orig = await loyaltyTx.loyaltyAccrualRequest.findUnique({
    where: { storeId_sourceKey: { storeId: args.storeId, sourceKey } },
    select: { payload: true },
  })
  const op = orig?.payload as { memberId?: unknown } | null | undefined
  if (typeof op?.memberId !== "string" || !op.memberId) {
    return { enqueued: false }
  }
  const res = await enqueueReversal(loyaltyTx, {
    storeId: args.storeId,
    kind: "CANCELAMENTO",
    reversalSourceKey: `cancelamento:os:${args.osId}:${args.reversalId}`,
    payload: {
      memberId: op.memberId,
      originalSourceKey: sourceKey,
    },
    now: args.now ?? new Date(),
  })
  return {
    enqueued: res.status === "ENFILEIRADO",
    requestId: res.status === "ENFILEIRADO" ? res.requestId : null,
  }
}
