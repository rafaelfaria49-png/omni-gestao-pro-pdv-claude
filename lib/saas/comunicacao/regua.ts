import { Prisma, type PrismaClient } from "@/generated/prisma"
import { resolverEntitlement } from "@/lib/saas/entitlement"
import { enfileirarNotificacao, type OutboxDb } from "@/lib/saas/outbox"
import {
  MAPA_EVENTO_INTERNO_PARA_EMAIL,
  categoriaOpcionalDoModelo,
} from "@/lib/saas/comunicacao/politica"
import {
  avaliarElegibilidadePura,
  resolverAmbienteComunicacao,
  type AmbienteComunicacao,
} from "@/lib/saas/comunicacao/elegibilidade"

/**
 * Régua automática de comunicação e ponte de eventos internos — OMNI-SAAS-005 (§3, §4, §5, §10).
 *
 * Autoridade única:
 * - NÃO cria segunda fila nem duplica os eventos internos produzidos pelo SAAS-002/003.
 * - Fase A (ponte): lê eventos `canal = 'interno'` emitidos por `transicoes.ts`/`conciliacao.ts`/
 *   `contratacao.ts` (excluindo `reenvio-plataforma:%`) em lotes limitados e enfileira o email
 *   correspondente vinculado por `origemNotificacaoId` e `dedupeKey` determinístico.
 * - Fase B (régua por tempo): filtra no SQL apenas assinaturas dentro das janelas elegíveis,
 *   percorre por cursor (`ORDER BY s.id`, sem carregar toda a base em memória), usa
 *   `resolverEntitlement` + `now()` do banco e janelas anti-explosão para que um cron atrasado
 *   NUNCA dispare uma cascata de mensagens antigas.
 * - Toda mensagem ainda passa por revalidação dinâmica no instante do disparo em `processarOutbox`.
 */

export const REGUA_LOTE_EVENTOS = 30
export const REGUA_LOTE_ORGANIZACOES = 40
export const REGUA_MAX_LOTES_POR_EXECUCAO = 20

const HORA_MS = 60 * 60 * 1000

export type ResumoReguaComercial = {
  eventosInternosLidos: number
  emailsDeEventosEnfileirados: number
  organizacoesAvaliadas: number
  emailsDeReguaEnfileirados: number
  suprimidosNaOrigem: number
  interrompidoPorPrazo: boolean
}

type DbRegua = OutboxDb & Pick<PrismaClient, "communicationPreference">

export type CandidatoReguaTempo = {
  modelo: string
  dedupeKey: string
  dados: Record<string, unknown>
}

/**
 * Calcula quais marcos da régua temporal se aplicam AGORA a uma assinatura.
 * Janelas estreitas garantem que um cron atrasado enfileira SOMENTE o marco vigente (sem rajada).
 */
