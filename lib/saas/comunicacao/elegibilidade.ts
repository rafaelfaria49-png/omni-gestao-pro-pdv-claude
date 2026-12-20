import { Prisma, type PrismaClient } from "@/generated/prisma"
import { resolverEntitlement, type AssinaturaEntitlementInput } from "@/lib/saas/entitlement"
import { ambienteDeploySaas } from "@/lib/saas/ambiente-deploy"
import { flagLigada } from "@/lib/saas/flags"
import { categoriaOpcionalDoModelo } from "@/lib/saas/comunicacao/politica"
import { categoriaOpcionalHabilitada } from "@/lib/saas/comunicacao/descadastro"

/**
 * Revalidação dinâmica de elegibilidade IMEDIATAMENTE antes do envio — OMNI-SAAS-005 (§5).
 *
 * Nunca confia apenas na data de agendamento: reconsulta o estado vivo da organização,
 * assinatura (via `resolverEntitlement` + relógio do banco), cobrança, destinatário e
 * preferências de comunicação. Quando não é mais elegível, suprime de forma limpa
 * (`status = 'suprimido'`, preservando histórico — jamais tratado como falha de entrega).
 */

export type MotivoSupressao =
  | "organizacao_inexistente"
  | "assinatura_inexistente"
  | "destinatario_alterado_ou_revogado"
  | "descadastro_opcional"
  | "organizacao_suspensa"
  | "cortesia_ativa"
  | "ja_contratou_ou_ativo"
  | "teste_prorrogado"
  | "cobranca_ja_paga"
  | "assinatura_cancelada"
  | "mensagem_obsoleta_janela_expirada"
  | "ambiente_incompativel"

export type DecisaoElegibilidade =
  | { elegivel: true }
  | { elegivel: false; motivo: MotivoSupressao }

export type AmbienteComunicacao = "laboratorio" | "sandbox" | "producao" | "bloqueado_contradicao"

export type ContextoElegibilidadePuro = {
  modelo: string
  destino: string
  dados: Record<string, unknown>
  agora: Date
  ambienteAtual: AmbienteComunicacao
  organizacao: {
    id: string
    contatoEmail: string
    temMembroAtivoComDestino: boolean | null
    destinatarioPertenceAMembroRevogado: boolean
  }
  assinatura: AssinaturaEntitlementInput & {
    provedorSubscriptionId: string | null
    cancelAtPeriodEnd: boolean
  }
  cobrancaStatus: string | null
  temCobrancaEmAbertoOuVencida: boolean
  categoriaOpcionalHabilitada: boolean
}

const HORA_MS = 60 * 60 * 1000
const DIA_MS = 24 * HORA_MS

/**
 * Núcleo puro de avaliação de elegibilidade: permite testes exaustivos de tabela-verdade
 * sem dependência de rede ou banco, e é usado diretamente pelo verificador em PostgreSQL.
 */
