import type { StatusOrdemServico } from "@/generated/prisma"

export const STATUS_OS_OPTIONS: { value: StatusOrdemServico; label: string }[] = [
  { value: "Aberto", label: "Aberto" },
  { value: "EmAnalise", label: "Em Análise" },
  { value: "Pronto", label: "Pronto" },
  { value: "Entregue", label: "Entregue" },
]

/**
 * OPS-V3-A3 · D-ENUM — `Cancelada` é só LIDO aqui (rótulo). Não entra em STATUS_OS_OPTIONS:
 * o seletor legado nunca grava cancelamento — cancelar é o writer oficial da V3.
 */
export function labelStatusOS(s: StatusOrdemServico): string {
  if (s === "Cancelada") return "Cancelada"
  return STATUS_OS_OPTIONS.find((o) => o.value === s)?.label ?? s
}

export function parseStatusOS(raw: unknown): StatusOrdemServico | null {
  if (typeof raw !== "string") return null
  const ok = STATUS_OS_OPTIONS.some((o) => o.value === raw)
  return ok ? (raw as StatusOrdemServico) : null
}
