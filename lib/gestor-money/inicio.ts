import type { ConsultaFinanceiraSnapshot, ProximoVencimentoItem } from "./contracts"
import { formatarDataBR, hojeSaoPaulo, parseBigIntCentavos, percentualCentavos, somarCentavos, subtrairCentavos } from "./money"
import { previsaoDosMeses } from "./previsao"
import { periodoDoMes } from "./transactions"

/** O que ainda sai este mês (atrasados incluídos) e quanto do saldo sobra depois disso. Mesma conta da tela Previsão. */
export function contasDoMes(snapshot: Parameters<typeof previsaoDosMeses>[0]) {
  const hoje = hojeSaoPaulo(new Date(snapshot.asOf))
  const fimDoMes = periodoDoMes(hoje.slice(0, 7)).dataFim
  const contas = snapshot.proximosVencimentos.filter(conta => conta.origem !== "RECEBER")
  // Títulos antigos podem não ter data: aparecem na lista, mas não entram na conta do mês.
  const aPagarCentavos = previsaoDosMeses(snapshot, 1).meses[0].saiCentavos
  const saldo = parseBigIntCentavos(snapshot.saldoDisponivelCentavos)
  return {
    contas,
    ate: formatarDataBR(fimDoMes).slice(0, 5),
    aPagarCentavos,
    sobraCentavos: subtrairCentavos(snapshot.saldoDisponivelCentavos, aPagarCentavos),
    comprometidoPercentual: aPagarCentavos === "0" ? 0 : saldo > BigInt(0) ? percentualCentavos(aPagarCentavos, saldo) : 100,
  }
}

/** Meses que cobrem todas as contas em aberto: quem toca no total do Início encontra a lista inteira. */
export function periodoEmAberto(snapshot: Pick<ConsultaFinanceiraSnapshot, "asOf" | "pagar" | "receber">, tipo: "a_pagar" | "a_receber") {
  const meses = (tipo === "a_pagar" ? snapshot.pagar : snapshot.receber)
    .filter(titulo => parseBigIntCentavos(titulo.restanteCentavos) > BigInt(0) && /^\d{4}-\d{2}-\d{2}/.test(titulo.vencimento))
    .map(titulo => titulo.vencimento.slice(0, 7))
    .sort()
  const atual = hojeSaoPaulo(new Date(snapshot.asOf)).slice(0, 7)
  return { dataInicio: periodoDoMes(meses[0] ?? atual).dataInicio, dataFim: periodoDoMes(meses.at(-1) ?? atual).dataFim }
}

export function rotuloPrazo({ vencimento, diasRestantes: dias }: Pick<ProximoVencimentoItem, "vencimento" | "diasRestantes">) {
  if (!/^\d{4}-\d{2}-\d{2}/.test(vencimento)) return "Sem data de vencimento"
  if (dias < 0) return dias === -1 ? "Venceu ontem" : `Venceu há ${-dias} dias`
  return dias === 0 ? "Vence hoje" : dias === 1 ? "Amanhã" : `Em ${dias} dias`
}

/** O que precisa de atenção hoje: atrasadas, de hoje e de amanhã. Nulo quando não há pressa. */
export function lembreteDeContas(snapshot: Pick<ConsultaFinanceiraSnapshot, "proximosVencimentos">) {
  const urgentes = snapshot.proximosVencimentos.filter(c => c.origem !== "RECEBER" && /^\d{4}-\d{2}-\d{2}/.test(c.vencimento) && c.diasRestantes <= 1)
  if (!urgentes.length) return null
  const quantas = (teste: (dias: number) => boolean) => urgentes.filter(c => teste(c.diasRestantes)).length
  const atrasadas = quantas(d => d < 0), deHoje = quantas(d => d === 0), deAmanha = quantas(d => d === 1)
  const partes = [
    atrasadas ? `${atrasadas} ${atrasadas === 1 ? "atrasada" : "atrasadas"}` : "",
    deHoje ? `${deHoje} ${deHoje === 1 ? "vence" : "vencem"} hoje` : "",
    deAmanha ? `${deAmanha} ${deAmanha === 1 ? "vence" : "vencem"} amanhã` : "",
  ].filter(Boolean)
  return {
    titulo: urgentes.length === 1 ? "1 conta para pagar" : `${urgentes.length} contas para pagar`,
    detalhe: partes.length === 3 ? `${partes[0]}, ${partes[1]} e ${partes[2]}` : partes.join(" e "),
  }
}

/** As maiores categorias e, quando sobra mais de uma, o restante somado numa linha só. */
export function maioresGastos(snapshot: Pick<ConsultaFinanceiraSnapshot, "gastosPorCategoria">) {
  const gastos = snapshot.gastosPorCategoria.map(gasto => ({ nome: gasto.categoria, centavos: gasto.despesaCentavos }))
  const linhas = gastos.length <= 4 ? gastos : [...gastos.slice(0, 3), {
    nome: `Outras ${gastos.length - 3} categorias`,
    centavos: somarCentavos(gastos.slice(3).map(gasto => gasto.centavos)),
  }]
  const maior = linhas.reduce((max, linha) => {
    const valor = parseBigIntCentavos(linha.centavos)
    return valor > max ? valor : max
  }, BigInt(0))
  return linhas.map(linha => ({ ...linha, percentual: percentualCentavos(linha.centavos, maior) }))
}
