/**
 * Contratos de preparação para WhatsApp Oficial da Plataforma SaaS — OMNI-SAAS-005 (§11).
 *
 * ATENÇÃO (GUARDRAIL ABSOLUTO):
 * - NÃO dispara nenhuma chamada à Meta Cloud API.
 * - NÃO modifica o HUB WhatsApp existente dos lojistas nem do Gestor Money.
 * - NÃO usa credenciais, phoneNumberId, WABA ou números da RafaCell, Gestor Money ou de clientes.
 * - Serve exclusivamente como contrato tipado de preparação para homologação futura (D-17 / SAAS-006+).
 */

export const WHATSAPP_PLATAFORMA_ATIVO = false as const

export type IdentidadeWhatsAppPlataforma = {
  /** Papel isolado no inventário: nunca reutiliza canais ATENDIMENTO ou GESTAO de clientes. */
  papel: "PLATAFORMA_SAAS_COMERCIAL"
  /** Número comercial próprio dedicado da OmniGestão em formato E.164. */
  numeroComercialE164: string
  /** WABA exclusiva da plataforma (não compartilhada com RafaCell ou Gestor Money). */
  wabaIdPlataforma: string
  phoneNumberIdPlataforma: string
  /** Referência lógica à credencial no cofre de variáveis (nunca o token em claro). */
  credencialRef: "ENV:SAAS_WHATSAPP_META_ACCESS_TOKEN"
  /** Referência à assinatura de webhook da Meta (nunca o segredo em claro). */
  webhookAppSecretRef: "ENV:SAAS_WHATSAPP_META_APP_SECRET"
}

export type CategoriaTemplateMeta = "UTILITY" | "MARKETING"

export type ContratoTemplateWhatsAppSaas = {
  modeloInterno: string
  nomeTemplateMeta: string
  idioma: "pt_BR"
  categoriaMeta: CategoriaTemplateMeta
  exigeOptInComercial: boolean
  parametrosEsperados: readonly string[]
  statusAprovacaoMeta: "pendente_submissao" | "aprovado" | "rejeitado"
}

export type PoliticaRateLimitWhatsAppSaas = {
  maxMensagensPorOrganizacao24h: number
  maxMensagensPorDestino7d: number
  janelaSilencioInicioHoraBrt: number
  janelaSilencioFimHoraBrt: number
  respeitarOptOutImediato: true
}

export const POLITICA_PADRAO_WHATSAPP_SAAS: Readonly<PoliticaRateLimitWhatsAppSaas> = Object.freeze({
  maxMensagensPorOrganizacao24h: 2,
  maxMensagensPorDestino7d: 5,
  janelaSilencioInicioHoraBrt: 21,
  janelaSilencioFimHoraBrt: 8,
  respeitarOptOutImediato: true,
})

export const CATALOGO_TEMPLATES_WHATSAPP_PREPARACAO: readonly ContratoTemplateWhatsAppSaas[] = Object.freeze([
  {
    modeloInterno: "saas.regua.teste_vencendo_48h",
    nomeTemplateMeta: "omni_saas_teste_vencendo_48h_v1",
    idioma: "pt_BR",
    categoriaMeta: "UTILITY",
    exigeOptInComercial: false,
    parametrosEsperados: ["empresa", "dataFimTeste"],
    statusAprovacaoMeta: "pendente_submissao",
  },
  {
    modeloInterno: "saas.regua.pagamento_confirmado",
    nomeTemplateMeta: "omni_saas_pagamento_confirmado_v1",
    idioma: "pt_BR",
    categoriaMeta: "UTILITY",
    exigeOptInComercial: false,
    parametrosEsperados: ["empresa", "valorFormatado", "proximoVencimento"],
    statusAprovacaoMeta: "pendente_submissao",
  },
  {
    modeloInterno: "saas.regua.mensalidade_vencida",
    nomeTemplateMeta: "omni_saas_mensalidade_vencida_v1",
    idioma: "pt_BR",
    categoriaMeta: "UTILITY",
    exigeOptInComercial: false,
    parametrosEsperados: ["empresa", "carenciaAte"],
    statusAprovacaoMeta: "pendente_submissao",
  },
  {
    modeloInterno: "saas.regua.convite_pos_teste_3d",
    nomeTemplateMeta: "omni_saas_convite_contratacao_v1",
    idioma: "pt_BR",
    categoriaMeta: "MARKETING",
    exigeOptInComercial: true,
    parametrosEsperados: ["empresa"],
    statusAprovacaoMeta: "pendente_submissao",
  },
])

export type RequisicaoEnvioWhatsAppSaas = {
  dedupeKey: string
  organizationId: string
  destinoE164: string
  modeloInterno: string
  parametros: Record<string, string>
  /** Confirmado contra `communication_preferences(canal='whatsapp')`. */
  consentimentoVerificado: boolean
}

export type ResultadoEnvioWhatsAppSaas =
  | { ok: false; motivo: "WHATSAPP_PLATAFORMA_DESLIGADO_SAAS_005" }

/**
 * Stub fail-closed: garante em tempo de compilação e execução que nenhum fluxo do SAAS-005
 * dispara mensagens reais de WhatsApp nem invoca a Meta API.
 */
export function validarPreparacaoWhatsAppSaas(_req: RequisicaoEnvioWhatsAppSaas): ResultadoEnvioWhatsAppSaas {
  return { ok: false, motivo: "WHATSAPP_PLATAFORMA_DESLIGADO_SAAS_005" }
}
