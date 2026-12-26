import type { ClienteOsRow } from "@/components/whatsapp/use-whatsapp-cliente-context"
import { diaMes } from "./comum"

const SITUACAO: Record<string, string> = { Aberto: "em aberto", EmAnalise: "em análise", Pronto: "pronta para retirar", Entregue: "entregue", Cancelada: "cancelada" }

/** Só o que a OS guarda hoje: a data é a de abertura, porque a de entrega não chega até aqui. */
export function resumoOs(os: ClienteOsRow): string {
  const aparelho = [os.equipamento, os.defeito].map((t) => t.trim()).filter(Boolean).join(", ")
  const situacao = SITUACAO[os.status] ?? os.status.toLowerCase()
  const data = diaMes(os.createdAt)
  return `OS ${os.numero}${aparelho ? `: ${aparelho}` : ""}. Está ${situacao}${data ? `, aberta em ${data}` : ""}.`
}

/** Mesmo endereço da etiqueta da OS. Operações ainda abre na tela inicial, sem ir direto para a OS. */
export const hrefOperacoes = (osId: string) => `/dashboard/operacoes-v3?os=${encodeURIComponent(osId)}`
