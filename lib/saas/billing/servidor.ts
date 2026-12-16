import type { Session } from "next-auth"
import { Prisma, type PrismaClient } from "@/generated/prisma"
import { isPlatformSession } from "@/lib/auth/access-policy"
import { canAccessStore } from "@/lib/auth/enterprise-permissions"
import { AdaptadorAsaasSandbox } from "@/lib/saas/billing/asaas"
import { resolverAmbienteCobranca, rotuloAmbiente, type AmbienteCobranca, type MotivoCobrancaDesligada } from "@/lib/saas/billing/ambiente"
import { provedorLaboratorioGlobal } from "@/lib/saas/billing/laboratorio"
import type { AdaptadorCobranca } from "@/lib/saas/billing/tipos"
import { atestarBancoLaboratorio } from "@/lib/saas/cadastro/laboratorio"
import { entitlementDaLojaNaTx } from "@/lib/saas/escrita-permitida"
import { obterPlanoSaas } from "@/lib/saas/planos"
import { calcularPrecoEfetivoAssinatura, montarDescontoDeColunas } from "@/lib/saas/preco-comercial"
import { contarUsuariosDaLoja } from "@/lib/saas/vagas"

type Env = Record<string, string | undefined>

export type CobrancaAtiva = { ok: true; ambiente: AmbienteCobranca; adaptador: AdaptadorCobranca }
export type CobrancaInativa = { ok: false; motivo: MotivoCobrancaDesligada | "laboratorio_nao_atestado" }

/**
 * Adaptador do ambiente configurado. Laboratório: além dos itens 1–3 (ambiente), exige a ATESTAÇÃO
 * do banco pela própria conexão (marca gravada pelo preparador) — um banco real alcançado por túnel
 * em loopback não tem a marca e a cobrança sintética fica desligada.
 */
export async function obterCobranca(db: Pick<PrismaClient, "$queryRaw">, env: Env = process.env): Promise<CobrancaAtiva | CobrancaInativa> {
  const r = resolverAmbienteCobranca(env)
  if (!r.ok) return r
  if (r.ambiente.modo === "laboratorio") {
    if (!(await atestarBancoLaboratorio(db, env))) return { ok: false, motivo: "laboratorio_nao_atestado" }
    return { ok: true, ambiente: r.ambiente, adaptador: provedorLaboratorioGlobal() }
  }
  return { ok: true, ambiente: r.ambiente, adaptador: new AdaptadorAsaasSandbox({ apiKey: r.ambiente.apiKey }) }
}

export const PAPEIS_COBRANCA = ["OWNER", "BILLING"] as const

export type ContextoOrganizacao =
  | { ok: true; organizationId: string; storeId: string; adminUserId: string; papel: string | null; podeGerenciar: boolean }
  | { ok: false; status: number; codigo: string; mensagem: string }

/**
 * Organização da loja ATIVA da sessão (nunca do corpo ou da URL). Gerenciar cobrança: papel ADMIN
 * na loja E `OrganizationMember.papel ∈ {OWNER, BILLING}`. Plataforma usa o console (SAAS-004).
 */
export async function resolverOrganizacaoDaSessao(db: Pick<PrismaClient, "$queryRaw">, session: Session | null, storeId: string | null | undefined): Promise<ContextoOrganizacao> {
  const user = session?.user
  if (!user?.id) return { ok: false, status: 401, codigo: "NAO_AUTENTICADO", mensagem: "Não autenticado." }
  if (user.mustChangePassword) return { ok: false, status: 403, codigo: "TROCA_DE_SENHA", mensagem: "Altere sua senha antes de continuar." }
  if (isPlatformSession(session)) return { ok: false, status: 403, codigo: "PLATAFORMA", mensagem: "A assinatura é gerida pelo console da plataforma." }
  const loja = (storeId ?? "").trim()
  if (!loja || !canAccessStore(session, loja)) return { ok: false, status: 403, codigo: "LOJA_NAO_PERMITIDA", mensagem: "Unidade não permitida." }
  const [l] = await db.$queryRaw<{ organizationId: string | null; papel: string | null }[]>(Prisma.sql`
    SELECT s."organizationId", m."papel"
      FROM "stores" s
      LEFT JOIN "organization_members" m ON m."organizationId" = s."organizationId" AND m."adminUserId" = ${user.id}
     WHERE s."id" = ${loja}`)
  if (!l?.organizationId) return { ok: false, status: 404, codigo: "SEM_ASSINATURA_COMERCIAL", mensagem: "Esta loja não tem assinatura comercial." }
  const papelLoja = String(user.role ?? "").toUpperCase()
  const podeGerenciar = papelLoja === "ADMIN" && (PAPEIS_COBRANCA as readonly string[]).includes(String(l.papel ?? ""))
  return { ok: true, organizationId: l.organizationId, storeId: loja, adminUserId: user.id, papel: l.papel, podeGerenciar }
}

