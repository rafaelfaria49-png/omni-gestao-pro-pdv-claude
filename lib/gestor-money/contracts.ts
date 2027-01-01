import { z } from "zod"
import type { VersaoRecebimentos } from "@/lib/gastos/recebimentos-contas"
import { FREQUENCIAS_RECORRENCIA, type FrequenciaRecorrencia } from "@/lib/gastos/recorrencias-regra"

/**
 * Contratos de domínio do Gestor Money (G006-5) espelhando fielmente
 * a fundação G001–G006 da PR #405 sem criar motor financeiro paralelo
 * e sem sobreposição de arquivos com `lib/gastos/*`.
 *
 * Regras estruturais preservadas:
 * - G001: PESSOAL nunca possui storeId (sem loja fictícia); EMPRESA exige storeId real.
 * - G002: Contas e categorias pertencem ao perfil; normalização NFKC pt-BR.
 * - G003: Documentos/comprovantes privados por perfil (PDF/PNG/JPEG/TXT, <= 10 MB).
 * - G004: Operações em centavos inteiros positivos (BigInt-safe), sem drift de ponto flutuante.
 * - G005: Base CAIXA_REALIZADO, fuso America/Sao_Paulo, moeda BRL.
 * - G006/G007: Canal WhatsApp GESTAO sem storeId; conexão real depende de G007.
 */

export const GESTOR_MONEY_TIMEZONE = "America/Sao_Paulo" as const
export const GESTOR_MONEY_CURRENCY = "BRL" as const
export const GESTOR_MONEY_BASE = "CAIXA_REALIZADO" as const
export const LIMITE_CENTAVOS = BigInt("9000000000000")

export type CentavosString = string

/** G001: Escopos estritamente separados — PESSOAL nunca pertence a uma loja. */
export type FinanceiroPerfilSeletor =
  | { tipo: "PESSOAL"; perfilId: string; storeId?: never }
  | { tipo: "EMPRESA"; perfilId: string; storeId: string }

export type TipoPerfilFinanceiro = FinanceiroPerfilSeletor["tipo"]

export type PerfilResumo =
  | {
      tipo: "PESSOAL"
      perfilId: string
      ownerAdminUserId: string
      storeId?: never
      nomeExibicao: string
      subtitulo: string
      ativo: boolean
    }
  | {
      tipo: "EMPRESA"
      perfilId: string
      storeId: string
      ownerAdminUserId?: never
      nomeExibicao: string
      subtitulo: string
      ativo: boolean
    }

export const MEIOS_PAGAMENTO_GASTO = [
  "pix",
  "dinheiro",
  "debito",
  "transferencia",
  "boleto",
] as const

export type MeioPagamentoGasto = (typeof MEIOS_PAGAMENTO_GASTO)[number]

export const TIPOS_CONTA_CARTEIRA = [
  "dinheiro",
  "banco",
  "pix",
  "carteira_digital",
  "caixa",
  "investimento",
] as const

export type TipoContaCarteira = (typeof TIPOS_CONTA_CARTEIRA)[number]

/** Mapeamento do tipo visual para o enum de persistência G002 `carteiraFinanceira.tipo`. */
export const CONTA_PARA_TIPO_G002: Record<
  TipoContaCarteira,
  "caixa" | "banco" | "dinheiro" | "debito" | "investimento"
> = {
  dinheiro: "dinheiro",
  banco: "banco",
  pix: "banco",
  carteira_digital: "debito",
  caixa: "caixa",
  investimento: "investimento",
}

export interface ContaCarteira {
  id: string
  perfilId: string
  tipoPerfil: TipoPerfilFinanceiro
  storeId: string | null
  nome: string
  tipo: TipoContaCarteira
  tipoG002: "caixa" | "banco" | "dinheiro" | "credito" | "debito" | "investimento"
  instituicao: string | null
  identificadorInstrumento: string | null
  cor: string
  ativo: boolean
  saldoInicialCentavos: CentavosString
  saldoCentavos: CentavosString
  entradasCentavos: CentavosString
  saidasCentavos: CentavosString
  /** Só com as vendas da loja ligadas às contas: taxas do período e o que o cartão ainda vai pagar. */
  taxasCentavos?: CentavosString
  aCairCentavos?: CentavosString
  quantidadeMovimentos: number
  createdAt: string
  updatedAt: string
}

export type NaturezaCategoria = "DESPESA" | "RECEITA"

export interface CategoriaGestorMoney {
  id: string
  perfilId: string
  tipoPerfil: TipoPerfilFinanceiro
  nome: string
  nomeNormalizado: string
  natureza: NaturezaCategoria
  icone: string
  cor: string
  padrao: boolean
  ativo: boolean
  /** Quanto pretende gastar por mês; nulo = sem limite. Só avisa. */
  limiteMensalCentavos?: CentavosString | null
  totalPeriodoCentavos: CentavosString
  quantidadeRegistros: number
}

