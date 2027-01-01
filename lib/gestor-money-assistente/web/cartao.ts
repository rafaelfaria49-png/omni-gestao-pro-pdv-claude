import type { CartaoConfirmacaoWeb } from "@/lib/gestor-money/conversation"
import { dividirParcelas } from "../mapeamento-g004"
import { FORMA_ROTULO, presumidoNoRascunho } from "../motor"
import { categoriaReconhecida } from "../categorias"
import { rotuloRepeticaoDita } from "../planejamento"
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
  CONTA_FIXA: { titulo: "Conta fixa", acao: "Criar conta fixa", tipo: "saida" },
  LIMITE_CATEGORIA: { titulo: "Limite do mês", acao: "Salvar limite", tipo: "transferencia" },
}

/** O mesmo rascunho do resumo em texto, em campos: a tela mostra exatamente o que será gravado. */
export function cartaoConfirmacao(r: Rascunho, hoje: string): CartaoConfirmacaoWeb | undefined {
  const d = r.dados
  if (!d.valorCentavos) return undefined
  const linhas: CartaoConfirmacaoWeb["linhas"] = []
  const linha = (rotulo: string, valor?: string) => { if (valor) linhas.push({ rotulo, valor }) }
  if (r.intencao === "CONTA_FIXA" || r.intencao === "LIMITE_CATEGORIA") return cartaoPlanejamento(r, d.valorCentavos)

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
  linha("Categoria", nomeDaCategoria(d))
  linha("Perfil", r.perfilRotulo)

  const avisos: string[] = []
  const troco = d.pagoComTroco
  if (troco && BigInt(troco.entregueCentavos) - BigInt(troco.trocoCentavos) === BigInt(d.valorCentavos)) {
    avisos.push(`Você entregou ${formatarCentavos(troco.entregueCentavos)} e recebeu ${formatarCentavos(troco.trocoCentavos)} de troco.`)
  }
  if (categoriaSemCadastro(d)) avisos.push(categoriaSemCadastro(d)!)
  if (r.intencao === "TRANSFERENCIA") avisos.push("Não conta como receita nem despesa.")

  return montar(r, d.valorCentavos, linhas, avisos)
}

type DadosCategoria = Pick<Rascunho["dados"], "categoria" | "categoriaId">
/** As reconhecidas são criadas ao confirmar; nome livre fica sem categoria. */
const nomeDaCategoria = (d: DadosCategoria) => d.categoria && (d.categoriaId ? d.categoria : categoriaReconhecida(d.categoria) ? `${d.categoria} (nova)` : "Sem categoria")
const categoriaSemCadastro = (d: DadosCategoria) => d.categoria && !d.categoriaId && !categoriaReconhecida(d.categoria) ? `A categoria “${d.categoria}” não está cadastrada.` : undefined

function montar(r: Rascunho, valorCentavos: string, linhas: CartaoConfirmacaoWeb["linhas"], avisos: string[], extra: Partial<CartaoConfirmacaoWeb> = {}): CartaoConfirmacaoWeb {
  const presumido = presumidoNoRascunho(r)
  return {
    ...ROTULOS[r.intencao], valorCentavos, linhas, avisos,
    ...(r.dados.contraparte ? { contraparte: r.dados.contraparte } : {}),
    ...(presumido ? { presumido } : {}),
    ...(r.avisoDuplicidade ? { alerta: r.avisoDuplicidade } : {}),
    ...extra,
  }
}

function cartaoPlanejamento(r: Rascunho, valorCentavos: string): CartaoConfirmacaoWeb {
  const d = r.dados, perfil = { rotulo: "Perfil", valor: r.perfilRotulo ?? "" }
  if (r.intencao === "LIMITE_CATEGORIA") {
    return montar(r, valorCentavos, [{ rotulo: "Categoria", valor: nomeDaCategoria(d) ?? "" }, { rotulo: "Vale para", valor: "Todo mês" }, perfil], ["Você é avisado quando estiver perto de acabar."])
  }
  const entrada = d.natureza === "RECEBER"
  return montar(r, valorCentavos, [
    { rotulo: entrada ? "Entrada" : "Conta", valor: d.descricao ?? "" },
    { rotulo: "Repete", valor: maiuscula(rotuloRepeticaoDita(d)) },
    { rotulo: entrada ? "Primeira entrada" : "Primeiro vencimento", valor: d.vencimento ? formatarDataCivil(d.vencimento) : "" },
    ...(d.valorVaria ? [{ rotulo: "Valor", valor: "Varia todo mês" }] : []),
    ...(d.categoria ? [{ rotulo: "Categoria", valor: nomeDaCategoria(d)! }] : []),
    perfil,
  ], ["Ela entra sozinha na lista, 30 dias antes de vencer.", ...(categoriaSemCadastro(d) ? [categoriaSemCadastro(d)!] : [])],
  entrada ? { titulo: "Entrada fixa", acao: "Criar entrada fixa", tipo: "entrada" } : {})
}
