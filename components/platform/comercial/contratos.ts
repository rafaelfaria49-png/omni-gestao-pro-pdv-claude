/**
 * Contratos de interface e integracao — Painel Administrativo Comercial (SAAS-004A -> SAAS-004B).
 *
 * ATENCAO:
 * - Este arquivo define APENAS tipos locais de interface, constantes de apresentacao e funcoes puras
 *   de formatacao/filtragem para o frontend. Nenhuma consulta Prisma, mutacao ou autoridade de
 *   assinatura existe aqui.
 * - As fixtures sinteticas de demonstracao vivem exclusivamente em `demo-fixtures.ts`, completamente
 *   separadas destes contratos reais.
 * - O RBAC efetivo sera imposto no backend (SAAS-004B) em `/api/platform/saas/*`.
 */

export type OrigemDadosPainel = "REAL_BACKEND" | "DEMO_SINTETICO"

export type PapelPlataformaProposto = "PLATFORM_ADMIN" | "PLATFORM_SUPORTE"

export type PeriodoVisaoGeral = "7d" | "30d" | "90d" | "mes_atual"

export type SituacaoComercial =
  | "trialing"
  | "trial_expired"
  | "pending_payment"
  | "active"
  | "past_due"
  | "canceled"
  | "suspended"

export type AlertaConciliacao =
  | "nenhum"
  | "resultado_desconhecido"
  | "divergencia_conciliacao"

export type ModoAcessoEfetivo = "pleno" | "limitado" | "bloqueado"

export type OrigemOrganizacao = "self_service" | "assistido" | "piloto_vinculado"

export type ResumoVisaoGeralComercial = {
  periodo: PeriodoVisaoGeral
  atualizadoEm: string
  ambienteCobranca?: "laboratorio" | "sandbox" | "producao" | "todos"
  // Contagens por estado (sempre avaliadas com relogio do banco + resolverEntitlement)
  totalOrganizacoes: number
  novosCadastrosPeriodo: number
  testesAtivos: number
  testesProximosVencimento48h: number
  testesVencidos: number
  assinaturasContratadas?: number
  assinaturasAtivas: number
  assinaturasEmCarencia?: number
  acessoPorCortesia?: number
  pagamentosPendentes: number
  inadimplentes: number
  assinaturasCanceladas: number
  assinaturasSuspensas: number
  // Financeiro estritamente separado (teste gratuito e cortesia NUNCA entram em receita)
  mrrContratadoCentavos: number
  receitaRecebidaPeriodoCentavos: number
  valoresPendentesCentavos: number
  estornosEChargebacksCentavos?: number
  estornosEChargebacksQtd?: number
  // Conversao e movimento (numerador/denominador explicitos para nao inventar metrica sem fonte)
  coorteTestesEncerrados: number
  coorteConvertidosAtivos: number
  taxaConversaoPct: number | null
  cancelamentosPeriodo: number
  reativacoesPeriodo: number
}

export type ClienteComercialResumo = {
  organizationId: string
  protocolo: string
  empresa: string
  titular: string
  email: string
  telefone: string
  cadastradoEm: string
  situacao: SituacaoComercial
  alertaConciliacao: AlertaConciliacao
  modoEfetivo: ModoAcessoEfetivo
  planoId: string
  planoNome: string
  quantidadeLojas: number
  usuariosUtilizados: number
  usuariosLimite: number
  trialEndsAt: string | null
  proximaMensalidadeEm: string | null
  valorContratadoCentavos: number
  ultimaAtividadeEm: string | null
  cortesiaAte: string | null
  origem: OrigemOrganizacao
}

export type LojaOrganizacaoDetalhe = {
  storeId: string
  nome: string
  ramo: string
  usuariosAtivos: number
  usuariosLimite: number
  modulosAtivos: string[]
  criadaEm: string
}

export type UsuarioOrganizacaoDetalhe = {
  userId: string
  nome: string
  email: string
  role: "ADMIN" | "GERENTE" | "OPERADOR" | "CAIXA"
  papelOrganizacao: "OWNER" | "BILLING" | "MEMBRO" | null
  lojaNome: string
  ativo: boolean
  ultimoLoginEm: string | null
}

