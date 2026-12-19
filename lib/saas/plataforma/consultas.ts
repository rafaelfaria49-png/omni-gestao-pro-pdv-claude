import "server-only"
import { Prisma, type PrismaClient } from "@/generated/prisma"
import { resolverEntitlement } from "@/lib/saas/entitlement"
import { obterPlanoSaas } from "@/lib/saas/planos"
import { calcularPrecoEfetivoAssinatura, montarDescontoDeColunas } from "@/lib/saas/preco-comercial"
import { resolverAmbienteCobranca } from "@/lib/saas/billing/ambiente"
import { mascararEmail } from "@/lib/saas/cadastro/servico"
import { resolveStoreModules } from "@/lib/auth/access-policy"
import type {
  AlertaConciliacao,
  AuditoriaPlataformaItem,
  CategoriaPendencia,
  ClienteComercialResumo,
  CobrancaOrganizacaoItem,
  DetalheClienteComercial,
  FiltroClientesPlataforma,
  ModoAcessoEfetivo,
  OrigemOrganizacao,
  PendenciaComercial,
  PeriodoVisaoGeral,
  RespostaPaginada,
  ResumoVisaoGeralComercial,
  SituacaoComercial,
} from "@/components/platform/comercial/contratos"

/**
 * Serviços de leitura real do Painel Administrativo Comercial (OMNI-SAAS-004B §3, §6 e §10).
 *
 * Regras de integridade:
 * - Projeções explícitas e DTOs mínimos: NUNCA retorna objetos Prisma completos, `password`,
 *   `senhaHash`, `tokenHash`, `dados.linkCifrado`, payload bruto de webhook ou dados de cartão.
 * - Relógio do banco (`now()`) + `resolverEntitlement` como fonte única do estado efetivo
 *   (não confia apenas no status materializado quando o cron atrasou).
 * - Ambientes estritamente separados: cobranças de `laboratorio`/`sandbox` nunca entram nos
 *   indicadores de `producao`.
 * - Teste gratuito e cortesia nunca entram em MRR nem em receita recebida.
 */

type Db = PrismaClient

export type AmbienteKpi = "laboratorio" | "sandbox" | "producao"

const SITUACOES_VALIDAS = new Set<SituacaoComercial>([
  "trialing",
  "trial_expired",
  "pending_payment",
  "active",
  "past_due",
  "canceled",
  "suspended",
])

export function resolverAmbienteKpiPadrao(env: Record<string, string | undefined> = process.env): AmbienteKpi {
  const amb = resolverAmbienteCobranca(env)
  if (amb.ok) return amb.ambiente.modo
  const pedido = (env.SAAS_COBRANCA_AMBIENTE ?? "").trim().toLowerCase()
  if (pedido === "laboratorio" || pedido === "sandbox") return pedido
  return "producao"
}

export function inicioDoPeriodo(agora: Date, periodo: PeriodoVisaoGeral): Date {
  if (periodo === "mes_atual") {
    // Alinha o início do mês civil ao fuso America/Sao_Paulo (UTC-3 = 03:00:00Z do dia 1).
    const sp = new Date(agora.getTime() - 3 * 3_600_000)
    return new Date(Date.UTC(sp.getUTCFullYear(), sp.getUTCMonth(), 1, 3, 0, 0, 0))
  }
  const dias = periodo === "7d" ? 7 : periodo === "90d" ? 90 : 30
  return new Date(agora.getTime() - dias * 86_400_000)
}

export function mascararDocumento(doc: string | null | undefined): string | null {
  if (!doc) return null
  const dig = doc.replace(/\D/g, "")
  if (dig.length === 11) return `${dig.slice(0, 3)}.***.***-${dig.slice(-2)}`
  if (dig.length === 14) return `${dig.slice(0, 2)}.***.***/${dig.slice(8, 12)}-${dig.slice(-2)}`
  return "***"
}

function mascararDestinoNotificacao(destino: string, canal: string): string {
  if (canal === "email" && destino.includes("@")) return mascararEmail(destino)
  if (canal === "whatsapp") {
    const dig = destino.replace(/\D/g, "")
    if (dig.length >= 6) return `+${dig.slice(0, 4)}****${dig.slice(-4)}`
    return "***"
  }
  return destino.slice(0, 80)
}

function mapearOrigem(origem: string): OrigemOrganizacao {
  if (origem === "self_service") return "self_service"
  if (origem === "legado_migrado") return "piloto_vinculado"
  return "assistido"
}

function normalizarSituacao(s: string): SituacaoComercial {
  return SITUACOES_VALIDAS.has(s as SituacaoComercial) ? (s as SituacaoComercial) : "trial_expired"
}

/**
 * Deriva a situação comercial EFETIVA com base nas datas e no relógio do banco (`agora`),
 * sem depender do cron ter materializado a transição ainda.
 */
export function derivarSituacaoEfetiva(
  sub: {
    status: string
    trialEndsAt: Date | null
    graceEndsAt: Date | null
    currentPeriodEnd: Date | null
  },
  agora: Date,
): SituacaoComercial {
  const base = normalizarSituacao(sub.status)
  const agoraMs = agora.getTime()
  if (base === "trialing") {
    if (!sub.trialEndsAt) return "trial_expired"
    if (sub.trialEndsAt.getTime() <= agoraMs) {
      const contratado = sub.graceEndsAt !== null && sub.graceEndsAt.getTime() > sub.trialEndsAt.getTime()
      if (contratado) return "past_due"
      return "trial_expired"
    }
    return "trialing"
  }
  if (base === "active") {
    if (sub.graceEndsAt && sub.graceEndsAt.getTime() <= agoraMs) return "past_due"
    return "active"
  }
  return base
}

/** Assinatura está efetivamente em carência (ainda plena pela janela `graceEndsAt`, após vencimento). */
export function assinaturaEmCarencia(
  sub: { status: string; trialEndsAt: Date | null; graceEndsAt: Date | null; currentPeriodEnd: Date | null },
  agora: Date,
): boolean {
  const agoraMs = agora.getTime()
  if (sub.status === "past_due") {
    return sub.graceEndsAt !== null && sub.graceEndsAt.getTime() > agoraMs
  }
  if (sub.status === "active" && sub.currentPeriodEnd && sub.graceEndsAt) {
    return sub.currentPeriodEnd.getTime() <= agoraMs && sub.graceEndsAt.getTime() > agoraMs
  }
  if (sub.status === "trialing" && sub.trialEndsAt && sub.graceEndsAt) {
    return (
      sub.trialEndsAt.getTime() <= agoraMs &&
      sub.graceEndsAt.getTime() > sub.trialEndsAt.getTime() &&
      sub.graceEndsAt.getTime() > agoraMs
    )
  }
  return false
}

