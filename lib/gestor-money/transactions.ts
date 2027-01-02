import type { ConsultaFinanceiraSnapshot, DocumentoComprovante, StatusTitulo } from "./contracts"
import { GESTOR_MONEY_TIMEZONE } from "./contracts"
import { ORIGEM_ACERTO_SALDO } from "@/lib/gastos/recebimentos-contas"
import { diasEntreDatasCivil, formatarDataBR, hojeSaoPaulo, parseBigIntCentavos, rotuloMeioPagamento, somarCentavos } from "./money"

export const rotulosMovimentacao = {
  receita: "Receita",
  despesa: "Despesa",
  transferencia: "Transferência",
  pagamento: "Pagamento",
  recebimento: "Recebimento",
  estorno: "Estorno",
  acerto: "Acerto de saldo",
  a_pagar: "Conta a pagar",
  a_receber: "Conta a receber",
} as const

export const rotulosSituacaoMovimentacao = {
  realizado: "Realizada",
  parcialmente_estornado: "Estorno parcial",
  estornado: "Estornada",
  pendente: "Em aberto",
  vencido: "Vencida",
  parcial: "Em aberto · parcial",
  cancelado: "Cancelada",
} as const

export type ClasseMovimentacao = keyof typeof rotulosMovimentacao
type SituacaoMovimentacao = keyof typeof rotulosSituacaoMovimentacao
type Sentido = "entrada" | "saida"
type AlvoDocumento = "MOVIMENTACAO" | "PAGAR" | "RECEBER"
export type ReferenciaMovimentacao = { tipo: "venda" | "ordem_servico" | "movimento_original" | "correcao"; id: string }
type Conta = { id: string | null; nome: string; sentido: Sentido | null }
type Categoria = { id: string | null; nome: string }
type Documento = Pick<DocumentoComprovante, "id" | "nomeArquivo" | "bytes" | "estado">
export type DocumentoHistoricoFonte = { documento: Documento; alvoTipo: AlvoDocumento; alvoId: string }

export interface MovimentacaoHistorico {
  id: string
  dia: string
  ocorridoEm: string | null
  descricao: string
  contraparte: string
  classe: ClasseMovimentacao
  situacao: SituacaoMovimentacao
  valorCentavos: string
  pagoCentavos: string | null
  compensadoCentavos: string
  sentidos: Conta[]
  categorias: Categoria[]
  formaPagamento: string | null
  documentos: Documento[]
  referencias: ReferenciaMovimentacao[]
  estornavelCentavos: string | null
  podeCorrigirDespesa: boolean
}

export interface EventoHistoricoFonte {
  movimentoId: string
  dia: string
  ocorridoEm: string
  descricao: string
  origem: string
  carteiraId: string | null
  categoriaId: string | null
  categoria: string
  tipo: string
  valorCentavos: string
  despesaCentavos: string
  receitaCentavos: string
  transferencia: boolean
  grupoTransferenciaId?: string | null
  pagarTituloId?: string | null
  receberTituloId?: string | null
  referenciaOrigemId?: string | null
  formaPagamento?: string | null
  compensaMovimentoId?: string | null
  compensadoCentavos?: string
  pagamentoGastoTipo?: string | null
  contraparte?: string
}

export interface ObrigacaoHistoricoFonte {
  id: string
  natureza: "PAGAR" | "RECEBER"
  descricao: string
  contraparte: string
  categoriaId: string | null
  categoriaNome: string
  carteiraId: string | null
  valorCentavos: string
  pagoCentavos: string
  restanteCentavos: string
  vencimento: string
  status: StatusTitulo
}

export interface PeriodoMovimentacoes {
  dataInicio: string
  dataFim: string
}

export function periodoMovimentacoesAtual(asOf: string): PeriodoMovimentacoes {
  return periodoDoMes(hojeSaoPaulo(new Date(asOf)).slice(0, 7))
}

/** Mês inteiro (AAAA-MM), com deslocamento opcional em meses. */
export function periodoDoMes(anoMes: string, deslocamento = 0): PeriodoMovimentacoes {
  const [ano, mes] = anoMes.split("-").map(Number)
  const dia = (indiceMes: number, d: number) => new Date(Date.UTC(ano, indiceMes, d)).toISOString().slice(0, 10)
  return { dataInicio: dia(mes - 1 + deslocamento, 1), dataFim: dia(mes + deslocamento, 0) }
}