export const CATEGORIAS_PADRAO_DESPESA = [
  { slug: "supermercado", nome: "Supermercado", icone: "ShoppingCart", cor: "#10b981" },
  { slug: "alimentacao", nome: "Alimentação", icone: "Utensils", cor: "#f59e0b" },
  { slug: "moradia", nome: "Moradia", icone: "Home", cor: "#6366f1" },
  { slug: "energia", nome: "Energia", icone: "Zap", cor: "#eab308" },
  { slug: "agua", nome: "Água", icone: "Droplets", cor: "#0ea5e9" },
  { slug: "internet", nome: "Internet", icone: "Wifi", cor: "#8b5cf6" },
  { slug: "transporte", nome: "Transporte", icone: "Car", cor: "#ec4899" },
  { slug: "saude", nome: "Saúde", icone: "HeartPulse", cor: "#ef4444" },
  { slug: "lazer", nome: "Lazer", icone: "Sparkles", cor: "#14b8a6" },
  { slug: "fornecedores", nome: "Fornecedores", icone: "Package", cor: "#3b82f6" },
] as const

/** As outras categorias que o assistente reconhece pela frase; juntas com as de cima, são as que têm ícone próprio. */
export const CATEGORIAS_RECONHECIDAS = [
  ...CATEGORIAS_PADRAO_DESPESA,
  { slug: "internet-telefone", nome: "Internet e telefone", icone: "Wifi", cor: "#8b5cf6" },
  { slug: "combustivel", nome: "Combustível", icone: "Fuel", cor: "#f59e0b" },
  { slug: "aluguel", nome: "Aluguel", icone: "Home", cor: "#6366f1" },
  { slug: "educacao", nome: "Educação", icone: "GraduationCap", cor: "#3b82f6" },
  { slug: "vestuario", nome: "Vestuário", icone: "Shirt", cor: "#ec4899" },
  { slug: "impostos", nome: "Impostos", icone: "Landmark", cor: "#ef4444" },
  { slug: "salarios", nome: "Salários", icone: "Users", cor: "#10b981" },
  { slug: "manutencao", nome: "Manutenção", icone: "Wrench", cor: "#14b8a6" },
  { slug: "eletronicos", nome: "Eletrônicos", icone: "Smartphone", cor: "#0ea5e9" },
] as const

/** Ponto de partida de um perfil novo, criado com um toque. */
export const CATEGORIAS_SUGERIDAS: Record<TipoPerfilFinanceiro, readonly string[]> = {
  PESSOAL: ["Supermercado", "Alimentação", "Moradia", "Aluguel", "Energia", "Água", "Internet e telefone", "Combustível", "Transporte", "Saúde", "Educação", "Lazer", "Vestuário"],
  EMPRESA: ["Fornecedores", "Aluguel", "Energia", "Água", "Internet e telefone", "Salários", "Impostos", "Combustível", "Alimentação", "Manutenção", "Transporte"],
}

export const DOCUMENTO_MIME_PERMITIDOS = [
  "application/pdf",
  "image/png",
  "image/jpeg",
  "image/webp",
  "text/plain",
] as const

export const DOCUMENTO_MAX_BYTES = 10 * 1024 * 1024
// 3 MiB em Base64 ocupam 4 MiB, deixando espaço para o JSON no limite da Vercel.
export const DOCUMENTO_UPLOAD_WEB_MAX_BYTES = 3 * 1024 * 1024

export interface DocumentoComprovante {
  id: string
  perfilId: string
  nomeArquivo: string
  mime: (typeof DOCUMENTO_MIME_PERMITIDOS)[number]
  bytes: number
  estado: "DISPONIVEL" | "RETIDO" | "QUARENTENA"
  criadoEm: string
  alvoTipo?: "PAGAR" | "RECEBER" | "CONTA" | "MOVIMENTACAO"
  alvoId?: string
  /** Lançamento ou conta a que o arquivo está ligado. */
  alvoTitulo?: string
  alvoValorCentavos?: CentavosString
}

export interface ComprovanteUploadDraft {
  nomeArquivo: string
  mime: (typeof DOCUMENTO_MIME_PERMITIDOS)[number]
  bytes: number
  /** Conteúdo em base64 para envio autenticado ao endpoint G003 (`POST /api/gestor-money/documentos`). */
  conteudoBase64?: string
}

export type StorageG003BloqueioCodigo =
  | "flag_desligada"
  | "provider_invalido"
  | "config_r2_incompleta"
  | "segredo_em_next_public"
  | "bucket_inexistente"
  | "privacidade_bucket_nao_comprovada"
  | "bucket_publico_detectado"
  | "escopo_credencial_invalido"
  | "verificador_indisponivel"
  | "ambiente_sintetico_sem_r2"

export interface StorageComprovantesDiagnostico {
  gate: "G003-STORAGE"
  runtimeLiberado: boolean
  bloqueioCodigo: StorageG003BloqueioCodigo | null
  flagHabilitada: boolean
  providerDeclaradoValido: boolean
  configR2Completa: boolean
  variaveisObrigatorias: readonly string[]
  variaveisFaltando: readonly string[]
  privacidadeComprovadaNoRuntime: boolean
  reutilizaAdapter: "lib/contador/documentos/storage-r2.ts"
  liberadoNoMotorG003: boolean
  variaveisR2Presentes: boolean
  motivo: string
}

export interface ComprovanteUploadInput {
  nomeArquivo: string
  conteudoBase64: string
  alvo?: { tipo: "PAGAR" | "RECEBER" | "CONTA" | "MOVIMENTACAO"; id: string }
}

