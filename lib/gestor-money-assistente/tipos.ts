/**
 * Tipos do motor conversacional do Gestor Money (OMNI-GESTOR-MONEY-CONVERSATIONAL-ENGINE-001).
 *
 * Fronteira: este namespace INTERPRETA e ORGANIZA. Escrita financeira só acontece
 * via PortaExecucao (adaptador sobre G004 `prepararRevisaoGasto` + `aplicarOperacaoGasto`),
 * após confirmação válida, com contexto opaco emitido pelo servidor (G001).
 * Valores de consulta vêm exclusivamente da PortaConsulta (G005 `consultarFinanceiro`).
 */
import type { PropostaGasto } from "@/lib/gastos/operacao-schema"
import type { FrequenciaRecorrencia, NaturezaRecorrencia } from "@/lib/gastos/recorrencias-regra"
import type { SituacaoLimite } from "@/lib/gestor-money/limites"
import type { previsaoDosMeses } from "@/lib/gestor-money/previsao"
import type { TipoConsultaPlanejamento } from "./planejamento"
import type {
  CandidatoDuplicidade,
  EfeitoFinanceiroDocumento,
  EvidenciaVendaDocumento,
  ItemDocumentoExtraido,
  PortaArquivamentoDocumento,
  PortaDuplicidadeFinanceira,
  PortaVendasComerciais,
  ReferenciaIntegracaoDocumento,
  TipoDocumentoFinanceiro,
} from "./multimodal/contratos"

export const INTENCOES = [
  "DESPESA", "RECEITA", "DIVIDA", "PAGAMENTO", "RECEBIMENTO", "TRANSFERENCIA",
  "COMPRA_CREDITO", "PARCELAMENTO", "PAGAMENTO_FATURA", "CONTA_FIXA", "LIMITE_CATEGORIA", "CONSULTA", "CORRECAO", "CANCELAMENTO",
  "CONFIRMACAO", "NEGACAO", "DESCONHECIDO",
] as const
export type Intencao = typeof INTENCOES[number]

/** Intenções que gravam alguma coisa. CONTA_FIXA e LIMITE_CATEGORIA vão pela PortaPlanejamento; as demais, pelo G004. */
export const INTENCOES_ESCRITA = ["DESPESA", "RECEITA", "DIVIDA", "PAGAMENTO", "RECEBIMENTO",
  "TRANSFERENCIA", "COMPRA_CREDITO", "PARCELAMENTO", "PAGAMENTO_FATURA", "CONTA_FIXA", "LIMITE_CATEGORIA"] as const
export type IntencaoEscrita = typeof INTENCOES_ESCRITA[number]

/** Intenções com contrato de escrita no G004 hoje. As demais são classificadas, mas não gravadas. */
export const INTENCOES_COM_CONTRATO_G004 = ["DESPESA", "DIVIDA", "PAGAMENTO", "COMPRA_CREDITO", "PARCELAMENTO", "TRANSFERENCIA",
  "PAGAMENTO_FATURA", "RECEITA", "RECEBIMENTO"] as const

export type FormaPagamento = "pix" | "dinheiro" | "debito" | "transferencia" | "boleto" | "credito"

export type PerfilRef =
  | { tipo: "PESSOAL"; perfilId: string; storeId?: never }
  | { tipo: "EMPRESA"; perfilId: string; storeId: string }

export type Proveniencia = "TEXTO" | "AUDIO" | "IMAGEM" | "COMPROVANTE" | "PADRAO" | "RESOLVIDO"