const nomeMes = new Intl.DateTimeFormat("pt-BR", { month: "long", timeZone: "UTC" })
export const nomeDoMes = (dia: string) => nomeMes.format(new Date(`${dia.slice(0, 7)}-01T00:00:00Z`))
const mesCurto = new Intl.DateTimeFormat("pt-BR", { month: "short", timeZone: "UTC" })
/** "2026-12-22" → "22 dez". */
export const diaCurto = (dia: string) => `${Number(dia.slice(8, 10))} ${mesCurto.format(new Date(`${dia.slice(0, 10)}T00:00:00Z`)).replace(".", "")}`
const anoDiferente = (dia: string, hoje: string) => dia.slice(0, 4) === hoje.slice(0, 4) ? "" : ` de ${dia.slice(0, 4)}`

export function rotuloPeriodo(periodo: PeriodoMovimentacoes, hoje: string) {
  const mes = periodoDoMes(periodo.dataInicio.slice(0, 7))
  if (mes.dataInicio === periodo.dataInicio && mes.dataFim === periodo.dataFim) {
    const nome = nomeDoMes(periodo.dataInicio)
    return nome[0].toUpperCase() + nome.slice(1) + anoDiferente(periodo.dataInicio, hoje)
  }
  const curta = (dia: string) => formatarDataBR(dia).slice(0, anoDiferente(dia, hoje) ? 10 : 5)
  return `${curta(periodo.dataInicio)} a ${curta(periodo.dataFim)}`
}

export function rotuloDia(dia: string, hoje: string) {
  const distancia = diasEntreDatasCivil(hoje, dia)
  if (distancia >= -1 && distancia <= 1) return ["Ontem", "Hoje", "Amanhã"][distancia + 1]
  return `${Number(dia.slice(8, 10))} de ${nomeDoMes(dia)}${anoDiferente(dia, hoje)}`
}

/** Entrou, saiu e o que falta quitar. Transferência entre contas próprias e acerto de saldo não contam; estorno abate o lado que desfaz. */
export function totaisMovimentacoes(linhas: MovimentacaoHistorico[]) {
  let entrou = BigInt(0), saiu = BigInt(0), emAberto = BigInt(0)
  for (const linha of linhas) {
    const valor = parseBigIntCentavos(linha.valorCentavos)
    if (linha.classe === "a_pagar" || linha.classe === "a_receber") {
      if (linha.situacao !== "cancelado") emAberto += valor
    } else if (linha.classe !== "transferencia" && linha.classe !== "acerto") {
      const entrada = linha.sentidos[0].sentido === "entrada"
      if (linha.classe === "estorno") {
        if (entrada) saiu -= valor
        else entrou -= valor
      } else if (entrada) entrou += valor
      else saiu += valor
    }
  }
  return { entrou, saiu, resultado: entrou - saiu, emAberto }
}

function classificarMovimento(evento: EventoHistoricoFonte): ClasseMovimentacao {
  if (evento.origem === ORIGEM_ACERTO_SALDO) return "acerto"
  if (evento.transferencia) return "transferencia"
  if (evento.compensaMovimentoId || evento.despesaCentavos.startsWith("-") || evento.receitaCentavos.startsWith("-")) return "estorno"
  const origem = evento.origem.toLowerCase()
  if (evento.receberTituloId || origem.startsWith("receber")) return "recebimento"
  if (evento.pagarTituloId || (origem.startsWith("pagar") && evento.pagamentoGastoTipo !== "GASTO_PAGO")) return "pagamento"
  return evento.tipo === "entrada" ? "receita" : "despesa"
}

function agruparPor<T>(itens: T[], chave: (item: T) => string) {
  const resultado = new Map<string, T[]>()
  for (const item of itens) {
    const id = chave(item)
    const grupo = resultado.get(id) ?? []
    grupo.push(item)
    resultado.set(id, grupo)
  }
  return resultado
}