export interface ComprovanteDownloadResult {
  documento: DocumentoComprovante
  signedUrl: string
  expiresInSec: number
}

export interface DocumentosPerfilResponse {
  documentos: DocumentoComprovante[]
  storagePrivadoProvisionado: boolean
  storageDiagnostico: StorageComprovantesDiagnostico
}

export type StatusTitulo = "aberto" | "parcial" | "pago" | "vencido" | "cancelado"

/** Conta que nasceu de uma conta fixa. `valorEstimado`: o valor deste mês ainda não foi informado. */
export interface OrigemContaFixa {
  id: string
  valorEstimado: boolean
}

export interface TituloFinanceiroResumo {
  id: string
  natureza: "PAGAR" | "RECEBER"
  descricao: string
  contraparte: string
  categoriaId: string | null
  categoriaNome: string
  carteiraId: string | null
  valorCentavos: CentavosString
  pagoCentavos: CentavosString
  restanteCentavos: CentavosString
  vencimento: string // YYYY-MM-DD
  status: StatusTitulo
  parcelaTexto?: string
  contaFixa?: OrigemContaFixa
  /** Lançada aqui e sem pagamento: pode sair da lista. */
  podeCancelar?: boolean
  documentoIds: string[]
  createdAt: string
}

export interface PagamentoDividaHistoricoItem {
  id: string
  tipo: "PAGAMENTO_PARCIAL" | "QUITACAO" | "CRIACAO"
  valorCentavos: CentavosString
  dataPagamento: string
  formaPagamento?: MeioPagamentoGasto
  carteiraId?: string
  carteiraNome?: string
  observacao?: string
  documentoId?: string
}

export interface ParcelaAberta {
  numero: number
  restanteCentavos: CentavosString
  vencimento: string // YYYY-MM-DD
}

export interface ParcelaQuitada {
  numero: number
  valorCentavos: CentavosString
  pagaEm?: string // YYYY-MM-DD
}

export interface DividaResumo {
  id: string
  perfilId: string
  credor: string
  descricao: string
  categoriaId: string | null
  categoriaNome: string
  valorOriginalCentavos: CentavosString
  valorPagoCentavos: CentavosString
  saldoRestanteCentavos: CentavosString
  vencimento: string // YYYY-MM-DD
  parcelasPagas: number
  parcelasTotal: number
  /** Uma conta por mês, da mais antiga para a mais nova. Ausente na dívida sem parcelas. */
  parcelasAbertas?: ParcelaAberta[]
  parcelasQuitadas?: ParcelaQuitada[]
  status: "aberta" | "parcial" | "vencida" | "quitada"
  contaFixa?: OrigemContaFixa
  /** Lançada aqui e sem pagamento: pode sair da lista. */
  podeCancelar?: boolean
  observacao?: string
  createdAt: string
  historico: PagamentoDividaHistoricoItem[]
}

/** Conta que se repete. Cada vencimento entra sozinho na lista de contas, um mês antes. */
export interface ContaFixaResumo {
  id: string
  natureza: "PAGAR" | "RECEBER"
  descricao: string
  contraparte: string
  valorCentavos: CentavosString
  /** Água, luz…: o valor é uma previsão. */
  valorVaria: boolean
  categoriaId: string | null
  categoriaNome: string
  frequencia: FrequenciaRecorrencia
  dia: number
  /** Próximo vencimento que ainda não entrou na lista. */
  proximoEm: string
  fimEm: string | null
  ativo: boolean
}

export interface CartaoCicloResumo {
  id: string
  cartaoId: string
  identificador: string // ex: "2026-11"
  competencia: string // YYYY-MM
  fechamentoEm: string // YYYY-MM-DD
  vencimento: string // YYYY-MM-DD
  totalCentavos: CentavosString
  pagoCentavos: CentavosString
  restanteCentavos: CentavosString
  quantidadeTitulos?: number
  status: "aberta" | "fechada" | "paga" | "futura"
}

export interface CartaoLimiteEventoResumo {
  id: string
  acao: "CADASTRO" | "ALTERACAO" | "REMOCAO"
  limiteAnteriorCentavos: CentavosString | null
  limiteNovoCentavos: CentavosString | null
  motivo: string | null
  autorAdminUserId: string
  criadoEm: string
}

export interface CompraParceladaCartao {
  id: string
  cartaoId: string
  cicloId: string
  descricao: string
  estabelecimento: string
  categoriaId: string | null
  categoriaNome: string
  dataCompra: string // YYYY-MM-DD
  valorTotalCentavos: CentavosString
  valorParcelaCentavos: CentavosString
  parcelaAtual: number
  parcelasTotal: number
  ativa: boolean
}

export interface HistoricoCartaoItem {
  id: string
  cartaoId: string
  tipo: "COMPRA" | "PAGAMENTO_FATURA"
  descricao: string
  valorCentavos: CentavosString
  data: string // YYYY-MM-DD
  competencia: string // YYYY-MM
  parcelaTexto?: string
  categoriaNome?: string
}

export type PoliticaComprometimentoCartao =
  "COMPROMETIMENTO_INTEGRAL_COMPRA_RECOMPOSICAO_NO_PAGAMENTO"