export function avaliarElegibilidadePura(ctx: ContextoElegibilidadePuro): DecisaoElegibilidade {
  const { modelo, dados, agora, organizacao, assinatura } = ctx

  // 1. Isolamento absoluto de ambiente (SAAS-006A §4):
  //    Configuração contraditória (ex.: VERCEL_ENV=production + SAAS_COBRANCA_AMBIENTE=sandbox/laboratorio)
  //    FALHA FECHADO em qualquer modelo da régua; nunca confunde Produção com Sandbox ou Laboratório.
  if (ctx.ambienteAtual === "bloqueado_contradicao") {
    return { elegivel: false, motivo: "ambiente_incompativel" }
  }
  const ambienteItem = typeof dados.ambiente === "string" ? dados.ambiente.trim().toLowerCase() : null
  if (ambienteItem && ambienteItem !== ctx.ambienteAtual) {
    return { elegivel: false, motivo: "ambiente_incompativel" }
  }

  // 2. Modelos de segurança/conta/infraestrutura (001A/001B) jamais são bloqueados por opt-out comercial.
  if (!modelo.startsWith("saas.regua.")) {
    return { elegivel: true }
  }

  // 3. Destinatário alterado ou revogado: só envia se o destino ainda corresponder ao email atual da org
  //    e não pertencer a um membro revogado/desativado.
  const destinoNorm = ctx.destino.trim().toLowerCase()
  const contatoAtualNorm = organizacao.contatoEmail.trim().toLowerCase()
  if (!contatoAtualNorm || destinoNorm !== contatoAtualNorm || organizacao.destinatarioPertenceAMembroRevogado) {
    return { elegivel: false, motivo: "destinatario_alterado_ou_revogado" }
  }

  // 4. Preferências opcionais: respeita descadastro apenas em modelos opcionais.
  const catOpcional = categoriaOpcionalDoModelo(modelo)
  if (catOpcional && !ctx.categoriaOpcionalHabilitada) {
    return { elegivel: false, motivo: "descadastro_opcional" }
  }

  const ent = resolverEntitlement({ organizationId: organizacao.id }, assinatura, agora)
  const cortesiaAtiva = assinatura.cortesiaAte !== null && assinatura.cortesiaAte.getTime() > agora.getTime()
  const contratadaOuAtiva =
    assinatura.provedorSubscriptionId !== null ||
    assinatura.status === "active" ||
    ent.motivo === "ok"

  // 5. Suspensão administrativa: respeitada em todos os modelos da régua (exceto confirmação explícita de cancelamento).
  if (assinatura.status === "suspended" || ent.motivo === "suspenso") {
    if (modelo !== "saas.regua.cancelamento") {
      return { elegivel: false, motivo: "organizacao_suspensa" }
    }
  }

  // 6. Cortesia ativa nunca é confundida com assinatura paga nem recebe cobranças/avisos de vencimento de teste.
  if (cortesiaAtiva) {
    if (
      modelo === "saas.regua.teste_vencendo_48h" ||
      modelo === "saas.regua.teste_vencido" ||
      modelo === "saas.regua.convite_pos_teste_3d" ||
      modelo === "saas.regua.pagamento_pendente" ||
      modelo === "saas.regua.mensalidade_vencida" ||
      modelo === "saas.regua.carencia_encerrando" ||
      modelo === "saas.regua.renovacao_proxima"
    ) {
      return { elegivel: false, motivo: "cortesia_ativa" }
    }
  }

  // 7. Regras específicas por modelo
  switch (modelo) {
    case "saas.regua.boas_vindas":
    case "saas.regua.primeiros_passos":
    case "saas.regua.dicas_dia_3": {
      if (assinatura.status === "canceled") return { elegivel: false, motivo: "assinatura_cancelada" }
      if (ent.motivo === "teste_vencido" || assinatura.status === "trial_expired") {
        return { elegivel: false, motivo: "mensagem_obsoleta_janela_expirada" }
      }
      if (modelo !== "saas.regua.boas_vindas" && contratadaOuAtiva) {
        // Cliente já converteu em assinatura ativa: dicas específicas de trial não fazem sentido se o trial já passou.
        if (assinatura.trialEndsAt && assinatura.trialEndsAt.getTime() <= agora.getTime()) {
          return { elegivel: false, motivo: "ja_contratou_ou_ativo" }
        }
      }
      return { elegivel: true }
    }

    case "saas.regua.teste_vencendo_48h": {
      if (assinatura.status === "canceled") return { elegivel: false, motivo: "assinatura_cancelada" }
      if (contratadaOuAtiva) return { elegivel: false, motivo: "ja_contratou_ou_ativo" }
      if (!assinatura.trialEndsAt) return { elegivel: false, motivo: "mensagem_obsoleta_janela_expirada" }
      const restanteMs = assinatura.trialEndsAt.getTime() - agora.getTime()
      if (restanteMs <= 0) return { elegivel: false, motivo: "mensagem_obsoleta_janela_expirada" }
      // Teste prorrogado além de 48h: aviso antigo é suprimido!
      if (restanteMs > 48 * HORA_MS) return { elegivel: false, motivo: "teste_prorrogado" }
      return { elegivel: true }
    }

    case "saas.regua.teste_vencido": {
      if (assinatura.status === "canceled") return { elegivel: false, motivo: "assinatura_cancelada" }
      if (contratadaOuAtiva) return { elegivel: false, motivo: "ja_contratou_ou_ativo" }
      // Teste prorrogado novamente para o futuro: não envia aviso de vencido!
      if (ent.motivo === "teste") return { elegivel: false, motivo: "teste_prorrogado" }
      if (assinatura.trialEndsAt && agora.getTime() - assinatura.trialEndsAt.getTime() > 5 * DIA_MS) {
        return { elegivel: false, motivo: "mensagem_obsoleta_janela_expirada" }
      }
      return { elegivel: true }
    }

    case "saas.regua.convite_pos_teste_3d": {
      if (assinatura.status === "canceled") return { elegivel: false, motivo: "assinatura_cancelada" }
      if (contratadaOuAtiva) return { elegivel: false, motivo: "ja_contratou_ou_ativo" }
      if (ent.motivo === "teste") return { elegivel: false, motivo: "teste_prorrogado" }
      if (ent.motivo !== "teste_vencido") return { elegivel: false, motivo: "mensagem_obsoleta_janela_expirada" }
      return { elegivel: true }
    }

    case "saas.regua.pagamento_pendente": {
      if (assinatura.status === "canceled" || assinatura.cancelAtPeriodEnd) {
        return { elegivel: false, motivo: "assinatura_cancelada" }
      }
      if (ctx.cobrancaStatus === "paga" || ctx.cobrancaStatus === "removida") {
        return { elegivel: false, motivo: "cobranca_ja_paga" }
      }
      // Quando já venceu / entrou em past_due, o modelo específico é `mensalidade_vencida` (evita duplicidade Fase A × Fase B).
      if (ctx.cobrancaStatus === "vencida" || assinatura.status === "past_due") {
        return { elegivel: false, motivo: "mensagem_obsoleta_janela_expirada" }
      }
      if (
        ctx.cobrancaStatus === null &&
        assinatura.status === "active" &&
        assinatura.currentPeriodEnd !== null &&
        assinatura.currentPeriodEnd.getTime() > agora.getTime() &&
        !ctx.temCobrancaEmAbertoOuVencida
      ) {
        return { elegivel: false, motivo: "cobranca_ja_paga" }
      }
      return { elegivel: true }
    }

    case "saas.regua.renovacao_proxima": {
      if (assinatura.status === "canceled" || assinatura.cancelAtPeriodEnd) {
        return { elegivel: false, motivo: "assinatura_cancelada" }
      }
      if (assinatura.status !== "active" && assinatura.status !== "trialing") {
        return { elegivel: false, motivo: "mensagem_obsoleta_janela_expirada" }
      }
      if (ctx.cobrancaStatus === "paga") {
        return { elegivel: false, motivo: "cobranca_ja_paga" }
      }
      // Se o período já avançou além do ciclo agendado (pagamento antecipado), suprime o lembrete antigo.
      const cicloAgendadoIso = typeof dados.currentPeriodEnd === "string" ? dados.currentPeriodEnd : null
      if (cicloAgendadoIso && assinatura.currentPeriodEnd) {
        const agendadoMs = Date.parse(cicloAgendadoIso)
        if (Number.isFinite(agendadoMs) && assinatura.currentPeriodEnd.getTime() > agendadoMs) {
          return { elegivel: false, motivo: "cobranca_ja_paga" }
        }
      }
      if (assinatura.currentPeriodEnd) {
        const restanteMs = assinatura.currentPeriodEnd.getTime() - agora.getTime()
        if (restanteMs <= 0 || restanteMs > 120 * HORA_MS) {
          return { elegivel: false, motivo: "mensagem_obsoleta_janela_expirada" }
        }
      }
      return { elegivel: true }
    }

    case "saas.regua.mensalidade_vencida":
    case "saas.regua.carencia_encerrando": {
      if (assinatura.status === "canceled" || assinatura.cancelAtPeriodEnd) {
        return { elegivel: false, motivo: "assinatura_cancelada" }
      }
      if (ctx.cobrancaStatus === "paga" || ctx.cobrancaStatus === "removida") {
        return { elegivel: false, motivo: "cobranca_ja_paga" }
      }
      if (
        assinatura.status === "active" &&
        assinatura.currentPeriodEnd !== null &&
        assinatura.currentPeriodEnd.getTime() > agora.getTime() &&
        !ctx.temCobrancaEmAbertoOuVencida
      ) {
        return { elegivel: false, motivo: "cobranca_ja_paga" }
      }
      if (modelo === "saas.regua.carencia_encerrando") {
        if (!assinatura.graceEndsAt) return { elegivel: false, motivo: "mensagem_obsoleta_janela_expirada" }
        const restante = assinatura.graceEndsAt.getTime() - agora.getTime()
        if (restante <= 0 || restante > 36 * HORA_MS) {
          return { elegivel: false, motivo: "mensagem_obsoleta_janela_expirada" }
        }
      }
      return { elegivel: true }
    }

    case "saas.regua.pagamento_confirmado":
    case "saas.regua.cancelamento":
    case "saas.regua.reativacao":
      return { elegivel: true }

    default:
      return { elegivel: true }
  }
}

