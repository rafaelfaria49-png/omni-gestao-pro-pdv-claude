import "server-only"
import { validateImei } from "@/lib/aparelhos/imei"
import type { PrismaClient } from "@/generated/prisma"
import { classifyPositionProduct } from "./profile"
import { abs, legacyDeltaBase, StockPositionError } from "./contracts"

type Db = Pick<PrismaClient, "$transaction">
const zero = BigInt(0)

/** Conferência de procedência naquele snapshot. Nunca calcula oferta nem corrige o agregado. */
export async function inspectStockPositionProjection(db: Db, storeId: string, productId: string) {
  const scope = { storeId, productId }
  return db.$transaction(async (tx) => {
    const product = await tx.produto.findUnique({
      where: { id_storeId: { id: productId, storeId } },
      select: { stock: true, active: true, metadata: true, vestuarioGrade: { select: { gradeId: true, grade: { select: { ativo: true } } } } },
    })
    if (!product) throw new StockPositionError("PRODUCT_NOT_FOUND")
    const [profile, positions, legacyPositions] = await Promise.all([
      tx.stockPositionProduct.findUnique({ where: { stock_product_key: scope }, select: { unit: true, kind: true } }),
      tx.stockPosition.findMany({ where: scope, orderBy: [{ warehouseId: "asc" }, { stockUnitKey: "asc" }], select: {
        id: true, warehouseId: true, stockUnitKey: true, quantityBase: true, revision: true, observedAt: true,
        warehouse: { select: { ativo: true } },
        kind: true,
        variant: { select: { ativo: true, tamanho: { select: { ativo: true } }, cor: { select: { ativo: true } } } },
        apparatus: { select: { identificadores: { where: { storeId, tipo: "imei" }, select: { valor: true } } } },
        observations: { orderBy: { revision: "desc" }, take: 1, select: { revision: true, quantityBase: true, observedAt: true } },
      } }),
      tx.produtoDeposito.findMany({ where: { storeId, produtoId: productId },
        select: { depositoId: true, quantidade: true, deposito: { select: { storeId: true } } } }),
    ])

    const catalogProfile = classifyPositionProduct(product)
    const catalogUnit = catalogProfile?.unit ?? null
    const unit = profile?.unit ?? catalogUnit
    const profileMatches = Boolean(product.active && catalogProfile && (!profile ||
      (profile.unit === catalogProfile.unit && profile.kind === catalogProfile.kind)))
    const issues = new Set<string>()
    if (!profileMatches) issues.add("product_profile_review")
    const observed = new Map<string, bigint>()
    const rows = positions.map((position) => {
      const latest = position.observations[0]
      const verified = Boolean(latest && latest.revision === position.revision && latest.quantityBase === position.quantityBase &&
        latest.observedAt.getTime() === position.observedAt?.getTime())
      if (!verified) issues.add("position_without_observation")
      if (!position.warehouse.ativo) issues.add("inactive_warehouse")
      if ((position.kind === "VARIANT" && (!position.variant?.ativo || !position.variant.cor.ativo || !position.variant.tamanho.ativo)) ||
        (position.kind === "SERIALIZED" && !position.apparatus?.identificadores.some(({ valor }) => validateImei(valor).ok))) issues.add("position_identity_inactive")
      if (verified) observed.set(position.warehouseId, (observed.get(position.warehouseId) ?? zero) + position.quantityBase)
      return {
        id: position.id, warehouseId: position.warehouseId, stockUnitKey: position.stockUnitKey, revision: position.revision,
        observedAt: position.observedAt, observedBase: verified ? String(position.quantityBase) : null,
      }
    })
    const observedBase = [...observed.values()].reduce((sum, value) => sum + value, zero)
    let warehouseDrift: Array<{ warehouseId: string; legacyBase: string; observedBase: string; deltaBase: string }> = []
    let legacyBase: bigint | null = null
    if (catalogUnit === null || catalogUnit === "GRAM") {
      // O schema atual do ledger legado é inteiro e não certifica a unidade de um saldo antigo.
      if (catalogUnit === "GRAM") issues.add("legacy_mass_not_comparable")
    } else {
      legacyBase = BigInt(product.stock)
      const legacy = new Map<string, bigint>()
      for (const row of legacyPositions) {
        if (row.deposito.storeId !== storeId) {
          issues.add("legacy_warehouse_mismatch")
          continue
        }
        legacy.set(row.depositoId, BigInt(row.quantidade))
        if (row.quantidade < 0) issues.add("negative_legacy_balance")
      }
      if (legacyBase < zero) issues.add("negative_legacy_balance")
      const legacyDepotTotal = [...legacy.values()].reduce((sum, value) => sum + value, zero)
      if (legacyDepotTotal !== legacyBase) issues.add("legacy_aggregate_depot_drift")
      if (profileMatches) {
        if (legacyBase !== observedBase) issues.add("observed_aggregate_drift")
        warehouseDrift = [...new Set([...legacy.keys(), ...observed.keys()])].sort().flatMap((warehouseId) => {
          const a = legacy.get(warehouseId) ?? zero
          const b = observed.get(warehouseId) ?? zero
          return a === b ? [] : [{ warehouseId, legacyBase: String(a), observedBase: String(b), deltaBase: String(b - a) }]
        })
        if (warehouseDrift.length) issues.add("warehouse_observation_drift")
      }
    }
    if (!rows.length && (product.stock !== 0 || legacyPositions.some((row) => row.quantidade !== 0))) issues.add("legacy_without_physical_evidence")
    const unassignedLegacyBase = profileMatches && legacyBase !== null && legacyBase > observedBase ? String(legacyBase - observedBase) : null
    return {
      unit, catalogUnit, legacyBase: legacyBase === null ? null : String(legacyBase), observedBase: String(observedBase),
      positions: rows, warehouseDrift, unassignedLegacyBase, issues: [...issues],
      disposition: issues.size ? "quarantined" as const : "reconciled_snapshot" as const,
      commercialAvailableBase: null,
    }
  }, { isolationLevel: "RepeatableRead" })
}

/** Uma atribuição parcial não inventa a posição das parcelas pendentes. */
export async function inspectPhysicalLedgerCoverage(db: Db, storeId: string, movementId: string) {
  return db.$transaction(async (tx) => {
    const movement = await tx.movimentacaoEstoque.findFirst({
      where: { storeId, id: movementId }, select: { quantidade: true, stockPhysicalLines: {
        orderBy: { id: "asc" }, select: { positionId: true, deltaBase: true, sourceMeasure: true, originalId: true },
      } },
    })
    if (!movement) throw new StockPositionError("LEDGER_MOVEMENT_NOT_FOUND")
    const rows = movement.stockPhysicalLines
    if (!rows.length) return { state: "unattributed" as const, remainingBase: null, lines: [] }
    const source = rows[0].sourceMeasure
    if (source !== "UN") throw new StockPositionError("LEDGER_ALLOCATION_CONFLICT")
    const total = legacyDeltaBase(movement.quantidade, source)
    const mapped = rows.reduce((sum, row) => sum + row.deltaBase, zero)
    if (rows.some((row) => row.sourceMeasure !== source || (row.deltaBase > zero) !== (total > zero)) || abs(mapped) > abs(total)) {
      throw new StockPositionError("LEDGER_ALLOCATION_CONFLICT")
    }
    return {
      state: mapped === total ? "attributed" as const : "partial" as const,
      remainingBase: String(total - mapped), lines: rows.map(({ deltaBase, ...row }) => ({ ...row, deltaBase: String(deltaBase) })),
    }
  }, { isolationLevel: "RepeatableRead" })
}
