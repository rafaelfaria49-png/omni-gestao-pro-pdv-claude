/**
 * Step-up de supervisor OBRIGATÓRIO no servidor para estornar/cancelar uma venda —
 * GOAL CAIXA-CONFERENCIA-VENDAS-ACOES-REAIS-007A (BLOCKER-1).
 *
 * Antes deste guard, `POST /api/vendas/[id]/cancelar` exigia apenas sessão NextAuth +
 * `pdv.cancelarVenda`. O step-up existia SÓ na UI da Conferência, então quem já tinha a
 * permissão estornava chamando a rota direto e o supervisor nunca era consultado — o
 * segundo fator era decorativo.
 *
 * NÃO cria mecanismo novo. Consome exatamente a autorização que
 * `POST /api/auth/admin` já emite (`lib/auth/pin-authorization.ts`), o mesmo cookie
 * assinado que `lib/api-auth.ts#isAdminSession` consome para a trilha de auditoria:
 *
 *   - assinatura HMAC-SHA256 com chave derivada por domínio do schema;
 *   - `exp` de 15 min conferido SEMPRE no servidor (o `maxAge` do cookie é conveniência);
 *   - vínculo com o `userId` da sessão que pediu E com o `storeId` da operação;
 *   - cookie httpOnly + SameSite=strict — o browser não fabrica nem reenvia cross-site.
 *
 * O `storeId` É conferido aqui (ao contrário de `isAdminSession`, cujo consumidor lê
 * trilha global): estornar venda é operação escopada por unidade, então uma autorização
 * emitida para outra loja não vale.
 *
 * **Complementa, não substitui, a permissão normal.** A rota continua exigindo
 * `pdv.cancelarVenda` antes de chegar aqui: step-up sem permissão continua negado.
 *
 * GOAL 007B — VÍNCULO POR AÇÃO E POR VENDA. Antes, a autorização valia por 15 min para
 * o par (utilizador, loja): co-assinar o estorno da Venda A liberava, via API, o estorno
 * da Venda B sem o supervisor saber. Agora a verificação exige que o token tenha sido
 * emitido para a ação `estornar_venda` E para ESTE `pedidoId`. Autorização genérica
 * (sem escopo) deixa de autorizar estorno — recusa explícita, não silenciosa.
 */

import { auth } from "@/auth"
import {
  verifyScopedSupervisorAuthorization,
  type SupervisorAuthorizationFailure,
} from "@/lib/auth/supervisor-authorization"
import type { SupervisorRef } from "@/lib/auth/supervisor-credentials"
import { ESTORNO_STEP_UP_ACTION } from "@/lib/vendas/estorno-step-up-contract"

export type EstornoStepUpResult =
  | {
      ok: true
      /** `User.id` do supervisor que co-assinou — vem do TOKEN, não do corpo da requisição. */
      supervisorId: string
      /** Nome do supervisor quando ainda existe e continua com papel de admin. */
      supervisorNome: string | null
      ref: SupervisorRef
      expiraEmSegundos: number
    }
  | { ok: false; status: number; error: string; code: string }

/** Resposta única para toda recusa — não revela ao cliente qual propriedade falhou. */
const NEGADO = {
  ok: false as const,
  status: 403,
  error:
    "Autorização de supervisor obrigatória para estornar venda. Refaça a autorização e tente de novo.",
  code: "step_up_required",
}

/**
 * Motivos que valem log estruturado separado — ajudam a distinguir "nunca autorizou"
 * de "autorização expirou" no suporte, sem contar isso ao cliente.
 */
const MOTIVO_LOG: Record<SupervisorAuthorizationFailure, string> = {
  missing_server_secret: "servidor sem segredo de autorização configurado",
  missing_cookie: "sem autorização de supervisor",
  malformed_token: "autorização malformada",
  invalid_signature: "assinatura inválida",
  schema_mismatch: "schema de autorização antigo",
  expired: "autorização expirada",
  user_mismatch: "autorização de outro utilizador",
  store_mismatch: "autorização de outra unidade",
  action_mismatch: "autorização concedida para outra ação",
  resource_mismatch: "autorização concedida para outra venda",
  scope_not_allowed: "autorização genérica apresentada a consumidor escopado",
  store_not_eligible: "PIN global não habilitado para esta unidade",
  supervisor_revoked: "supervisor do token não é mais supervisor",
  scope_required: "venda não informada",
  no_session: "sessão ausente ou divergente do solicitante",
}

/**
 * Exige step-up válido para `storeId` e devolve QUEM autorizou.
 *
 * `userId` é o da sessão NextAuth corrente (o operador). O supervisor sai do payload
 * assinado — é por isso que o autorizador gravado na auditoria deixa de depender de
 * texto enviado pelo frontend.
 */
export async function requireEstornoStepUp(
  userId: string,
  storeId: string,
  pedidoId: string,
): Promise<EstornoStepUpResult> {
  const alvo = pedidoId.trim()
  if (!alvo) return NEGADO

  // OPS-V3-A3-SECURITY-CLOSURE-003: verificação CENTRAL — mesmo solicitante da sessão
  // corrente, loja entre as do PIN global (`SUPERVISOR_PIN_STORE_IDS`), `action` + `resource` estritos
  // (token genérico ou de outra venda não passa) e supervisor REVALIDADO agora: supervisor
  // rebaixado/removido depois da emissão não autoriza mais (antes autorizava com nome null).
  let reason: SupervisorAuthorizationFailure | null = null
  try {
    const session = await auth()
    if (session?.user?.id !== userId) {
      reason = "no_session"
    } else {
      // `action` + `resource` tornam a recusa estrita. O alvo é o número da venda que ESTA
      // requisição estorna.
      const r = await verifyScopedSupervisorAuthorization({ session, storeId, action: ESTORNO_STEP_UP_ACTION, resource: alvo })
      if (r.ok) return { ok: true, supervisorId: r.supervisorId, supervisorNome: r.supervisorNome, ref: r.ref, expiraEmSegundos: r.payload.exp }
      reason = r.reason
    }
  } catch (e) {
    // Fail-closed: sem conseguir revalidar o supervisor, não há autorização.
    console.error("[vendas/cancelar:step-up] falha ao verificar a autorização:", e instanceof Error ? e.message : String(e))
    reason = "supervisor_revoked"
  }
  console.warn(
    "[vendas/cancelar:step-up] negado",
    JSON.stringify({ storeId, reasonCode: reason, motivo: MOTIVO_LOG[reason] }),
  )
  return NEGADO
}
