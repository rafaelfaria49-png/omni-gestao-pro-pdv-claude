/**
 * Política canônica de comunicação e retenção comercial — OMNI-SAAS-005 (§3, §4, §6, §7).
 *
 * Princípios:
 * 1. Trava literal em código (`REGUA_ENVIO_REAL_AUTORIZADO = false`): mesmo com flags de ambiente
 *    configuradas incorretamente (`SAAS_EMAIL_ENVIO=on` + `RESEND_API_KEY`), NENHUM modelo novo da
 *    régua (`saas.regua.*`) pode disparar email real antes da aprovação explícita do Founder (SAAS-006).
 * 2. Separação estrita entre comunicações ESSENCIAIS (conta, segurança, execução do contrato/cobrança)
 *    e OPCIONAIS (dicas, retenção/conversão, novidades). Descadastro opcional NUNCA bloqueia
 *    recuperação de senha, verificação de conta nem avisos contratuais/financeiros essenciais.
 * 3. Todos os textos permanecem marcados como "rascunho sujeito à aprovação do Founder".
 */

/** Trava literal: impede envio produtivo dos novos modelos mesmo com env mal configurada (§6). */
export const REGUA_ENVIO_REAL_AUTORIZADO = false as const

export const CATEGORIAS_OPCIONAIS = [
  "dicas_onboarding",
  "retencao_conversao",
  "novidades_comerciais",
] as const

export type CategoriaComunicacaoOpcional = (typeof CATEGORIAS_OPCIONAIS)[number]

export type ClassificacaoComunicacao = "transacional_essencial" | "opcional"

export type CanalComunicacao = "email" | "interno" | "whatsapp"

export type DefinicaoModeloComunicacao = {
  modelo: string
  nomeCurto: string
  grupo: "cadastro_uso" | "assinatura_pagamento" | "seguranca_conta" | "infra"
  classificacao: ClassificacaoComunicacao
  /** Preenchido APENAS quando `classificacao === "opcional"`. Null = jamais suprimido por descadastro. */
  categoriaOpcional: CategoriaComunicacaoOpcional | null
  /** True para todos os novos modelos da régua SAAS-005 (sujeitos à trava literal + aprovação do Founder). */
  modeloNovoRegua005: boolean
  /** True quando o texto requer aprovação explícita do Founder antes de qualquer disparo externo. */
  aguardaAprovacaoFounder: boolean
  /** Mapeia qual evento interno (SAAS-002/003) origina este modelo, quando aplicável. */
  eventoInternoOrigem?: string
}