export type Extracao = {
  valorCentavos?: string
  /** Mais de um valor plausível no texto — nunca escolher sozinho. */
  valoresAmbiguos?: string[]
  categoria?: string
  descricao?: string
  dataEconomica?: string
  vencimento?: string
  formaPagamento?: FormaPagamento
  conta?: string
  contaDestino?: string
  parcelas?: number
  contraparte?: string
  perfil?: "PESSOAL" | "EMPRESA"
  /** Trecho livre que pode identificar um perfil EMPRESA pelo rótulo ("loja centro"). */
  perfilTexto?: string
  /** Citou pessoal e empresa na mesma frase: o perfil é perguntado, nunca presumido. */
  perfilAmbiguo?: boolean
  /** "daquela dívida", "da conta do fornecedor" — referência a título existente. */
  referenciaTitulo?: boolean
  quitar?: boolean
  documentoId?: string
  /** G009/G010: metadados multimodais e de prevenção de duplicidade (nunca alteram autorização). */
  quantidadeItens?: number
  naturezaMercadoria?: boolean
  transferenciaEntreDominios?: boolean
  documentoHash?: string
  identificadorTransacao?: string
  numeroDocumento?: string
  tipoDocumento?: TipoDocumentoFinanceiro
  efeitoFinanceiro?: EfeitoFinanceiroDocumento
  itensDocumento?: ItemDocumentoExtraido[]
  referenciaIntegracaoFutura?: ReferenciaIntegracaoDocumento
  vendaNoDocumento?: EvidenciaVendaDocumento
  /** Só informativo: o valor do gasto já é a diferença. */
  pagoComTroco?: { entregueCentavos: string; trocoCentavos: string }
  /** CONTA_FIXA: `vencimento` é o primeiro; `dia` é o que se repete ("todo dia 31" cai no fim dos meses curtos). */
  natureza?: NaturezaRecorrencia
  frequencia?: FrequenciaRecorrencia
  dia?: number
  valorVaria?: boolean
  /** LIMITE_CATEGORIA: frase da pessoa, para achar a categoria pelo nome que ela tem no perfil. */
  categoriaDita?: string
  /** Mudar ou desligar o que já existe é feito na tela, não pela conversa. */
  soNaTela?: "CONTA_FIXA" | "LIMITE"
  /** "Me lembra de pagar…": ao registrar, diz quem avisa do vencimento. */
  lembrete?: boolean
}

export type PlanoConsulta = {
  tipo: "GASTOS" | "RECEITAS" | "RECEITAS_DESPESAS" | "SALDO" | "DIVIDAS" | "VENCIMENTOS"
    | "FATURAS" | "LIMITES" | "COMPARATIVO" | "A_RECEBER" | "POR_CATEGORIA" | "EXTRATO" | "RESUMO"
    /** Vira VENDAS na loja e RECEITAS no Pessoal: só o perfil escolhido decide. */
    | "FATURAMENTO"
    | "DEVEDORES" | "CLIENTE_DEVE"
    | TipoConsultaLoja
    | TipoConsultaPlanejamento
  dataInicio: string
  dataFim: string
  rotulo: string
  categoria?: string
  /** Nome dito na pergunta ("quanto a Maria está devendo?"). */
  cliente?: string
  /** LIMITES_CATEGORIA: a pergunta, para achar a categoria pelo nome que ela tem no perfil. */
  termo?: string
  /** Termo de busca (sem acento, no singular) e como a pessoa escreveu. */
  produto?: string
  produtoDito?: string
  /** Nenhum período dito: compras do cliente contam desde o início, em vez do mês. */
  semPeriodo?: boolean
  formaVenda?: FormaVenda
  /** "quanto deu de ordem de serviço": responde só a parte das OS. */
  soOrdens?: boolean
  comparar?: boolean
  /** Além do total, mostra os lançamentos: os últimos ("minhas despesas de ontem") ou os maiores ("minha maior despesa"). */
  detalhar?: "RECENTES" | "MAIORES"
  somenteAtrasados?: boolean
  ordens?: FiltroOrdens
}

