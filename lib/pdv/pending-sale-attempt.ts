import type { PaymentBreakdownFull, SaleLineRecord, SaleRecord } from "@/lib/operations-sale-types"
import type { DeviceSaleLineV1 } from "@/lib/aparelhos/device-sale-line"

export type SaleAttemptLine = {
  inventoryId: string
  quantity: number
  unitPrice?: number
  deviceSale?: DeviceSaleLineV1
}

export type SaleAttemptFingerprintInput = {
  lines: readonly SaleAttemptLine[]
  total: number
  paymentBreakdown: PaymentBreakdownFull
  linkedOsId?: string
  customerCpf?: string
}

function roundMoney(n: number): number {
  return Math.round((Number.isFinite(n) ? n : 0) * 100) / 100
}

/**
 * Impressão estável da tentativa — NÃO é identidade comercial.
 * Serve para coalescer duplo clique / reconfirmação do MESMO carrinho
 * na mesma loja sem gerar segundo `clientSaleId`.
 */
export function saleAttemptFingerprint(input: SaleAttemptFingerprintInput): string {
  const lines = [...input.lines]
    .map((line) => ({
      inventoryId: String(line.inventoryId ?? "").trim(),
      quantity: Number(line.quantity) || 0,
      unitPrice: roundMoney(Number(line.unitPrice) || 0),
      ...(line.deviceSale?.cadastroRapido ? { aparelhoId: line.deviceSale.aparelhoId } : {}),
    }))
    .sort((a, b) => {
      if (a.inventoryId !== b.inventoryId) return a.inventoryId < b.inventoryId ? -1 : 1
      if (a.quantity !== b.quantity) return a.quantity - b.quantity
      if (a.unitPrice !== b.unitPrice) return a.unitPrice - b.unitPrice
      return (a.aparelhoId ?? "").localeCompare(b.aparelhoId ?? "")
    })
  return JSON.stringify({
    lines,
    total: roundMoney(input.total),
    paymentBreakdown: {
      dinheiro: roundMoney(input.paymentBreakdown.dinheiro),
      pix: roundMoney(input.paymentBreakdown.pix),
      cartaoDebito: roundMoney(input.paymentBreakdown.cartaoDebito),
      cartaoCredito: roundMoney(input.paymentBreakdown.cartaoCredito),
      carne: roundMoney(input.paymentBreakdown.carne),
      aPrazo: roundMoney(input.paymentBreakdown.aPrazo),
      creditoVale: roundMoney(input.paymentBreakdown.creditoVale),
    },
    linkedOsId: input.linkedOsId?.trim() || "",
    customerCpf: input.customerCpf?.trim() || "",
  })
}

export function saleRecordAttemptFingerprint(sale: Pick<SaleRecord, "lines" | "total" | "paymentBreakdown" | "linkedOsId" | "customerCpf">): string {
  return saleAttemptFingerprint({
    lines: sale.lines ?? [],
    total: sale.total,
    paymentBreakdown: sale.paymentBreakdown,
    linkedOsId: sale.linkedOsId,
    customerCpf: sale.customerCpf,
  })
}

export function findMatchingPendingSale(
  sales: readonly SaleRecord[],
  fingerprint: string,
): SaleRecord | undefined {
  return sales.find(
    (sale) =>
      sale.syncPending === true &&
      saleRecordAttemptFingerprint(sale) === fingerprint,
  )
}

export function lineRecordsFromAttempt(lines: readonly SaleLineRecord[]): SaleAttemptLine[] {
  return lines.map((line) => ({
    inventoryId: line.inventoryId,
    quantity: line.quantity,
    unitPrice: line.unitPrice,
    ...(line.deviceSale?.cadastroRapido ? { deviceSale: line.deviceSale } : {}),
  }))
}

export type PersistedSaleAttempt = {
  fingerprint: string
  clientSaleId: string
  saleId: string
  at: string
}

export type SaleAttemptIdentity = {
  clientSaleId?: string
  saleId?: string
}

export type SaleAttemptListRow = {
  id: string
  clientSaleId?: string
  syncPending?: boolean
}

function trimId(value: unknown): string {
  return typeof value === "string" ? value.trim() : ""
}

export function persistedAttemptMatchesIdentity(
  attempt: Pick<PersistedSaleAttempt, "clientSaleId" | "saleId">,
  identity: SaleAttemptIdentity,
): boolean {
  const clientSaleId = trimId(identity.clientSaleId)
  if (clientSaleId && attempt.clientSaleId === clientSaleId) return true
  const saleId = trimId(identity.saleId)
  if (saleId && attempt.saleId === saleId) return true
  return false
}