export type AssinaturaOrganizacaoDetalhe = {
  subscriptionId: string
  status: SituacaoComercial
  statusAntesSuspensao: SituacaoComercial | null
  suspendedMode: "limitado" | "bloqueado" | null
  suspendedReason: string | null
  modoEfetivo: ModoAcessoEfetivo
  motivoModo: string
  versao: number
  geracaoCobranca: number
  planoId: string
  planoNome: string
  precoPorLojaCentavos: number
  precoContratadoCentavos: number
  precoPersonalizadoPorLojaCentavos?: number | null
  descontoTipo?: "percentual" | "valor_fixo_centavos" | null
  descontoValor?: number | null
  descontoEscopo?: "por_loja" | "total_assinatura" | null
  descontoValidoAte?: string | null
  descontoMotivo?: string | null
  provedorSubscriptionIdAtiva?: boolean
  metodoPagamento: "pix" | "cartao" | null
  provedor: "asaas" | "laboratorio" | null
  provedorAmbiente: "laboratorio" | "sandbox" | "producao" | null
  trialStartedAt: string | null
  trialEndsAt: string | null
  currentPeriodStart: string | null
  currentPeriodEnd: string | null
  graceEndsAt: string | null
  cortesiaAte: string | null
  limitedSince: string | null
  canceledAt: string | null
  cancelAtPeriodEnd: boolean
  ultimaConciliacaoEm: string | null
  alertaConciliacao: AlertaConciliacao
  detalheAlertaConciliacao: string | null
}

export type CobrancaOrganizacaoItem = {
  chargeId: string
  referenciaCurta: string
  metodo: "pix" | "cartao" | "indefinido"
  valorCentavos: number
  moeda: "BRL"
  status:
    | "pendente"
    | "paga"
    | "vencida"
    | "estornada"
    | "estorno_parcial"
    | "contestada"
    | "removida"
    | "em_analise"
    | "divergente"
  venceEm: string
  pagoEm: string | null
  reconsultadaEm: string
  divergencia: string | null
  sintetica: boolean
}

export type HistoricoComercialItem = {
  id: string
  de: string
  para: string
  motivo: string
  ator: string
  versao: number
  criadoEm: string
}

export type NotificacaoComercialItem = {
  id: string
  modelo: string
  canal: "email" | "interno" | "whatsapp"
  status: "pendente" | "enviando" | "enviado" | "registrado" | "falhou" | "cancelado" | "suprimido"
  destinoMascarado: string
  tentativas: number
  maxTentativas: number
  ultimoErroCurto: string | null
  ultimoErroTipo?: "transitorio" | "permanente" | "desconhecido" | null
  resultadoDesconhecido?: boolean
  suprimidoMotivo?: string | null
  origemNotificacaoId?: string | null
  ehReenvio?: boolean
  criadoEm?: string
  agendadoPara?: string
  atualizadoEm: string
}

export type AuditoriaPlataformaItem = {
  id: string
  acao: string
  atorNome: string
  atorPapel: PapelPlataformaProposto | "SISTEMA"
  motivo: string
  resumoMudanca: string
  criadoEm: string
}

export type DetalheClienteComercial = {
  cliente: ClienteComercialResumo
  documentoMascarado: string | null
  usoAgregado: {
    vendasUltimos7Dias: number
    vendasUltimos30Dias: number
    ultimoLoginEm: string | null
    caixasAbertosAgora: number
  }
  lojas: LojaOrganizacaoDetalhe[]
  usuarios: UsuarioOrganizacaoDetalhe[]
  assinatura: AssinaturaOrganizacaoDetalhe
  cobrancas: CobrancaOrganizacaoItem[]
  historico: HistoricoComercialItem[]
  notificacoes: NotificacaoComercialItem[]
  auditoria: AuditoriaPlataformaItem[]
}

export type CategoriaPendencia =
  | "cadastro_nao_verificado"
  | "provisionamento_falha"
  | "email_falha"
  | "cobranca_divergente"
  | "webhook_pendente"
  | "operacao_desconhecida"
  | "conciliacao_revisao"
  | "teste_proximo_vencimento"