/** Perguntas respondidas pelos registros da loja (PortaLoja): só existem no perfil EMPRESA. */
export const CONSULTAS_LOJA = ["VENDAS", "PRODUTOS", "ORDENS", "COMPRAS_CLIENTE"] as const
export type TipoConsultaLoja = typeof CONSULTAS_LOJA[number]
export type FormaVenda = "pix" | "dinheiro" | "debito" | "credito" | "cartao" | "a prazo" | "a vista"
export type SituacaoOrdem = "aberta" | "diagnostico" | "aguardando_aprovacao" | "aprovado" | "aguardando_peca"
  | "em_execucao" | "pronta" | "recebida" | "entregue" | "cancelada"
export type FiltroOrdens = {
  /** ABERTAS = não entregue nem cancelada; ENTRARAM/ENTREGUES usam o período do plano. */
  recorte: "ABERTAS" | "PRONTAS" | "ATRASADAS" | "ENTREGUES" | "ENTRARAM" | "TODAS"
  situacao?: SituacaoOrdem
  cliente?: string
  numero?: string
}

export type Interpretacao = {
  intencao: Intencao
  extracao: Extracao
  consulta?: PlanoConsulta
  /** É pergunta, mas nenhuma consulta existente a responde: nunca vira lançamento. */
  perguntaSemResposta?: boolean
  /** Sinais de comando suspeito — bloqueiam a criação de rascunho. */
  sinaisSuspeitos: string[]
}

export type Campo = "valor" | "perfil" | "formaPagamento" | "conta" | "contaDestino" | "fatura" | "vencimento" | "cartao" | "parcelas" | "titulo" | "jaFoiPago" | "duplicidade" | "perspectivaComercial" | "descricao" | "categoria"

export type EstadoRascunho = "COLETANDO" | "AGUARDANDO_CONFIRMACAO" | "EM_EXECUCAO" | "INCERTO"
  | "APLICADO" | "CANCELADO" | "EXPIRADO"

export type DadosRascunho = Extracao & {
  /** IDs resolvidos dentro do perfil do rascunho. Trocar de perfil limpa todos. */
  carteiraId?: string
  carteiraNome?: string
  /** TRANSFERENCIA_INTERNA: conta de destino no MESMO perfil (origem = carteiraId). */
  carteiraDestinoId?: string
  carteiraDestinoNome?: string
  categoriaId?: string
  cartaoId?: string
  cartaoNome?: string
  cicloIds?: string[]
  tituloId?: string
  tituloDescricao?: string
  tituloRestanteCentavos?: string
  /** PAGAMENTO_FATURA: ciclo (fatura) escolhido e alocação por título, recalculada a cada mudança de valor. */
  cicloId?: string
  /** Menção usada para identificar o cartão (não é reaproveitada como conta de pagamento). */
  cartaoDica?: string
  cicloRotulo?: string
  cicloRestanteCentavos?: string
  alocacoesFatura?: Array<{ tituloId: string; valorCentavos: string }>
  /** Opções numeradas oferecidas na última pergunta (ex.: títulos candidatos). */
  opcoes?: Array<{ id: string; rotulo: string }>
  /** O que não foi dito e veio da tela ou do último lançamento: o resumo avisa e aceita a troca antes de confirmar. */
  presumidos?: { perfil?: "TELA" | "ULTIMO"; pagamento?: boolean }
  /** Pergunta forma e conta, em vez de usar as do último lançamento: a pessoa pediu outra, ou a conta dita não existe. */
  semSugestaoPagamento?: boolean
  proveniencia?: Partial<Record<keyof Extracao, Proveniencia>>
  /** G010: nota fiscal/cupom/comercial aguarda confirmar se já foi pago antes de propor GASTO_PAGO vs CONTA_PAGAR. */
  aguardandoConfirmacaoPagamento?: boolean
  /** Só é definida após o usuário identificar a compra neste perfil. */
  perspectivaComercial?: "COMPRA"
  /** G009/G010: candidatos de duplicidade encontrados exclusivamente no perfil autorizado. */
  duplicidadeCandidatos?: CandidatoDuplicidade[]
  duplicidadeIgnorada?: boolean
  duplicidadeVerificadaChave?: string
}

