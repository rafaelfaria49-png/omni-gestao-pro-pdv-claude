import { Prisma, type PrismaClient } from "@/generated/prisma"
import { resolverEntitlement } from "@/lib/saas/entitlement"

/**
 * Notificações internas comerciais no dashboard — OMNI-SAAS-005 (§8).
 *
 * Princípios:
 * - Fonte de verdade da situação = `resolverEntitlement` + `subscriptions` + `billing_charges` +
 *   eventos internos da `notification_outbox` (lidos com relógio do banco `now()`).
 * - Estado de leitura/dispensa vive isolado em `internal_notification_states` por
 *   `(organizationId, adminUserId, chave)`.
 * - SEPARAÇÃO ESTRITA: marcar como `lida` ou `dispensada` JAMAIS altera direito de uso,
 *   assinatura, cobrança ou vencimento.
 * - Avisos obsoletos (ex.: pagamento pendente depois que já pagou, boas-vindas após fim do teste)
 *   são classificados como `obsoleta` automaticamente e não poluem a barra do usuário.
 */

export type EstadoAvisoInterno = "nao_lida" | "lida" | "dispensada" | "obsoleta"
export type PrioridadeAvisoInterno = "info" | "sucesso" | "aviso" | "urgente"
export type TipoAvisoInterno =
  | "boas_vindas"
  | "teste_dias"
  | "teste_48h"
  | "pagamento_confirmado"
  | "pagamento_pendente"
  | "assinatura_situacao"
  | "regularizacao"

export type AvisoInternoComercial = {
  chave: string
  tipo: TipoAvisoInterno
  prioridade: PrioridadeAvisoInterno
  titulo: string
  mensagem: string
  cta: { rotulo: string; href: string } | null
  estado: EstadoAvisoInterno
  dispensavel: boolean
  criadoEm: string
}

const HORA_MS = 60 * 60 * 1000
const DIA_MS = 24 * HORA_MS

type DbAvisos = Pick<PrismaClient, "$queryRaw" | "internalNotificationState">