export interface CartaoCreditoResumo {
  id: string
  perfilId: string
  nome: string
  bandeira: string
  ultimos4: string
  corGradiente: string
  politicaComprometimento?: PoliticaComprometimentoCartao
  /** `null` quando o limite não foi informado (nunca exibir R$ 0,00 por ausência de dado). */
  limiteCentavos: CentavosString | null
  usadoCentavos: CentavosString
  /** `null` quando `limiteCentavos === null`; fornecido diretamente pelo backend canônico. */
  disponivelCentavos: CentavosString | null
  /** `null` quando `limiteCentavos === null`; `"0"` quando dentro do limite. */
  limiteExcedidoCentavos: CentavosString | null
  /** Percentual comprometido com 2 casas decimais fornecido pelo backend canônico, ou `null`. */
  limiteComprometidoPercentual: number | null
  limitePersistenciaDisponivel?: boolean
  fechamentoDia: number
  vencimentoDia: number
  ativo: boolean
  ciclos: CartaoCicloResumo[]
  comprasParceladas: CompraParceladaCartao[]
  historico: HistoricoCartaoItem[]
  historicoLimites: CartaoLimiteEventoResumo[]
}

export interface EventoFinanceiroResumo {
  id: string
  movimentoId: string
  carteiraId: string | null
  carteiraNome: string
  categoriaId: string | null
  categoria: string
  descricao: string
  contraparte: string
  origem: string
  dia: string // YYYY-MM-DD
  ocorridoEm: string // ISO
  tipo: "entrada" | "saida"
  valorCentavos: CentavosString
  transferencia: boolean
  grupoTransferenciaId?: string
  despesaCentavos: CentavosString
  receitaCentavos: CentavosString
  formaPagamento?: MeioPagamentoGasto
  documentoId?: string
}

export interface EvolucaoMensalPonto {
  mes: string // YYYY-MM
  label: string // ex: "Nov/26"
  receitaCentavos: CentavosString
  despesaCentavos: CentavosString
  resultadoCentavos: CentavosString
}

export interface GastoPorCategoriaResumo {
  categoriaId: string | null
  categoria: string
  cor: string
  despesaCentavos: CentavosString
  receitaCentavos: CentavosString
  quantidade: number
  participacaoPercentual: number
}

export interface ComparativosFinanceiros {
  criterio: "CALENDARIO_ATUAL_VS_ANTERIOR_COMPLETO"
  receitaMesAtualCentavos: CentavosString
  receitaMesAnteriorCentavos: CentavosString
  despesaMesAtualCentavos: CentavosString
  despesaMesAnteriorCentavos: CentavosString
  receitaAnoAtualCentavos: CentavosString
  receitaAnoAnteriorCentavos: CentavosString
}

export interface ProximoVencimentoItem {
  id: string
  /** Dívida que recebe o pagamento (várias parcelas podem apontar para a mesma). */
  dividaId?: string
  origem: "PAGAR" | "RECEBER" | "DIVIDA" | "FATURA"
  titulo: string
  contraparte: string
  vencimento: string // YYYY-MM-DD
  valorCentavos: CentavosString
  diasRestantes: number
  vencido: boolean
  status: string
  /** Conta fixa cujo valor deste mês ainda não foi informado. */
  valorEstimado?: boolean
}

/** Em que conta cai cada forma de pagamento da loja, com taxa e prazo em vigor. */
export type RecebimentosContas = { desde: string; formas: VersaoRecebimentos["formas"] }

export type AcertarSaldoInput = { contaId: string; saldoCentavos: CentavosString; saldoVistoCentavos: CentavosString }

export interface ConsultaFinanceiraSnapshot {
  proveniencia: "REAL" | "SINTETICO_ISOLADO"
  base: typeof GESTOR_MONEY_BASE
  moeda: typeof GESTOR_MONEY_CURRENCY
  timezone: typeof GESTOR_MONEY_TIMEZONE
  asOf: string
  perfil: PerfilResumo
  periodo: {
    dataInicio: string
    dataFim: string
  }
  saldoDisponivelCentavos: CentavosString
  receitasCentavos: CentavosString
  despesasCentavos: CentavosString
  resultadoCentavos: CentavosString
  dividasAbertasCentavos: CentavosString
  contasPagarCentavos: CentavosString
  contasReceberCentavos: CentavosString
  quantidadeRegistros: number
  proximosVencimentos: ProximoVencimentoItem[]
  evolucaoMensal: EvolucaoMensalPonto[]
  gastosPorCategoria: GastoPorCategoriaResumo[]
  comparativos: ComparativosFinanceiros
  contas: ContaCarteira[]
  recebimentos?: RecebimentosContas
  pagar: TituloFinanceiroResumo[]
  receber: TituloFinanceiroResumo[]
  dividas: DividaResumo[]
  cartoes: CartaoCreditoResumo[]
  contasFixas: ContaFixaResumo[]
  categorias: CategoriaGestorMoney[]
  eventos: EventoFinanceiroResumo[]
  documentos: DocumentoComprovante[]
  storageDiagnostico?: StorageComprovantesDiagnostico
}

