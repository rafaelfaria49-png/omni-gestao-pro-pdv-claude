import { auth } from "@/auth"
import { getSessionEntitlement } from "@/lib/auth/session-entitlement"
import { isPlatformSession } from "@/lib/auth/access-policy"
import { verifyGenericSupervisorAuthorization } from "@/lib/auth/supervisor-authorization"

/**
 * @deprecated Gate legado (GOAL 003D-lite). O nome é histórico: **já não lê o
 * cookie `assistec_sub_v1`**. Um selo isolado nunca concede acesso — a decisão
 * passou a ser `getSessionEntitlement()` (sessão NextAuth + utilizador ativo).
 *
 * Mantém a forma `{ ok, vencimento, plano, status }` só para não obrigar a migrar
 * de uma vez os ~15 chamadores (incluindo `lib/marketplace/api-gate.ts`, fora do
 * escopo deste GOAL). Novos consumidores devem usar `getSessionEntitlement()`.
 *
 * ⚠️ `status`/`vencimento` são o marcador de entitlement não verificado — ver
 * `ENTITLEMENT_NAO_VERIFICADO_VENCIMENTO`. Não são dados comerciais reais.
 */
export async function getVerifiedSubscriptionFromCookies(): Promise<
  | { ok: true; vencimento: string; plano: string; status: string }
  | { ok: false }
> {
  const entitlement = await getSessionEntitlement()
  if (!entitlement.ok) return { ok: false }
  return {
    ok: true,
    vencimento: entitlement.vencimento,
    plano: entitlement.plano,
    status: entitlement.status,
  }
}

/**
 * Consome a autorização temporária de supervisor (GOAL PLAT-AUTH-PIN-CONTAINMENT-001A).
 *
 * Antes bastava o cookie existir — qualquer valor servia, e o cookie emitido a um
 * utilizador valia para qualquer outro. Agora verifica assinatura, expiração e o
 * vínculo com o `userId` da sessão NextAuth corrente.
 *
 * `storeId` NÃO é conferido aqui de propósito: o único consumidor
 * (`GET /api/audit/logs`) lê a trilha global, que não é escopada por unidade. Quem é
 * escopado por unidade deve usar `verifyScopedSupervisorAuthorization`.
 *
 * OPS-V3-A3-SECURITY-CLOSURE-003 — separação entre autorização operacional e
 * administrativa. A trilha é GLOBAL (todas as lojas), então exige, além do token:
 *  - sessão de PLATAFORMA (a rota já filtra por `requireModuleApi("platform")`; aqui é a
 *    defesa do próprio helper, independente da ordem dos guards do chamador);
 *  - token GENÉRICO: co-assinatura dada para uma operação (estorno da venda X, sessão de
 *    caixa Y, entrega sem cobrança da OS Z) não abre a auditoria;
 *  - supervisor ainda supervisor no banco.
 */
export async function isAdminSession(): Promise<boolean> {
  const session = await auth()
  if (!session?.user?.id || !isPlatformSession(session)) return false
  const result = await verifyGenericSupervisorAuthorization({ session })
  // SECURITY-004: PIN OPERACIONAL de supervisor individual (vínculo com loja) nunca abre a trilha
  // GLOBAL da plataforma — só o contrato legado chega aqui; a aposentadoria dele exige substituir
  // este gate por reautenticação da conta de plataforma (registrado no runbook).
  return result.ok && result.ref.kind === "legacy_global"
}