/**
 * Resolve o ambiente de comunicação com precedência estrita de segurança (SAAS-006A §4 Ponto B):
 * - `VERCEL_ENV=production` NUNCA pode ser sobrescrito por `SAAS_COBRANCA_AMBIENTE=sandbox|laboratorio`,
 *   `SAAS_LABORATORIO_ID` ou `SAAS_CADASTRO_LABORATORIO=on` → retorna `"bloqueado_contradicao"` (fail-closed).
 * - Qualquer ambiente hospedado Vercel (Preview/Prod) recusa sinais de laboratório → `"bloqueado_contradicao"`.
 * - Self-host AWS segue a mesma regra (OMNI_DEPLOY_ENV via `lib/deploy/deployment-runtime.mjs`).
 * - Fora de ambiente hospedado, `SAAS_COBRANCA_AMBIENTE=producao` é contraditório → `"bloqueado_contradicao"`.
 */
export function resolverAmbienteComunicacao(env: Record<string, string | undefined> = process.env): AmbienteComunicacao {
  // Produção = VERCEL_ENV=production OU self-host AWS de produção (ou conflito, fail-closed).
  const { producao, hospedado } = ambienteDeploySaas(env)
  const amb = (env.SAAS_COBRANCA_AMBIENTE ?? "").trim().toLowerCase()
  const temSinalLab =
    amb === "laboratorio" ||
    Boolean((env.SAAS_LABORATORIO_ID ?? "").trim()) ||
    flagLigada(env.SAAS_CADASTRO_LABORATORIO)

  if (producao) {
    if (temSinalLab || amb === "sandbox") return "bloqueado_contradicao"
    return "producao"
  }
  if (hospedado) {
    if (temSinalLab || amb === "producao" || amb === "production") return "bloqueado_contradicao"
    return "sandbox"
  }
  if (amb === "producao" || amb === "production") return "bloqueado_contradicao"
  if (amb === "sandbox") {
    return temSinalLab ? "bloqueado_contradicao" : "sandbox"
  }
  if (temSinalLab || env.NODE_ENV === "test") return "laboratorio"
  return "sandbox"
}