export const CONSENTIMENTO_WHATSAPP_VERSAO = "gm-whatsapp-consentimento-v1" as const

export type EstadoVinculoWhatsApp =
  | "SEM_VINCULO"
  | "PENDENTE"
  | "EXPIRADO"
  | "BLOQUEADO"
  | "VINCULADO"

export type ResultadoAcaoVinculo<T> =
  | { ok: true; dados: T }
  | { ok: false; erro: string }

export interface CodigoPareamentoGerado {
  codigo: string
  expiraEm: string
  telefoneMascarado: string
}

export interface SituacaoVinculoWhatsAppDados {
  estado: EstadoVinculoWhatsApp
  vinculado: { telefoneMascarado: string; desde: string } | null
  pendente: { telefoneMascarado: string; expiraEm: string; tentativasRestantes: number } | null
  consentimentoVersao: string
  numeroAssistente: string | null
  pilotoFounder?: boolean
}

export interface WhatsAppPairingActions {
  gerarCodigo(input: {
    telefoneE164: string
    aceitouConsentimento: boolean
    consentimentoVersao?: string
  }): Promise<ResultadoAcaoVinculo<CodigoPareamentoGerado>>
  consultarSituacao(): Promise<ResultadoAcaoVinculo<SituacaoVinculoWhatsAppDados>>
  cancelarPareamento(): Promise<ResultadoAcaoVinculo<{ cancelado: boolean }>>
  revogarVinculo(): Promise<ResultadoAcaoVinculo<{ revogado: true }>>
}

export type EstadoConexaoWhatsApp =
  | "DESCONECTADO_AGUARDANDO_G007"
  | "CANAL_INATIVO"
  | "AGUARDANDO_VINCULO"
  | "ATIVO"
  | "ERRO_CREDENCIAIS"

export interface PreferenciasAssistenteSimuladas {
  preferenciasConfirmacao: {
    exigirConfirmacaoSempre: boolean
    limiteConfirmacaoDuplaCentavos: CentavosString
    confirmarTrocaPerfil: boolean
    exigirComprovanteAcimaCentavos: CentavosString | null
  }
  notificacoes: {
    alertasVencimento: boolean
    diasAntecedenciaVencimento: 1 | 3 | 7
    resumoDiario: boolean
    horarioResumoDiario: string
    alertasFaturaCartao: boolean
    alertasDividaVencida: boolean
  }
}

export interface AssistenteWhatsAppConfig extends Partial<PreferenciasAssistenteSimuladas> {
  estadoConexao: EstadoConexaoWhatsApp
  estadoDescricao: string
  canalPapel: "GESTAO"
  canalAtivo: boolean
  canalFlagLigada?: boolean
  workerFilaAtivo: boolean
  numeroVinculadoMascarado: string | null
  podeAlterarConexaoReal: boolean
  motivoConexaoIndisponivel: string | null
  situacaoVinculoInicial?: SituacaoVinculoWhatsAppDados | null
  dependenciasPendentes: Array<{
    codigo: string
    titulo: string
    status:
      | "PENDENTE_PR_405"
      | "PENDENTE_G007"
      | "BLOQUEADO_G003_STORAGE"
      | "DISPONIVEL_NO_RUNTIME"
      | "DISPONIVEL_EM_SANDBOX"
    detalhe: string
  }>
  /** Alinhamento visual somente leitura com os contratos G006/G007 e motor G008 (PR #417). */
  alinhamentoG007?: {
    principalAutorizadoAtual: "SESSAO_WEB" | "VINCULO_TELEFONE_G007"
    verificadorVinculoDisponivel: boolean
    canalGestaoRegistrado: boolean
    canalVersao: number | null
    motorConversacionalPr417: "DORMENTE_PR_417" | "ATIVO"
    homologacoes: {
      whatsappOficial: boolean
      audioStt: boolean
      imagemOcr: boolean
    }
  }
  /** Diagnóstico honesto em 4 eixos das capacidades multimodais (G009 Áudio / G010 Documento) + G003-STORAGE. */
  multimodal?: DiagnosticoMultimodalUI
  /** Leituras de IA da loja neste mês. Nulo = a conta não tem loja com IA. */
  usoIa?: { mes: string; usadas: number; teto: number } | null
}

/** Alguém da equipe da loja e se vê o perfil da empresa. */
export interface PessoaDoPerfil { id: string; nome: string; papel: string; temAcesso: boolean; voce: boolean }

export interface CapacidadeMultimodalUI {
  providerId: "OPENAI_WHISPER" | "OPENAI_VISION" | "SIMULADO" | "INDISPONIVEL"
  providerConfigurado: boolean
  processamentoDisponivel: boolean
  homologacaoConcluida: boolean
  canalOficialDisponivel: boolean
  motivoIndisponivel?: string
}

export interface DiagnosticoMultimodalUI {
  audioG009: CapacidadeMultimodalUI
  documentoG010: CapacidadeMultimodalUI
  storagePermanenteG003: {
    disponivel: boolean
    privacidadeComprovada: boolean
    motivo: string
  }
}