/** Assinatura efetivamente adimplente (entra no MRR contratado). Cortesia nunca transforma inadimplente/teste em paga. */
export function assinaturaEfetivamenteAdimplente(
  sub: { status: string; graceEndsAt: Date | null },
  agora: Date,
): boolean {
  if (sub.status !== "active") return false
  if (sub.graceEndsAt && sub.graceEndsAt.getTime() <= agora.getTime()) return false
  return true
}

/** Conta com acesso pleno exclusivamente por cortesia vigente (não é assinatura ativa adimplente). */
export function acessoSomentePorCortesia(
  sub: { status: string; cortesiaAte: Date | null; graceEndsAt: Date | null; trialEndsAt: Date | null },
  agora: Date,
): boolean {
  if (sub.status === "suspended") return false
  if (!sub.cortesiaAte || sub.cortesiaAte.getTime() <= agora.getTime()) return false
  return !assinaturaEfetivamenteAdimplente(sub, agora)
}

async function lerAgoraBanco(db: Db): Promise<Date> {
  const [{ agora }] = await db.$queryRaw<{ agora: Date }[]>(Prisma.sql`SELECT now() AS "agora"`)
  return agora
}

/**
 * 1) GET /api/platform/saas/resumo
 * Calcula todos os indicadores comerciais reais usando relógio do banco e ambiente isolado.
 */
export async function consultarResumoComercial(
  db: Db,
  opcoes: { periodo: PeriodoVisaoGeral; ambiente?: AmbienteKpi },
): Promise<ResumoVisaoGeralComercial> {
  const agora = await lerAgoraBanco(db)
  const inicio = inicioDoPeriodo(agora, opcoes.periodo)
  const em48h = new Date(agora.getTime() + 48 * 3_600_000)
  const ambiente = opcoes.ambiente ?? resolverAmbienteKpiPadrao()

  const [orgs, cobrancasPeriodo, cobrancasAbertas, historicoPeriodo] = await Promise.all([
    db.organization.findMany({
      select: {
        id: true,
        createdAt: true,
        subscription: {
          select: {
            status: true,
            statusAntesSuspensao: true,
            trialStartedAt: true,
            trialEndsAt: true,
            currentPeriodEnd: true,
            graceEndsAt: true,
            cortesiaAte: true,
            suspendedMode: true,
            limitedSince: true,
            precoContratadoCentavos: true,
            precoPersonalizadoPorLojaCentavos: true,
            descontoTipo: true,
            descontoValor: true,
            descontoEscopo: true,
            descontoValidoAte: true,
            provedorSubscriptionId: true,
            provedorAmbiente: true,
            planoId: true,
            planoVersao: true,
            limiteUsuariosPorLoja: true,
          },
        },
        _count: { select: { stores: true } },
      },
    }),
    db.$queryRaw<{ status: string; valorCentavos: number }[]>(Prisma.sql`
      SELECT "status", "valorCentavos"
        FROM "billing_charges"
       WHERE "ambiente" = ${ambiente}
         AND (
           ("status" = 'paga' AND "pagoEm" >= ${inicio} AND "pagoEm" <= ${agora})
           OR ("status" IN ('estornada', 'estorno_parcial', 'contestada') AND COALESCE("estornadoEm", "updatedAt") >= ${inicio} AND COALESCE("estornadoEm", "updatedAt") <= ${agora})
         )`),
    db.$queryRaw<{ total: bigint | number }[]>(Prisma.sql`
      SELECT COALESCE(SUM("valorCentavos"), 0)::bigint AS "total"
        FROM "billing_charges"
       WHERE "ambiente" = ${ambiente}
         AND "status" IN ('pendente', 'vencida')`),
    db.$queryRaw<{ de: string | null; para: string }[]>(Prisma.sql`
      SELECT h."de", h."para"
        FROM "subscription_history" h
        JOIN "subscriptions" s ON s."id" = h."subscriptionId"
       WHERE h."createdAt" >= ${inicio} AND h."createdAt" <= ${agora}
         AND (s."provedorAmbiente" IS NULL OR s."provedorAmbiente" = ${ambiente})`),
  ])

  let totalOrganizacoesAmbiente = 0
  let novosCadastrosPeriodo = 0
  let testesAtivos = 0
  let testesProximosVencimento48h = 0
  let testesVencidos = 0
  let assinaturasContratadas = 0
  let assinaturasAtivas = 0
  let assinaturasEmCarencia = 0
  let acessoPorCortesia = 0
  let pagamentosPendentes = 0
  let inadimplentes = 0
  let assinaturasCanceladas = 0
  let assinaturasSuspensas = 0
  let mrrContratadoCentavos = 0
  let coorteTestesEncerrados = 0
  let coorteConvertidosAtivos = 0

  for (const org of orgs) {
    const sub = org.subscription
    // Isolamento estrito de ambientes (P1-5): organizações vinculadas a outro provedorAmbiente
    // (ex.: laboratorio/sandbox quando consultando producao) não contaminam contagens nem MRR.
    if (sub?.provedorAmbiente && sub.provedorAmbiente !== ambiente) continue

    totalOrganizacoesAmbiente += 1
    if (org.createdAt.getTime() >= inicio.getTime()) novosCadastrosPeriodo += 1
    if (!sub) continue

    if (sub.provedorSubscriptionId) {
      assinaturasContratadas += 1
    }
    if (acessoSomentePorCortesia(sub, agora)) {
      acessoPorCortesia += 1
    }

    const situacaoEfetiva = derivarSituacaoEfetiva(sub, agora)
    const emCarencia = assinaturaEmCarencia(sub, agora)
    if (emCarencia) assinaturasEmCarencia += 1

    const plano = obterPlanoSaas(sub.planoId, sub.planoVersao)
    const valorEfetivo = sub.provedorSubscriptionId
      ? sub.precoContratadoCentavos
      : calcularPrecoEfetivoAssinatura({
          precoPlanoPorLojaCentavos: plano?.precoMensalCentavos ?? sub.precoContratadoCentavos,
          lojas: Math.max(1, org._count.stores),
          precoPersonalizadoPorLojaCentavos: sub.precoPersonalizadoPorLojaCentavos,
          desconto: montarDescontoDeColunas(sub),
          agora,
        }).valorFinalCentavos

    switch (situacaoEfetiva) {
      case "trialing":
        testesAtivos += 1
        if (sub.trialEndsAt && sub.trialEndsAt.getTime() > agora.getTime() && sub.trialEndsAt.getTime() <= em48h.getTime()) {
          testesProximosVencimento48h += 1
        }
        break
      case "trial_expired":
        testesVencidos += 1
        if (sub.trialStartedAt) coorteTestesEncerrados += 1
        break
      case "pending_payment":
        pagamentosPendentes += 1
        if (sub.trialStartedAt) coorteTestesEncerrados += 1
        break
      case "active":
        assinaturasAtivas += 1
        if (assinaturaEfetivamenteAdimplente(sub, agora)) {
          mrrContratadoCentavos += valorEfetivo
        }
        if (sub.trialStartedAt) {
          coorteTestesEncerrados += 1
          coorteConvertidosAtivos += 1
        }
        break
      case "past_due":
        inadimplentes += 1
        if (sub.trialStartedAt) coorteTestesEncerrados += 1
        break
      case "canceled":
        assinaturasCanceladas += 1
        if (sub.trialStartedAt) coorteTestesEncerrados += 1
        break
      case "suspended":
        assinaturasSuspensas += 1
        if (sub.trialStartedAt && (!sub.trialEndsAt || sub.trialEndsAt.getTime() <= agora.getTime())) {
          coorteTestesEncerrados += 1
        }
        break
    }
  }

  let receitaRecebidaPeriodoCentavos = 0
  let estornosEChargebacksCentavos = 0
  let estornosEChargebacksQtd = 0
  for (const c of cobrancasPeriodo) {
    if (c.status === "paga") receitaRecebidaPeriodoCentavos += Number(c.valorCentavos)
    else {
      estornosEChargebacksCentavos += Number(c.valorCentavos)
      estornosEChargebacksQtd += 1
    }
  }
  const valoresPendentesCentavos = Number(cobrancasAbertas[0]?.total ?? 0)

  let cancelamentosPeriodo = 0
  let reativacoesPeriodo = 0
  for (const h of historicoPeriodo) {
    if (h.para === "canceled" && h.de !== "canceled") cancelamentosPeriodo += 1
    if ((h.de === "canceled" || h.de === "suspended") && h.para === "active") reativacoesPeriodo += 1
  }

  const taxaConversaoPct =
    coorteTestesEncerrados > 0
      ? Number(((coorteConvertidosAtivos / coorteTestesEncerrados) * 100).toFixed(1))
      : null

  return {
    periodo: opcoes.periodo,
    atualizadoEm: agora.toISOString(),
    ambienteCobranca: ambiente,
    totalOrganizacoes: totalOrganizacoesAmbiente,
    novosCadastrosPeriodo,
    testesAtivos,
    testesProximosVencimento48h,
    testesVencidos,
    assinaturasContratadas,
    assinaturasAtivas,
    assinaturasEmCarencia,
    acessoPorCortesia,
    pagamentosPendentes,
    inadimplentes,
    assinaturasCanceladas,
    assinaturasSuspensas,
    mrrContratadoCentavos,
    receitaRecebidaPeriodoCentavos,
    valoresPendentesCentavos,
    estornosEChargebacksCentavos,
    estornosEChargebacksQtd,
    coorteTestesEncerrados,
    coorteConvertidosAtivos,
    taxaConversaoPct,
    cancelamentosPeriodo,
    reativacoesPeriodo,
  }
}