export type DbElegibilidade = Pick<PrismaClient, "$queryRaw" | "communicationPreference">

/**
 * Revalida no PostgreSQL, usando o relógio do banco (`now()`), se um item da outbox
 * ainda é elegível para envio naquele exato instante.
 */
export async function avaliarElegibilidadeOutbox(
  db: DbElegibilidade,
  item: { modelo: string; destino: string; organizationId: string | null; dados: unknown },
  opcoes: { agora?: Date; ambienteAtual?: AmbienteComunicacao } = {},
): Promise<DecisaoElegibilidade> {
  const dados = item.dados && typeof item.dados === "object" && !Array.isArray(item.dados)
    ? (item.dados as Record<string, unknown>)
    : {}
  const ambienteAtual = opcoes.ambienteAtual ?? resolverAmbienteComunicacao()

  // Fail-closed em configuração contraditória para qualquer modelo comercial da régua.
  if (ambienteAtual === "bloqueado_contradicao" && item.modelo.startsWith("saas.regua.")) {
    return { elegivel: false, motivo: "ambiente_incompativel" }
  }

  // Isolamento de ambiente aplica-se a TODOS os itens que carregam marca de ambiente.
  const ambienteItem = typeof dados.ambiente === "string" ? dados.ambiente.trim().toLowerCase() : null
  if (ambienteItem && ambienteItem !== ambienteAtual) {
    return { elegivel: false, motivo: "ambiente_incompativel" }
  }

  // Modelos de segurança/conta/infra (001A/001B) não passam por supressão comercial.
  if (!item.modelo.startsWith("saas.regua.")) {
    return { elegivel: true }
  }

  if (!item.organizationId) {
    return { elegivel: false, motivo: "organizacao_inexistente" }
  }

  const [linha] = await db.$queryRaw<{
    orgId: string
    contatoEmail: string
    subId: string | null
    planoId: string | null
    status: string | null
    trialEndsAt: Date | null
    currentPeriodEnd: Date | null
    graceEndsAt: Date | null
    suspendedMode: string | null
    limitedSince: Date | null
    limiteUsuariosPorLoja: number | null
    cortesiaAte: Date | null
    provedorSubscriptionId: string | null
    cancelAtPeriodEnd: boolean | null
    agora: Date
  }[]>(Prisma.sql`
    SELECT o."id" AS "orgId", o."contatoEmail",
           s."id" AS "subId", s."planoId", s."status", s."trialEndsAt", s."currentPeriodEnd",
           s."graceEndsAt", s."suspendedMode", s."limitedSince", s."limiteUsuariosPorLoja",
           s."cortesiaAte", s."provedorSubscriptionId", s."cancelAtPeriodEnd",
           now() AS "agora"
      FROM "organizations" o
      LEFT JOIN "subscriptions" s ON s."organizationId" = o."id"
     WHERE o."id" = ${item.organizationId}
     LIMIT 1`)

  if (!linha) return { elegivel: false, motivo: "organizacao_inexistente" }
  if (!linha.subId || !linha.status || !linha.planoId || linha.limiteUsuariosPorLoja === null) {
    return { elegivel: false, motivo: "assinatura_inexistente" }
  }

  const agora = opcoes.agora ?? linha.agora
  const destinoNorm = item.destino.trim().toLowerCase()

  // Confere se o destinatário pertence a algum membro explicitamente desativado na organização.
  const membrosMesmoEmail = await db.$queryRaw<{ active: boolean }[]>(Prisma.sql`
    SELECT u."active"
      FROM "organization_members" om
      JOIN "admin_users" u ON u."id" = om."adminUserId"
     WHERE om."organizationId" = ${item.organizationId}
       AND lower(btrim(u."email")) = ${destinoNorm}`)
  const destinatarioPertenceAMembroRevogado =
    membrosMesmoEmail.length > 0 && membrosMesmoEmail.every((m) => !m.active)

  // Preferência opcional (quando aplicável)
  const catOpcional = categoriaOpcionalDoModelo(item.modelo)
  const prefHabilitada = catOpcional
    ? await categoriaOpcionalHabilitada(db, item.organizationId, catOpcional, "email")
    : true

  // Consulta cobrança específica (se houver) ou existência de cobranças em aberto/vencidas
  const cobrancaRef = typeof dados.cobranca === "string" && dados.cobranca.trim() ? dados.cobranca.trim() : null
  let cobrancaStatus: string | null = null
  if (cobrancaRef) {
    const [cob] = await db.$queryRaw<{ status: string }[]>(Prisma.sql`
      SELECT "status" FROM "billing_charges"
       WHERE "organizationId" = ${item.organizationId} AND "provedorChargeId" = ${cobrancaRef}
       ORDER BY "updatedAt" DESC LIMIT 1`)
    cobrancaStatus = cob?.status ?? null
  }
  const [abertas] = await db.$queryRaw<{ total: number }[]>(Prisma.sql`
    SELECT count(*)::int AS "total"
      FROM "billing_charges"
     WHERE "organizationId" = ${item.organizationId}
       AND "status" IN ('pendente', 'vencida')`)

  return avaliarElegibilidadePura({
    modelo: item.modelo,
    destino: item.destino,
    dados,
    agora,
    ambienteAtual,
    organizacao: {
      id: linha.orgId,
      contatoEmail: linha.contatoEmail,
      temMembroAtivoComDestino: membrosMesmoEmail.length ? membrosMesmoEmail.some((m) => m.active) : null,
      destinatarioPertenceAMembroRevogado,
    },
    assinatura: {
      organizationId: linha.orgId,
      planoId: linha.planoId,
      status: linha.status,
      trialEndsAt: linha.trialEndsAt,
      currentPeriodEnd: linha.currentPeriodEnd,
      graceEndsAt: linha.graceEndsAt,
      suspendedMode: linha.suspendedMode,
      limitedSince: linha.limitedSince,
      limiteUsuariosPorLoja: linha.limiteUsuariosPorLoja,
      cortesiaAte: linha.cortesiaAte,
      provedorSubscriptionId: linha.provedorSubscriptionId,
      cancelAtPeriodEnd: Boolean(linha.cancelAtPeriodEnd),
    },
    cobrancaStatus,
    temCobrancaEmAbertoOuVencida: (abertas?.total ?? 0) > 0,
    categoriaOpcionalHabilitada: prefHabilitada,
  })
}
