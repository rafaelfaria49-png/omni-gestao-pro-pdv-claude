import type { SaleRecord } from "@/lib/operations-sale-types"
import { isSaleIdentityConflictCode } from "@/lib/vendas/sale-identity-conflict"
import { stripClientSyncFlags } from "@/lib/vendas/sale-sync-flags"
import { compareSaleAtAsc, isRecord } from "@/lib/pdv-mount-guards"

const FORMAS = ["dinheiro", "pix", "cartaoDebito", "cartaoCredito", "carne", "aPrazo", "creditoVale"] as const

/**
 * Valores que o servidor corrigiu depois da venda (forma de pagamento ou itens). Sem isto o terminal
 * que vendeu seguia com a forma antiga e o dinheiro esperado na gaveta não mudava. `lines` fica de
 * fora: a cópia local guarda devolução ainda não enviada. Registro legado sem formas gravadas
 * (soma zero) não apaga as locais.
 */
function valoresCorrigidos(local: SaleRecord, remote: SaleRecord): Partial<SaleRecord> | null {
  const pbRemoto = remote.paymentBreakdown
  if (!pbRemoto || !FORMAS.some((k) => (pbRemoto[k] ?? 0) > 0.009)) return null
  const pbLocal = local.paymentBreakdown
  const mesmoPagamento = FORMAS.every((k) => Math.abs((pbRemoto[k] ?? 0) - (pbLocal?.[k] ?? 0)) <= 0.009)
  const mesmoTotal = Math.abs((remote.total ?? 0) - (local.total ?? 0)) <= 0.009
  if (mesmoPagamento && mesmoTotal) return null
  return {
    paymentBreakdown: pbRemoto,
    total: remote.total,
    cartaoCreditoParcelas: remote.cartaoCreditoParcelas,
    aPrazoConfig: remote.aPrazoConfig,
  }
}

function reconcileConfirmed(
  local: SaleRecord,
  remote: SaleRecord,
): SaleRecord {
  const nextStatus = remote.status ?? local.status
  const confirmed: SaleRecord = {
    ...stripClientSyncFlags(local),
    ...valoresCorrigidos(local, remote),
    id: remote.id,
    serverId: remote.serverId ?? local.serverId,
    clientSaleId: local.clientSaleId ?? remote.clientSaleId,
    status: nextStatus,
    syncPending: false,
  }
  delete confirmed.syncBlockedCode
  return confirmed
}

function sameClientSaleId(local: SaleRecord, remote: SaleRecord): boolean {
  return Boolean(local.clientSaleId && remote.clientSaleId && local.clientSaleId === remote.clientSaleId)
}

function isDistinctIdentityCollision(local: SaleRecord, remote: SaleRecord): boolean {
  if (sameClientSaleId(local, remote)) return false
  if (local.clientSaleId && remote.clientSaleId && local.clientSaleId !== remote.clientSaleId) {
    return true
  }
  return isSaleIdentityConflictCode(local.syncBlockedCode)
}

/**
 * Mescla vendas do Postgres com o localStorage.
 *
 * V1: casa por `id` (`pedidoId`), preservando `status` autoritativo do banco.
 * V2: casa por `clientSaleId`. Local provisório `PEND-…` reconcilia in-place para o
 * `pedidoId` remoto. Colisão de `pedidoId` com `clientSaleId` diferente NÃO confirma
 * a cópia local — as duas entidades permanecem na projeção.
 */
export function mergeSalesById(local: SaleRecord[], remote: SaleRecord[]): SaleRecord[] {
  // P0 PDV-RAFACELL-LOAD-CRASH: entradas nulas/não-objeto (restore parcial,
  // payload legado) não carregam dado — descartar aqui impede que UMA entrada
  // inválida derrube o mount do PDV inteiro. Objetos são sempre preservados.
  const localArr = Array.isArray(local) ? local : []
  const remoteArr = Array.isArray(remote) ? remote : []
  const cleanLocal = localArr.filter(isRecord) as SaleRecord[]
  const cleanRemote = remoteArr.filter(isRecord) as SaleRecord[]
  // Preserva identidade de referência quando nada foi saneado (evita re-render).
  const localKept = cleanLocal.length === localArr.length ? localArr : cleanLocal
  const remoteByClientSaleId = new Map<string, SaleRecord>()
  const remoteById = new Map<string, SaleRecord>()
  for (const r of cleanRemote) {
    if (r.clientSaleId) remoteByClientSaleId.set(r.clientSaleId, r)
    if (r.id) remoteById.set(r.id, r)
  }

  let changed = false
  const consumedRemote = new Set<SaleRecord>()
  const mergedLocal = cleanLocal.map((s) => {
    const remoteByKey = s.clientSaleId ? remoteByClientSaleId.get(s.clientSaleId) : undefined
    if (remoteByKey) {
      consumedRemote.add(remoteByKey)
      const next = reconcileConfirmed(s, remoteByKey)
      if (
        next.id !== s.id ||
        next.status !== s.status ||
        next.serverId !== s.serverId ||
        s.syncPending === true ||
        s.syncBlockedCode !== undefined ||
        next.paymentBreakdown !== s.paymentBreakdown
      ) {
        changed = true
        return next
      }
      return s
    }

    const r = s.id ? remoteById.get(s.id) : undefined
    if (!r) return s

    if (isDistinctIdentityCollision(s, r)) {
      if (s.syncPending === true && isSaleIdentityConflictCode(s.syncBlockedCode)) return s
      changed = true
      return { ...s, syncPending: true }
    }

    consumedRemote.add(r)
    const nextStatus = r.status ?? s.status
    const limpaMarcadores = s.syncPending === true || s.syncBlockedCode !== undefined
    const corrigidos = valoresCorrigidos(s, r)
    if (nextStatus !== s.status || limpaMarcadores || corrigidos) {
      changed = true
      return limpaMarcadores
        ? { ...stripClientSyncFlags(s), ...corrigidos, status: nextStatus, syncPending: false }
        : { ...s, ...corrigidos, status: nextStatus }
    }
    return s
  })

  const extra = cleanRemote
    .filter((s) => s.id && !consumedRemote.has(s))
    .map((s) => stripClientSyncFlags(s))
  if (extra.length === 0 && !changed) return localKept
  // P0 PDV-RAFACELL-LOAD-CRASH: `at` ausente/não-string (venda legada ou restore
  // parcial) não pode lançar no sort e derrubar a rota.
  return [...mergedLocal, ...extra].sort(compareSaleAtAsc)
}