export const CATALOGO_MODELOS_COMUNICACAO: Readonly<Record<string, DefinicaoModeloComunicacao>> = Object.freeze({
  // ─── Infraestrutura e segurança de conta (001A / 001B) ────────────────────────────────────────
  "saas.teste_infra": {
    modelo: "saas.teste_infra",
    nomeCurto: "Teste técnico de infraestrutura",
    grupo: "infra",
    classificacao: "transacional_essencial",
    categoriaOpcional: null,
    modeloNovoRegua005: false,
    aguardaAprovacaoFounder: false,
  },
  "saas.cadastro.verificacao": {
    modelo: "saas.cadastro.verificacao",
    nomeCurto: "Verificação de email no cadastro",
    grupo: "cadastro_uso",
    classificacao: "transacional_essencial",
    categoriaOpcional: null,
    modeloNovoRegua005: false,
    aguardaAprovacaoFounder: true,
  },
  "saas.cadastro.conta_existente": {
    modelo: "saas.cadastro.conta_existente",
    nomeCurto: "Aviso de conta já existente",
    grupo: "seguranca_conta",
    classificacao: "transacional_essencial",
    categoriaOpcional: null,
    modeloNovoRegua005: false,
    aguardaAprovacaoFounder: false,
  },
  "saas.cadastro.boas_vindas": {
    modelo: "saas.cadastro.boas_vindas",
    nomeCurto: "Conta criada no cadastro",
    grupo: "cadastro_uso",
    classificacao: "transacional_essencial",
    categoriaOpcional: null,
    modeloNovoRegua005: false,
    aguardaAprovacaoFounder: true,
  },
  "saas.cadastro.nao_concluido": {
    modelo: "saas.cadastro.nao_concluido",
    nomeCurto: "Cadastro não concluído",
    grupo: "seguranca_conta",
    classificacao: "transacional_essencial",
    categoriaOpcional: null,
    modeloNovoRegua005: false,
    aguardaAprovacaoFounder: false,
  },
  "saas.senha.redefinir": {
    modelo: "saas.senha.redefinir",
    nomeCurto: "Redefinição de senha",
    grupo: "seguranca_conta",
    classificacao: "transacional_essencial",
    categoriaOpcional: null,
    modeloNovoRegua005: false,
    aguardaAprovacaoFounder: false,
  },
  "saas.senha.alterada": {
    modelo: "saas.senha.alterada",
    nomeCurto: "Confirmação de senha alterada",
    grupo: "seguranca_conta",
    classificacao: "transacional_essencial",
    categoriaOpcional: null,
    modeloNovoRegua005: false,
    aguardaAprovacaoFounder: false,
  },

  // ─── Cadastro e utilização (régua SAAS-005 · §4) ──────────────────────────────────────────────
  "saas.regua.boas_vindas": {
    modelo: "saas.regua.boas_vindas",
    nomeCurto: "Boas-vindas ao OmniGestão",
    grupo: "cadastro_uso",
    classificacao: "transacional_essencial",
    categoriaOpcional: null,
    modeloNovoRegua005: true,
    aguardaAprovacaoFounder: true,
  },
  "saas.regua.primeiros_passos": {
    modelo: "saas.regua.primeiros_passos",
    nomeCurto: "Primeiros passos (Dia 1)",
    grupo: "cadastro_uso",
    classificacao: "opcional",
    categoriaOpcional: "dicas_onboarding",
    modeloNovoRegua005: true,
    aguardaAprovacaoFounder: true,
  },
  "saas.regua.dicas_dia_3": {
    modelo: "saas.regua.dicas_dia_3",
    nomeCurto: "Dicas práticas (Dia 3)",
    grupo: "cadastro_uso",
    classificacao: "opcional",
    categoriaOpcional: "dicas_onboarding",
    modeloNovoRegua005: true,
    aguardaAprovacaoFounder: true,
  },
  "saas.regua.teste_vencendo_48h": {
    modelo: "saas.regua.teste_vencendo_48h",
    nomeCurto: "Aviso de vencimento do teste (48h)",
    grupo: "cadastro_uso",
    classificacao: "transacional_essencial",
    categoriaOpcional: null,
    modeloNovoRegua005: true,
    aguardaAprovacaoFounder: true,
  },
  "saas.regua.teste_vencido": {
    modelo: "saas.regua.teste_vencido",
    nomeCurto: "Teste gratuito encerrado",
    grupo: "cadastro_uso",
    classificacao: "transacional_essencial",
    categoriaOpcional: null,
    modeloNovoRegua005: true,
    aguardaAprovacaoFounder: true,
    eventoInternoOrigem: "assinatura_teste_vencido",
  },
  "saas.regua.convite_pos_teste_3d": {
    modelo: "saas.regua.convite_pos_teste_3d",
    nomeCurto: "Convite para contratar (3 dias após o teste)",
    grupo: "cadastro_uso",
    classificacao: "opcional",
    categoriaOpcional: "retencao_conversao",
    modeloNovoRegua005: true,
    aguardaAprovacaoFounder: true,
  },

  // ─── Assinatura e pagamento (régua SAAS-005 · §4) ─────────────────────────────────────────────
  "saas.regua.pagamento_confirmado": {
    modelo: "saas.regua.pagamento_confirmado",
    nomeCurto: "Pagamento confirmado",
    grupo: "assinatura_pagamento",
    classificacao: "transacional_essencial",
    categoriaOpcional: null,
    modeloNovoRegua005: true,
    aguardaAprovacaoFounder: true,
    eventoInternoOrigem: "cobranca_pagamento_confirmado",
  },
  "saas.regua.pagamento_pendente": {
    modelo: "saas.regua.pagamento_pendente",
    nomeCurto: "Pagamento pendente",
    grupo: "assinatura_pagamento",
    classificacao: "transacional_essencial",
    categoriaOpcional: null,
    modeloNovoRegua005: true,
    aguardaAprovacaoFounder: true,
    eventoInternoOrigem: "cobranca_pagamento_pendente",
  },
  "saas.regua.renovacao_proxima": {
    modelo: "saas.regua.renovacao_proxima",
    nomeCurto: "Renovação próxima",
    grupo: "assinatura_pagamento",
    classificacao: "transacional_essencial",
    categoriaOpcional: null,
    modeloNovoRegua005: true,
    aguardaAprovacaoFounder: true,
  },
  "saas.regua.mensalidade_vencida": {
    modelo: "saas.regua.mensalidade_vencida",
    nomeCurto: "Mensalidade vencida",
    grupo: "assinatura_pagamento",
    classificacao: "transacional_essencial",
    categoriaOpcional: null,
    modeloNovoRegua005: true,
    aguardaAprovacaoFounder: true,
  },
  "saas.regua.carencia_encerrando": {
    modelo: "saas.regua.carencia_encerrando",
    nomeCurto: "Carência próxima do encerramento",
    grupo: "assinatura_pagamento",
    classificacao: "transacional_essencial",
    categoriaOpcional: null,
    modeloNovoRegua005: true,
    aguardaAprovacaoFounder: true,
  },
  "saas.regua.cancelamento": {
    modelo: "saas.regua.cancelamento",
    nomeCurto: "Cancelamento da renovação",
    grupo: "assinatura_pagamento",
    classificacao: "transacional_essencial",
    categoriaOpcional: null,
    modeloNovoRegua005: true,
    aguardaAprovacaoFounder: true,
    eventoInternoOrigem: "cobranca_cancelamento",
  },
  "saas.regua.reativacao": {
    modelo: "saas.regua.reativacao",
    nomeCurto: "Assinatura reativada",
    grupo: "assinatura_pagamento",
    classificacao: "transacional_essencial",
    categoriaOpcional: null,
    modeloNovoRegua005: true,
    aguardaAprovacaoFounder: true,
    eventoInternoOrigem: "cobranca_reativacao",
  },
})