export type PrioridadePendencia = "critica" | "alta" | "media"

export type AcaoAdministrativaId =
  | "criar_cliente_manual"
  | "vincular_piloto"
  | "estender_teste"
  | "conceder_cortesia"
  | "revogar_cortesia"
  | "alterar_preco"
  | "conceder_desconto"
  | "suspender_acesso"
  | "reativar_assinatura"
  | "reenviar_comunicacao"
  | "consultar_cobranca"

export type PendenciaComercial = {
  id: string
  categoria: CategoriaPendencia
  prioridade: PrioridadePendencia
  ocorreuEm: string
  organizationId: string | null
  organizacaoNome: string
  resumoSeguro: string
  acaoPrevistaId: AcaoAdministrativaId
  acaoPrevistaRotulo: string
}

export type OrdenacaoClientesCampo =
  | "vencimento"
  | "cadastradoEm"
  | "valorContratadoCentavos"
  | "ultimaAtividadeEm"
  | "empresa"

export type DirecaoOrdenacao = "asc" | "desc"

export type FiltroClientesPlataforma = {
  busca: string
  situacao: SituacaoComercial | "todas"
  alertaConciliacao: AlertaConciliacao | "todos"
  ordenarPor: OrdenacaoClientesCampo
  direcao: DirecaoOrdenacao
  pagina: number
  tamanhoPagina: number
}

export type RespostaPaginada<T> = {
  itens: T[]
  total: number
  pagina: number
  tamanhoPagina: number
  totalPaginas: number
}

export type DefinicaoAcaoAdministrativa = {
  id: AcaoAdministrativaId
  titulo: string
  descricaoCurta: string
  endpointPrevisto: string
  metodoPrevisto: "POST" | "PATCH"
  exigeMotivo: boolean
  exigeConfirmacao: boolean
  gravaAuditoria: boolean
  risco: "baixo" | "medio" | "alto"
  papeisPropostosD12: PapelPlataformaProposto[]
  limiteSuporteD12?: string
}