export function avaliarMarcosTemporais(
  org: { id: string; nome: string; createdAt: Date },
  sub: {
    id: string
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
    precoContratadoCentavos: number
    provedorSubscriptionId: string | null
    cancelAtPeriodEnd: boolean
  },
  agora: Date,
  ambiente: "laboratorio" | "sandbox" | "producao",
): CandidatoReguaTempo[] {
  const out: CandidatoReguaTempo[] = []
  const ent = resolverEntitlement({ organizationId: org.id }, { ...sub, organizationId: org.id }, agora)
  const cortesiaAtiva = sub.cortesiaAte !== null && sub.cortesiaAte.getTime() > agora.getTime()
  const contratada = sub.provedorSubscriptionId !== null || sub.status === "active"
  const baseDados = {
    organizationId: org.id,
    empresa: org.nome,
    valorCentavos: sub.precoContratadoCentavos,
    ambiente,
  }

  if (sub.status === "suspended" || ent.motivo === "suspenso") return out

  // 1. Jornada de teste gratuito (7 dias) — sem cortesia e sem contratação prévia
  if (!cortesiaAtiva && !contratada && sub.status === "trialing" && sub.trialEndsAt) {
    const inicioTrial = sub.trialStartedAt ?? org.createdAt
    const idadeHoras = (agora.getTime() - inicioTrial.getTime()) / HORA_MS
    const restanteHoras = (sub.trialEndsAt.getTime() - agora.getTime()) / HORA_MS
    const cicloInicio = inicioTrial.toISOString().slice(0, 13)
    const cicloFim = sub.trialEndsAt.toISOString()

    if (restanteHoras > 0) {
      if (idadeHoras >= 0 && idadeHoras < 24) {
        out.push({
          modelo: "saas.regua.boas_vindas",
          dedupeKey: `regua:boas_vindas:${org.id}:${cicloInicio}`,
          dados: { ...baseDados, trialEndsAt: sub.trialEndsAt.toISOString() },
        })
      } else if (idadeHoras >= 24 && idadeHoras < 48) {
        out.push({
          modelo: "saas.regua.primeiros_passos",
          dedupeKey: `regua:primeiros_passos:${org.id}:${cicloInicio}`,
          dados: { ...baseDados, trialEndsAt: sub.trialEndsAt.toISOString() },
        })
      } else if (idadeHoras >= 72 && idadeHoras < 96) {
        out.push({
          modelo: "saas.regua.dicas_dia_3",
          dedupeKey: `regua:dicas_dia_3:${org.id}:${cicloInicio}`,
          dados: { ...baseDados, trialEndsAt: sub.trialEndsAt.toISOString() },
        })
      }

      if (restanteHoras <= 48) {
        out.push({
          modelo: "saas.regua.teste_vencendo_48h",
          dedupeKey: `regua:teste_vencendo_48h:${org.id}:${cicloFim}`,
          dados: { ...baseDados, trialEndsAt: sub.trialEndsAt.toISOString() },
        })
      }
    }
  }

  // 2. Pós-teste vencido (sem assinatura contratada e sem cortesia)
  if (!cortesiaAtiva && !contratada && ent.motivo === "teste_vencido" && sub.trialEndsAt) {
    const aposFimHoras = (agora.getTime() - sub.trialEndsAt.getTime()) / HORA_MS
    const cicloFim = sub.trialEndsAt.toISOString()
    if (aposFimHoras >= 0 && aposFimHoras < 72) {
      out.push({
        modelo: "saas.regua.teste_vencido",
        dedupeKey: `regua:teste_vencido:${org.id}:${cicloFim}`,
        dados: { ...baseDados, trialEndsAt: sub.trialEndsAt.toISOString() },
      })
    } else if (aposFimHoras >= 72 && aposFimHoras < 120) {
      out.push({
        modelo: "saas.regua.convite_pos_teste_3d",
        dedupeKey: `regua:convite_pos_teste_3d:${org.id}:${cicloFim}`,
        dados: { ...baseDados, trialEndsAt: sub.trialEndsAt.toISOString() },
      })
    }
  }

  // 3. Renovação próxima (assinatura ativa, não cancelada, 5 dias antes de currentPeriodEnd)
  if (!cortesiaAtiva && sub.status === "active" && !sub.cancelAtPeriodEnd && sub.currentPeriodEnd) {
    const restanteHoras = (sub.currentPeriodEnd.getTime() - agora.getTime()) / HORA_MS
    if (restanteHoras > 0 && restanteHoras <= 120) {
      out.push({
        modelo: "saas.regua.renovacao_proxima",
        dedupeKey: `regua:renovacao_proxima:${org.id}:${sub.currentPeriodEnd.toISOString()}`,
        dados: { ...baseDados, currentPeriodEnd: sub.currentPeriodEnd.toISOString() },
      })
    }
  }

  // 4. Inadimplência e carência próxima do fim (past_due) — chave SEMPRE determinística (sem fallback `agora`!).
  if (!cortesiaAtiva && sub.status === "past_due" && !sub.cancelAtPeriodEnd) {
    const ancora = sub.graceEndsAt ?? sub.currentPeriodEnd ?? sub.trialEndsAt
    const cicloCarencia = ancora ? ancora.toISOString() : `sub:${sub.id}`
    if (!sub.graceEndsAt || sub.graceEndsAt.getTime() > agora.getTime()) {
      out.push({
        modelo: "saas.regua.mensalidade_vencida",
        dedupeKey: `regua:mensalidade_vencida:${org.id}:${cicloCarencia}`,
        dados: { ...baseDados, graceEndsAt: sub.graceEndsAt?.toISOString() ?? null },
      })
    }
    if (sub.graceEndsAt) {
      const restanteCarenciaHoras = (sub.graceEndsAt.getTime() - agora.getTime()) / HORA_MS
      if (restanteCarenciaHoras > 0 && restanteCarenciaHoras <= 24) {
        out.push({
          modelo: "saas.regua.carencia_encerrando",
          dedupeKey: `regua:carencia_encerrando:${org.id}:${sub.graceEndsAt.toISOString()}`,
          dados: { ...baseDados, graceEndsAt: sub.graceEndsAt.toISOString() },
        })
      }
    }
  }

  return out
}