export type PainelAssinatura = {
  ambiente: { modo: AmbienteCobranca["modo"] | "desligado"; titulo: string; detalhe: string }
  podeGerenciar: boolean
  organizacao: { nome: string; lojas: number; documentoInformado: boolean }
  plano: { nome: string; precoPorLojaCentavos: number; totalMensalCentavos: number; usuariosPorLoja: number }
  assinatura: {
    status: string
    statusComercial: string
    modo: string
    motivo: string
    suspensa: boolean
    trialEndsAt: string | null
    diasRestantesTeste: number | null
    currentPeriodEnd: string | null
    graceEndsAt: string | null
    metodo: string | null
    contratada: boolean
    cancelada: boolean
  }
  proximaCobranca: { id: string; venceEm: string; valorCentavos: number; status: string; metodo: string } | null
  usuarios: { usados: number; limite: number | null }
  cobrancas: { id: string; venceEm: string; valorCentavos: number; status: string; metodo: string; pagoEm: string | null; sintetica: boolean }[]
  operacao: { estado: "nenhuma" | "desconhecida" | "revisao" | "checkout"; checkoutUrl: string | null }
  acoes: { contratar: boolean; regularizar: boolean; cancelar: boolean; reativar: boolean; cartaoDisponivel: boolean }
}

const DIA_MS = 24 * 60 * 60 * 1000

