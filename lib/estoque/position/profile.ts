import { isSerializedDeviceProduct } from "@/lib/aparelhos/serialized-product"
import { hasInvalidProductCommercial, productCommercialFromMetadata } from "@/lib/cadastros/product-commercial-contract"
import { hasVestuarioDeclaration, isCatalogDeclarationV1, isRecord } from "@/lib/vestuario/guard-contract"
import { unitFor } from "./contracts"

export function classifyPositionProduct(product: {
  metadata: unknown
  vestuarioGrade: { gradeId: string; grade: { ativo: boolean } } | null
}) {
  const { metadata, vestuarioGrade } = product
  const serialized = isSerializedDeviceProduct(metadata)
  const hasGrade = Boolean(vestuarioGrade)
  if (hasInvalidProductCommercial(metadata) || (serialized && hasGrade) ||
    (isRecord(metadata) && Object.hasOwn(metadata, "serializedDevice") && !serialized) ||
    (vestuarioGrade && !vestuarioGrade.grade.ativo)) return null
  if (hasVestuarioDeclaration(metadata) && isRecord(metadata)) {
    const declaration = metadata.vestuario
    if (!isCatalogDeclarationV1(declaration) || (declaration.mode === "SIMPLES" && hasGrade) ||
      (declaration.mode === "COM_GRADE" && declaration.gradeId !== vestuarioGrade?.gradeId)) return null
  }
  const measure = productCommercialFromMetadata(metadata).unidade
  if (serialized && measure !== "UN") return null
  const kind = serialized ? "SERIALIZED" as const : hasGrade ? "VARIANT" as const : "SIMPLE" as const
  return { kind, unit: unitFor(measure) }
}