export async function listarAvisosInternosOrganizacao(
  db: DbAvisos,
  entrada: { organizationId: string; adminUserId: string; incluirObsoletos?: boolean; agoraOverride?: Date },
): Promise<AvisoInternoComercial[]> {
  const [sub] = await db.$queryRaw<{
    orgId: string
    empresa: string
    orgCreatedAt: Date
    subId: string
    planoId: string
    status: string
    trialStartedAt: Date | null
    trialEndsAt: Date | null
    currentPeriodEnd: Date | null
    graceEndsAt: Date | null
    suspendedMode: string | null
    limitedSince: Date | null
    limiteUsuariosPorLoja: number
    cortesiaAte: Date | null
    provedorSubscriptionId: string | null
    cancelAtPeriodEnd: boolean
    agora: Date
  }[]>(Prisma.sql`
    SELECT o."id" AS "orgId", o."nome" AS "empresa", o."createdAt" AS "orgCreatedAt",
           s."id" AS "subId", s."planoId", s."status", s."trialStartedAt", s."trialEndsAt",
           s."currentPeriodEnd", s."graceEndsAt", s."suspendedMode", s."limitedSince",
           s."limiteUsuariosPorLoja", s."cortesiaAte", s."provedorSubscriptionId", s."cancelAtPeriodEnd",
           now() AS "agora"
      FROM "organizations" o
      JOIN "subscriptions" s ON s."organizationId" = o."id"
     WHERE o."id" = ${entrada.organizationId}
     LIMIT 1`)

  if (!sub) return []
  const agora = entrada.agoraOverride ?? sub.agora
  const ent = resolverEntitlement(
    { organizationId: sub.orgId },
    {
      organizationId: sub.orgId,
      planoId: sub.planoId,
      status: sub.status,
      trialEndsAt: sub.trialEndsAt,
      currentPeriodEnd: sub.currentPeriodEnd,
      graceEndsAt: sub.graceEndsAt,
      suspendedMode: sub.suspendedMode,
      limitedSince: sub.limitedSince,
      limiteUsuariosPorLoja: sub.limiteUsuariosPorLoja,
      cortesiaAte: sub.cortesiaAte,
    },
    agora,
  )

  const [eventosInternos, estadosSalvos, cobrancasAbertas] = await Promise.all([
    db.$queryRaw<{ id: string; modelo: string; dados: unknown; createdAt: Date }[]>(Prisma.sql`
      SELECT "id", "modelo", "dados", "createdAt"
        FROM "notification_outbox"
       WHERE "organizationId" = ${entrada.organizationId}
         AND "canal" = 'interno'
         AND "createdAt" >= now() - interval '14 days'
       ORDER BY "createdAt" DESC
       LIMIT 10`),
    db.internalNotificationState.findMany({
      where: { organizationId: entrada.organizationId, adminUserId: entrada.adminUserId },
      select: { chave: true, estado: true },
    }),
    db.$queryRaw<{ status: string; valorCentavos: number; venceEm: Date }[]>(Prisma.sql`
      SELECT "status", "valorCentavos", "venceEm"
        FROM "billing_charges"
       WHERE "organizationId" = ${entrada.organizationId}
         AND "status" IN ('pendente', 'vencida')
       ORDER BY "venceEm" ASC
       LIMIT 1`),
  ])

  const mapaEstado = new Map(estadosSalvos.map((e) => [e.chave, e.estado as "lida" | "dispensada"]))
  const estadoDe = (chave: string, obsoleto: boolean, dispensavel: boolean): EstadoAvisoInterno => {
    if (obsoleto) return "obsoleta"
    const salvo = mapaEstado.get(chave)
    // Avisos não dispensáveis (regularização, pagamento pendente, teste 48h) nunca viram `dispensada` (P1-9).
    if (salvo === "dispensada" && !dispensavel) return "lida"
    return salvo ?? "nao_lida"
  }

  const avisos: AvisoInternoComercial[] = []
  const cortesiaAtiva = sub.cortesiaAte !== null && sub.cortesiaAte.getTime() > agora.getTime()
  const contratada = sub.provedorSubscriptionId !== null || sub.status === "active"

  // 1. Boas-vindas e primeiros passos (primeiras 48h do teste ativo, dispensável)
  if (ent.motivo === "teste" && sub.trialEndsAt) {
    const inicio = sub.trialStartedAt ?? sub.orgCreatedAt
    const idadeMs = agora.getTime() - inicio.getTime()
    const obsoleto = idadeMs > 48 * HORA_MS || contratada
    const chave = `boas_vindas:${sub.orgId}`
    avisos.push({
      chave,
      tipo: "boas_vindas",
      prioridade: "info",
      titulo: "Boas-vindas ao OmniGestão Pro",
      mensagem: "Comece cadastrando produtos no Estoque, abrindo o Caixa e registrando sua primeira venda no PDV.",
      cta: { rotulo: "Ver minha assinatura", href: "/dashboard/assinatura" },
      estado: estadoDe(chave, obsoleto, true),
      dispensavel: true,
      criadoEm: inicio.toISOString(),
    })

    // 2. Dias restantes do teste / aviso 48h
    const restanteMs = sub.trialEndsAt.getTime() - agora.getTime()
    if (restanteMs > 0) {
      const urgente = restanteMs <= 48 * HORA_MS
      const dias = Math.max(1, Math.ceil(restanteMs / DIA_MS))
      const horas = Math.max(1, Math.ceil(restanteMs / HORA_MS))
      const chaveTeste = urgente
        ? `teste_48h:${sub.trialEndsAt.toISOString()}`
        : `teste_dias:${sub.trialEndsAt.toISOString()}`
      avisos.push({
        chave: chaveTeste,
        tipo: urgente ? "teste_48h" : "teste_dias",
        prioridade: urgente ? "aviso" : "info",
        titulo: urgente
          ? `Seu teste termina em ${horas} ${horas === 1 ? "hora" : "horas"}`
          : `Teste gratuito: ${dias} ${dias === 1 ? "dia restante" : "dias restantes"}`,
        mensagem: urgente
          ? "Contrate antes do vencimento sem perder os dias restantes. Nenhum dado é apagado."
          : "Avaliação gratuita sem cartão e sem cobrança automática.",
        cta: { rotulo: "Contratar assinatura", href: "/dashboard/assinatura" },
        estado: estadoDe(chaveTeste, contratada || cortesiaAtiva, !urgente),
        dispensavel: !urgente,
        criadoEm: inicio.toISOString(),
      })
    }
  }

  // 3. Regularização obrigatória (modo limitado / bloqueado / past_due)
  if (ent.modo !== "pleno" || sub.status === "past_due") {
    const chaveReg = `regularizacao:${sub.status}:${sub.limitedSince?.toISOString() ?? sub.graceEndsAt?.toISOString() ?? "atual"}`
    avisos.push({
      chave: chaveReg,
      tipo: "regularizacao",
      prioridade: "urgente",
      titulo:
        ent.modo === "bloqueado"
          ? "Acesso bloqueado — regularização necessária"
          : sub.status === "past_due"
            ? "Mensalidade em atraso — regularize sua assinatura"
            : "Modo limitado — ative sua assinatura para voltar a vender",
      mensagem:
        sub.status === "past_due"
          ? "Existe uma mensalidade pendente. Regularize pelo painel para manter o uso completo sem interrupções."
          : "Consultas, relatórios e fechamento de caixa aberto continuam disponíveis. Regularize pelo painel para liberar novas vendas.",
      cta: { rotulo: "Regularizar assinatura", href: "/dashboard/assinatura" },
      estado: estadoDe(chaveReg, false, false),
      dispensavel: false,
      criadoEm: (sub.limitedSince ?? agora).toISOString(),
    })
  }

  // 4. Pagamento pendente vivo (derivado de cobrança aberta real)
  if (cobrancasAbertas.length > 0 && !cortesiaAtiva && sub.status !== "canceled") {
    const cob = cobrancasAbertas[0]
    const chavePend = `pagamento_pendente:${cob.venceEm.toISOString()}`
    const reais = (cob.valorCentavos / 100).toFixed(2).replace(".", ",")
    avisos.push({
      chave: chavePend,
      tipo: "pagamento_pendente",
      prioridade: cob.status === "vencida" ? "urgente" : "aviso",
      titulo: cob.status === "vencida" ? "Pagamento vencido" : "Pagamento pendente",
      mensagem: `Cobrança de R$ ${reais} disponível na página Minha Assinatura.`,
      cta: { rotulo: "Abrir cobrança", href: "/dashboard/assinatura" },
      estado: estadoDe(chavePend, false, false),
      dispensavel: false,
      criadoEm: cob.venceEm.toISOString(),
    })
  }

  // 5. Eventos recentes da outbox interna (pagamento confirmado / renovação paga, cancelamento, reativação)
  for (const ev of eventosInternos) {
    if (ev.modelo === "cobranca_pagamento_confirmado" || ev.modelo === "cobranca_renovacao") {
      const obsoleto = agora.getTime() - ev.createdAt.getTime() > 7 * DIA_MS || sub.status !== "active"
      const chave = `evento:${ev.id}`
      avisos.push({
        chave,
        tipo: "pagamento_confirmado",
        prioridade: "sucesso",
        titulo: ev.modelo === "cobranca_renovacao" ? "Renovação confirmada" : "Pagamento confirmado",
        mensagem: "Sua assinatura do OmniGestão Pro está ativa e em dia.",
        cta: { rotulo: "Ver assinatura", href: "/dashboard/assinatura" },
        estado: estadoDe(chave, obsoleto, true),
        dispensavel: true,
        criadoEm: ev.createdAt.toISOString(),
      })
      break
    }
    if (ev.modelo === "cobranca_cancelamento") {
      const obsoleto = sub.status !== "canceled"
      const chave = `evento:${ev.id}`
      avisos.push({
        chave,
        tipo: "assinatura_situacao",
        prioridade: "info",
        titulo: "Renovação cancelada",
        mensagem: "Nenhuma nova cobrança será emitida. Seus dados continuam disponíveis para consulta.",
        cta: { rotulo: "Ver assinatura", href: "/dashboard/assinatura" },
        estado: estadoDe(chave, obsoleto, true),
        dispensavel: true,
        criadoEm: ev.createdAt.toISOString(),
      })
      break
    }
    if (ev.modelo === "cobranca_reativacao") {
      const obsoleto = agora.getTime() - ev.createdAt.getTime() > 7 * DIA_MS
      const chave = `evento:${ev.id}`
      avisos.push({
        chave,
        tipo: "assinatura_situacao",
        prioridade: "sucesso",
        titulo: "Assinatura reativada",
        mensagem: "A reativação da sua assinatura foi registrada. Acompanhe o status no painel.",
        cta: { rotulo: "Ver assinatura", href: "/dashboard/assinatura" },
        estado: estadoDe(chave, obsoleto, true),
        dispensavel: true,
        criadoEm: ev.createdAt.toISOString(),
      })
      break
    }
  }

  return entrada.incluirObsoletos ? avisos : avisos.filter((a) => a.estado !== "obsoleta")
}