export async function enfileirarReguaComercial(
  db: DbRegua,
  opcoes: {
    prazoAteMs?: number
    relogioMs?: () => number
    agoraOverride?: Date
    ambienteAtual?: AmbienteComunicacao
    loteEventos?: number
    loteOrganizacoes?: number
  } = {},
): Promise<ResumoReguaComercial> {
  const relogio = opcoes.relogioMs ?? Date.now
  const prazoAte = opcoes.prazoAteMs ?? relogio() + 8_000
  const ambiente = opcoes.ambienteAtual ?? resolverAmbienteComunicacao()
  const loteEventos = Math.max(1, Math.min(opcoes.loteEventos ?? REGUA_LOTE_EVENTOS, 100))
  const loteOrgs = Math.max(1, Math.min(opcoes.loteOrganizacoes ?? REGUA_LOTE_ORGANIZACOES, 100))

  const resumo: ResumoReguaComercial = {
    eventosInternosLidos: 0,
    emailsDeEventosEnfileirados: 0,
    organizacoesAvaliadas: 0,
    emailsDeReguaEnfileirados: 0,
    suprimidosNaOrigem: 0,
    interrompidoPorPrazo: false,
  }

  // SAAS-006A (§4): configuração contraditória de ambiente falha fechado — nada é enfileirado.
  if (ambiente === "bloqueado_contradicao") {
    return resumo
  }

  // ─── Fase A: Ponte de eventos internos (SAAS-002/003) → email (sem duplicar e sem capturar reenvios internos) ─
  const modelosInternos = Object.keys(MAPA_EVENTO_INTERNO_PARA_EMAIL)
  const eventosInternos = await db.$queryRaw<{
    id: string
    organizationId: string
    modelo: string
    dados: unknown
    contatoEmail: string
    empresa: string
    precoContratadoCentavos: number
    currentPeriodEnd: Date | null
    trialEndsAt: Date | null
    graceEndsAt: Date | null
  }[]>(Prisma.sql`
    SELECT n."id", n."organizationId", n."modelo", n."dados",
           o."contatoEmail", o."nome" AS "empresa",
           s."precoContratadoCentavos", s."currentPeriodEnd", s."trialEndsAt", s."graceEndsAt"
      FROM "notification_outbox" n
      JOIN "organizations" o ON o."id" = n."organizationId"
      JOIN "subscriptions" s ON s."organizationId" = o."id"
     WHERE n."canal" = 'interno'
       AND n."organizationId" IS NOT NULL
       AND n."modelo" = ANY(${modelosInternos}::text[])
       AND n."dedupeKey" NOT LIKE 'reenvio-plataforma:%'
       AND n."createdAt" >= now() - interval '7 days'
       AND NOT EXISTS (
         SELECT 1 FROM "notification_outbox" e
          WHERE e."origemNotificacaoId" = n."id"
             OR e."dedupeKey" = 'regua-evento:' || n."id"
             OR (
               n."modelo" = 'assinatura_teste_vencido'
               AND e."dedupeKey" = 'regua:teste_vencido:' || n."organizationId" || ':' || COALESCE(n."dados"->>'trialEndsAt', '')
             )
       )
     ORDER BY n."createdAt" ASC, n."id" ASC
     LIMIT ${loteEventos}::int`)

  resumo.eventosInternosLidos = eventosInternos.length
  for (const ev of eventosInternos) {
    if (relogio() >= prazoAte) {
      resumo.interrompidoPorPrazo = true
      return resumo
    }
    const modeloEmail = MAPA_EVENTO_INTERNO_PARA_EMAIL[ev.modelo]
    if (!modeloEmail) continue
    const destino = ev.contatoEmail.trim().toLowerCase()
    if (!destino.includes("@")) continue
    const dadosEv = ev.dados && typeof ev.dados === "object" && !Array.isArray(ev.dados)
      ? (ev.dados as Record<string, unknown>)
      : {}
    const trialEndsIso =
      (typeof dadosEv.trialEndsAt === "string" && dadosEv.trialEndsAt) ||
      ev.trialEndsAt?.toISOString() ||
      null
    const dedupeKey =
      ev.modelo === "assinatura_teste_vencido" && trialEndsIso
        ? `regua:teste_vencido:${ev.organizationId}:${trialEndsIso}`
        : `regua-evento:${ev.id}`
    const enq = await enfileirarNotificacao(db, {
      dedupeKey,
      canal: "email",
      modelo: modeloEmail,
      destino,
      organizationId: ev.organizationId,
      origemNotificacaoId: ev.id,
      dados: {
        ...dadosEv,
        organizationId: ev.organizationId,
        empresa: ev.empresa,
        valorCentavos: typeof dadosEv.valorCentavos === "number" ? dadosEv.valorCentavos : ev.precoContratadoCentavos,
        currentPeriodEnd: ev.currentPeriodEnd?.toISOString() ?? null,
        trialEndsAt: trialEndsIso,
        graceEndsAt: ev.graceEndsAt?.toISOString() ?? null,
        ambiente,
      },
    })
    if (enq.criada) resumo.emailsDeEventosEnfileirados += 1
  }

  type LinhaRegua = {
    subId: string
    orgId: string
    empresa: string
    contatoEmail: string
    orgCreatedAt: Date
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
    precoContratadoCentavos: number
    provedorSubscriptionId: string | null
    cancelAtPeriodEnd: boolean
    agora: Date
  }

  // ─── Fase B: Régua temporal filtrada por janelas elegíveis + cursor paginado (evita starvation) ──
  const refTempoSql = opcoes.agoraOverride ? Prisma.sql`${opcoes.agoraOverride}::timestamptz` : Prisma.sql`now()`
  let cursorId: string | null = null
  for (let pagina = 0; pagina < REGUA_MAX_LOTES_POR_EXECUCAO; pagina++) {
    if (relogio() >= prazoAte) {
      resumo.interrompidoPorPrazo = true
      break
    }
    const linhas: LinhaRegua[] = await db.$queryRaw<LinhaRegua[]>(Prisma.sql`
      SELECT s."id" AS "subId", o."id" AS "orgId", o."nome" AS "empresa", o."contatoEmail", o."createdAt" AS "orgCreatedAt",
             s."planoId", s."status", s."trialStartedAt", s."trialEndsAt", s."currentPeriodEnd", s."graceEndsAt",
             s."suspendedMode", s."limitedSince", s."limiteUsuariosPorLoja", s."cortesiaAte",
             s."precoContratadoCentavos", s."provedorSubscriptionId", s."cancelAtPeriodEnd",
             now() AS "agora"
        FROM "subscriptions" s
        JOIN "organizations" o ON o."id" = s."organizationId"
       WHERE (
               s."status" = 'trialing'
            OR (s."status" = 'trial_expired' AND s."trialEndsAt" IS NOT NULL AND s."trialEndsAt" >= ${refTempoSql} - interval '6 days')
            OR (s."status" = 'active' AND s."cancelAtPeriodEnd" = false AND s."currentPeriodEnd" IS NOT NULL
                AND s."currentPeriodEnd" > ${refTempoSql} AND s."currentPeriodEnd" <= ${refTempoSql} + interval '6 days')
            OR (s."status" = 'past_due' AND s."cancelAtPeriodEnd" = false)
             )
         AND (${cursorId}::text IS NULL OR s."id" > ${cursorId}::text)
       ORDER BY s."id" ASC
       LIMIT ${loteOrgs}::int`)

    if (linhas.length === 0) break
    cursorId = linhas[linhas.length - 1].subId

    const orgIds = linhas.map((l) => l.orgId)
    const [prefs, boasVindasCadastro] = await Promise.all([
      db.communicationPreference.findMany({
        where: { organizationId: { in: orgIds }, canal: "email", habilitado: false },
        select: { organizationId: true, categoria: true },
      }),
      db.notificationOutbox.findMany({
        where: {
          organizationId: { in: orgIds },
          canal: "email",
          modelo: "saas.cadastro.boas_vindas",
        },
        select: { organizationId: true },
      }),
    ])
    const desabilitadas = new Set(prefs.map((p) => `${p.organizationId}:${p.categoria}`))
    const jaTemBoasVindasCadastro = new Set(boasVindasCadastro.map((b) => b.organizationId).filter(Boolean))

    for (const l of linhas) {
      if (relogio() >= prazoAte) {
        resumo.interrompidoPorPrazo = true
        break
      }
      resumo.organizacoesAvaliadas += 1
      const agora = opcoes.agoraOverride ?? l.agora
      const destino = l.contatoEmail.trim().toLowerCase()
      if (!destino.includes("@")) continue

      const candidatos = avaliarMarcosTemporais(
        { id: l.orgId, nome: l.empresa, createdAt: l.orgCreatedAt },
        {
          id: l.subId,
          planoId: l.planoId,
          status: l.status,
          trialStartedAt: l.trialStartedAt,
          trialEndsAt: l.trialEndsAt,
          currentPeriodEnd: l.currentPeriodEnd,
          graceEndsAt: l.graceEndsAt,
          suspendedMode: l.suspendedMode,
          limitedSince: l.limitedSince,
          limiteUsuariosPorLoja: l.limiteUsuariosPorLoja,
          cortesiaAte: l.cortesiaAte,
          precoContratadoCentavos: l.precoContratadoCentavos,
          provedorSubscriptionId: l.provedorSubscriptionId,
          cancelAtPeriodEnd: l.cancelAtPeriodEnd,
        },
        agora,
        ambiente,
      )

      for (const c of candidatos) {
        // Evita duplicar boas-vindas quando o cadastro self-service já enfileirou `saas.cadastro.boas_vindas` (P2-13).
        if (c.modelo === "saas.regua.boas_vindas" && jaTemBoasVindasCadastro.has(l.orgId)) {
          resumo.suprimidosNaOrigem += 1
          continue
        }

        const catOpcional = categoriaOpcionalDoModelo(c.modelo)
        const prefAtiva = catOpcional ? !desabilitadas.has(`${l.orgId}:${catOpcional}`) : true

        const decisao = avaliarElegibilidadePura({
          modelo: c.modelo,
          destino,
          dados: c.dados,
          agora,
          ambienteAtual: ambiente,
          organizacao: {
            id: l.orgId,
            contatoEmail: destino,
            temMembroAtivoComDestino: true,
            destinatarioPertenceAMembroRevogado: false,
          },
          assinatura: {
            organizationId: l.orgId,
            planoId: l.planoId,
            status: l.status,
            trialEndsAt: l.trialEndsAt,
            currentPeriodEnd: l.currentPeriodEnd,
            graceEndsAt: l.graceEndsAt,
            suspendedMode: l.suspendedMode,
            limitedSince: l.limitedSince,
            limiteUsuariosPorLoja: l.limiteUsuariosPorLoja,
            cortesiaAte: l.cortesiaAte,
            provedorSubscriptionId: l.provedorSubscriptionId,
            cancelAtPeriodEnd: l.cancelAtPeriodEnd,
          },
          cobrancaStatus: null,
          temCobrancaEmAbertoOuVencida: l.status === "past_due",
          categoriaOpcionalHabilitada: prefAtiva,
        })

        if (!decisao.elegivel) {
          resumo.suprimidosNaOrigem += 1
          continue
        }

        const enq = await enfileirarNotificacao(db, {
          dedupeKey: c.dedupeKey,
          canal: "email",
          modelo: c.modelo,
          destino,
          organizationId: l.orgId,
          dados: c.dados,
        })
        if (enq.criada) resumo.emailsDeReguaEnfileirados += 1
      }
    }

    if (linhas.length < loteOrgs) break
  }

  return resumo
}