export type Rascunho = {
  id: string
  versao: number
  intencao: IntencaoEscrita
  estado: EstadoRascunho
  perfil?: PerfilRef
  perfilRotulo?: string
  dados: DadosRascunho
  pendencias: Campo[]
  /** Campo perguntado por último — orienta a leitura da resposta complementar. */
  perguntaAtual?: Campo
  criadoEm: string
  atualizadoEm: string
  expiraEm: string
  mensagemOrigemId: string
  /** Token da confirmação vigente: vincula "sim"/botão à versão exata. */
  confirmacaoToken?: string
  confirmacaoMensagemId?: string
  /** Chaves G004 do último envio — reaproveitadas na reconciliação de falha incerta. */
  envio?: { grupoChave: string; chave: string; versao: number }
  resultado?: { operacaoId: string; valorCentavos: string }
  avisoDuplicidade?: string
}

/** Forma e conta usadas num lançamento confirmado, do mais recente para o mais antigo. */
export type PagamentoRecente = { perfilId: string; sentido: "saida" | "entrada"; forma: FormaPagamento; carteiraId: string }

export type EstadoConversa = {
  /** CAS otimista do repositório. */
  versaoEstado: number
  rascunho?: Rascunho
  /** Perfil escolhido por último — sugestão, nunca autorização. */
  ultimoPerfil?: PerfilRef
  /** Sugestão para o próximo lançamento em que a forma ou a conta não for dita. */
  pagamentosRecentes?: PagamentoRecente[]
  aplicadosRecentes: Array<{
    assinatura: string
    em: string
    operacaoId: string
    perfilId?: string
    valorCentavos?: string
    data?: string
    contraparte?: string
    descricao?: string
    contaNome?: string
    sha256?: string
    identificadorTransacao?: string
    numeroDocumento?: string
    alvoTipo?: "MOVIMENTACAO" | "PAGAR" | "RECEBER"
    alvoId?: string
  }>
}

export type RespostaAssistente = {
  mensagens: string[]
  codigo: string
  rascunho?: { id: string; versao: number; estado: EstadoRascunho; intencao: IntencaoEscrita; pendencias: Campo[] }
  confirmacao?: { rascunhoId: string; versao: number; token: string }
  escritaFinanceira?: { operacaoId: string; valorCentavos: string }
  /** Como ficou o limite da categoria depois do gasto. No WhatsApp sai à parte: a confirmação do gasto vem da fila. */
  avisoLimite?: string
  vinculoDocumento?: {
    alvoTipo: "MOVIMENTACAO" | "PAGAR" | "RECEBER"
    alvoId: string
    documentoId?: string
    arquivadoPermanente: boolean
    motivoStorage?: string
  }
  consulta?: { tipo: PlanoConsulta["tipo"]; fonte: "G005_CONSULTA_CANONICA" | "REGISTROS_DA_LOJA" | "PLANEJAMENTO"; asOf: string; versaoCalculo?: string }
  duplicada?: boolean
  /** Id da mensagem de saída (para vínculo de reply/botão no canal). */
  respostaId: string
}

// ─── Portas (injetadas pelo servidor; nunca construídas pelo texto do usuário) ──

/** Identidade autenticada fora da mensagem (sessão web hoje; binding G007 no futuro). */
export type Principal = Readonly<{ userId: string; origem: "SESSAO_WEB" | "BINDING_G007" | "TESTE" }>

export type PerfilAutorizado = { ref: PerfilRef; rotulo: string; apelidos?: string[] }

export interface PortaAutorizacao {
  listarPerfis(principal: Principal): Promise<PerfilAutorizado[]>
  /** Retorna contexto OPACO (G001). O motor nunca inspeciona nem fabrica. */
  contexto(principal: Principal, ref: PerfilRef, acao: "view" | "edit"): Promise<{ ok: true; contexto: unknown } | { ok: false }>
}