export interface CandidatoDuplicidadeMultimodalUI {
  alvoTipo: "MOVIMENTACAO" | "PAGAR" | "RECEBER"
  alvoId: string
  operacaoId?: string
  descricao: string
  valorCentavos: CentavosString
  data: string
  contraparte?: string
  contaNome?: string
  motivo:
    | "MESMA_MENSAGEM"
    | "MESMO_HASH_ARQUIVO"
    | "MESMO_ID_TRANSACAO"
    | "MESMO_DOCUMENTO"
    | "CORRESPONDENCIA_APROXIMADA"
  correspondenciaExata: boolean
}

export interface PropostaMultimodalExtraida {
  naturezaSugerida: "DESPESA" | "DIVIDA"
  descricao: string
  valorCentavos: CentavosString | null
  valoresCandidatosCentavos?: CentavosString[]
  data: string | null
  vencimento: string | null
  formaPagamento: MeioPagamentoGasto | null
  contraparte: string | null
  contaSugeridaNome: string | null
  categoriaSugeridaNome: string | null
  numeroDocumento?: string | null
  identificadorTransacao?: string | null
  naturezaMercadoria?: boolean
  quantidadeItens?: number
}

export interface AnaliseMultimodalResultado {
  tipo: "audio" | "documento"
  provedor: "OPENAI_WHISPER" | "OPENAI_VISION" | "SIMULADO"
  homologado: boolean
  sha256: string
  mimeReal: string
  tamanhoBytes: number
  paginasPdf?: number
  transcricao?: string
  resumoTranscricao?: string
  baixaConfianca?: boolean
  duracaoSegundos?: number
  tipoDocumento?: string
  efeitoFinanceiro?: string
  legibilidade?: "LEGIVEL" | "PARCIAL" | "ILEGIVEL" | "CORTADA"
  textoResumo?: string
  itens?: Array<{ descricao: string; quantidade?: number; valorCentavos?: string }>
  avisoHonestidade: string
  avisosAdicionais: string[]
  proposta: PropostaMultimodalExtraida
  candidatosDuplicidade: CandidatoDuplicidadeMultimodalUI[]
  storagePermanenteDisponivel: boolean
  storagePermanenteMotivo: string
}

export type ReadinessState =
  | "READY"
  | "FOUNDATION_PENDING_PR405"
  | "MODULE_DISABLED"
  | "UNAVAILABLE"

export interface IntegrationContractStatus {
  id: "G001" | "G002" | "G003" | "G004" | "G005" | "G006" | "G007"
  nome: string
  disponivelNoRuntime: boolean
  origem: string
  detalhe: string
}

export interface IntegrationReadiness {
  mode: "real" | "synthetic"
  state: ReadinessState
  moduleEnabled: boolean
  foundationMerged: boolean
  mensagem: string
  contratos: IntegrationContractStatus[]
  storageG003?: StorageComprovantesDiagnostico
}

/** Schemas de entrada alinhados com G002/G003/G004 */
const centavosPositivosSchema = z
  .string()
  .regex(/^\d{1,16}$/, "Informe um valor válido em centavos.")
  .refine((v) => {
    try {
      const n = BigInt(v)
      return n > BigInt(0) && n <= LIMITE_CENTAVOS
    } catch {
      return false
    }
  }, "O valor deve ser maior que zero.")

const dataCivilSchema = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, "Use a data no formato AAAA-MM-DD.")

const comprovanteDraftSchema = z
  .object({
    nomeArquivo: z
      .string()
      .trim()
      .min(1)
      .max(180)
      .refine((n) => !n.includes("/") && !n.includes("\\"), "Nome de arquivo inválido."),
    mime: z.enum(DOCUMENTO_MIME_PERMITIDOS, {
      errorMap: () => ({ message: "Aceito apenas PDF, PNG, JPG, WEBP ou TXT." }),
    }),
    bytes: z.number().int().min(1).max(DOCUMENTO_MAX_BYTES, "Arquivo excede o limite de 10 MB."),
  })
  .optional()

const limiteCartaoCentavosSchema = z
  .union([
    z.null(),
    z
      .string()
      .trim()
      .regex(/^\d{1,16}$/, "Informe um limite válido em centavos.")
      .refine((v) => {
        try {
          const n = BigInt(v)
          return n >= BigInt(0) && n <= LIMITE_CENTAVOS
        } catch {
          return false
        }
      }, "Limite fora da faixa permitida."),
  ])
  .optional()

const documentoIdOpcionalSchema = z
  .string()
  .regex(/^[a-zA-Z0-9_-]{1,191}$/)
  .optional()

/** Vazio = "Sem categoria": quem ainda não criou categorias também lança (o Assistente já faz assim). */
const categoriaIdOpcionalSchema = z.string().max(191).transform((id) => id || undefined).optional()

export const registrarDespesaInputSchema = z.object({
  descricao: z.string().trim().min(2, "Informe a descrição.").max(500),
  valorCentavos: centavosPositivosSchema,
  dataGasto: dataCivilSchema,
  pagoAgora: z.boolean().default(true),
  vencimento: dataCivilSchema.optional(),
  categoriaId: categoriaIdOpcionalSchema,
  carteiraId: z.string().min(1, "Selecione uma conta."),
  formaPagamento: z.enum(MEIOS_PAGAMENTO_GASTO),
  contraparte: z.string().trim().max(180).optional(),
  comprovante: comprovanteDraftSchema,
  documentoId: documentoIdOpcionalSchema,
})

