import "server-only"

import {
  requireEnterpriseWith as requireEnterpriseWithBase,
  type EnterpriseGuardResult,
} from "@/lib/auth/guard-enterprise"
import type { EnterprisePermissions } from "@/lib/auth/enterprise-permissions"
import { isPlatformSession } from "@/lib/auth/access-policy"
import { mensagemRestricao, modulosDoPlano } from "@/lib/saas/enforcement"
import { lerSaasFlags } from "@/lib/saas/flags"

/**
 * OMNI-SAAS-002 — gate comercial das Ordens de Serviço (V3/V4).
 *
 * As actions de OS autorizam por `requireEnterpriseWith` (loja + permissão do papel), que NÃO
 * confere módulo: sem este gate, uma loja comercial cujo plano não tem `service` (o plano
 * "Vendas e Estoque" não tem) poderia criar/alterar OS chamando a Server Action direto — esconder o
 * menu não é controle. Mesmo nome e assinatura do original: os arquivos de OS só trocam o import.
 *
 * - Flag de enforcement desligada, sessão de plataforma ou loja legada (`organizationId` NULL):
 *   comportamento idêntico ao de antes (nenhuma regra nova).
 * - Loja comercial cujo plano não tem `service`: recusa (leitura e escrita — módulo fora do plano).
 * - Loja comercial com `service` no plano (nenhum hoje): só em modo pleno. Plano futuro com OS deve
 *   ganhar classes por action (leitura liberada no limitado) — registrado no handoff do SAAS-003.
 * - Banco indisponível na verificação: recusa 503 (nunca libera às cegas).
 */
export async function requireEnterpriseWith(
  storeId: string | null | undefined,
  check: (p: EnterprisePermissions) => boolean,
  forbiddenMessage: string,
): Promise<EnterpriseGuardResult> {
  const base = await requireEnterpriseWithBase(storeId, check, forbiddenMessage)
  if (!base.ok) return base
  if (!lerSaasFlags().entitlementEnforceEfetivo || isPlatformSession(base.session)) return base
  const sid = (storeId ?? "").trim()
  if (!sid) return base
  const recusa = await recusaComercialOS(sid)
  return recusa ?? base
}

async function recusaComercialOS(storeId: string): Promise<{ ok: false; error: string; status: number } | null> {
  try {
    const [{ prisma }, { entitlementDaLojaNaTx }] = await Promise.all([import("@/lib/prisma"), import("@/lib/saas/escrita-permitida")])
    const lido = await entitlementDaLojaNaTx(prisma, storeId)
    if (!lido) return null // loja legada
    const e = lido.entitlement
    if (!modulosDoPlano(e.planoId, ["service"]).includes("service")) {
      return { ok: false, status: 403, error: "Ordens de serviço não fazem parte do plano contratado desta loja. Fale com a equipe OmniGestão." }
    }
    if (e.modo !== "pleno") return { ok: false, status: 403, error: mensagemRestricao(e.modo, e.motivo) }
    return null
  } catch {
    return { ok: false, status: 503, error: "Não foi possível verificar a assinatura da loja agora. Tente novamente em instantes." }
  }
}