export type ContaResumo = { id: string; nome: string; tipo: string; ativo: boolean }
export type CategoriaResumo = { id: string; nome: string }
export type CartaoResumo = { id: string; nome: string }
export type TituloResumo = { id: string; descricao: string; contraparte: string; restanteCentavos: string; vencimento: string }
/** Projeção canônica G004/G005 de um cartão (consultarCartoesGasto): limites e faturas por ciclo. */
export type FaturaCiclo = { id: string; identificador: string; competencia: string; vencimento: string; fechamentoEm: string | null;
  ativo: boolean; totalCentavos: string; pagoCentavos: string; restanteCentavos: string; quantidadeTitulos: number }
export type CartaoComFaturas = { id: string; nome: string; ativo: boolean; limiteCentavos: string | null; limiteUtilizadoCentavos: string;
  limiteDisponivelCentavos: string | null; limiteExcedidoCentavos: string | null; ciclos: readonly FaturaCiclo[] }

export interface PortaCadastros {
  listarContas(ctx: unknown): Promise<ContaResumo[]>
  listarCategorias(ctx: unknown): Promise<CategoriaResumo[]>
  /** Só para nomes de `CATEGORIAS`, depois da confirmação. Repetir devolve a mesma. */
  criarCategoria(ctx: unknown, nome: string): Promise<CategoriaResumo>
  listarCartoes(ctx: unknown): Promise<CartaoResumo[]>
  /** IDs de ciclos G004 já cadastrados para cada parcela, ou null se não houver ciclos suficientes. */
  resolverCiclos(ctx: unknown, input: { cartaoId: string; dataCompra: string; parcelas: number }): Promise<string[] | null>
  listarTitulosAbertos(ctx: unknown): Promise<TituloResumo[]>
  /** Cartões do perfil com limites e faturas por ciclo (contrato canônico G004/G005). */
  listarFaturas(ctx: unknown): Promise<CartaoComFaturas[]>
  /** Plano canônico de pagamento de fatura (#405 `planejarPagamentoFaturaGasto`, só leitura). */
  planejarFatura(ctx: unknown, input: { cicloId: string; valorCentavos?: string; quitar?: true }): Promise<
    | { ok: true; restanteCentavos: string; valorCentavos: string; alocacoes: ReadonlyArray<{ tituloId: string; valorCentavos: string }> }
    | { ok: false; codigo: string }>
  /** Títulos a RECEBER em aberto (G005 `receber[]`). */
  listarTitulosAReceber(ctx: unknown): Promise<TituloResumo[]>
}

/** Subconjunto do ConsultaFinanceiraDTO (G005) usado pelo motor. */
export type ResumoConsulta = {
  asOf: string
  versaoCalculo: string
  despesaRealizadaCentavos: string
  receitaRealizadaCentavos: string
  resultadoCentavos: string
  quantidadeRegistros: number
  porCategoria: Array<{ categoria: string; despesaCentavos: string; receitaCentavos: string; quantidade: number }>
  saldoCentavos: string
  pagarAbertoCentavos: string
  receberAbertoCentavos: string
  contas: Array<{ nome: string; tipo: string; ativo: boolean; saldoCentavos: string }>
  pagar: Array<{ descricao: string; contraparte: string; restanteCentavos: string; vencimento: string; cancelado: boolean }>
  /** Títulos a receber. `vencimento` vem como foi gravado: aaaa-mm-dd ou dd/mm/aaaa (venda a prazo do PDV). */
  receber?: Array<{ descricao: string; contraparte: string; restanteCentavos: string; vencimento: string; cancelado: boolean }>
  /** Fatos realizados do período, um por movimento ou alocação. Ausente = lista indisponível. */
  eventos?: ReadonlyArray<{ dia: string; ocorridoEm: string; descricao: string; origem?: string; categoria: string; transferencia: boolean; valorCentavos: string; despesaCentavos: string; receitaCentavos: string }>
  /** G005 `ConsultaFinanceiraDTO.cartoes` (limites + faturas por ciclo). Ausente = projeção indisponível. */
  cartoes?: readonly CartaoComFaturas[]
}