/** Lista exata dos 14 modelos do roadmap SAAS-005 (verificação + 6 cadastro/uso + 7 assinatura/pagamento). */
export const MODELOS_ROADMAP_005 = [
  "saas.cadastro.verificacao",
  "saas.regua.boas_vindas",
  "saas.regua.primeiros_passos",
  "saas.regua.dicas_dia_3",
  "saas.regua.teste_vencendo_48h",
  "saas.regua.teste_vencido",
  "saas.regua.convite_pos_teste_3d",
  "saas.regua.pagamento_confirmado",
  "saas.regua.pagamento_pendente",
  "saas.regua.renovacao_proxima",
  "saas.regua.mensalidade_vencida",
  "saas.regua.carencia_encerrando",
  "saas.regua.cancelamento",
  "saas.regua.reativacao",
] as const

/** Modelos transacionais imediatos permitidos em `enviarTransacionaisAgora()` (nunca `saas.regua.*`). */
export const MODELOS_TRANSACIONAIS_IMEDIATOS = [
  "saas.cadastro.verificacao",
  "saas.cadastro.conta_existente",
  "saas.cadastro.boas_vindas",
  "saas.cadastro.nao_concluido",
  "saas.senha.redefinir",
  "saas.senha.alterada",
] as const

/**
 * Mapeamento do evento interno (SAAS-002/003) → modelo de email da régua (sem duplicar o evento interno).
 * Nota (P0-3): `cobranca_renovacao` só é emitido por `maquina.ts` quando a renovação já foi PAGA,
 * portanto corresponde a confirmação de pagamento (`saas.regua.pagamento_confirmado`), enquanto
 * `saas.regua.renovacao_proxima` é exclusivamente o lembrete pré-vencimento (5 dias antes) da Fase B.
 */
export const MAPA_EVENTO_INTERNO_PARA_EMAIL: Readonly<Record<string, string>> = Object.freeze({
  assinatura_teste_vencido: "saas.regua.teste_vencido",
  cobranca_pagamento_confirmado: "saas.regua.pagamento_confirmado",
  cobranca_pagamento_pendente: "saas.regua.pagamento_pendente",
  cobranca_renovacao: "saas.regua.pagamento_confirmado",
  cobranca_cancelamento: "saas.regua.cancelamento",
  cobranca_reativacao: "saas.regua.reativacao",
})

export function obterDefinicaoModelo(modelo: string): DefinicaoModeloComunicacao | null {
  return CATALOGO_MODELOS_COMUNICACAO[modelo] ?? null
}

/**
 * Decide se um modelo pode usar envio real no provedor.
 * Para todos os modelos novos da régua (`modeloNovoRegua005 === true`), retorna SEMPRE `false`
 * enquanto `REGUA_ENVIO_REAL_AUTORIZADO === false` — mesmo que as envs estejam ligadas por engano.
 */
