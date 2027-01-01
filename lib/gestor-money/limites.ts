import type { CategoriaGestorMoney } from "./contracts"
import { parseBigIntCentavos, percentualCentavos, somarCentavos, subtrairCentavos } from "./money"

/** A partir daqui o limite já pede atenção. */
const PERCENTUAL_DE_AVISO = 80

export interface SituacaoLimite {
  gastoCentavos: string
  limiteCentavos: string
  /** Quanto ainda cabe; negativo quando passou. */
  restaCentavos: string
  percentual: number
  tom: "normal" | "aviso" | "atraso"
}

/** Como está o limite do mês, somando o gasto que a pessoa está lançando agora. Sem limite, nulo. */
export function situacaoDoLimite(categoria: Pick<CategoriaGestorMoney, "limiteMensalCentavos" | "totalPeriodoCentavos"> | undefined, novoGastoCentavos = "0"): SituacaoLimite | null {
  if (!categoria?.limiteMensalCentavos) return null
  const limiteCentavos = categoria.limiteMensalCentavos
  const gastoCentavos = somarCentavos([categoria.totalPeriodoCentavos, novoGastoCentavos])
  const restaCentavos = subtrairCentavos(limiteCentavos, gastoCentavos)
  const percentual = percentualCentavos(gastoCentavos, limiteCentavos)
  return { gastoCentavos, limiteCentavos, restaCentavos, percentual,
    tom: parseBigIntCentavos(restaCentavos) < BigInt(0) ? "atraso" : percentual >= PERCENTUAL_DE_AVISO ? "aviso" : "normal" }
}

/** Categorias com limite, das que mais apertam para as mais folgadas. */
export function limitesDoMes(categorias: CategoriaGestorMoney[]) {
  return categorias.filter(c => c.ativo).flatMap(categoria => {
    const situacao = situacaoDoLimite(categoria)
    return situacao ? [{ categoria, situacao }] : []
  }).sort((a, b) => b.situacao.percentual - a.situacao.percentual || a.categoria.nome.localeCompare(b.categoria.nome, "pt-BR"))
}
