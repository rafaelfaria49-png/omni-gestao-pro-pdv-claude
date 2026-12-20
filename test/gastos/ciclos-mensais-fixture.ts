import { somarDias } from "@/lib/gestor-money-assistente/datas"

/**
 * Ciclos mensais de cartão para fixtures: N meses civis CONSECUTIVOS (competência YYYY-MM única).
 * O 1º vencimento é `hoje + 15` (sempre futuro); os seguintes mantêm o mesmo dia, limitado ao
 * último dia do mês (31/01 → 28|29/02). Nunca soma "30 dias = 1 mês".
 * `hoje` é o dia civil já resolvido em America/Sao_Paulo (diaCivil).
 */
export function ciclosMensaisConsecutivos(hoje: string, quantidade: number): { competencia: string; vencimento: string }[] {
  const primeiro = somarDias(hoje, 15)
  const [ano, mes, dia] = primeiro.split("-").map(Number) as [number, number, number]
  return Array.from({ length: quantidade }, (_, i) => {
    const base = new Date(Date.UTC(ano, mes - 1 + i, 1))
    const a = base.getUTCFullYear(), m = base.getUTCMonth() + 1
    const ultimo = new Date(Date.UTC(a, m, 0)).getUTCDate()
    const competencia = `${a}-${String(m).padStart(2, "0")}`
    return { competencia, vencimento: `${competencia}-${String(Math.min(dia, ultimo)).padStart(2, "0")}` }
  })
}
