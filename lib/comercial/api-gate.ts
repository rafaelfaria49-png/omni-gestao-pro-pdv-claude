import "server-only"
import { NextResponse } from "next/server"
import { prisma } from "@/lib/prisma"
import { resolveAparelhoApi } from "@/lib/aparelhos/api-gate"
import { resolveBusinessResource, type BusinessResourceKey } from "@/lib/store-business-capabilities"
import type { StoreCapabilitiesV1 } from "@/lib/capabilities-persistence-v1"
import type { AparelhoCtx } from "@/lib/aparelhos/service"
import { comercialInstalado } from "./instalacao"
import { auth } from "@/auth"
import { canAccessStore, getPermissionsFromSession } from "@/lib/auth/enterprise-permissions"
import { requireModuleApi } from "@/lib/auth/module-access"
import { isPlatformSession } from "@/lib/auth/access-policy"
import { getOperatorLabelFromSession } from "@/lib/auth/session-operator"
import { storeIdFromAssistecRequestForRead, storeIdFromAssistecRequestForWrite } from "@/lib/store-id-from-request"
import { aparelhoPermissionsForRole } from "@/lib/aparelhos/permissions"
import { gestorMoneyAtivoParaLoja } from "@/lib/gastos/ativacao"
import { apiGuardLeituraFinanceira } from "@/lib/gastos/read-scope"
import type { FinanceiroAcesso } from "./custos/service"

async function acessoFinanceiroComercial(req: Request, storeId: string, permissoes: FinanceiroAcesso): Promise<FinanceiroAcesso> {
  const view = permissoes.view && (!gestorMoneyAtivoParaLoja(storeId) || !(await apiGuardLeituraFinanceira(storeId, undefined, req)))
  return { view, edit: view && permissoes.edit }
}

/**
 * Gate HTTP comercial (OMNI-COMMERCIAL-ENTERPRISE-EVOLUTION-001).
 * Herda TODA a prova do gate de Aparelhos (sessão, módulo `deviceCatalog`, loja autorizada pelo
 * servidor, recurso de IMEI ligado, migration de aparelhos instalada) e acrescenta:
 *   recurso comercial explícito da loja → migration comercial instalada (senão 503, nunca 500).
 * Hierarquia preservada: plano contratado → recurso disponível → configuração da loja → permissão.
 */
export async function resolveComercialApi(
  req: Request,
  write: boolean,
  recurso: BusinessResourceKey,
): Promise<{ ok: true; ctx: AparelhoCtx; capabilities: StoreCapabilitiesV1 | null; financeiro: FinanceiroAcesso } | { ok: false; response: NextResponse }> {
  const gate = await resolveAparelhoApi(req, "hub", write)
  if (!gate.ok) return gate
  const settings = await prisma.storeSettings.findUnique({ where: { storeId: gate.ctx.storeId }, select: { printerConfig: true } })
  const capabilities = (settings?.printerConfig as { capabilities?: StoreCapabilitiesV1 } | null)?.capabilities ?? null
  const r = resolveBusinessResource(capabilities, recurso)
  if (!r.operational) {
    return {
      ok: false,
      response: NextResponse.json(
        { ok: false, code: "RECURSO_DESATIVADO", error: "Recurso desligado nesta unidade. Ative em Configurações → Ramo e recursos.", recurso, faltando: r.missing },
        { status: 403 },
      ),
    }
  }
  if (!(await comercialInstalado(prisma))) {
    return {
      ok: false,
      response: NextResponse.json(
        { ok: false, code: "COMERCIAL_NAO_INSTALADO", error: "Os recursos comerciais ainda não foram instalados no banco desta implantação. Procure o administrador." },
        { status: 503 },
      ),
    }
  }
  // Permissão financeira pelo papel enterprise (revisão P2-7): ratear/criar obrigação exige Financeiro.
  const perms = getPermissionsFromSession(await auth(), gate.ctx.storeId)
  const financeiro = await acessoFinanceiroComercial(req, gate.ctx.storeId, perms.financeiro)
  return { ok: true, ctx: gate.ctx, capabilities, financeiro }
}

/**
 * Gate HTTP dos custos da OS (VC-08). NÃO depende de Aparelhos por IMEI: assistência sem catálogo de
 * aparelhos também apropria custo à OS. Hierarquia: módulo de assistência (`service`) → loja provada
 * pelo servidor (escrita com header explícito) → permissão de editar OS (`operacoes.editarOs`) →
 * recurso `commercial.osCosts` ligado na loja → migrations comerciais instaladas (senão 503).
 * Valor de custo visível/digitável segue o papel (gerente/proprietário), como nos aparelhos; origens
 * financeiras exigem também o Financeiro (`FinanceiroAcesso`).
 */
export async function resolveComercialOSApi(
  req: Request,
  write: boolean,
): Promise<{ ok: true; ctx: AparelhoCtx; financeiro: FinanceiroAcesso } | { ok: false; response: NextResponse }> {
  const denied = await requireModuleApi(req, "service")
  if (denied) return { ok: false, response: denied }
  const session = await auth()
  if (!session?.user?.id) return { ok: false, response: NextResponse.json({ ok: false, error: "Não autenticado" }, { status: 401 }) }
  const storeId = (write ? storeIdFromAssistecRequestForWrite(req) : storeIdFromAssistecRequestForRead(req))?.trim()
  if (!storeId) {
    return { ok: false, response: NextResponse.json({ ok: false, error: "Unidade obrigatória: envie o header x-assistec-loja-id." }, { status: 400 }) }
  }
  if (!canAccessStore(session, storeId)) {
    return { ok: false, response: NextResponse.json({ ok: false, error: "Sem permissão para esta unidade" }, { status: 403 }) }
  }
  const perms = getPermissionsFromSession(session, storeId)
  if (!perms.operacoes.editarOs) {
    return { ok: false, response: NextResponse.json({ ok: false, code: "SEM_PERMISSAO", error: "Sem permissão para alterar esta OS." }, { status: 403 }) }
  }
  const settings = await prisma.storeSettings.findUnique({ where: { storeId }, select: { printerConfig: true } })
  const capabilities = (settings?.printerConfig as { capabilities?: StoreCapabilitiesV1 } | null)?.capabilities ?? null
  const r = resolveBusinessResource(capabilities, "commercial.osCosts")
  if (!r.operational) {
    return {
      ok: false,
      response: NextResponse.json(
        { ok: false, code: "RECURSO_DESATIVADO", error: "Custos e margem por OS está desligado nesta unidade. Ative em Configurações → Ramo e recursos.", recurso: "commercial.osCosts", faltando: r.missing },
        { status: 403 },
      ),
    }
  }
  if (!(await comercialInstalado(prisma))) {
    return {
      ok: false,
      response: NextResponse.json(
        { ok: false, code: "COMERCIAL_NAO_INSTALADO", error: "Os custos por OS ainda não foram instalados no banco desta implantação. Procure o administrador." },
        { status: 503 },
      ),
    }
  }
  const aparelhoPerms = aparelhoPermissionsForRole(session.user.role, { platform: isPlatformSession(session) })
  const financeiro = await acessoFinanceiroComercial(req, storeId, perms.financeiro)
  return {
    ok: true,
    ctx: { storeId, actorId: String(session.user.id), actorLabel: getOperatorLabelFromSession(session), perms: aparelhoPerms },
    financeiro,
  }
}