/**
 * Retry/reload da MESMA tentativa: reutiliza.
 * Identidade já confirmada na lista local: não reutiliza (nova venda legítima).
 * Ausência na lista: preserva — lista parcial não prova que o servidor não tem a venda.
 */
export function shouldReusePersistedSaleAttempt(
  attempt: Pick<PersistedSaleAttempt, "clientSaleId" | "saleId">,
  sales: readonly SaleAttemptListRow[],
): boolean {
  const hit = sales.find(
    (sale) =>
      (attempt.clientSaleId && sale.clientSaleId === attempt.clientSaleId) ||
      (attempt.saleId && sale.id === attempt.saleId),
  )
  if (!hit) return true
  return hit.syncPending === true
}

export function saleAttemptStorageKey(storeId: string): string {
  return `omnigestao:pdv-sale-attempt:${storeId}`
}

function readAttemptMap(storeId: string): Record<string, PersistedSaleAttempt> {
  if (typeof window === "undefined") return {}
  try {
    const raw = window.localStorage.getItem(saleAttemptStorageKey(storeId))
    if (!raw) return {}
    const parsed = JSON.parse(raw) as unknown
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return {}
    return parsed as Record<string, PersistedSaleAttempt>
  } catch {
    return {}
  }
}

function writeAttemptMap(storeId: string, map: Record<string, PersistedSaleAttempt>): void {
  if (typeof window === "undefined") return
  try {
    const entries = Object.entries(map)
    entries.sort((a, b) => (a[1].at < b[1].at ? 1 : -1))
    const trimmed = Object.fromEntries(entries.slice(0, 50))
    window.localStorage.setItem(saleAttemptStorageKey(storeId), JSON.stringify(trimmed))
  } catch {
    /* quota */
  }
}

export function readPersistedSaleAttempt(storeId: string, fingerprint: string): PersistedSaleAttempt | null {
  const row = readAttemptMap(storeId)[fingerprint]
  if (!row?.clientSaleId || !row.saleId) return null
  return row
}

export function resolvePersistedAttemptForNewSale(
  storeId: string,
  fingerprint: string,
  sales: readonly SaleAttemptListRow[],
): PersistedSaleAttempt | null {
  const row = readPersistedSaleAttempt(storeId, fingerprint)
  if (!row) return null
  if (!shouldReusePersistedSaleAttempt(row, sales)) return null
  return row
}

export function writePersistedSaleAttempt(storeId: string, attempt: PersistedSaleAttempt): void {
  const map = readAttemptMap(storeId)
  map[attempt.fingerprint] = attempt
  writeAttemptMap(storeId, map)
}

/**
 * Encerra a referência transitória só se o slot ainda aponta para a identidade
 * confirmada. Confirmação tardia de A não apaga tentativa B mais nova no mesmo
 * fingerprint. Nunca limpa o mapa inteiro.
 */
export function closePersistedSaleAttemptIfIdentity(storeId: string, identity: SaleAttemptIdentity): void {
  if (!trimId(identity.clientSaleId) && !trimId(identity.saleId)) return
  const map = readAttemptMap(storeId)
  let changed = false
  for (const [key, row] of Object.entries(map)) {
    if (!row || !persistedAttemptMatchesIdentity(row, identity)) continue
    delete map[key]
    changed = true
  }
  if (changed) writeAttemptMap(storeId, map)
}

export function clearPersistedSaleAttempt(
  storeId: string,
  fingerprint: string,
  identity?: SaleAttemptIdentity,
): void {
  if (identity && (trimId(identity.clientSaleId) || trimId(identity.saleId))) {
    closePersistedSaleAttemptIfIdentity(storeId, identity)
    return
  }
  const map = readAttemptMap(storeId)
  if (!map[fingerprint]) return
  delete map[fingerprint]
  writeAttemptMap(storeId, map)
}

/**
 * Slots cuja identidade já está confirmada na lista local são encerrados.
 * Pending e ausentes permanecem.
 */
export function reconcilePersistedSaleAttempts(
  storeId: string,
  sales: readonly SaleAttemptListRow[],
): void {
  const map = readAttemptMap(storeId)
  let changed = false
  for (const [key, row] of Object.entries(map)) {
    if (!row) continue
    if (shouldReusePersistedSaleAttempt(row, sales)) continue
    delete map[key]
    changed = true
  }
  if (changed) writeAttemptMap(storeId, map)
}
