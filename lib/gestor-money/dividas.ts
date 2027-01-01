import type { DividaResumo, ParcelaAberta, ParcelaQuitada, ProximoVencimentoItem } from "./contracts"
import { diasEntreDatasCivil, parseBigIntCentavos, somarCentavos } from "./money"
import { dividirParcelas, parcelasMensais } from "@/lib/gastos/parcelas"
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
      ...(d.contaFixa?.valorEstimado ? { valorEstimado: true } : {}),
    }
  })
}

export interface FolhaCarne {
  numero: number
  valorCentavos: string
  estado: "paga" | "proxima" | "aberta"
  /** Dia do pagamento, na parcela paga; vencimento, nas outras. */
  dia?: string
}

/** As parcelas da dívida na ordem do carnê: as pagas, a próxima e as que ainda vêm. */
export function folhasDoCarne(d: DividaResumo): FolhaCarne[] {
  const pagas = (d.parcelasQuitadas ?? []).map(p => ({ numero: p.numero, valorCentavos: p.valorCentavos, estado: "paga" as const, dia: p.pagaEm }))
  const abertas = (d.parcelasAbertas ?? []).map((p, i) => ({
    numero: p.numero, valorCentavos: p.restanteCentavos, estado: i === 0 ? "proxima" as const : "aberta" as const, dia: p.vencimento,
  }))
  return [...pagas, ...abertas].sort((a, b) => a.numero - b.numero)
}

/** Demonstração: as parcelas já pagas, com a data do histórico quando ela é conhecida. */
export function parcelasJaPagas(d: DividaResumo): ParcelaQuitada[] {
  if (d.parcelasTotal <= 1) return []
  const abertas = new Set(parcelasQueFaltam(d).map(p => p.numero))
  const datas = new Map(d.historico.flatMap(h => {
    const numero = h.observacao?.match(/^Parcela (\d+)/)?.[1]
    return numero ? [[Number(numero), h.dataPagamento] as const] : []
  }))
  return dividirParcelas(d.valorOriginalCentavos, d.parcelasTotal)
    .map((valorCentavos, i) => ({ numero: i + 1, valorCentavos, ...(datas.has(i + 1) ? { pagaEm: datas.get(i + 1) } : {}) }))
    .filter(p => !abertas.has(p.numero))
}

/** O que está atrasado ou, sem atraso, o total do primeiro mês com cobrança. */
export function cobrancaMaisProxima(dividas: DividaResumo[], hoje: string): { mes: string | null; centavos: string } | null {
  const abertas = dividas.filter(d => d.status !== "quitada").flatMap(d =>
    d.parcelasAbertas?.length ? d.parcelasAbertas : [{ restanteCentavos: d.saldoRestanteCentavos, vencimento: d.vencimento }])
    .filter(p => /^\d{4}-\d{2}-\d{2}/.test(p.vencimento))
  const atrasadas = abertas.filter(p => p.vencimento.slice(0, 10) < hoje)
  if (atrasadas.length) return { mes: null, centavos: somarCentavos(atrasadas.map(p => p.restanteCentavos)) }
  const mes = abertas.map(p => p.vencimento.slice(0, 7)).sort()[0]
  return mes ? { mes, centavos: somarCentavos(abertas.filter(p => p.vencimento.startsWith(mes)).map(p => p.restanteCentavos)) } : null
}
