/**
 * PIN de supervisor recebido NO CORPO de uma rota de negócio (correções de venda) —
 * OMNI-SUPERVISOR-PIN-STRUCTURAL-SECURITY-004.
 *
 * Achado da 004: as rotas `app/api/vendas/[id]/corrigir*` comparavam o PIN com
 * `authenticateSupervisorPin(pin)` — PIN GLOBAL, sem loja e SEM rate limit. Ignoravam até a
 * contenção `SUPERVISOR_PIN_STORE_IDS` da 003 e serviam de oráculo de PIN sem limite para qualquer
 * conta com permissão de corrigir venda.
 *
 * Agora passam por aqui: mesma autenticação por loja da emissão (`autenticarSupervisorNaLoja`:
 * supervisor individual com vínculo nesta loja; PIN global só onde ainda vale), o MESMO orçamento de
 * tentativas por usuário de `POST /api/auth/admin` (chave compartilhada — errar aqui conta lá) e
 * trilha em `logs_auditoria`. Nunca loga nem devolve o PIN.
 */
import { prisma } from "@/lib/prisma"
export { SupervisorNaoAutorizadoParaEscrita } from "@/lib/auth/supervisor-credentials"
import { buildPinRateLimitKey } from "@/lib/auth/pin-authorization"
import { autenticarSupervisorNaLoja, exigirSupervisorNaEscrita, type SupervisorDb, type SupervisorRef } from "@/lib/auth/supervisor-credentials"
import type { Prisma } from "@/generated/prisma"
import {
  checkContadorRateLimit,
  registerContadorAuthFailure,
  registerContadorAuthSuccess,
} from "@/lib/contador/auth/rate-limit"

/** Correções, cancelamentos e devoluções da mesma venda usam a mesma trava. */
export async function exigirSupervisorNaCorrecaoVenda(
  tx: SupervisorDb & Pick<Prisma.TransactionClient, "$executeRaw">,
  ref: SupervisorRef,
  ctx: { storeId: string; pedidoId: string; action: string },
): Promise<void> {
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`pdv-devolucao:${ctx.storeId}:${ctx.pedidoId}`}))`
  await exigirSupervisorNaEscrita(tx, ref, ctx)
}

export type SupervisorPinInlineResult =
  | { ok: true; id: string; name: string; ref: SupervisorRef }
  | { ok: false; status: 401 | 409 | 423 | 429; code: string; error: string; retryAfterSeconds?: number }

async function auditar(action: string, p: { userId: string; storeId: string; acao: string; detail: string; ref?: SupervisorRef }) {
  try {
    await prisma.logsAuditoria.create({
      data: {
        action,
        userLabel: p.userId,
        detail: p.detail,
        metadata: JSON.stringify({
          userId: p.userId,
          storeId: p.storeId,
          acao: p.acao,
          ...(p.ref ? { supervisorKind: p.ref.kind, supervisorId: p.ref.supervisorId, ...(p.ref.kind === "store" ? { credentialId: p.ref.credentialId } : {}) } : {}),
        }),
        source: "supervisor-pin-inline",
      },
    })
  } catch (e) {
    console.error("[supervisor-pin-inline:audit]", e instanceof Error ? e.message : String(e))
  }
}

export async function autenticarSupervisorPinInline(input: {
  userId: string
  storeId: string
  pin: string
  supervisorId?: string | null
  /** Rótulo da operação (auditoria e escopo do vínculo), ex.: `corrigir_venda`. */
  acao: string
}): Promise<SupervisorPinInlineResult> {
  const userId = (input.userId ?? "").trim()
  const storeId = (input.storeId ?? "").trim()
  if (!userId || !storeId) return { ok: false, status: 401, code: "pin_invalid", error: "PIN de supervisor inválido" }

  const rateKey = buildPinRateLimitKey({ userId, storeId, ipHash: "" })
  const limite = checkContadorRateLimit(rateKey)
  if (limite.limited) {
    await auditar("PIN_SUPERVISOR_BLOQUEADO", { userId, storeId, acao: input.acao, detail: "Excesso de tentativas de PIN (rota de correção)." })
    return { ok: false, status: 429, code: "rate_limited", error: "Muitas tentativas de PIN. Aguarde e tente de novo.", retryAfterSeconds: limite.retryAfterSeconds }
  }

  const r = await autenticarSupervisorNaLoja({ pin: input.pin, storeId, supervisorId: input.supervisorId, action: input.acao })
  if (r.ok) {
    registerContadorAuthSuccess(rateKey)
    await auditar("PIN_SUPERVISOR_AUTORIZADO", { userId, storeId, acao: input.acao, ref: r.ref, detail: `Co-assinatura de ${r.ref.supervisorId} (${r.ref.kind}) para ${input.acao}.` })
    return { ok: true, id: r.ref.supervisorId, name: r.nome, ref: r.ref }
  }
  if (r.reason === "ambiguous" || r.reason === "selection_required") {
    await auditar("PIN_SUPERVISOR_COLISAO", { userId, storeId, acao: input.acao, detail: "PIN não identifica um único supervisor desta loja: escolher o supervisor." })
    return { ok: false, status: 409, code: "supervisor_required", error: "Selecione o supervisor e informe o PIN dele." }
  }
  registerContadorAuthFailure(rateKey)
  if (r.reason === "locked") {
    await auditar("PIN_SUPERVISOR_BLOQUEADO", { userId, storeId, acao: input.acao, detail: "Supervisor escolhido está bloqueado por tentativas erradas." })
    return { ok: false, status: 423, code: "supervisor_locked", error: "Supervisor bloqueado temporariamente por tentativas erradas." }
  }
  await auditar("PIN_SUPERVISOR_INCORRETO", { userId, storeId, acao: input.acao, detail: "PIN de supervisor incorreto (rota de correção)." })
  return { ok: false, status: 401, code: "pin_invalid", error: "PIN de supervisor inválido" }
}

/** Resposta HTTP padronizada da recusa (mesmos `code`s de antes + 409/423/429 novos). */
export function respostaSupervisorPinNegado(r: Extract<SupervisorPinInlineResult, { ok: false }>): Response {
  const headers: Record<string, string> = r.retryAfterSeconds ? { "Retry-After": String(r.retryAfterSeconds) } : {}
  return Response.json({ ok: false, error: r.error, code: r.code }, { status: r.status, headers })
}