async function mapearAlertasPorOrganizacao(db: Db, orgIds: string[]): Promise<Map<string, { alerta: AlertaConciliacao; detalhe: string }>> {
  const mapa = new Map<string, { alerta: AlertaConciliacao; detalhe: string }>()
  if (orgIds.length === 0) return mapa

  const [opsIncertas, cobDivergentes, evRevisao] = await Promise.all([
    db.$queryRaw<{ organizationId: string; status: string; tipo: string; ultimoErro: string | null }[]>(Prisma.sql`
      SELECT "organizationId", "status", "tipo", "ultimoErro"
        FROM "billing_operations"
       WHERE "organizationId" = ANY(${orgIds}::text[])
         AND "status" IN ('desconhecida', 'revisao')
       ORDER BY "updatedAt" DESC`),
    db.$queryRaw<{ organizationId: string; divergencia: string | null; provedorChargeId: string }[]>(Prisma.sql`
      SELECT "organizationId", "divergencia", "provedorChargeId"
        FROM "billing_charges"
       WHERE "organizationId" = ANY(${orgIds}::text[])
         AND "status" = 'divergente'
       ORDER BY "updatedAt" DESC`),
    db.$queryRaw<{ organizationId: string; resultado: string | null }[]>(Prisma.sql`
      SELECT "organizationId", "resultado"
        FROM "billing_events"
       WHERE "organizationId" = ANY(${orgIds}::text[])
         AND "status" = 'revisao'
       ORDER BY "updatedAt" DESC`),
  ])

  for (const c of cobDivergentes) {
    if (!mapa.has(c.organizationId)) {
      mapa.set(c.organizationId, {
        alerta: "divergencia_conciliacao",
        detalhe: `Cobrança divergente (${c.divergencia ?? "divergencia"}): revisão manual necessária.`,
      })
    }
  }
  for (const e of evRevisao) {
    if (e.organizationId && !mapa.has(e.organizationId)) {
      mapa.set(e.organizationId, {
        alerta: "divergencia_conciliacao",
        detalhe: `Evento de cobrança marcado para revisão (${e.resultado ?? "revisao"}).`,
      })
    }
  }
  for (const op of opsIncertas) {
    if (!mapa.has(op.organizationId)) {
      mapa.set(op.organizationId, {
        alerta: op.status === "revisao" ? "divergencia_conciliacao" : "resultado_desconhecido",
        detalhe:
          op.status === "revisao"
            ? `Operação ${op.tipo} em revisão (${op.ultimoErro ?? "revisao"}).`
            : `Operação ${op.tipo} com resultado desconhecido aguardando conciliação segura.`,
      })
    }
  }
  return mapa
}

/**
 * 2) GET /api/platform/saas/clientes
 * Consulta paginada real com busca, filtro, ordenação e DTO mínimo.
 */