/** Painel da tela `/dashboard/assinatura` — só leitura, dados reais da organização. */
export async function montarPainelAssinatura(
  db: Pick<PrismaClient, "$queryRaw">,
  ctx: Extract<ContextoOrganizacao, { ok: true }>,
  cobranca: CobrancaAtiva | CobrancaInativa,
): Promise<PainelAssinatura | null> {
  const [s] = await db.$queryRaw<{
    status: string; statusAntesSuspensao: string | null; trialEndsAt: Date | null; currentPeriodEnd: Date | null; graceEndsAt: Date | null
    metodoPagamento: string | null; provedorSubscriptionId: string | null; cancelAtPeriodEnd: boolean; planoId: string; planoVersao: number
    precoContratadoCentavos: number; precoPersonalizadoPorLojaCentavos: number | null
    descontoTipo: string | null; descontoValor: number | null; descontoEscopo: string | null; descontoValidoAte: Date | null
    limiteUsuariosPorLoja: number; provedor: string | null; nome: string; documento: string | null; lojas: number; agora: Date
  }[]>(Prisma.sql`
    SELECT s."status", s."statusAntesSuspensao", s."trialEndsAt", s."currentPeriodEnd", s."graceEndsAt", s."metodoPagamento", s."provedorSubscriptionId",
           s."cancelAtPeriodEnd", s."planoId", s."planoVersao", s."precoContratadoCentavos", s."precoPersonalizadoPorLojaCentavos",
           s."descontoTipo", s."descontoValor", s."descontoEscopo", s."descontoValidoAte",
           s."limiteUsuariosPorLoja", s."provedor",
           o."nome", o."documento", (SELECT count(*)::int FROM "stores" st WHERE st."organizationId" = o."id") AS "lojas", now() AS "agora"
      FROM "subscriptions" s JOIN "organizations" o ON o."id" = s."organizationId"
     WHERE s."organizationId" = ${ctx.organizationId}`)
  if (!s) return null
  const plano = obterPlanoSaas(s.planoId, s.planoVersao)
  const calcPreco = calcularPrecoEfetivoAssinatura({
    precoPlanoPorLojaCentavos: plano?.precoMensalCentavos ?? s.precoContratadoCentavos,
    lojas: Math.max(1, s.lojas),
    precoPersonalizadoPorLojaCentavos: s.precoPersonalizadoPorLojaCentavos,
    desconto: montarDescontoDeColunas(s),
    agora: s.agora,
  })
  const precoPorLoja = calcPreco.precoBasePorLojaCentavos
  const totalMensalCentavos = s.provedorSubscriptionId ? s.precoContratadoCentavos : calcPreco.valorFinalCentavos
  const lido = await entitlementDaLojaNaTx(db as never, ctx.storeId)
  const usados = await contarUsuariosDaLoja(db, ctx.storeId, null)
  const cobrancas = await db.$queryRaw<{ id: string; venceEm: Date; valorCentavos: number; status: string; metodo: string; pagoEm: Date | null; provedor: string }[]>(Prisma.sql`
    SELECT "id", "venceEm", "valorCentavos", "status", "metodo", "pagoEm", "provedor" FROM "billing_charges"
     WHERE "organizationId" = ${ctx.organizationId} ORDER BY "venceEm" DESC, "createdAt" DESC LIMIT 12`)
  const [op] = await db.$queryRaw<{ status: string; tipo: string; resultado: { url?: string } | null; createdAt: Date }[]>(Prisma.sql`
    SELECT "status", "tipo", "resultado", "createdAt" FROM "billing_operations"
     WHERE "organizationId" = ${ctx.organizationId} AND ("status" IN ('revisao', 'desconhecida') OR ("tipo" = 'criar_checkout' AND "status" = 'concluida'))
     ORDER BY CASE "status" WHEN 'revisao' THEN 0 WHEN 'desconhecida' THEN 1 ELSE 2 END, "createdAt" DESC LIMIT 1`)
  const suspensa = s.status === "suspended"
  const statusComercial = suspensa ? (s.statusAntesSuspensao ?? "trial_expired") : s.status
  const contratada = s.provedorSubscriptionId !== null
  const cancelada = statusComercial === "canceled"
  const checkoutAberto = op?.tipo === "criar_checkout" && op.status === "concluida" && !contratada && s.agora.getTime() - op.createdAt.getTime() < 70 * 60 * 1000
  const operacao: PainelAssinatura["operacao"] =
    op?.status === "revisao" ? { estado: "revisao", checkoutUrl: null }
      : op?.status === "desconhecida" ? { estado: "desconhecida", checkoutUrl: null }
        : checkoutAberto ? { estado: "checkout", checkoutUrl: typeof op?.resultado?.url === "string" ? op.resultado.url : null }
          : { estado: "nenhuma", checkoutUrl: null }
  // A cobrança em aberto MAIS ANTIGA (pagar a mais nova antes deixaria um mês sem pagamento).
  const pendente = s.provedorSubscriptionId ? ([...cobrancas].reverse().find((c) => c.status === "pendente" || c.status === "vencida") ?? null) : null
  const ativo = cobranca.ok
  const bloqueadoPorOperacao = operacao.estado !== "nenhuma"
  const pode = ctx.podeGerenciar && ativo && !bloqueadoPorOperacao
  // Cancelamento com resultado incerto: o próprio "Cancelar" retoma (DELETE é idempotente no provedor).
  const soCancelamentoIncerto = op?.status === "desconhecida" && op.tipo === "cancelar_assinatura"
  const rotulo = cobranca.ok ? rotuloAmbiente(cobranca.ambiente.modo) : { titulo: "Cobrança desligada", detalhe: "A contratação online ainda não está disponível. Fale com a equipe OmniGestão." }
  const iso = (d: Date | null) => (d ? d.toISOString() : null)
  return {
    ambiente: { modo: cobranca.ok ? cobranca.ambiente.modo : "desligado", ...rotulo },
    podeGerenciar: ctx.podeGerenciar,
    organizacao: { nome: s.nome, lojas: s.lojas, documentoInformado: s.documento !== null },
    plano: { nome: plano?.nome ?? s.planoId, precoPorLojaCentavos: precoPorLoja, totalMensalCentavos, usuariosPorLoja: s.limiteUsuariosPorLoja },
    assinatura: {
      status: s.status,
      statusComercial,
      modo: lido?.entitlement.modo ?? "pleno",
      motivo: lido?.entitlement.motivo ?? "legado",
      suspensa,
      trialEndsAt: iso(s.trialEndsAt),
      diasRestantesTeste: s.trialEndsAt && s.trialEndsAt.getTime() > s.agora.getTime() ? Math.ceil((s.trialEndsAt.getTime() - s.agora.getTime()) / DIA_MS) : null,
      currentPeriodEnd: iso(s.currentPeriodEnd),
      graceEndsAt: iso(s.graceEndsAt),
      metodo: s.metodoPagamento,
      contratada,
      cancelada,
    },
    proximaCobranca: pendente ? { id: pendente.id, venceEm: pendente.venceEm.toISOString(), valorCentavos: pendente.valorCentavos, status: pendente.status, metodo: pendente.metodo } : null,
    usuarios: { usados, limite: lido?.entitlement.limiteUsuariosPorLoja ?? s.limiteUsuariosPorLoja },
    cobrancas: cobrancas.map((c) => ({ id: c.id, venceEm: c.venceEm.toISOString(), valorCentavos: c.valorCentavos, status: c.status, metodo: c.metodo, pagoEm: iso(c.pagoEm), sintetica: c.provedor === "laboratorio" })),
    operacao,
    acoes: {
      contratar: pode && !contratada && !cancelada && ["trialing", "trial_expired", "pending_payment"].includes(statusComercial),
      regularizar: ctx.podeGerenciar && contratada && pendente !== null,
      cancelar: ctx.podeGerenciar && ativo && contratada && (!bloqueadoPorOperacao || soCancelamentoIncerto),
      reativar: pode && !contratada && cancelada,
      cartaoDisponivel: cobranca.ok && cobranca.adaptador.capacidades.cartaoRecorrente,
    },
  }
}
