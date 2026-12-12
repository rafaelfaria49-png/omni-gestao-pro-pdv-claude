/**
 * Autorização de supervisor por PIN — consumo CENTRAL (OPS-V3-A3-SECURITY-CLOSURE-003 →
 * OMNI-SUPERVISOR-PIN-STRUCTURAL-SECURITY-004).
 *
 * `verifyPinAuthorizationToken` só prova o token (assinatura, expiração, vínculo com o
 * solicitante, loja, ação e recurso). Este módulo acrescenta o que o token não prova:
 *
 *  1. **Quem co-assinou e se AINDA pode** (`revalidarSupervisor`, `lib/auth/supervisor-credentials.ts`):
 *     - supervisor INDIVIDUAL (`supervisorKind: "store"`): credencial ativa, vigente e na MESMA versão
 *       da emissão; conta ativa com papel de supervisor; pertença real à loja; vínculo ativo com a loja
 *       cobrindo a ação. Revogar qualquer um desses corta a autorização na hora.
 *     - PIN GLOBAL legado (sem `supervisorKind`): só nas lojas em que ele ainda vale — env
 *       `SUPERVISOR_PIN_STORE_IDS` (contenção da 003) E política da loja (`SupervisorStorePolicy`,
 *       cutover para os individuais) — e com o `User` ainda ADMIN.
 *  2. **Ações novas que movem dinheiro** (`exigirLojaListada`): com supervisor individual valem pelo
 *     vínculo; com o PIN global só em loja LISTADA (sem a lista, desligadas — revisão B-1 da 003).
 *  3. **Separação de escopo.** Consumidor escopado exige `action` + `resource` exatos; consumidor
 *     genérico recusa token escopado (`genericOnly`).
 *
 * Nenhum PIN, token ou segredo entra em log ou retorno.
 */
import { cookies } from "next/headers"
import { prisma } from "@/lib/prisma"
import {
  ADMIN_AUTHORIZATION_COOKIE,
  resolvePinAuthorizationSecret,
  verifyPinAuthorizationToken,
  type PinAuthorizationFailure,
  type PinAuthorizationPayload,
} from "@/lib/auth/pin-authorization"
import {
  legacyGlobalPinAllowedForStore,
  revalidarSupervisor,
  supervisorRefDe,
  type SupervisorDb,
  type SupervisorRef,
} from "@/lib/auth/supervisor-credentials"

export {
  ENV_SUPERVISOR_PIN_STORE_IDS,
  globalSupervisorPinAllowedForStore,
  globalSupervisorPinListedForStore,
} from "@/lib/auth/supervisor-credentials"
export type { SupervisorRef } from "@/lib/auth/supervisor-credentials"

type SessionLike = {
  user?: { id?: string; role?: string; accessScope?: string | null; platformAuthority?: boolean }
} | null | undefined

/** Mínimo do cliente Prisma usado aqui — aceita o global ou uma transação. */
export type SupervisorLookupDb = SupervisorDb

export type SupervisorAuthorizationFailure =
  | PinAuthorizationFailure
  /** A loja não aceita (mais) este supervisor: PIN global fora da lista/política, ou sem vínculo. */
  | "store_not_eligible"
  /** Supervisor do token não pode mais co-assinar (revogado, rebaixado, sem vínculo, PIN rotacionado). */
  | "supervisor_revoked"
  /** Consumidor escopado chamado sem ação/recurso — erro de programação, fail-closed. */
  | "scope_required"
  | "no_session"

export type SupervisorAuthorizationResult =
  | {
      ok: true
      supervisorId: string
      supervisorNome: string | null
      /** Referência para revalidar de novo DENTRO da transação do consumidor. */
      ref: SupervisorRef
      payload: PinAuthorizationPayload
    }
  | { ok: false; reason: SupervisorAuthorizationFailure }

async function lerToken(): Promise<string | undefined> {
  const jar = await cookies()
  return jar.get(ADMIN_AUTHORIZATION_COOKIE)?.value
}

function refDoPayload(p: PinAuthorizationPayload): SupervisorRef | null {
  return supervisorRefDe(p)
}

async function concluir(
  db: SupervisorDb,
  payload: PinAuthorizationPayload,
  ctx: { storeId: string; action?: string | null; strict?: boolean },
): Promise<SupervisorAuthorizationResult> {
  const ref = refDoPayload(payload)
  if (!ref) return { ok: false, reason: "malformed_token" }
  // PIN global: a LOJA precisa aceitá-lo (env + política) — motivo próprio, distinto de supervisor revogado.
  if (ref.kind === "legacy_global" && !(await legacyGlobalPinAllowedForStore(db, ctx.storeId, { strict: ctx.strict }))) {
    return { ok: false, reason: "store_not_eligible" }
  }
  const supervisor = await revalidarSupervisor(db, ref, ctx)
  if (!supervisor) return { ok: false, reason: "supervisor_revoked" }
  // Identidade do autorizador vem do TOKEN assinado; o banco só confirma que ainda pode co-assinar.
  return { ok: true, supervisorId: ref.supervisorId, supervisorNome: supervisor.name?.trim() || null, ref, payload }
}

/**
 * Consumidor ESCOPADO: a co-assinatura precisa ter sido emitida para ESTE solicitante, ESTA
 * loja, ESTA ação e ESTE recurso, por um supervisor que ainda pode co-assinar nesta loja.
 */
export async function verifyScopedSupervisorAuthorization(input: {
  session: SessionLike
  storeId: string
  action: string
  resource: string
  db?: SupervisorLookupDb
  /** Ação nova que move dinheiro: PIN GLOBAL só em loja LISTADA (individual vale pelo vínculo). */
  exigirLojaListada?: boolean
}): Promise<SupervisorAuthorizationResult> {
  const userId = input.session?.user?.id?.trim()
  if (!userId) return { ok: false, reason: "no_session" }
  const storeId = input.storeId.trim()
  const action = input.action.trim()
  const resource = input.resource.trim()
  if (!storeId || !action || !resource) return { ok: false, reason: "scope_required" }

  const verification = await verifyPinAuthorizationToken(await lerToken(), resolvePinAuthorizationSecret(), {
    userId,
    storeId,
    action,
    resource,
  })
  if (!verification.ok) return verification
  return concluir(input.db ?? prisma, verification.payload, { storeId, action, strict: input.exigirLojaListada === true })
}

/**
 * Consumidor GENÉRICO ("há supervisor autorizado agora?"): aceita só token genérico (sem
 * ação/recurso) — co-assinatura de uma operação específica não vira autorização ampla.
 * Supervisor individual: só com vínculo PLENO (sem restrição de ações) na loja do token.
 * `storeId` informado = vínculo com a loja conferido; ausente = consumidor global.
 */
export async function verifyGenericSupervisorAuthorization(input: {
  session: SessionLike
  storeId?: string | null
  db?: SupervisorLookupDb
}): Promise<SupervisorAuthorizationResult> {
  const userId = input.session?.user?.id?.trim()
  if (!userId) return { ok: false, reason: "no_session" }
  const verification = await verifyPinAuthorizationToken(await lerToken(), resolvePinAuthorizationSecret(), {
    userId,
    storeId: input.storeId ?? null,
    genericOnly: true,
  })
  if (!verification.ok) return verification
  return concluir(input.db ?? prisma, verification.payload, { storeId: verification.payload.storeId, action: null })
}