export type FiltroConsulta = {
  base: "CAIXA_REALIZADO"; timezone: "America/Sao_Paulo"; moeda: "BRL"; dataInicio: string; dataFim: string
}

export interface PortaConsulta {
  consultar(ctx: unknown, filtro: FiltroConsulta): Promise<ResumoConsulta>
}

export type PeriodoLoja = { dataInicio: string; dataFim: string }
export type VendasLoja = {
  /** Vendas não canceladas do período (mesma base do Relatório Geral da loja). */
  quantidade: number
  totalCentavos: string
  /** Títulos a prazo gerados por essas vendas. */
  aPrazoCentavos: string
  /** Formas declaradas no PDV para essas vendas. */
  formasCentavos: Record<"pix" | "dinheiro" | "debito" | "credito", string>
  /** OS cobradas no período por título próprio, sem as que já estão dentro de uma venda. */
  ordensQuantidade: number
  ordensCentavos: string
  /** Devoluções com data no período; não são descontadas de `totalCentavos`. */
  devolvidoCentavos: string
}
export type ProdutosLoja = { itens: Array<{ nome: string; quantidade: number; valorCentavos: string }>; quantidade: number; valorCentavos: string }
export type OrdemLoja = { numero: string; cliente: string; aparelho: string; situacao: SituacaoOrdem; atrasada: boolean }
export type OrdensLoja = {
  total: number
  atrasadas: number
  porSituacao: Partial<Record<SituacaoOrdem, number>>
  /** Orçamentos que ainda não viraram OS: contados à parte. */
  orcamentos: number
  lista: OrdemLoja[]
}
export type ComprasClienteLoja = {
  nome: string
  /** Cadastros diferentes com exatamente o mesmo nome somados nesta linha. */
  cadastros: number
  compras: number
  /** Líquido de devoluções. */
  totalCentavos: string
  ultimaEm: string
  ultimosItens: Array<{ nome: string; quantidade: number }>
}

/** Registros da loja, somente leitura. `null` = o usuário não tem acesso a esse assunto nesta loja. */
export interface PortaLoja {
  vendas(ctx: unknown, periodo: PeriodoLoja): Promise<VendasLoja | null>
  produtos(ctx: unknown, periodo: PeriodoLoja, busca?: string): Promise<ProdutosLoja | null>
  ordens(ctx: unknown, periodo: PeriodoLoja, filtro: FiltroOrdens): Promise<OrdensLoja | null>
  compras(ctx: unknown, cliente: string, periodo: PeriodoLoja | null): Promise<ComprasClienteLoja[] | null>
}

export type ResultadoExecucao =
  | {
      ok: true
      operacaoId: string
      valorCentavos: string
      alvoDocumento?: { tipo: CandidatoDuplicidade["alvoTipo"]; id: string }
    }
  /** DEFINITIVO: o servidor recusou antes do COMMIT — nada foi gravado. */
  | { ok: false; tipo: "DEFINITIVO"; codigo: string; mensagem?: string }
  /** INCERTO: não se sabe se houve COMMIT — só a mesma chave pode ser reenviada. */
  | { ok: false; tipo: "INCERTO"; codigo: string }

export interface PortaExecucao {
  executar(ctx: unknown, input: { grupoChave: string; chave: string; proposta: PropostaGasto }): Promise<ResultadoExecucao>
}

export type PropostaPlanejamento =
  | { tipo: "CONTA_FIXA"; natureza: NaturezaRecorrencia; descricao: string; contraparte?: string; valorCentavos: string; valorVaria: boolean
      categoriaId?: string; frequencia: FrequenciaRecorrencia; primeiroVencimento: string; dia?: number }
  | { tipo: "LIMITE_CATEGORIA"; categoriaId: string; valorCentavos: string }