export type RegistrarDespesaInput = z.infer<typeof registrarDespesaInputSchema>

export const registrarReceitaInputSchema = z.object({
  descricao: z.string().trim().min(2, "Informe a descrição.").max(500),
  valorCentavos: centavosPositivosSchema,
  dataRecebimento: dataCivilSchema,
  recebidoAgora: z.boolean().default(true),
  vencimento: dataCivilSchema.optional(),
  categoriaId: categoriaIdOpcionalSchema,
  carteiraId: z.string().min(1, "Selecione uma conta."),
  formaPagamento: z.enum(MEIOS_PAGAMENTO_GASTO),
  contraparte: z.string().trim().max(180).optional(),
  comprovante: comprovanteDraftSchema,
})

export type RegistrarReceitaInput = z.infer<typeof registrarReceitaInputSchema>

export const registrarDividaInputSchema = z.object({
  credor: z.string().trim().min(2, "Informe o credor.").max(180),
  descricao: z.string().trim().min(2, "Informe a descrição.").max(500),
  valorOriginalCentavos: centavosPositivosSchema,
  vencimento: dataCivilSchema,
  parcelasTotal: z.number().int("Informe o número de parcelas.").min(1, "Informe o número de parcelas.").max(120, "Use no máximo 120 parcelas."),
  categoriaId: categoriaIdOpcionalSchema,
  observacao: z.string().trim().max(500).optional(),
  comprovante: comprovanteDraftSchema,
  documentoId: documentoIdOpcionalSchema,
}).refine((d) => Number(d.valorOriginalCentavos) >= d.parcelasTotal, {
  message: "O valor é pequeno demais para esse número de parcelas.",
  path: ["parcelasTotal"],
})

export type RegistrarDividaInput = z.infer<typeof registrarDividaInputSchema>

export const pagarDividaInputSchema = z.object({
  dividaId: z.string().min(1),
  quitar: z.boolean().default(false),
  valorCentavos: centavosPositivosSchema.optional(),
  carteiraId: z.string().min(1, "Selecione a conta de saída."),
  formaPagamento: z.enum(MEIOS_PAGAMENTO_GASTO),
  dataPagamento: dataCivilSchema,
  observacao: z.string().trim().max(300).optional(),
  comprovante: comprovanteDraftSchema,
  documentoId: documentoIdOpcionalSchema,
})

export type PagarDividaInput = z.infer<typeof pagarDividaInputSchema>

export const transferirInputSchema = z
  .object({
    carteiraOrigemId: z.string().min(1, "Selecione a conta de origem."),
    carteiraDestinoId: z.string().min(1, "Selecione a conta de destino."),
    valorCentavos: centavosPositivosSchema,
    dataTransferencia: dataCivilSchema,
    descricao: z.string().trim().min(2, "Informe uma descrição.").max(300),
    comprovante: comprovanteDraftSchema,
  })
  .refine((d) => d.carteiraOrigemId !== d.carteiraDestinoId, {
    message: "A conta de destino deve ser diferente da conta de origem.",
    path: ["carteiraDestinoId"],
  })

export type TransferirInput = z.infer<typeof transferirInputSchema>

export const criarContaInputSchema = z.object({
  nome: z.string().trim().min(2, "Informe o nome da conta.").max(120),
  tipo: z.enum(TIPOS_CONTA_CARTEIRA),
  saldoInicialCentavos: z.string().regex(/^\d{1,16}$/, "Saldo inicial inválido."),
  instituicao: z.string().trim().max(120).optional(),
  identificadorInstrumento: z.string().trim().max(120).optional(),
})

export type CriarContaInput = z.infer<typeof criarContaInputSchema>