export const DEFINICOES_ACOES_ADMINISTRATIVAS: readonly DefinicaoAcaoAdministrativa[] = [
  {
    id: "criar_cliente_manual",
    titulo: "Criar cliente manualmente",
    descricaoCurta: "Provisiona organizacao, loja, titular ADMIN e assinatura comercial inicial.",
    endpointPrevisto: "POST /api/platform/saas/clientes",
    metodoPrevisto: "POST",
    exigeMotivo: true,
    exigeConfirmacao: true,
    gravaAuditoria: true,
    risco: "medio",
    papeisPropostosD12: ["PLATFORM_ADMIN"],
  },
  {
    id: "vincular_piloto",
    titulo: "Vincular piloto existente",
    descricaoCurta: "Associa uma loja piloto legada (organizationId NULL) a uma organizacao comercial.",
    endpointPrevisto: "POST /api/platform/saas/pilotos/vincular",
    metodoPrevisto: "POST",
    exigeMotivo: true,
    exigeConfirmacao: true,
    gravaAuditoria: true,
    risco: "alto",
    papeisPropostosD12: ["PLATFORM_ADMIN"],
  },
  {
    id: "estender_teste",
    titulo: "Estender teste gratuito",
    descricaoCurta: "Amplia trialEndsAt respeitando o teto total de 30 dias desde trialStartedAt.",
    endpointPrevisto: "POST /api/platform/saas/clientes/:orgId/estender-teste",
    metodoPrevisto: "POST",
    exigeMotivo: true,
    exigeConfirmacao: true,
    gravaAuditoria: true,
    risco: "medio",
    papeisPropostosD12: ["PLATFORM_ADMIN", "PLATFORM_SUPORTE"],
    limiteSuporteD12: "Ate 7 dias por solicitacao, respeitando o teto total de 30 dias (proposta D-05/D-12).",
  },
  {
    id: "conceder_cortesia",
    titulo: "Conceder cortesia",
    descricaoCurta: "Libera acesso pleno ate uma data definida sem alterar o historico de cobrancas.",
    endpointPrevisto: "POST /api/platform/saas/clientes/:orgId/cortesia",
    metodoPrevisto: "POST",
    exigeMotivo: true,
    exigeConfirmacao: true,
    gravaAuditoria: true,
    risco: "medio",
    papeisPropostosD12: ["PLATFORM_ADMIN"],
  },
  {
    id: "revogar_cortesia",
    titulo: "Revogar cortesia",
    descricaoCurta: "Encerra cortesia vigente; entitlement volta a ser resolvido pelas datas comerciais.",
    endpointPrevisto: "POST /api/platform/saas/clientes/:orgId/cortesia/revogar",
    metodoPrevisto: "POST",
    exigeMotivo: true,
    exigeConfirmacao: true,
    gravaAuditoria: true,
    risco: "medio",
    papeisPropostosD12: ["PLATFORM_ADMIN"],
  },
  {
    id: "alterar_preco",
    titulo: "Alterar preco contratado",
    descricaoCurta: "Ajusta precoContratadoCentavos para a proxima renovacao (nao altera faturas pagas).",
    endpointPrevisto: "PATCH /api/platform/saas/clientes/:orgId/preco",
    metodoPrevisto: "PATCH",
    exigeMotivo: true,
    exigeConfirmacao: true,
    gravaAuditoria: true,
    risco: "alto",
    papeisPropostosD12: ["PLATFORM_ADMIN"],
  },
  {
    id: "conceder_desconto",
    titulo: "Conceder desconto",
    descricaoCurta: "Registra desconto comercial temporario ou recorrente auditado no contrato.",
    endpointPrevisto: "POST /api/platform/saas/clientes/:orgId/desconto",
    metodoPrevisto: "POST",
    exigeMotivo: true,
    exigeConfirmacao: true,
    gravaAuditoria: true,
    risco: "medio",
    papeisPropostosD12: ["PLATFORM_ADMIN"],
  },
  {
    id: "suspender_acesso",
    titulo: "Suspender acesso",
    descricaoCurta: "Aplica suspensao administrativa (limitado ou bloqueado) preservando statusAntesSuspensao.",
    endpointPrevisto: "POST /api/platform/saas/clientes/:orgId/suspender",
    metodoPrevisto: "POST",
    exigeMotivo: true,
    exigeConfirmacao: true,
    gravaAuditoria: true,
    risco: "alto",
    papeisPropostosD12: ["PLATFORM_ADMIN"],
  },
  {
    id: "reativar_assinatura",
    titulo: "Reativar assinatura",
    descricaoCurta: "Remove suspensao administrativa e recalcula o estado pelas datas reais sem novo teste.",
    endpointPrevisto: "POST /api/platform/saas/clientes/:orgId/reativar",
    metodoPrevisto: "POST",
    exigeMotivo: true,
    exigeConfirmacao: true,
    gravaAuditoria: true,
    risco: "alto",
    papeisPropostosD12: ["PLATFORM_ADMIN"],
  },
  {
    id: "reenviar_comunicacao",
    titulo: "Reenviar comunicacao",
    descricaoCurta: "Reenfileira verificacao ou aviso transacional na NotificationOutbox com nova chave.",
    endpointPrevisto: "POST /api/platform/saas/clientes/:orgId/notificacoes/reenviar",
    metodoPrevisto: "POST",
    exigeMotivo: true,
    exigeConfirmacao: true,
    gravaAuditoria: true,
    risco: "baixo",
    papeisPropostosD12: ["PLATFORM_ADMIN", "PLATFORM_SUPORTE"],
  },
  {
    id: "consultar_cobranca",
    titulo: "Conciliar cobranca no provedor",
    descricaoCurta: "Dispara reconsulta idempotente de cobranca ou conciliacao da organizacao no provedor (pode alterar o direito de uso).",
    endpointPrevisto: "POST /api/platform/saas/clientes/:orgId/conciliar",
    metodoPrevisto: "POST",
    exigeMotivo: true,
    exigeConfirmacao: true,
    gravaAuditoria: true,
    risco: "medio",
    papeisPropostosD12: ["PLATFORM_ADMIN"],
  },
] as const