function unicos<T>(itens: T[], chave: (item: T) => string | null): T[] {
  return [...new Map(itens.map(item => [chave(item), item])).values()]
}

export function projetarHistoricoMovimentacoes({
  eventos,
  titulos,
  contas,
  documentos,
  periodo,
  asOf,
  podeEditar = false,
  correcoes = new Map(),
}: {
  eventos: EventoHistoricoFonte[]
  titulos: ObrigacaoHistoricoFonte[]
  contas: { id: string; nome: string }[]
  documentos: DocumentoHistoricoFonte[]
  periodo: PeriodoMovimentacoes
  asOf: string
  podeEditar?: boolean
  correcoes?: ReadonlyMap<string, string>
}): MovimentacaoHistorico[] {
  const contasPorId = new Map(contas.map(conta => [conta.id, conta.nome]))
  const titulosPorId = new Map(titulos.map(titulo => [titulo.id, titulo]))
  const docsPorAlvo = agruparPor(documentos, doc => `${doc.alvoTipo}:${doc.alvoId}`)
  const docsDoAlvo = (tipo: AlvoDocumento, id: string | null | undefined) =>
    id ? (docsPorAlvo.get(`${tipo}:${id}`) ?? []).map(doc => doc.documento) : []
  const conta = (id: string | null, sentido: Conta["sentido"]): Conta =>
    ({ id, nome: (id ? contasPorId.get(id) : undefined) ?? "Sem conta", sentido })
  const noPeriodo = (dia: string) => dia >= periodo.dataInicio && dia <= periodo.dataFim
  const anterioresAoCorte = eventos.filter(evento => noPeriodo(evento.dia) && evento.ocorridoEm <= asOf)
  const linhas = [...agruparPor(anterioresAoCorte, evento => evento.movimentoId)].map(([id, partes]) => {
    const primeiro = partes[0]
    const classe = classificarMovimento(primeiro)
    const valorCentavos = somarCentavos(partes.map(parte => parte.valorCentavos))
    const compensadoCentavos = primeiro.compensadoCentavos ?? "0"
    const disponivel = BigInt(valorCentavos) - BigInt(compensadoCentavos)
    const origem = primeiro.origem.toLowerCase()
    const contraparte = primeiro.contraparte || partes
      .map(parte => titulosPorId.get(parte.pagarTituloId ?? parte.receberTituloId ?? "")?.contraparte)
      .find(Boolean) || ""
    const referencias: ReferenciaMovimentacao[] = []
    if (primeiro.referenciaOrigemId && (origem === "venda" || origem === "venda_pdv")) {
      referencias.push({ tipo: "venda", id: primeiro.referenciaOrigemId })
    }
    if (primeiro.referenciaOrigemId && (origem === "os" || origem === "receber_os")) {
      referencias.push({ tipo: "ordem_servico", id: primeiro.referenciaOrigemId })
    }
    if (primeiro.compensaMovimentoId) referencias.push({ tipo: "movimento_original", id: primeiro.compensaMovimentoId })
    const correcaoId = correcoes.get(id)
    if (correcaoId) referencias.push({ tipo: "correcao", id: correcaoId })
    const registro: MovimentacaoHistorico = {
      id, classe, valorCentavos, compensadoCentavos, contraparte, referencias,
      dia: primeiro.dia, ocorridoEm: primeiro.ocorridoEm, descricao: primeiro.descricao,
      situacao: disponivel === BigInt(0) ? "estornado" : compensadoCentavos === "0" ? "realizado" : "parcialmente_estornado",
      pagoCentavos: null,
      // Venda paga de duas formas pode entrar em duas contas.
      sentidos: unicos(partes.map(parte => conta(parte.carteiraId, primeiro.tipo === "entrada" ? "entrada" : "saida")), c => c.id),
      categorias: unicos(partes.map(parte => ({ id: parte.categoriaId, nome: parte.categoria })), categoria => categoria.id),
      formaPagamento: new Set(partes.map(parte => parte.formaPagamento ?? null)).size > 1 ? "misto" : primeiro.formaPagamento ?? null,
      documentos: unicos([
        ...docsDoAlvo("MOVIMENTACAO", id),
        ...partes.flatMap(parte => [...docsDoAlvo("PAGAR", parte.pagarTituloId), ...docsDoAlvo("RECEBER", parte.receberTituloId)]),
      ], doc => doc.id),
      estornavelCentavos: podeEditar && primeiro.pagamentoGastoTipo && disponivel > BigInt(0) ? disponivel.toString() : null,
      podeCorrigirDespesa: podeEditar && primeiro.pagamentoGastoTipo === "GASTO_PAGO" && disponivel === BigInt(0) && !correcaoId,
    }
    return { registro, grupoTransferenciaId: primeiro.grupoTransferenciaId }
  })

  const movimentos: MovimentacaoHistorico[] = []
  for (const itens of agruparPor(linhas, linha => linha.grupoTransferenciaId
    ? `transferencia:${linha.grupoTransferenciaId}` : `movimento:${linha.registro.id}`).values()) {
    const [a, b] = itens.map(item => item.registro)
    if (itens.length === 2 && a.classe === "transferencia" && b.classe === "transferencia" && a.dia === b.dia
      && a.valorCentavos === b.valorCentavos && a.sentidos[0].sentido !== b.sentidos[0].sentido
      && a.sentidos[0].id !== b.sentidos[0].id) {
      const [saida, entrada] = a.sentidos[0].sentido === "saida" ? [a, b] : [b, a]
      movimentos.push({ ...saida, sentidos: [...saida.sentidos, ...entrada.sentidos],
        documentos: unicos([...saida.documentos, ...entrada.documentos], doc => doc.id) })
    } else {
      movimentos.push(...itens.map(item => item.registro))
    }
  }

  const hoje = hojeSaoPaulo(new Date(asOf))
  const obrigacoes = titulos.flatMap((t): MovimentacaoHistorico[] => t.status === "pago" || !noPeriodo(t.vencimento) ? [] : [{
    id: `${t.natureza}:${t.id}`, dia: t.vencimento, ocorridoEm: null, descricao: t.descricao, contraparte: t.contraparte,
    classe: t.natureza === "PAGAR" ? "a_pagar" : "a_receber",
    situacao: t.status === "aberto" ? "pendente" : t.status === "parcial" && t.vencimento < hoje ? "vencido" : t.status,
    valorCentavos: t.status === "cancelado" ? t.valorCentavos : t.restanteCentavos,
    pagoCentavos: t.pagoCentavos,
    compensadoCentavos: "0",
    sentidos: [conta(t.carteiraId, null)],
    categorias: [{ id: t.categoriaId, nome: t.categoriaNome }],
    formaPagamento: null,
    documentos: docsDoAlvo(t.natureza, t.id),
    referencias: [],
    estornavelCentavos: null,
    podeCorrigirDespesa: false,
  }])
  return [...movimentos, ...obrigacoes].sort((a, b) =>
    b.dia.localeCompare(a.dia) || (b.ocorridoEm ?? "").localeCompare(a.ocorridoEm ?? "") || a.id.localeCompare(b.id))
}

