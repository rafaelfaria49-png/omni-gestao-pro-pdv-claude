import type { DividaResumo, ParcelaAberta, ProximoVencimentoItem } from "./contracts"
import { diasEntreDatasCivil, parseBigIntCentavos } from "./money"
import { parcelasMensais } from "@/lib/gastos/parcelas"
import { periodoDoMes } from "./transactions"

/** Demonstração: as parcelas que faltam, a partir do saldo e do próximo vencimento da dívida. */
export function parcelasQueFaltam(d: DividaResumo): ParcelaAberta[] {
  if (d.parcelasAbertas) return d.parcelasAbertas
  const faltam = d.parcelasTotal - d.parcelasPagas
  if (d.parcelasTotal <= 1 || faltam < 1 || d.status === "quitada") return []
  return parcelasMensais(d.saldoRestanteCentavos, faltam, d.vencimento).map((p, i) => ({
    numero: d.parcelasPagas + i + 1, restanteCentavos: p.valorCentavos, vencimento: p.vencimento,
  }))
}

/** Abate o valor das parcelas, da mais antiga para a mais nova; devolve só as que continuam em aberto. */
export function abaterParcelas(parcelas: ParcelaAberta[], valorCentavos: bigint): ParcelaAberta[] {
  let falta = valorCentavos
  return parcelas.flatMap(p => {
    const restante = parseBigIntCentavos(p.restanteCentavos)
    const pago = restante < falta ? restante : falta
    falta -= pago
    return restante > pago ? [{ ...p, restanteCentavos: (restante - pago).toString() }] : []
  })
}

/**
 * O que a dívida cobra agora: parcelas atrasadas e as deste mês ou, sem nenhuma, só a próxima.
 * A dívida sem parcelas entra com o saldo inteiro.
 */
export function vencimentosDaDivida(d: DividaResumo, hoje: string): ProximoVencimentoItem[] {
  if (d.status === "quitada") return []
  const fimDoMes = periodoDoMes(hoje.slice(0, 7)).dataFim
  const abertas = d.parcelasAbertas ?? []
  const doMes = abertas.filter(p => p.vencimento <= fimDoMes)
  const linhas = abertas.length === 0 ? [{ numero: null, restanteCentavos: d.saldoRestanteCentavos, vencimento: d.vencimento }]
    : doMes.length ? doMes : abertas.slice(0, 1)
  return linhas.map(p => {
    const dias = diasEntreDatasCivil(hoje, p.vencimento)
    return {
      id: p.numero ? `${d.id}:${p.numero}` : d.id,
      dividaId: d.id,
      origem: "DIVIDA",
      titulo: p.numero ? `${d.descricao} (${p.numero}/${d.parcelasTotal})` : d.descricao,
      contraparte: d.credor,
      vencimento: p.vencimento,
      valorCentavos: p.restanteCentavos,
      diasRestantes: dias,
      vencido: dias < 0,
      status: dias < 0 ? "vencida" : d.status,
    }
  })
}
