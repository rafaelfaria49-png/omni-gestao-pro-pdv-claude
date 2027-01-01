import { vencimentosAte } from "@/lib/gastos/recorrencias-regra"
import type { ConsultaFinanceiraSnapshot } from "./contracts"
import { hojeSaoPaulo, parseBigIntCentavos, somarCentavos } from "./money"
import { periodoDoMes } from "./transactions"

const ZERO = BigInt(0)
const COM_DATA = /^\d{4}-\d{2}-\d{2}/
/** Meses inteiros usados para saber como costuma ser o mês. */
const MESES_DE_COSTUME = 3
/** Repetições projetadas por conta fixa; três meses de uma conta semanal cabem com folga. */
const MAXIMO_REPETICOES = 20

export interface ItemPrevisto {
  id: string
  dia: string
  titulo: string
  valorCentavos: string
  /** Conta fixa que ainda vai entrar na lista, ou cujo valor do mês não foi informado. */
  previsto: boolean
  atrasado: boolean
}

export interface PrevisaoMes {
  mes: string
  comecaCentavos: string
  entradas: ItemPrevisto[]
  saidas: ItemPrevisto[]
  entraCentavos: string
  saiCentavos: string
  sobraCentavos: string
  /** Primeiro dia em que o dinheiro não dá, e quanto falta nele. */
  falta: { dia: string; centavos: string } | null
  /** Como o mês termina se for parecido com os últimos; nulo sem meses anteriores. */
  costume: { entraCentavos: string; saiCentavos: string; sobraCentavos: string } | null
}

type Base = Pick<ConsultaFinanceiraSnapshot, "asOf" | "saldoDisponivelCentavos" | "proximosVencimentos" | "dividas" | "cartoes" | "receber" | "contasFixas" | "evolucaoMensal">

/** Tudo que já se sabe que sai e entra até o dia `ate`, com a data de cada coisa. */
function itensConhecidos(snapshot: Base, hoje: string, ate: string) {
  const item = (id: string, vencimento: string, titulo: string, valorCentavos: string, previsto = false): ItemPrevisto =>
    ({ id, dia: vencimento.slice(0, 10), titulo, valorCentavos, previsto, atrasado: vencimento.slice(0, 10) < hoje })
  const saidas = [
    ...snapshot.dividas.filter(d => d.status !== "quitada").flatMap(d => d.parcelasAbertas?.length
      ? d.parcelasAbertas.map(p => item(`${d.id}:${p.numero}`, p.vencimento, `${d.descricao} (${p.numero}/${d.parcelasTotal})`, p.restanteCentavos))
      : [item(d.id, d.vencimento, d.descricao, d.saldoRestanteCentavos, Boolean(d.contaFixa?.valorEstimado))]),
    ...snapshot.cartoes.flatMap(c => c.ciclos.map(f => item(f.id, f.vencimento, `Fatura ${c.nome}`, f.restanteCentavos))),
    // Contas que não fazem parte de uma dívida (só na demonstração elas vêm separadas).
    ...snapshot.proximosVencimentos.filter(p => p.origem === "PAGAR").map(p => item(p.id, p.vencimento, p.titulo, p.valorCentavos)),
  ]
  const entradas = snapshot.receber.filter(t => t.status !== "pago" && t.status !== "cancelado")
    .map(t => item(t.id, t.vencimento, t.descricao, t.restanteCentavos, Boolean(t.contaFixa?.valorEstimado)))
  for (const fixa of snapshot.contasFixas.filter(c => c.ativo)) {
    const futuras = vencimentosAte(fixa, ate, MAXIMO_REPETICOES).datas.map(dia => item(`${fixa.id}:${dia}`, dia, fixa.descricao, fixa.valorCentavos, true))
    ;(fixa.natureza === "PAGAR" ? saidas : entradas).push(...futuras)
  }
  const valendo = (i: ItemPrevisto) => COM_DATA.test(i.dia) && i.dia <= ate && parseBigIntCentavos(i.valorCentavos) > ZERO
  const porDia = (a: ItemPrevisto, b: ItemPrevisto) => a.dia.localeCompare(b.dia) || a.titulo.localeCompare(b.titulo, "pt-BR")
  return { saidas: saidas.filter(valendo).sort(porDia), entradas: entradas.filter(valendo).sort(porDia) }
}