export function historicoMovimentacoesDemonstracao(snapshot: ConsultaFinanceiraSnapshot, periodo: PeriodoMovimentacoes) {
  const titulos = [...snapshot.pagar, ...snapshot.receber]
  const documentos = snapshot.documentos.flatMap(documento =>
    documento.alvoId && documento.alvoTipo && documento.alvoTipo !== "CONTA"
      ? [{ documento, alvoTipo: documento.alvoTipo, alvoId: documento.alvoId }] : [])
  const porId = new Map(snapshot.documentos.map(doc => [doc.id, doc]))
  for (const evento of snapshot.eventos) {
    const documento = evento.documentoId ? porId.get(evento.documentoId) : undefined
    if (documento) documentos.push({ documento, alvoTipo: "MOVIMENTACAO", alvoId: evento.movimentoId })
  }
  return projetarHistoricoMovimentacoes({ eventos: snapshot.eventos, contas: snapshot.contas, titulos, documentos, periodo, asOf: snapshot.asOf })
}

export type AjusteMovimentacao =
  | { tipo: "estornar"; movimentoId: string; chave: string; data: string; valorCentavos: string; motivo: string }
  | { tipo: "corrigir"; movimentoId: string; chave: string; data: string; valorCentavos: string;
      descricao: string; carteiraId: string; categoriaId?: string; formaPagamento: string }