/**
 * Persiste apenas o estado de visualização (lida/dispensada) para o usuário autenticado.
 * Nunca modifica assinatura, cobrança ou direito de uso.
 */
export async function registrarEstadoAvisoInterno(
  db: Pick<PrismaClient, "internalNotificationState" | "$queryRaw">,
  entrada: {
    organizationId: string
    adminUserId: string
    chave: string
    estado: "lida" | "dispensada"
  },
): Promise<{ chave: string; estado: "lida" | "dispensada" }> {
  const chaveLimpa = entrada.chave.trim().slice(0, 160)
  if (!chaveLimpa) throw new Error("CHAVE_AVISO_INVALIDA")
  const [rel] = await db.$queryRaw<{ agora: Date }[]>(Prisma.sql`SELECT now() AS "agora"`)
  const agora = rel?.agora ?? new Date()
  await db.internalNotificationState.upsert({
    where: {
      organizationId_adminUserId_chave: {
        organizationId: entrada.organizationId,
        adminUserId: entrada.adminUserId,
        chave: chaveLimpa,
      },
    },
    create: {
      organizationId: entrada.organizationId,
      adminUserId: entrada.adminUserId,
      chave: chaveLimpa,
      estado: entrada.estado,
      lidaEm: agora,
      dispensadaEm: entrada.estado === "dispensada" ? agora : null,
    },
    update: {
      estado: entrada.estado,
      lidaEm: agora,
      ...(entrada.estado === "dispensada" ? { dispensadaEm: agora } : {}),
    },
  })
  return { chave: chaveLimpa, estado: entrada.estado }
}