export const MATRIZ_PERMISSOES_D12 = {
  propostaAguardandoAprovacao: true as const,
  avisoAutoridade: "Proposta D-12 sujeita a aprovacao humana. A autorizacao efetiva sera imposta exclusivamente no backend no SAAS-004B.",
  papeis: {
    PLATFORM_ADMIN: {
      rotulo: "Administrador da Plataforma",
      resumo: "Gestao comercial completa, precos, cortesias, vinculo de pilotos, suspensoes e reativacoes.",
    },
    PLATFORM_SUPORTE: {
      rotulo: "Suporte da Plataforma",
      resumo: "Consultas comerciais, reenvio de comunicacao e extensao de teste ate 7 dias (teto 30d). Conciliacao manual restrita a PLATFORM_ADMIN.",
    },
  },
} as const

export const ROTULO_SITUACAO: Record<SituacaoComercial, string> = {
  trialing: "Teste ativo",
  trial_expired: "Teste vencido",
  pending_payment: "Pagamento pendente",
  active: "Assinatura ativa",
  past_due: "Inadimplente",
  canceled: "Cancelada",
  suspended: "Suspensa",
}

export const ROTULO_ALERTA_CONCILIACAO: Record<AlertaConciliacao, string> = {
  nenhum: "Conciliacao regular",
  resultado_desconhecido: "Resultado desconhecido",
  divergencia_conciliacao: "Divergencia em conciliacao",
}

export const ROTULO_CATEGORIA_PENDENCIA: Record<CategoriaPendencia, string> = {
  cadastro_nao_verificado: "Cadastro nao verificado",
  provisionamento_falha: "Falha no provisionamento",
  email_falha: "Email com falha",
  cobranca_divergente: "Cobranca divergente",
  webhook_pendente: "Webhook pendente",
  operacao_desconhecida: "Operacao desconhecida",
  conciliacao_revisao: "Conciliacao em revisao",
  teste_proximo_vencimento: "Teste vencendo em 48h",
}

export const ROTULO_PERIODO: Record<PeriodoVisaoGeral, string> = {
  "7d": "Ultimos 7 dias",
  "30d": "Ultimos 30 dias",
  "90d": "Ultimos 90 dias",
  mes_atual: "Mes atual",
}

export const MIN_CARACTERES_MOTIVO = 10
export const MAX_DIAS_EXTENSAO_SUPORTE_D12 = 7
export const TETO_TESTE_TOTAL_DIAS = 30

export function papelPodeExecutarAcaoProposta(
  papel: PapelPlataformaProposto,
  acaoId: AcaoAdministrativaId,
): boolean {
  const def = DEFINICOES_ACOES_ADMINISTRATIVAS.find((a) => a.id === acaoId)
  return def ? def.papeisPropostosD12.includes(papel) : false
}

export function motivoAuditoriaValido(motivo: string): boolean {
  return motivo.trim().length >= MIN_CARACTERES_MOTIVO
}

export function formatarMoedaBrl(centavos: number): string {
  return (centavos / 100).toLocaleString("pt-BR", {
    style: "currency",
    currency: "BRL",
  })
}

export function formatarDataCurta(iso: string | null): string {
  if (!iso) return "—"
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return "—"
  return d.toLocaleDateString("pt-BR", { timeZone: "America/Sao_Paulo" })
}

export function formatarDataHoraCurta(iso: string | null): string {
  if (!iso) return "—"
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return "—"
  return d.toLocaleString("pt-BR", {
    timeZone: "America/Sao_Paulo",
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  })
}

/**
 * Regra de isolamento de demonstracao (server-side — SAAS-004B):
 * - Em Production (`VERCEL_ENV === "production"`), DEMO e SEMPRE bloqueado (impossivel ligar).
 * - Apos a integracao real do SAAS-004B, Preview, development e laboratorio usam as APIs reais
 *   `/api/platform/saas/*` por padrao. O modo DEMO isolado exige opt-in explicito
 *   (`SAAS_PLATAFORMA_DEMO=on`) fora de Production e NUNCA atua como fallback de erro.
 */