export const criarCategoriaInputSchema = z.object({
  nome: z.string().trim().min(2, "Informe o nome da categoria.").max(120),
  natureza: z.enum(["DESPESA", "RECEITA"]),
  cor: z.string().regex(/^#[0-9a-fA-F]{6}$/).default("#6366f1"),
  icone: z.string().trim().min(1).max(40).default("Tag"),
})

const contaFixaBase = {
  descricao: z.string().trim().min(2, "Diga o nome da conta.").max(200),
  contraparte: z.string().trim().max(200).optional(),
  valorCentavos: centavosPositivosSchema,
  valorVaria: z.boolean().default(false),
  categoriaId: categoriaIdOpcionalSchema,
  fimEm: dataCivilSchema.optional(),
}

export const criarContaFixaInputSchema = z.object({
  ...contaFixaBase,
  natureza: z.enum(["PAGAR", "RECEBER"]),
  frequencia: z.enum(FREQUENCIAS_RECORRENCIA).default("MENSAL"),
  primeiroVencimento: dataCivilSchema,
  /** Dia de costume, quando o primeiro vencimento cai num mês mais curto. */
  dia: z.number().int().min(1).max(31).optional(),
}).refine(c => !c.fimEm || c.fimEm >= c.primeiroVencimento, { message: "O fim precisa ser depois do primeiro vencimento.", path: ["fimEm"] })
export type CriarContaFixaInput = z.input<typeof criarContaFixaInputSchema>

export const editarContaFixaInputSchema = z.object({
  ...contaFixaBase,
  id: z.string().min(1).max(191),
  dia: z.number().int().min(1).max(31).optional(),
})
export type EditarContaFixaInput = z.input<typeof editarContaFixaInputSchema>

export const alternarContaFixaInputSchema = z.object({
  id: z.string().min(1).max(191),
  ativo: z.boolean(),
  /** Ao desligar: tira também as contas que já entraram na lista e não foram pagas. */
  cancelarAbertas: z.boolean().default(false),
})
export type AlternarContaFixaInput = z.input<typeof alternarContaFixaInputSchema>

const contaEmAberto = { tituloId: z.string().min(1).max(191), natureza: z.enum(["PAGAR", "RECEBER"]) }
export const informarValorContaInputSchema = z.object({ ...contaEmAberto, valorCentavos: centavosPositivosSchema })
export type InformarValorContaInput = z.infer<typeof informarValorContaInputSchema>
export const cancelarContaInputSchema = z.object({
  ...contaEmAberto,
  motivo: z.string().trim().min(3, "Conte em poucas palavras o motivo.").max(300),
})
export type CancelarContaInput = z.infer<typeof cancelarContaInputSchema>

/** Dinheiro que entrou de uma conta a receber: inteiro (`quitar`) ou uma parte. */
export const receberContaInputSchema = z.object({
  tituloId: z.string().min(1).max(191),
  quitar: z.boolean().default(false),
  valorCentavos: centavosPositivosSchema.optional(),
  carteiraId: z.string().min(1, "Selecione uma conta."),
  formaPagamento: z.enum(MEIOS_PAGAMENTO_GASTO),
  dataPagamento: dataCivilSchema,
}).refine(r => r.quitar || Boolean(r.valorCentavos), { message: "Informe o valor recebido.", path: ["valorCentavos"] })
export type ReceberContaInput = z.input<typeof receberContaInputSchema>

/** Nulo tira o limite. */
export const limiteMensalSchema = centavosPositivosSchema.nullable()

/** Cor e ícone são opcionais: sem eles, vale o visual padrão. */
export type CriarCategoriaInput = z.input<typeof criarCategoriaInputSchema>

export const criarCartaoInputSchema = z.object({
  nome: z.string().trim().min(2, "Informe o nome do cartão.").max(120),
  bandeira: z.string().trim().min(2, "Informe a bandeira.").max(40),
  ultimos4: z.string().regex(/^\d{4}$/, "Informe os 4 últimos dígitos."),
  limiteCentavos: limiteCartaoCentavosSchema,
  motivo: z.string().trim().min(1).max(500).optional(),
  fechamentoDia: z.number().int().min(1).max(28),
  vencimentoDia: z.number().int().min(1).max(28),
})

export type CriarCartaoInput = z.infer<typeof criarCartaoInputSchema>

export const editarCartaoInputSchema = z
  .object({
    cartaoId: z.string().trim().min(1, "Selecione o cartão.").max(191),
    nome: z.string().trim().min(2, "Informe o nome do cartão.").max(120).optional(),
    bandeira: z.string().trim().min(1).max(40).nullable().optional(),
    ultimos4: z.string().regex(/^\d{4}$/, "Informe os 4 últimos dígitos.").nullable().optional(),
    ativo: z.boolean().optional(),
    limiteCentavos: limiteCartaoCentavosSchema,
    motivo: z.string().trim().min(1).max(500).optional(),
  })
  .refine(
    (d) =>
      d.nome !== undefined ||
      d.bandeira !== undefined ||
      d.ultimos4 !== undefined ||
      d.ativo !== undefined ||
      d.limiteCentavos !== undefined,
    { message: "Informe ao menos uma alteração para salvar no cartão." }
  )

export type EditarCartaoInput = z.infer<typeof editarCartaoInputSchema>

export const registrarCompraCartaoInputSchema = z.object({
  cartaoId: z.string().min(1, "Selecione o cartão."),
  descricao: z.string().trim().min(2, "Informe a descrição.").max(300),
  estabelecimento: z.string().trim().min(2, "Informe o estabelecimento.").max(180),
  valorTotalCentavos: centavosPositivosSchema,
  parcelasTotal: z.number().int().min(1).max(24),
  categoriaId: categoriaIdOpcionalSchema,
  dataCompra: dataCivilSchema,
})

export type RegistrarCompraCartaoInput = z.infer<typeof registrarCompraCartaoInputSchema>

export const pagarFaturaInputSchema = z.object({
  cartaoId: z.string().min(1),
  cicloId: z.string().min(1),
  carteiraId: z.string().min(1, "Selecione a conta para pagamento."),
  formaPagamento: z.enum(MEIOS_PAGAMENTO_GASTO),
  dataPagamento: dataCivilSchema,
  /** Opcional: quando informado, realiza pagamento parcial da fatura (recompondo o limite na mesma proporção). */
  valorCentavos: centavosPositivosSchema.optional(),
})

export type PagarFaturaInput = z.infer<typeof pagarFaturaInputSchema>

export interface OperacaoFeedback {
  ok: true
  operacaoId: string
  contratoG004: string
  mensagem: string
}