type FiltroTipo = ClasseMovimentacao | Sentido | ""
export interface FiltrosMovimentacoes {
  busca: string
  contaId: string
  categoriaId: string
  tipo: FiltroTipo
  situacao: SituacaoMovimentacao | ""
}

/** Situações parecidas respondem ao mesmo filtro. */
const SITUACAO_INCLUI: Partial<Record<SituacaoMovimentacao, SituacaoMovimentacao>> = {
  pendente: "parcial",
  estornado: "parcialmente_estornado",
}

export function filtrarHistoricoMovimentacoes(linhas: MovimentacaoHistorico[], filtros: FiltrosMovimentacoes) {
  const normalizar = (texto: string) => texto.normalize("NFD").replace(/\p{M}/gu, "").toLocaleLowerCase("pt-BR")
  const busca = normalizar(filtros.busca.trim())
  return linhas.filter(linha => {
    const contas = linha.sentidos.filter(conta => !filtros.contaId || conta.id === filtros.contaId)
    if (!contas.length || (filtros.situacao && filtros.situacao !== linha.situacao
      && SITUACAO_INCLUI[filtros.situacao] !== linha.situacao)) return false
    if (filtros.categoriaId && !linha.categorias.some(categoria => categoria.id === filtros.categoriaId)) return false
    if (filtros.tipo === "entrada" || filtros.tipo === "saida") {
      if (!contas.some(conta => conta.sentido === filtros.tipo)) return false
    } else if (filtros.tipo && filtros.tipo !== linha.classe) return false
    return !busca || normalizar([
      linha.descricao, linha.contraparte, ...linha.sentidos.map(conta => conta.nome),
      ...linha.categorias.map(cat => cat.nome), ...linha.referencias.map(ref => ref.id),
    ].join(" ")).includes(busca)
  })
}

const horarioSaoPaulo = new Intl.DateTimeFormat("pt-BR", {
  timeZone: GESTOR_MONEY_TIMEZONE, hour: "2-digit", minute: "2-digit",
})

export function horaMovimentacao(ocorridoEm: string) {
  return horarioSaoPaulo.format(new Date(ocorridoEm))
}

export function rotuloFormaMovimentacao(forma: string) {
  const formaNormalizada = forma.trim().toLowerCase()
  if (formaNormalizada === "misto") return "Mais de uma forma"
  if (["credito", "crédito", "cartao_credito", "cartão de crédito"].includes(formaNormalizada)) return "Cartão de crédito"
  return rotuloMeioPagamento(formaNormalizada)
}

export function exportarHistoricoCsv(linhas: MovimentacaoHistorico[]) {
  const celula = (texto: string) => {
    const protegido = /^(?:[\t\r\n]|\s*[=+@-])/.test(texto) ? `'${texto}` : texto
    return `"${protegido.replace(/"/g, '""')}"`
  }
  const header = "Data;Hora;Descrição;Tipo;Situação;Valor (R$);Conta;Direção;Categoria;Meio;Contraparte;Referências"
  const rows = linhas.map(linha => [
    formatarDataBR(linha.dia), linha.ocorridoEm ? horaMovimentacao(linha.ocorridoEm) : "",
    linha.descricao, rotulosMovimentacao[linha.classe], rotulosSituacaoMovimentacao[linha.situacao],
    linha.valorCentavos.padStart(3, "0").replace(/(\d{2})$/, ",$1"),
    linha.sentidos.map(conta => conta.nome).join(" → "),
    linha.sentidos.map(conta => conta.sentido === "entrada" ? "Entrada" : conta.sentido === "saida" ? "Saída" : "").filter(Boolean).join(" / "),
    linha.categorias.map(cat => cat.nome).join(", "),
    linha.formaPagamento ? rotuloFormaMovimentacao(linha.formaPagamento) : "",
    linha.contraparte, linha.referencias.map(ref => ref.id).join(", "),
  ].map(celula).join(";"))
  return `\uFEFF${[header, ...rows].join("\r\n")}`
}