export function resolverDemoPlataformaPermitido(
  env: Record<string, string | undefined> = process.env,
): boolean {
  const vercelEnv = (env.VERCEL_ENV ?? "").trim().toLowerCase()
  if (vercelEnv === "production") return false
  return (env.SAAS_PLATAFORMA_DEMO ?? "").trim().toLowerCase() === "on"
}

/**
 * Filtragem, ordenacao e paginacao pura (espelha o contrato server-side do SAAS-004B).
 */
export function consultarClientesLocal(
  lista: readonly ClienteComercialResumo[],
  filtro: FiltroClientesPlataforma,
): RespostaPaginada<ClienteComercialResumo> {
  const termo = filtro.busca.trim().toLowerCase()
  const filtrados = lista.filter((c) => {
    if (filtro.situacao !== "todas" && c.situacao !== filtro.situacao) return false
    if (filtro.alertaConciliacao !== "todos" && c.alertaConciliacao !== filtro.alertaConciliacao) {
      return false
    }
    if (!termo) return true
    return (
      c.empresa.toLowerCase().includes(termo) ||
      c.titular.toLowerCase().includes(termo) ||
      c.email.toLowerCase().includes(termo) ||
      c.telefone.toLowerCase().includes(termo) ||
      c.protocolo.toLowerCase().includes(termo)
    )
  })

  const fator = filtro.direcao === "asc" ? 1 : -1
  const dataVencimentoRef = (c: ClienteComercialResumo): number => {
    const ref = c.proximaMensalidadeEm ?? c.trialEndsAt
    return ref ? new Date(ref).getTime() : Number.MAX_SAFE_INTEGER
  }
  const ordenados = [...filtrados].sort((a, b) => {
    switch (filtro.ordenarPor) {
      case "empresa":
        return a.empresa.localeCompare(b.empresa, "pt-BR") * fator
      case "cadastradoEm":
        return (new Date(a.cadastradoEm).getTime() - new Date(b.cadastradoEm).getTime()) * fator
      case "valorContratadoCentavos":
        return (a.valorContratadoCentavos - b.valorContratadoCentavos) * fator
      case "ultimaAtividadeEm": {
        const ta = a.ultimaAtividadeEm ? new Date(a.ultimaAtividadeEm).getTime() : 0
        const tb = b.ultimaAtividadeEm ? new Date(b.ultimaAtividadeEm).getTime() : 0
        return (ta - tb) * fator
      }
      case "vencimento":
      default:
        return (dataVencimentoRef(a) - dataVencimentoRef(b)) * fator
    }
  })

  const tamanhoPagina = Math.max(1, Math.min(50, Math.floor(filtro.tamanhoPagina)))
  const total = ordenados.length
  const totalPaginas = Math.max(1, Math.ceil(total / tamanhoPagina))
  const pagina = Math.max(1, Math.min(totalPaginas, Math.floor(filtro.pagina)))
  const inicio = (pagina - 1) * tamanhoPagina
  return {
    itens: ordenados.slice(inicio, inicio + tamanhoPagina),
    total,
    pagina,
    tamanhoPagina,
    totalPaginas,
  }
}

/**
 * Calcula o resumo da Visao Geral diretamente a partir dos clientes e cobrancas (sem inventar metricas).
 * Invariante:
 * - MRR contratado soma EXCLUSIVAMENTE `valorContratadoCentavos` de organizacoes `active`.
 * - Teste gratuito (`trialing` / `trial_expired`) NUNCA entra em MRR nem em receita recebida.
 * - Receita recebida soma exclusivamente cobrancas `paga` no periodo.
 * - Valores pendentes somam exclusivamente cobrancas `pendente` ou `vencida`.
 */
