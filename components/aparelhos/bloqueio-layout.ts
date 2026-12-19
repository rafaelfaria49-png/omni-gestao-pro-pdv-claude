/**
 * Layouts de PDV que NÃO vendem aparelho por IMEI (Supermercado, Black, PDV da Venda Completa
 * antiga): bloqueio explícito no cliente. O PDV Assistência vende o aparelho SEM IMEI, com
 * identificação pendente (PDV-APARELHO-IMEI-OPCIONAL-001); Clássico e Venda Completa oferecem
 * escolher a unidade e permitem seguir sem ela.
 */
export const APARELHO_FORA_DO_FLUXO = {
  title: "Aparelho por IMEI",
  description: "Este layout não vende aparelho individualizado. Use o PDV Clássico ou a Venda Completa para escolher a unidade pelo IMEI e emitir a garantia.",
} as const

export function isAparelhoSerializado(product: unknown): boolean {
  return !!product && typeof product === "object" && (product as { serializedDevice?: unknown }).serializedDevice === true
}