export async function listarClientesComerciais(
  db: Db,
  filtro: FiltroClientesPlataforma,
): Promise<RespostaPaginada<ClienteComercialResumo>> {
  const agora = await lerAgoraBanco(db)
  const termo = filtro.busca.trim().toLowerCase()

  const orgs = await db.organization.findMany({
    where: termo
      ? {
          OR: [
            { nome: { contains: termo, mode: "insensitive" } },
            { contatoEmail: { contains: termo, mode: "insensitive" } },
            { contatoWhatsapp: { contains: termo, mode: "insensitive" } },
            { id: { contains: termo, mode: "insensitive" } },
            { members: { some: { adminUser: { name: { contains: termo, mode: "insensitive" } } } } },
          ],
        }
      : undefined,
    select: {
      id: true,
      nome: true,
      contatoEmail: true,
      contatoWhatsapp: true,
      origem: true,
      createdAt: true,
      stores: { select: { id: true } },
      members: {
        where: { papel: { in: ["OWNER", "BILLING"] } },
        select: {
          papel: true,
          adminUser: { select: { name: true, email: true } },
        },
        orderBy: { createdAt: "asc" },
      },
      subscription: {
        select: {
          status: true,
          planoId: true,
          planoVersao: true,
          trialEndsAt: true,
          currentPeriodEnd: true,
          graceEndsAt: true,
          cortesiaAte: true,
          suspendedMode: true,
          limitedSince: true,
          precoContratadoCentavos: true,
          precoPersonalizadoPorLojaCentavos: true,
          descontoTipo: true,
          descontoValor: true,
          descontoEscopo: true,
          descontoValidoAte: true,
          provedorSubscriptionId: true,
          limiteUsuariosPorLoja: true,
        },
      },
    },
    take: 2000,
    orderBy: { createdAt: "desc" },
  })

  const orgIds = orgs.map((o) => o.id)
  const storeIds = orgs.flatMap((o) => o.stores.map((s) => s.id))
  const [alertas, usuariosPorOrg, ultimaAtividadePorLoja] = await Promise.all([
    mapearAlertasPorOrganizacao(db, orgIds),
    orgIds.length
      ? db.$queryRaw<{ organizationId: string; total: number }[]>(Prisma.sql`
          SELECT s."organizationId" AS "organizationId",
                 COUNT(DISTINCT u."id")::int AS "total"
            FROM "stores" s
            JOIN "admin_users" u
              ON u."active" = true
             AND u."accessScope" = 'STORE'
             AND (
               u."lojaId" = s."id"
               OR EXISTS (SELECT 1 FROM "admin_user_stores" aus WHERE aus."adminUserId" = u."id" AND aus."storeId" = s."id")
             )
           WHERE s."organizationId" = ANY(${orgIds}::text[])
           GROUP BY s."organizationId"`)
      : Promise.resolve([]),
    storeIds.length
      ? db.$queryRaw<{ storeId: string; ultima: Date | null }[]>(Prisma.sql`
          SELECT "storeId", MAX("at") AS "ultima"
            FROM "vendas"
           WHERE "storeId" = ANY(${storeIds}::text[])
           GROUP BY "storeId"`)
      : Promise.resolve([]),
  ])

  const mapaUsuariosOrg = new Map(usuariosPorOrg.map((u) => [u.organizationId, u.total]))
  const mapaAtividade = new Map(ultimaAtividadePorLoja.map((a) => [a.storeId, a.ultima]))

  const itensBrutos: ClienteComercialResumo[] = orgs.map((o) => {
    const sub = o.subscription
    const situacao = sub ? derivarSituacaoEfetiva(sub, agora) : "trial_expired"
    const entitlement = resolverEntitlement({ organizationId: o.id }, sub ? { ...sub, organizationId: o.id } : null, agora)
    const plano = sub ? obterPlanoSaas(sub.planoId, sub.planoVersao) : null
    const owner = o.members.find((m) => m.papel === "OWNER") ?? o.members[0]
    const qtdLojas = o.stores.length
    const usuariosUtilizados = mapaUsuariosOrg.get(o.id) ?? 0
    const limitePorLoja = sub?.limiteUsuariosPorLoja ?? 2
    const usuariosLimite = Math.max(qtdLojas, 1) * limitePorLoja
    let ultimaAtiv: Date | null = null
    for (const s of o.stores) {
      const u = mapaAtividade.get(s.id) ?? null
      if (u && (!ultimaAtiv || u.getTime() > ultimaAtiv.getTime())) ultimaAtiv = u
    }
    const alertaObj = alertas.get(o.id)
    const proximaMensalidade =
      sub?.currentPeriodEnd ??
      (sub?.status === "pending_payment" ? agora : sub?.trialEndsAt ?? null)
    const valorEfetivo = !sub
      ? 0
      : sub.provedorSubscriptionId
        ? sub.precoContratadoCentavos
        : calcularPrecoEfetivoAssinatura({
            precoPlanoPorLojaCentavos: plano?.precoMensalCentavos ?? sub.precoContratadoCentavos,
            lojas: Math.max(1, qtdLojas),
            precoPersonalizadoPorLojaCentavos: sub.precoPersonalizadoPorLojaCentavos,
            desconto: montarDescontoDeColunas(sub),
            agora,
          }).valorFinalCentavos

    return {
      organizationId: o.id,
      protocolo: `ORG-${o.id.slice(-8).toUpperCase()}`,
      empresa: o.nome,
      titular: owner?.adminUser.name || "—",
      email: o.contatoEmail,
      telefone: o.contatoWhatsapp,
      cadastradoEm: o.createdAt.toISOString(),
      situacao,
      alertaConciliacao: alertaObj?.alerta ?? "nenhum",
      modoEfetivo: entitlement.modo as ModoAcessoEfetivo,
      planoId: sub?.planoId ?? "vendas-e-estoque",
      planoNome: plano?.nome ?? sub?.planoId ?? "Vendas e Estoque",
      quantidadeLojas: qtdLojas,
      usuariosUtilizados,
      usuariosLimite,
      trialEndsAt: sub?.trialEndsAt?.toISOString() ?? null,
      proximaMensalidadeEm: proximaMensalidade?.toISOString() ?? null,
      valorContratadoCentavos: valorEfetivo,
      ultimaAtividadeEm: ultimaAtiv?.toISOString() ?? null,
      cortesiaAte: sub?.cortesiaAte?.toISOString() ?? null,
      origem: mapearOrigem(o.origem),
    }
  })

  const filtrados = itensBrutos.filter((c) => {
    if (filtro.situacao !== "todas" && c.situacao !== filtro.situacao) return false
    if (filtro.alertaConciliacao !== "todos" && c.alertaConciliacao !== filtro.alertaConciliacao) return false
    if (!termo) return true
    return (
      c.empresa.toLowerCase().includes(termo) ||
      c.titular.toLowerCase().includes(termo) ||
      c.email.toLowerCase().includes(termo) ||
      c.telefone.toLowerCase().includes(termo) ||
      c.protocolo.toLowerCase().includes(termo) ||
      c.organizationId.toLowerCase().includes(termo)
    )
  })

  const fator = filtro.direcao === "asc" ? 1 : -1
  const refVenc = (c: ClienteComercialResumo) => {
    const r = c.proximaMensalidadeEm ?? c.trialEndsAt
    return r ? new Date(r).getTime() : Number.MAX_SAFE_INTEGER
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
        return (refVenc(a) - refVenc(b)) * fator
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
 * 3) GET /api/platform/saas/clientes/:organizationId
 * Retorna DTO completo e sanitizado para as 8 abas do Detalhe do Cliente.
 */
export async function obterDetalheClienteComercial(
  db: Db,
  organizationId: string,
): Promise<DetalheClienteComercial | null> {
  const agora = await lerAgoraBanco(db)
  const org = await db.organization.findUnique({
    where: { id: organizationId },
    select: {
      id: true,
      nome: true,
      documento: true,
      contatoEmail: true,
      contatoWhatsapp: true,
      origem: true,
      createdAt: true,
      stores: {
        select: {
          id: true,
          name: true,
          profile: true,
          moduleAccess: true,
          createdAt: true,
        },
        orderBy: { createdAt: "asc" },
      },
      members: {
        select: {
          adminUserId: true,
          papel: true,
        },
      },
      subscription: {
        select: {
          id: true,
          status: true,
          statusAntesSuspensao: true,
          suspendedMode: true,
          suspendedReason: true,
          version: true,
          geracaoCobranca: true,
          planoId: true,
          planoVersao: true,
          precoContratadoCentavos: true,
          precoPersonalizadoPorLojaCentavos: true,
          descontoTipo: true,
          descontoValor: true,
          descontoEscopo: true,
          descontoValidoAte: true,
          descontoMotivo: true,
          limiteUsuariosPorLoja: true,
          metodoPagamento: true,
          provedor: true,
          provedorAmbiente: true,
          provedorSubscriptionId: true,
          trialStartedAt: true,
          trialEndsAt: true,
          currentPeriodStart: true,
          currentPeriodEnd: true,
          graceEndsAt: true,
          cortesiaAte: true,
          limitedSince: true,
          canceledAt: true,
          cancelAtPeriodEnd: true,
          ultimaConciliacaoEm: true,
          history: {
            select: { id: true, de: true, para: true, motivo: true, ator: true, versao: true, createdAt: true },
            orderBy: { createdAt: "desc" },
            take: 50,
          },
          charges: {
            select: {
              id: true,
              provedorChargeId: true,
              provedor: true,
              ambiente: true,
              metodo: true,
              valorCentavos: true,
              moeda: true,
              status: true,
              venceEm: true,
              pagoEm: true,
              reconsultadaEm: true,
              divergencia: true,
            },
            orderBy: { venceEm: "desc" },
            take: 50,
          },
        },
      },
      notifications: {
        select: {
          id: true,
          modelo: true,
          canal: true,
          status: true,
          destino: true,
          dedupeKey: true,
          agendadoPara: true,
          tentativas: true,
          maxTentativas: true,
          ultimoErro: true,
          ultimoErroTipo: true,
          suprimidoMotivo: true,
          origemNotificacaoId: true,
          createdAt: true,
          updatedAt: true,
        },
        orderBy: { updatedAt: "desc" },
        take: 50,
      },
    },
  })

  if (!org || !org.subscription) return null
  const sub = org.subscription
  const storeIds = org.stores.map((s) => s.id)
  const papelPorUsuario = new Map(org.members.map((m) => [m.adminUserId, m.papel]))

  const [alertas, usuariosRaw, usoRaw, auditoriaRaw] = await Promise.all([
    mapearAlertasPorOrganizacao(db, [org.id]),
    storeIds.length
      ? db.adminUser.findMany({
          where: {
            OR: [
              { lojaId: { in: storeIds } },
              { adminUserStores: { some: { storeId: { in: storeIds } } } },
            ],
            accessScope: "STORE",
          },
          select: {
            id: true,
            name: true,
            email: true,
            role: true,
            lojaId: true,
            active: true,
            adminUserStores: { select: { storeId: true } },
            adminSessions: { select: { createdAt: true }, orderBy: { createdAt: "desc" }, take: 1 },
          },
          orderBy: { createdAt: "asc" },
          take: 100,
        })
      : Promise.resolve([]),
    storeIds.length
      ? db.$queryRaw<{ v7: number; v30: number; caixasAbertos: number }[]>(Prisma.sql`
          SELECT
            (SELECT COUNT(*)::int FROM "vendas" WHERE "storeId" = ANY(${storeIds}::text[]) AND "at" >= now() - interval '7 days') AS "v7",
            (SELECT COUNT(*)::int FROM "vendas" WHERE "storeId" = ANY(${storeIds}::text[]) AND "at" >= now() - interval '30 days') AS "v30",
            (SELECT COUNT(*)::int FROM "sessoes_caixa" WHERE "storeId" = ANY(${storeIds}::text[]) AND "status" = 'ABERTA') AS "caixasAbertos"`)
      : Promise.resolve([{ v7: 0, v30: 0, caixasAbertos: 0 }]),
    db.platformAuditLog.findMany({
      where: { organizationId: org.id },
      select: { id: true, acao: true, atorId: true, motivo: true, antes: true, depois: true, createdAt: true },
      orderBy: { createdAt: "desc" },
      take: 50,
    }),
  ])

  const atorIds = [...new Set(auditoriaRaw.map((a) => a.atorId))]
  const [atores, papeisAtores] = atorIds.length
    ? await Promise.all([
        db.adminUser.findMany({ where: { id: { in: atorIds } }, select: { id: true, name: true } }),
        db.platformOperatorRole.findMany({ where: { adminUserId: { in: atorIds } }, select: { adminUserId: true, papel: true } }),
      ])
    : [[], []]
  const nomeAtor = new Map(atores.map((a) => [a.id, a.name]))
  const papelAtor = new Map(papeisAtores.map((p) => [p.adminUserId, p.papel]))

  const nomeLojaPorId = new Map(org.stores.map((s) => [s.id, s.name]))
  const usuariosAtivosPorLoja = new Map<string, number>()
  let ultimoLoginIso: string | null = null
  let ultimoLoginMs = 0

  const usuarios = usuariosRaw.map((u) => {
    const lojasDoUsuario = u.adminUserStores.length
      ? u.adminUserStores.map((x) => x.storeId).filter((id) => nomeLojaPorId.has(id))
      : u.lojaId && nomeLojaPorId.has(u.lojaId)
        ? [u.lojaId]
        : []
    if (u.active) {
      for (const sid of lojasDoUsuario) {
        usuariosAtivosPorLoja.set(sid, (usuariosAtivosPorLoja.get(sid) ?? 0) + 1)
      }
    }
    const ul = u.adminSessions[0]?.createdAt ?? null
    if (ul && ul.getTime() > ultimoLoginMs) {
      ultimoLoginMs = ul.getTime()
      ultimoLoginIso = ul.toISOString()
    }
    const papelOrg = papelPorUsuario.get(u.id)
    const roleNorm = (["ADMIN", "GERENTE", "OPERADOR", "CAIXA"].includes(u.role) ? u.role : "OPERADOR") as
      | "ADMIN"
      | "GERENTE"
      | "OPERADOR"
      | "CAIXA"

    return {
      userId: u.id,
      nome: u.name,
      email: u.email,
      role: roleNorm,
      papelOrganizacao: (papelOrg === "OWNER" || papelOrg === "BILLING" ? papelOrg : papelOrg === "MEMBER" ? "MEMBRO" : null) as
        | "OWNER"
        | "BILLING"
        | "MEMBRO"
        | null,
      lojaNome: lojasDoUsuario.map((sid) => nomeLojaPorId.get(sid) ?? sid).join(", ") || "—",
      ativo: u.active,
      ultimoLoginEm: ul?.toISOString() ?? null,
    }
  })

  const owner = usuarios.find((u) => u.papelOrganizacao === "OWNER") ?? usuarios[0]
  const entitlement = resolverEntitlement({ organizationId: org.id }, { ...sub, organizationId: org.id }, agora)
  const situacaoEfetiva = derivarSituacaoEfetiva(sub, agora)
  const plano = obterPlanoSaas(sub.planoId, sub.planoVersao)
  const alertaObj = alertas.get(org.id)
  const usuariosUtilizados = usuarios.filter((u) => u.ativo).length
  const usuariosLimite = Math.max(org.stores.length, 1) * sub.limiteUsuariosPorLoja

  const cobrancas: CobrancaOrganizacaoItem[] = sub.charges.map((c) => ({
    chargeId: c.id,
    referenciaCurta: c.provedorChargeId.slice(0, 28),
    metodo: (c.metodo === "pix" || c.metodo === "cartao" ? c.metodo : "indefinido") as "pix" | "cartao" | "indefinido",
    valorCentavos: c.valorCentavos,
    moeda: "BRL",
    status: c.status as CobrancaOrganizacaoItem["status"],
    venceEm: c.venceEm.toISOString(),
    pagoEm: c.pagoEm?.toISOString() ?? null,
    reconsultadaEm: c.reconsultadaEm.toISOString(),
    divergencia: c.divergencia,
    sintetica: c.ambiente === "laboratorio" || c.provedor === "laboratorio",
  }))

  const auditoria: AuditoriaPlataformaItem[] = auditoriaRaw.map((a) => ({
    id: a.id,
    acao: a.acao,
    atorNome: nomeAtor.get(a.atorId) ?? a.atorId,
    atorPapel: a.atorId.startsWith("sistema")
      ? "SISTEMA"
      : papelAtor.get(a.atorId) === "PLATFORM_SUPORTE"
        ? "PLATFORM_SUPORTE"
        : "PLATFORM_ADMIN",
    motivo: a.motivo,
    resumoMudanca: resumirMudancaAuditoria(a.antes, a.depois),
    criadoEm: a.createdAt.toISOString(),
  }))

  const calcPrecoDetalhe = calcularPrecoEfetivoAssinatura({
    precoPlanoPorLojaCentavos: plano?.precoMensalCentavos ?? sub.precoContratadoCentavos,
    lojas: Math.max(1, org.stores.length),
    precoPersonalizadoPorLojaCentavos: sub.precoPersonalizadoPorLojaCentavos,
    desconto: montarDescontoDeColunas(sub),
    agora,
  })
  const valorEfetivoDetalhe = sub.provedorSubscriptionId ? sub.precoContratadoCentavos : calcPrecoDetalhe.valorFinalCentavos

  return {
    cliente: {
      organizationId: org.id,
      protocolo: `ORG-${org.id.slice(-8).toUpperCase()}`,
      empresa: org.nome,
      titular: owner?.nome ?? "—",
      email: org.contatoEmail,
      telefone: org.contatoWhatsapp,
      cadastradoEm: org.createdAt.toISOString(),
      situacao: situacaoEfetiva,
      alertaConciliacao: alertaObj?.alerta ?? "nenhum",
      modoEfetivo: entitlement.modo as ModoAcessoEfetivo,
      planoId: sub.planoId,
      planoNome: plano?.nome ?? sub.planoId,
      quantidadeLojas: org.stores.length,
      usuariosUtilizados,
      usuariosLimite,
      trialEndsAt: sub.trialEndsAt?.toISOString() ?? null,
      proximaMensalidadeEm: (sub.currentPeriodEnd ?? sub.trialEndsAt)?.toISOString() ?? null,
      valorContratadoCentavos: valorEfetivoDetalhe,
      ultimaAtividadeEm: ultimoLoginIso,
      cortesiaAte: sub.cortesiaAte?.toISOString() ?? null,
      origem: mapearOrigem(org.origem),
    },
    documentoMascarado: mascararDocumento(org.documento),
    usoAgregado: {
      vendasUltimos7Dias: usoRaw[0]?.v7 ?? 0,
      vendasUltimos30Dias: usoRaw[0]?.v30 ?? 0,
      ultimoLoginEm: ultimoLoginIso,
      caixasAbertosAgora: usoRaw[0]?.caixasAbertos ?? 0,
    },
    lojas: org.stores.map((s) => ({
      storeId: s.id,
      nome: s.name,
      ramo: s.profile || "Comércio",
      usuariosAtivos: usuariosAtivosPorLoja.get(s.id) ?? 0,
      usuariosLimite: sub.limiteUsuariosPorLoja,
      modulosAtivos: resolveStoreModules(s.moduleAccess),
      criadaEm: s.createdAt.toISOString(),
    })),
    usuarios,
    assinatura: {
      subscriptionId: sub.id,
      status: situacaoEfetiva,
      statusAntesSuspensao: sub.statusAntesSuspensao ? normalizarSituacao(sub.statusAntesSuspensao) : null,
      suspendedMode: (sub.suspendedMode === "limitado" || sub.suspendedMode === "bloqueado" ? sub.suspendedMode : null),
      suspendedReason: sub.suspendedReason,
      modoEfetivo: entitlement.modo as ModoAcessoEfetivo,
      motivoModo: entitlement.motivo,
      versao: sub.version,
      geracaoCobranca: sub.geracaoCobranca,
      planoId: sub.planoId,
      planoNome: plano?.nome ?? sub.planoId,
      precoPorLojaCentavos: sub.precoPersonalizadoPorLojaCentavos ?? plano?.precoMensalCentavos ?? sub.precoContratadoCentavos,
      precoContratadoCentavos: valorEfetivoDetalhe,
      precoPersonalizadoPorLojaCentavos: sub.precoPersonalizadoPorLojaCentavos,
      descontoTipo: (sub.descontoTipo === "percentual" || sub.descontoTipo === "valor_fixo_centavos" ? sub.descontoTipo : null),
      descontoValor: sub.descontoValor,
      descontoEscopo: (sub.descontoEscopo === "por_loja" || sub.descontoEscopo === "total_assinatura" ? sub.descontoEscopo : null),
      descontoValidoAte: sub.descontoValidoAte?.toISOString() ?? null,
      descontoMotivo: sub.descontoMotivo,
      provedorSubscriptionIdAtiva: Boolean(sub.provedorSubscriptionId),
      metodoPagamento: (sub.metodoPagamento === "pix" || sub.metodoPagamento === "cartao" ? sub.metodoPagamento : null),
      provedor: (sub.provedor === "asaas" || sub.provedor === "laboratorio" ? sub.provedor : null),
      provedorAmbiente: (sub.provedorAmbiente === "laboratorio" || sub.provedorAmbiente === "sandbox" || sub.provedorAmbiente === "producao" ? sub.provedorAmbiente : null),
      trialStartedAt: sub.trialStartedAt?.toISOString() ?? null,
      trialEndsAt: sub.trialEndsAt?.toISOString() ?? null,
      currentPeriodStart: sub.currentPeriodStart?.toISOString() ?? null,
      currentPeriodEnd: sub.currentPeriodEnd?.toISOString() ?? null,
      graceEndsAt: sub.graceEndsAt?.toISOString() ?? null,
      cortesiaAte: sub.cortesiaAte?.toISOString() ?? null,
      limitedSince: sub.limitedSince?.toISOString() ?? null,
      canceledAt: sub.canceledAt?.toISOString() ?? null,
      cancelAtPeriodEnd: sub.cancelAtPeriodEnd,
      ultimaConciliacaoEm: sub.ultimaConciliacaoEm?.toISOString() ?? null,
      alertaConciliacao: alertaObj?.alerta ?? "nenhum",
      detalheAlertaConciliacao: alertaObj?.detalhe ?? null,
    },
    cobrancas,
    historico: sub.history.map((h) => ({
      id: h.id,
      de: h.de ?? "novo",
      para: h.para,
      motivo: h.motivo,
      ator: h.ator,
      versao: h.versao,
      criadoEm: h.createdAt.toISOString(),
    })),
    notificacoes: org.notifications.map((n) => ({
      id: n.id,
      modelo: n.modelo,
      canal: (n.canal === "email" || n.canal === "whatsapp" ? n.canal : "interno") as "email" | "interno" | "whatsapp",
      status: n.status as DetalheClienteComercial["notificacoes"][number]["status"],
      destinoMascarado: mascararDestinoNotificacao(n.destino, n.canal),
      tentativas: n.tentativas,
      maxTentativas: n.maxTentativas,
      ultimoErroCurto: n.ultimoErro ? n.ultimoErro.slice(0, 120) : null,
      ultimoErroTipo: (n.ultimoErroTipo === "transitorio" || n.ultimoErroTipo === "permanente" || n.ultimoErroTipo === "desconhecido"
        ? n.ultimoErroTipo
        : null),
      resultadoDesconhecido: n.ultimoErroTipo === "desconhecido" || n.status === "enviando",
      suprimidoMotivo: n.suprimidoMotivo ? n.suprimidoMotivo.slice(0, 120) : null,
      origemNotificacaoId: n.origemNotificacaoId ?? null,
      ehReenvio: n.dedupeKey.startsWith("reenvio-plataforma:"),
      criadoEm: n.createdAt.toISOString(),
      agendadoPara: n.agendadoPara.toISOString(),
      atualizadoEm: n.updatedAt.toISOString(),
    })),
    auditoria,
  }
}

function resumirMudancaAuditoria(antes: unknown, depois: unknown): string {
  const resumo = (v: unknown) => {
    if (!v || typeof v !== "object") return "—"
    const pares = Object.entries(v as Record<string, unknown>)
      .slice(0, 5)
      .map(([k, val]) => `${k}=${typeof val === "object" ? JSON.stringify(val) : String(val)}`)
    return pares.join(", ") || "—"
  }
  return `antes: ${resumo(antes)} | depois: ${resumo(depois)}`
}

/**
 * 4) GET /api/platform/saas/pendencias
 * Agrega pendências reais e sanitizadas das 8 categorias (sem tokens, segredos ou payload bruto).
 */
export async function listarPendenciasComerciais(
  db: Db,
  opcoes: { categoria?: CategoriaPendencia | "todas"; limite?: number } = {},
): Promise<PendenciaComercial[]> {
  const agora = await lerAgoraBanco(db)
  const em48h = new Date(agora.getTime() + 48 * 3_600_000)
  const limite = Math.max(1, Math.min(200, Math.floor(opcoes.limite ?? 100)))

  const [cadastros, emailsFalhos, cobDivergentes, eventosPendRev, opsIncRev, testes48h] = await Promise.all([
    db.signupRequest.findMany({
      where: { status: { in: ["pendente", "falhou"] } },
      select: { id: true, nomeLoja: true, emailNormalizado: true, status: true, motivoFalha: true, createdAt: true },
      orderBy: { createdAt: "desc" },
      take: 30,
    }),
    db.notificationOutbox.findMany({
      where: { status: "falhou" },
      select: {
        id: true,
        organizationId: true,
        modelo: true,
        tentativas: true,
        maxTentativas: true,
        ultimoErro: true,
        updatedAt: true,
        organization: { select: { nome: true } },
      },
      orderBy: { updatedAt: "desc" },
      take: 30,
    }),
    db.billingCharge.findMany({
      where: { status: "divergente" },
      select: {
        id: true,
        organizationId: true,
        provedorChargeId: true,
        divergencia: true,
        updatedAt: true,
        organization: { select: { nome: true } },
      },
      orderBy: { updatedAt: "desc" },
      take: 30,
    }),
    db.billingEvent.findMany({
      where: { status: { in: ["pendente", "processando", "revisao"] } },
      select: {
        id: true,
        organizationId: true,
        tipo: true,
        status: true,
        tentativas: true,
        resultado: true,
        updatedAt: true,
        organization: { select: { nome: true } },
      },
      orderBy: { updatedAt: "desc" },
      take: 30,
    }),
    db.billingOperation.findMany({
      where: { status: { in: ["desconhecida", "revisao"] } },
      select: {
        id: true,
        organizationId: true,
        tipo: true,
        status: true,
        ultimoErro: true,
        updatedAt: true,
        organization: { select: { nome: true } },
      },
      orderBy: { updatedAt: "desc" },
      take: 30,
    }),
    db.subscription.findMany({
      where: {
        status: "trialing",
        provedorSubscriptionId: null,
        trialEndsAt: { gt: agora, lte: em48h },
      },
      select: {
        id: true,
        organizationId: true,
        trialEndsAt: true,
        organization: { select: { nome: true } },
      },
      orderBy: { trialEndsAt: "asc" },
      take: 30,
    }),
  ])

  const lista: PendenciaComercial[] = []

  for (const c of cobDivergentes) {
    lista.push({
      id: `cob:${c.id}`,
      categoria: "cobranca_divergente",
      prioridade: "critica",
      ocorreuEm: c.updatedAt.toISOString(),
      organizationId: c.organizationId,
      organizacaoNome: c.organization.nome,
      resumoSeguro: `Cobrança ${c.provedorChargeId.slice(0, 24)} divergente (${c.divergencia ?? "divergencia"}). Acesso não liberado automaticamente.`,
      acaoPrevistaId: "consultar_cobranca",
      acaoPrevistaRotulo: "Conciliar cobrança",
    })
  }

  for (const op of opsIncRev) {
    lista.push({
      id: `op:${op.id}`,
      categoria: op.status === "desconhecida" ? "operacao_desconhecida" : "conciliacao_revisao",
      prioridade: op.status === "desconhecida" ? "critica" : "alta",
      ocorreuEm: op.updatedAt.toISOString(),
      organizationId: op.organizationId,
      organizacaoNome: op.organization.nome,
      resumoSeguro: `Operação ${op.tipo} em estado ${op.status} (${(op.ultimoErro ?? "aguardando conferencia").slice(0, 80)}).`,
      acaoPrevistaId: "consultar_cobranca",
      acaoPrevistaRotulo: "Conciliar organização",
    })
  }

  for (const ev of eventosPendRev) {
    lista.push({
      id: `ev:${ev.id}`,
      categoria: ev.status === "revisao" ? "conciliacao_revisao" : "webhook_pendente",
      prioridade: "alta",
      ocorreuEm: ev.updatedAt.toISOString(),
      organizationId: ev.organizationId,
      organizacaoNome: ev.organization?.nome ?? "Evento sem organização vinculada",
      resumoSeguro: `Evento ${ev.tipo} em estado ${ev.status} (tentativas: ${ev.tentativas}; resultado: ${(ev.resultado ?? "pendente").slice(0, 60)}).`,
      acaoPrevistaId: "consultar_cobranca",
      acaoPrevistaRotulo: "Revisar conciliação",
    })
  }

  for (const cad of cadastros) {
    const falhou = cad.status === "falhou"
    lista.push({
      id: `signup:${cad.id}`,
      categoria: falhou ? "provisionamento_falha" : "cadastro_nao_verificado",
      prioridade: falhou ? "alta" : "media",
      ocorreuEm: cad.createdAt.toISOString(),
      organizationId: null,
      organizacaoNome: `${cad.nomeLoja} (${mascararEmail(cad.emailNormalizado)})`,
      resumoSeguro: falhou
        ? `Provisionamento falhou (${(cad.motivoFalha ?? "erro_interno").slice(0, 80)}). Nenhuma loja parcial gravada.`
        : "Cadastro pendente aguardando verificação de email (token protegido, não exibido).",
      acaoPrevistaId: falhou ? "criar_cliente_manual" : "reenviar_comunicacao",
      acaoPrevistaRotulo: falhou ? "Criar cliente manual" : "Reenviar verificação",
    })
  }

  for (const n of emailsFalhos) {
    lista.push({
      id: `outbox:${n.id}`,
      categoria: "email_falha",
      prioridade: "media",
      ocorreuEm: n.updatedAt.toISOString(),
      organizationId: n.organizationId,
      organizacaoNome: n.organization?.nome ?? "Notificação sem organização",
      resumoSeguro: `Notificação ${n.modelo} falhou (${n.tentativas}/${n.maxTentativas}; erro: ${(n.ultimoErro ?? "falha_envio").slice(0, 80)}).`,
      acaoPrevistaId: "reenviar_comunicacao",
      acaoPrevistaRotulo: "Reenviar comunicação",
    })
  }

  for (const t of testes48h) {
    lista.push({
      id: `trial:${t.id}`,
      categoria: "teste_proximo_vencimento",
      prioridade: "media",
      ocorreuEm: (t.trialEndsAt ?? agora).toISOString(),
      organizationId: t.organizationId,
      organizacaoNome: t.organization.nome,
      resumoSeguro: `Teste gratuito encerra em menos de 48h (${t.trialEndsAt?.toISOString().slice(0, 10) ?? "—"}) sem contratação.`,
      acaoPrevistaId: "estender_teste",
      acaoPrevistaRotulo: "Estender teste",
    })
  }

  const peso: Record<PendenciaComercial["prioridade"], number> = { critica: 0, alta: 1, media: 2 }
  const filtradas =
    opcoes.categoria && opcoes.categoria !== "todas"
      ? lista.filter((p) => p.categoria === opcoes.categoria)
      : lista

  return filtradas
    .sort((a, b) => peso[a.prioridade] - peso[b.prioridade] || (a.ocorreuEm < b.ocorreuEm ? 1 : -1))
    .slice(0, limite)
}