export function calcularResumoVisaoGeral(
  detalhes: readonly DetalheClienteComercial[],
  periodo: PeriodoVisaoGeral,
  referenciaAgoraIso: string,
): ResumoVisaoGeralComercial {
  const agoraMs = new Date(referenciaAgoraIso).getTime()
  const diasPeriodo = periodo === "7d" ? 7 : periodo === "90d" ? 90 : 30
  const inicioPeriodoMs =
    periodo === "mes_atual"
      ? new Date(new Date(agoraMs).getUTCFullYear(), new Date(agoraMs).getUTCMonth(), 1).getTime()
      : agoraMs - diasPeriodo * 86_400_000
  const em48hMs = agoraMs + 48 * 3_600_000

  let novosCadastrosPeriodo = 0
  let testesAtivos = 0
  let testesProximosVencimento48h = 0
  let testesVencidos = 0
  let assinaturasAtivas = 0
  let pagamentosPendentes = 0
  let inadimplentes = 0
  let assinaturasCanceladas = 0
  let assinaturasSuspensas = 0
  let mrrContratadoCentavos = 0
  let receitaRecebidaPeriodoCentavos = 0
  let valoresPendentesCentavos = 0
  let cancelamentosPeriodo = 0
  let reativacoesPeriodo = 0
  let coorteTestesEncerrados = 0
  let coorteConvertidosAtivos = 0

  for (const d of detalhes) {
    const c = d.cliente
    const cadMs = new Date(c.cadastradoEm).getTime()
    if (cadMs >= inicioPeriodoMs) novosCadastrosPeriodo += 1

    switch (c.situacao) {
      case "trialing": {
        testesAtivos += 1
        if (c.trialEndsAt) {
          const fimMs = new Date(c.trialEndsAt).getTime()
          if (fimMs > agoraMs && fimMs <= em48hMs) testesProximosVencimento48h += 1
        }
        break
      }
      case "trial_expired":
        testesVencidos += 1
        coorteTestesEncerrados += 1
        break
      case "pending_payment":
        pagamentosPendentes += 1
        coorteTestesEncerrados += 1
        break
      case "active":
        assinaturasAtivas += 1
        mrrContratadoCentavos += c.valorContratadoCentavos
        coorteTestesEncerrados += 1
        coorteConvertidosAtivos += 1
        break
      case "past_due":
        inadimplentes += 1
        coorteTestesEncerrados += 1
        break
      case "canceled":
        assinaturasCanceladas += 1
        coorteTestesEncerrados += 1
        break
      case "suspended":
        assinaturasSuspensas += 1
        break
    }

    for (const cob of d.cobrancas) {
      if (cob.status === "paga" && cob.pagoEm) {
        const pagoMs = new Date(cob.pagoEm).getTime()
        if (pagoMs >= inicioPeriodoMs) receitaRecebidaPeriodoCentavos += cob.valorCentavos
      }
      if (cob.status === "pendente" || cob.status === "vencida") {
        valoresPendentesCentavos += cob.valorCentavos
      }
    }

    for (const h of d.historico) {
      const hMs = new Date(h.criadoEm).getTime()
      if (hMs < inicioPeriodoMs) continue
      if (h.para === "canceled" && h.de !== "canceled") cancelamentosPeriodo += 1
      if (h.de === "canceled" && h.para === "active") reativacoesPeriodo += 1
      if (h.de === "suspended" && h.para === "active") reativacoesPeriodo += 1
    }
  }

  const taxaConversaoPct =
    coorteTestesEncerrados > 0
      ? Number(((coorteConvertidosAtivos / coorteTestesEncerrados) * 100).toFixed(1))
      : null

  return {
    periodo,
    atualizadoEm: referenciaAgoraIso,
    totalOrganizacoes: detalhes.length,
    novosCadastrosPeriodo,
    testesAtivos,
    testesProximosVencimento48h,
    testesVencidos,
    assinaturasAtivas,
    pagamentosPendentes,
    inadimplentes,
    assinaturasCanceladas,
    assinaturasSuspensas,
    mrrContratadoCentavos,
    receitaRecebidaPeriodoCentavos,
    valoresPendentesCentavos,
    coorteTestesEncerrados,
    coorteConvertidosAtivos,
    taxaConversaoPct,
    cancelamentosPeriodo,
    reativacoesPeriodo,
  }
}