function costumeDosMeses(evolucao: Base["evolucaoMensal"], mesAtual: string) {
  const meses = evolucao.filter(m => m.mes < mesAtual && (m.receitaCentavos !== "0" || m.despesaCentavos !== "0")).slice(-MESES_DE_COSTUME)
  if (!meses.length) return null
  const media = (valores: string[]) => parseBigIntCentavos(somarCentavos(valores)) / BigInt(meses.length)
  return { entra: media(meses.map(m => m.receitaCentavos)), sai: media(meses.map(m => m.despesaCentavos)) }
}

/**
 * Previsão do mês atual e dos seguintes, sempre a partir do saldo de hoje.
 * - `sobraCentavos` usa só o que já está marcado: contas, parcelas, faturas, contas fixas e valores a receber no prazo.
 * - O que está atrasado para receber não entra na conta (pode não vir): volta em `atrasadoReceberCentavos`.
 * - `costume` completa o que falta no mês até a média dos últimos meses (vendas e gastos do dia a dia).
 */
export function previsaoDosMeses(snapshot: Base, quantidade = 3): { meses: PrevisaoMes[]; atrasadoReceberCentavos: string } {
  const hoje = hojeSaoPaulo(new Date(snapshot.asOf)), mesAtual = hoje.slice(0, 7)
  const periodos = Array.from({ length: quantidade }, (_, i) => periodoDoMes(mesAtual, i))
  const { saidas, entradas } = itensConhecidos(snapshot, hoje, periodos[periodos.length - 1].dataFim)
  const medias = costumeDosMeses(snapshot.evolucaoMensal, mesAtual)
  const jaNoMes = snapshot.evolucaoMensal.find(m => m.mes === mesAtual)
  let saldo = parseBigIntCentavos(snapshot.saldoDisponivelCentavos), saldoCostume = saldo

  const meses = periodos.map(({ dataInicio, dataFim }, i): PrevisaoMes => {
    const atual = i === 0
    const doMes = (item: ItemPrevisto) => item.dia <= dataFim && (atual || item.dia >= dataInicio)
    const saem = saidas.filter(doMes), entram = entradas.filter(item => doMes(item) && !item.atrasado)
    const entra = parseBigIntCentavos(somarCentavos(entram.map(e => e.valorCentavos))), sai = parseBigIntCentavos(somarCentavos(saem.map(s => s.valorCentavos)))
    const comeca = saldo

    // No mesmo dia, primeiro entra e depois sai. O atrasado conta hoje.
    let corrente = comeca, falta: PrevisaoMes["falta"] = null
    const passos = [...entram.map(e => ({ dia: e.dia, valor: parseBigIntCentavos(e.valorCentavos) })), ...saem.map(s => ({ dia: s.atrasado ? hoje : s.dia, valor: -parseBigIntCentavos(s.valorCentavos) }))]
      .sort((a, b) => a.dia.localeCompare(b.dia) || Number(b.valor > ZERO) - Number(a.valor > ZERO))
    for (const [j, passo] of passos.entries()) {
      corrente += passo.valor
      if (corrente < ZERO && passos[j + 1]?.dia !== passo.dia) { falta = { dia: passo.dia, centavos: (-corrente).toString() }; break }
    }

    let costume: PrevisaoMes["costume"] = null
    if (medias) {
      const maior = (a: bigint, b: bigint) => a > b ? a : b
      const aindaEntra = maior(entra, medias.entra - (atual ? parseBigIntCentavos(jaNoMes?.receitaCentavos ?? "0") : ZERO))
      const aindaSai = maior(sai, medias.sai - (atual ? parseBigIntCentavos(jaNoMes?.despesaCentavos ?? "0") : ZERO))
      saldoCostume += aindaEntra - aindaSai
      costume = { entraCentavos: aindaEntra.toString(), saiCentavos: aindaSai.toString(), sobraCentavos: saldoCostume.toString() }
    }
    saldo = comeca + entra - sai
    return { mes: dataInicio.slice(0, 7), comecaCentavos: comeca.toString(), entradas: entram, saidas: saem, entraCentavos: entra.toString(), saiCentavos: sai.toString(),
      sobraCentavos: saldo.toString(), falta, costume }
  })
  return { meses, atrasadoReceberCentavos: somarCentavos(entradas.filter(e => e.atrasado).map(e => e.valorCentavos)) }
}
