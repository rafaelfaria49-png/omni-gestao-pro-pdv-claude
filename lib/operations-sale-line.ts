import type { SaleLineRecord } from "@/lib/operations-sale-types"
import type { AccessorySelectionV1 } from "@/lib/acessorios/types"
import type { DeviceSaleLineV1 } from "@/lib/aparelhos/device-sale-line"
import { resolveSaleLineItemType, type SaleLineItemType } from "@/lib/sale-line-classification"
import { serviceIdFromVirtualInventoryId } from "@/lib/os-pdv-virtual-lines"

export type FinalizeSaleLineInput = {
  inventoryId: string
  /** `Produto.id` capturado quando o item entrou no carrinho (identidade imutável). */
  produtoId?: string
  quantity: number
  name?: string
  unitPrice?: number
  itemType?: SaleLineItemType
  isAvulso?: boolean
  custoUnitario?: number | null
  /**
   * Seleção de modelo/cor do acessório (dado passivo — nunca participa de
   * resolução de produto, estoque, fiscal ou financeiro). Copiada como está;
   * o servidor resaneia via `sanitizeSaleLinesPayload` antes de persistir.
   */
  accessorySelection?: AccessorySelectionV1
  serviceId?: string
  serviceCategory?: string
  warrantyDays?: number
  serviceTerms?: string
  /** Aparelho individualizado: unidade + garantia (revalidado no servidor). */
  deviceSale?: DeviceSaleLineV1
  /** Aparelho por IMEI vendido SEM a unidade: prazo contratual pedido (o servidor valida). */
  imeiPendente?: { contratualDias?: number }
}

export type SaleLineInventorySnapshot = { name: string; price: number }

/** Constrói o snapshot canônico que será enviado para `Venda.payload.lines[]`. */
export function saleLineRecordFromFinalizeInput(
  line: FinalizeSaleLineInput,
  product?: SaleLineInventorySnapshot,
): SaleLineRecord {
  const itemType = resolveSaleLineItemType(line)
  const unit = typeof line.unitPrice === "number" && Number.isFinite(line.unitPrice)
    ? line.unitPrice
    : product?.price ?? 0
  const custoUnitario =
    typeof line.custoUnitario === "number" && Number.isFinite(line.custoUnitario) && line.custoUnitario >= 0
      ? Math.round(line.custoUnitario * 100) / 100
      : undefined
  const fallbackName = itemType === "avulso"
    ? "Item avulso"
    : itemType === "servico"
      ? "Serviço"
      : itemType === "ordem_servico"
        ? "Serviço O.S."
        : product?.name ?? "Produto"

  return {
    inventoryId: line.inventoryId,
    name: (typeof line.name === "string" && line.name.trim()) || product?.name || fallbackName,
    quantity: line.quantity,
    unitPrice: unit,
    lineTotal: Math.round(unit * line.quantity * 100) / 100,
    qtyReturned: 0,
    itemType,
    ...(itemType === "avulso" ? { isAvulso: true } : {}),
    ...(custoUnitario !== undefined ? { custoUnitario } : {}),
    ...(line.accessorySelection ? { accessorySelection: line.accessorySelection } : {}),
    ...(itemType === "produto" && line.deviceSale ? { deviceSale: line.deviceSale } : {}),
    ...(itemType === "produto" && !line.deviceSale && line.imeiPendente ? { imeiPendente: line.imeiPendente } : {}),
    ...(itemType === "servico"
      ? {
          serviceId: line.serviceId ?? serviceIdFromVirtualInventoryId(line.inventoryId) ?? undefined,
          serviceCategory: line.serviceCategory,
          warrantyDays: Math.max(0, Math.trunc(line.warrantyDays ?? 0)),
          serviceTerms: line.serviceTerms ?? "",
        }
      : {}),
  }
}
