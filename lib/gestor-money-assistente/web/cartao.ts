import type { CartaoConfirmacaoWeb } from "@/lib/gestor-money/conversation"
import { dividirParcelas } from "../mapeamento-g004"
import { FORMA_ROTULO, presumidoNoRascunho } from "../motor"
import { formatarCentavos, formatarDataCivil, maiuscula } from "../texto"
import type { IntencaoEscrita, Rascunho } from "../tipos"

const ROTULOS: Record<IntencaoEscrita, { titulo: string; acao: string; tipo: CartaoConfirmacaoWeb["tipo"] }> = {
  DESPESA: { titulo: "Gasto", acao: "Confirmar gasto", tipo: "saida" },
  COMPRA_CREDITO: { titulo: "Compra no cartão", acao: "Confirmar compra", tipo: "saida" },
  PARCELAMENTO: { titulo: "Compra parcelada", acao: "Confirmar compra", tipo: "saida" },
  DIVIDA: { titulo: "Conta a pagar", acao: "Confirmar conta", tipo: "saida" },
  PAGAMENTO: { titulo: "Pagamento de conta", acao: "Confirmar pagamento", tipo: "saida" },
  PAGAMENTO_FATURA: { titulo: "Pagamento de fatura", acao: "Confirmar pagamento", tipo: "saida" },
  RECEITA: { titulo: "Entrada", acao: "Confirmar entrada", tipo: "entrada" },
  RECEBIMENTO: { titulo: "Recebimento", acao: "Confirmar recebimento", tipo: "entrada" },
  TRANSFERENCIA: { titulo: "Transferência entre contas", acao: "Confirmar transferência", tipo: "transferencia" },
}

/** O mesmo rascunho do resumo em texto, em campos: a tela mostra exatamente o que será gravado. */
export function cartaoConfirmacao(r: Rascunho, hoje: string): CartaoConfirmacaoWeb | undefined {
  const d = r.dados
  if (!d.valorCentavos) return undefined
  const linhas: CartaoConfirmacaoWeb["linhas"] = []
  const linha = (rotulo: string, valor?: string) => { if (valor) linhas.push({ rotulo, valor }) }

  linha("Conta paga", r.intencao === "PAGAMENTO" ? d.tituloDescricao : undefined)
  linha("Conta recebida", r.intencao === "RECEBIMENTO" ? d.tituloDescricao : undefined)
  linha("Cartão", d.cartaoNome)
  if (r.intencao === "PAGAMENTO_FATURA") linha("Fatura", d.cicloRotulo)
  const emParcelas = r.intencao === "DIVIDA" && (d.parcelas ?? 1) > 1
  if (r.intencao === "COMPRA_CREDITO" || r.intencao === "PARCELAMENTO" || emParcelas) {
    const n = d.parcelas ?? 1
    const partes = dividirParcelas(d.valorCentavos, n)
    linha("Parcelas", n === 1 ? "À vista" : partes[0] === partes[n - 1] ? `${n}x de ${formatarCentavos(partes[0])}`
      : `1ª de ${formatarCentavos(partes[0])} e ${n - 1}x de ${formatarCentavos(partes[n - 1])}`)
  } else if (r.intencao !== "DIVIDA" && r.intencao !== "TRANSFERENCIA" && d.formaPagamento) {
    linha("Pagamento", maiuscula(FORMA_ROTULO[d.formaPagamento]))
  }
  if (r.intencao === "TRANSFERENCIA") {
    linha("De", d.carteiraNome)
    linha("Para", d.carteiraDestinoNome)
  } else if (r.intencao !== "DIVIDA") {
    linha("Conta", d.carteiraNome)
  }
  if (r.intencao === "DIVIDA") linha(emParcelas ? "Primeiro vencimento" : "Vencimento", d.vencimento && formatarDataCivil(d.vencimento))
  else linha("Data", !d.dataEconomica || d.dataEconomica === hoje ? "Hoje" : formatarDataCivil(d.dataEconomica))
  linha("Categoria", d.categoria && (d.categoriaId ? d.categoria : "Sem categoria"))
  linha("Perfil", r.perfilRotulo)

  const avisos: string[] = []
  const troco = d.pagoComTroco
  if (troco && BigInt(troco.entregueCentavos) - BigInt(troco.trocoCentavos) === BigInt(d.valorCentavos)) {
    avisos.push(`Você entregou ${formatarCentavos(troco.entregueCentavos)} e recebeu ${formatarCentavos(troco.trocoCentavos)} de troco.`)
  }
  if (d.categoria && !d.categoriaId) avisos.push(`A categoria “${d.categoria}” não está cadastrada.`)
  if (r.intencao === "TRANSFERENCIA") avisos.push("Não conta como receita nem despesa.")

  const presumido = presumidoNoRascunho(r)
  const { titulo, acao, tipo } = ROTULOS[r.intencao]
  return {
    titulo, acao, tipo, valorCentavos: d.valorCentavos, linhas, avisos,
    ...(d.contraparte ? { contraparte: d.contraparte } : {}),
    ...(presumido ? { presumido } : {}),
    ...(r.avisoDuplicidade ? { alerta: r.avisoDuplicidade } : {}),
  }
}