export function modeloAutorizadoParaEnvioReal(modelo: string): boolean {
  const def = obterDefinicaoModelo(modelo)
  if (!def) return false
  if (def.modeloNovoRegua005) return REGUA_ENVIO_REAL_AUTORIZADO
  return true
}

export function categoriaOpcionalDoModelo(modelo: string): CategoriaComunicacaoOpcional | null {
  const def = obterDefinicaoModelo(modelo)
  if (!def || def.classificacao !== "opcional") return null
  return def.categoriaOpcional
}

export function ehCategoriaOpcional(valor: string): valor is CategoriaComunicacaoOpcional {
  return (CATEGORIAS_OPCIONAIS as readonly string[]).includes(valor)
}

export const ROTULOS_CATEGORIA_OPCIONAL: Readonly<Record<CategoriaComunicacaoOpcional, { titulo: string; descricao: string }>> = Object.freeze({
  dicas_onboarding: {
    titulo: "Dicas de uso e primeiros passos",
    descricao: "Orientações práticas durante os primeiros dias de avaliação do OmniGestão Pro.",
  },
  retencao_conversao: {
    titulo: "Convites comerciais e retorno após o teste",
    descricao: "Lembretes opcionais para contratar ou retomar o uso após o término do teste gratuito.",
  },
  novidades_comerciais: {
    titulo: "Novidades e atualizações comerciais",
    descricao: "Comunicados opcionais sobre melhorias de planos e recursos da plataforma.",
  },
})

export type IdentidadeEmailPlataforma = {
  remetente: string | null
  dominioRemetente: string | null
  replyTo: string | null
  identificacaoPlataforma: string
  prontoParaHomologacaoResend: boolean
  pendenciasDnsObrigatorias: readonly string[]
}

const EMAIL_SIMPLES = /^[^\s@<>()]+@[^\s@<>()]+\.[^\s@<>()]+$/
const EMAIL_ANGULAR = /<([^\s@<>()]+@[^\s@<>()]+\.[^\s@<>()]+)>/

export function extrairDominioRemetente(remetente: string | null | undefined): string | null {
  if (!remetente) return null
  const limpo = remetente.replace(/[\r\n]/g, "").trim()
  const match = EMAIL_ANGULAR.exec(limpo)
  const endereco = match ? match[1] : EMAIL_SIMPLES.test(limpo) ? limpo : null
  if (!endereco) return null
  const partes = endereco.toLowerCase().split("@")
  return partes.length === 2 && partes[1].includes(".") ? partes[1] : null
}

/**
 * Lê e valida a identidade de email da plataforma preparada para homologação Resend (§6).
 * Não consulta DNS nem serviços externos; reporta explicitamente os pré-requisitos pendentes.
 */
export function resolverIdentidadeEmailPlataforma(
  env: Record<string, string | undefined> = process.env,
): IdentidadeEmailPlataforma {
  const remetente = (env.SAAS_EMAIL_REMETENTE ?? "").replace(/[\r\n]/g, "").trim() || null
  const replyToBruto = (env.SAAS_EMAIL_REPLY_TO ?? "").replace(/[\r\n]/g, "").trim()
  const replyTo = EMAIL_SIMPLES.test(replyToBruto) ? replyToBruto.toLowerCase() : null
  const dominioRemetente = extrairDominioRemetente(remetente)
  const identificacaoPlataforma = (env.SAAS_EMAIL_PLATAFORMA_ID ?? "omnigestao-pro-saas").replace(/[^\w.-]/g, "").slice(0, 64) || "omnigestao-pro-saas"

  const pendenciasDnsObrigatorias: string[] = [
    "Domínio próprio verificado no painel do Resend (ex.: avisos.omnigestao.com.br)",
    "Registro SPF publicado e validado no DNS",
    "Registros DKIM (chaves públicas do Resend) publicados e validados",
    "Política DMARC publicada (p=quarantine ou p=reject após aquecimento)",
    "Aprovação expressa do Founder dos textos PT-BR e liberação da trava REGUA_ENVIO_REAL_AUTORIZADO",
  ]

  return {
    remetente,
    dominioRemetente,
    replyTo,
    identificacaoPlataforma,
    prontoParaHomologacaoResend: Boolean(remetente && dominioRemetente && replyTo),
    pendenciasDnsObrigatorias,
  }
}