export type LimiteDaCategoria = SituacaoLimite & { categoriaId: string; categoria: string }
export type ContaFixaResumo = { descricao: string; natureza: NaturezaRecorrencia; valorCentavos: string; valorVaria: boolean
  frequencia: FrequenciaRecorrencia; dia: number; proximoEm: string; ativo: boolean }

/** Contas fixas, limite por categoria e previsão do mês: as mesmas regras e números das telas. */
export interface PortaPlanejamento {
  /** Idempotente por `chave`, como no G004. */
  aplicar(ctx: unknown, input: { chave: string; proposta: PropostaPlanejamento }): Promise<ResultadoExecucao>
  /** Categorias com limite, com o gasto deste mês. */
  limites(ctx: unknown): Promise<LimiteDaCategoria[]>
  contasFixas(ctx: unknown): Promise<ContaFixaResumo[]>
  previsao(ctx: unknown): Promise<ReturnType<typeof previsaoDosMeses>>
}

export interface RepositorioConversa {
  carregar(chave: string): Promise<EstadoConversa | null>
  /** CAS: grava só se `versaoAnterior` coincidir; retorna false em conflito. */
  salvar(chave: string, estado: EstadoConversa, versaoAnterior: number): Promise<boolean>
  /** Publica estado final e resposta juntos para evitar reprocessar uma mensagem durante o CAS. */
  salvarComResposta?(chave: string, estado: EstadoConversa, versaoAnterior: number, mensagemId: string, resposta: RespostaAssistente): Promise<boolean>
  /** Registro idempotente por mensagem. Retorna a resposta anterior se já processada. */
  respostaRegistrada(chave: string, mensagemId: string): Promise<RespostaAssistente | null>
  registrarResposta(chave: string, mensagemId: string, resposta: RespostaAssistente): Promise<void>
}

/** Leitura por IA de uma mensagem que as regras não entenderam. Devolve dados crus, sempre conferidos pelo motor. */
export interface PortaInterpretacaoIA {
  ler(input: { userId: string; texto: string; hoje: string }): Promise<unknown>
}

export type DependenciasMotor = {
  autorizacao: PortaAutorizacao
  cadastros: PortaCadastros
  consulta: PortaConsulta
  /** Ausente = canal que não consulta os registros da loja. */
  loja?: PortaLoja
  execucao: PortaExecucao
  /** Ausente = canal sem contas fixas, limites e previsão. */
  planejamento?: PortaPlanejamento
  /** Ausente = só as regras interpretam o texto. */
  interpreteIA?: PortaInterpretacaoIA
  repositorio: RepositorioConversa
  agora: () => Date
  novoId: () => string
  /** Vida útil do rascunho (padrão 15 min; G004 limita a revisão a 24 h). */
  ttlRascunhoMs?: number
  /** O navegador confirma por ação vinculada ao resumo exibido. */
  exigirTokenConfirmacao?: boolean
  exigirRespostaConfirmacao?: boolean
  /**
   * Aba aberta no app. É o padrão quando o perfil não é dito: nas consultas e também nos lançamentos,
   * que mostram o perfil no resumo e só são gravados depois da confirmação.
   */
  perfilDaTela?: PerfilRef
  /** G009/G010: detecção de duplicidade isolada ao perfil/loja autorizado (`ctx`). */
  duplicidade?: PortaDuplicidadeFinanceira
  vendasComerciais?: PortaVendasComerciais
  /** G003-STORAGE: arquivamento permanente opcional (falha fechado se privacidade R2 não comprovada). */
  arquivamento?: PortaArquivamentoDocumento
  /** Fornecedor efêmero do arquivo em memória para arquivamento sob confirmação explícita. */
  midiaEfemera?: () => { nomeArquivo: string; bytes: Uint8Array } | null
}
