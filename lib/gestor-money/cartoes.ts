import type { CartaoCicloResumo, CartaoCreditoResumo, CompraParceladaCartao, HistoricoCartaoItem } from "./contracts"
import { diasEntreDatasCivil, parseBigIntCentavos, somarCentavos } from "./money"
import { nomeDoMes } from "./transactions"

const porVencimento = (a: CartaoCicloResumo, b: CartaoCicloResumo) => (a.vencimento < b.vencimento ? -1 : a.vencimento > b.vencimento ? 1 : 0)
export const faturasEmOrdem = (cartao: Pick<CartaoCreditoResumo, "ciclos">) => [...cartao.ciclos].sort(porVencimento)
export const faturaEmAberto = (fatura: Pick<CartaoCicloResumo, "restanteCentavos">) => parseBigIntCentavos(fatura.restanteCentavos) > BigInt(0)

/** A fatura que pede atenção: a mais antiga por pagar; sem nenhuma, a do mês; sem ela, a próxima com compras. */
export function faturaAtual(cartao: Pick<CartaoCreditoResumo, "ciclos">): CartaoCicloResumo | undefined {
  const faturas = faturasEmOrdem(cartao)
  return faturas.find(f => f.status !== "futura" && faturaEmAberto(f))
    ?? faturas.find(f => f.status === "aberta")
    ?? faturas.find(f => f.status === "futura" && faturaEmAberto(f))
    ?? faturas.at(-1)
}

/** Faturas depois da atual que já têm compra marcada. */
export function proximasFaturas(cartao: Pick<CartaoCreditoResumo, "ciclos">) {
  const atual = faturaAtual(cartao)
  return faturasEmOrdem(cartao).filter(f => atual && porVencimento(f, atual) > 0 && faturaEmAberto(f))
}

export function itensDaFatura(cartao: Pick<CartaoCreditoResumo, "historico">, fatura: Pick<CartaoCicloResumo, "competencia">) {
  const itens = cartao.historico.filter(item => item.competencia === fatura.competencia)
  return {
    compras: itens.filter(item => item.tipo === "COMPRA"),
    pagamentos: itens.filter(item => item.tipo === "PAGAMENTO_FATURA"),
  }
}

/** "3/10" → "parcela 3 de 10"; compra à vista não tem rótulo. */
export function rotuloParcela(item: Pick<HistoricoCartaoItem, "parcelaTexto">) {
  const [, numero, total] = item.parcelaTexto?.match(/^(\d+)\/(\d+)$/) ?? []
  return numero && Number(total) > 1 ? `parcela ${numero} de ${total}` : null
}

export function rotuloFatura(fatura: Pick<CartaoCicloResumo, "competencia">, hoje: string) {
  const ano = fatura.competencia.slice(0, 4)
  return `Fatura de ${nomeDoMes(`${fatura.competencia}-01`)}${ano === hoje.slice(0, 4) ? "" : ` de ${ano}`}`
}

export type Prazo = { texto: string; tom: "atraso" | "aviso" | "normal" }

/** Prazo em linguagem de calendário: "Vence dia 30, em 6 dias". */
export function prazoPagamento(vencimento: string, hoje: string): Prazo {
  if (!/^\d{4}-\d{2}-\d{2}/.test(vencimento)) return { texto: "Sem data de vencimento", tom: "normal" }
  const dias = diasEntreDatasCivil(hoje, vencimento)
  const dia = `dia ${Number(vencimento.slice(8, 10))}`
  const mesmoMes = vencimento.slice(0, 7) === hoje.slice(0, 7)
  const quando = mesmoMes || Math.abs(dias) <= 31 ? dia : `${dia} de ${nomeDoMes(vencimento)}`
  if (dias < 0) return { texto: dias === -1 ? "Venceu ontem" : `Venceu ${quando}, há ${-dias} dias`, tom: "atraso" }
  if (dias === 0) return { texto: "Vence hoje", tom: "aviso" }
  if (dias === 1) return { texto: "Vence amanhã", tom: "aviso" }
  return { texto: `Vence ${quando}, em ${dias} dias`, tom: dias <= 7 ? "aviso" : "normal" }
}

export interface CompraEmAndamento {
  chave: string
  descricao: string
  parcelaCentavos: string
  /** Próxima parcela ainda não paga. */
  parcelaAtual: number
  parcelasTotal: number
  faltaCentavos: string
}

/** Uma linha por compra parcelada, com a próxima parcela e o que ainda falta. */
export function comprasEmAndamento(cartao: Pick<CartaoCreditoResumo, "comprasParceladas">): CompraEmAndamento[] {
  const grupos = new Map<string, CompraParceladaCartao[]>()
  for (const parcela of cartao.comprasParceladas) {
    const chave = [parcela.descricao, parcela.dataCompra, parcela.valorTotalCentavos, parcela.parcelasTotal].join("|")
    grupos.set(chave, [...(grupos.get(chave) ?? []), parcela])
  }
  return [...grupos].flatMap(([chave, parcelas]) => {
    const abertas = parcelas.filter(p => p.ativa).sort((a, b) => a.parcelaAtual - b.parcelaAtual)
    const proxima = abertas[0]
    if (!proxima) return []
    // No banco há uma linha por parcela; a demonstração traz só a atual.
    const faltaCentavos = parcelas.length > 1
      ? somarCentavos(abertas.map(p => p.valorParcelaCentavos))
      : (parseBigIntCentavos(proxima.valorParcelaCentavos) * BigInt(proxima.parcelasTotal - proxima.parcelaAtual + 1)).toString()
    return [{ chave, descricao: proxima.descricao, parcelaCentavos: proxima.valorParcelaCentavos,
      parcelaAtual: proxima.parcelaAtual, parcelasTotal: proxima.parcelasTotal, faltaCentavos }]
  })
}
