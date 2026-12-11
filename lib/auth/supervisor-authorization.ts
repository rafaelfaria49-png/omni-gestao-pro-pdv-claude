/**
 * Autorização de supervisor por PIN — consumo CENTRAL (OPS-V3-A3-SECURITY-CLOSURE-003).
 *
 * `verifyPinAuthorizationToken` só prova o token (assinatura, expiração, vínculo com o
 * solicitante, loja, ação e recurso). Este módulo acrescenta o que o token não prova e que
 * cada consumidor repetia (ou esquecia):
 *
 *  1. **Lojas em que o PIN global vale.** O supervisor do PIN é o registro GLOBAL `User` (sem
 *     loja e sem empresa — ver `prisma/schema.prisma`; não existe entidade "empresa"). O banco
 *     não diz em quais lojas ele é supervisor legítimo, e `accessScope: "STORE"` não separa
 *     loja própria de loja de cliente (é o padrão de toda conta não-plataforma). Sem migration,
 *     a única fronteira possível é explícita: `SUPERVISOR_PIN_STORE_IDS` (lista de lojas). Com
 *     a lista definida, o PIN global não emite nem é aceito fora dela. SEM a lista, o contrato
 *     anterior continua (vale em qualquer loja acessível ao solicitante) — risco residual
 *     registrado; o vínculo estrutural supervisor↔loja é proposta de migration separada.
 *  2. **Revalidação do supervisor** no momento do consumo: supervisor rebaixado ou removido
 *     depois da emissão não autoriza mais nada.
 *  3. **Separação de escopo.** Consumidor escopado exige `action` + `resource` exatos;
 *     consumidor genérico recusa token escopado (`genericOnly`).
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
import { SUPERVISOR_ROLE_FILTER } from "@/lib/auth/verify-supervisor-pin"

type EnvLike = Record<string, string | undefined>

type SessionLike = {
  user?: { id?: string; role?: string; accessScope?: string | null; platformAuthority?: boolean }
} | null | undefined

/** Mínimo do cliente Prisma usado aqui — aceita o global ou uma transação. */
export type SupervisorLookupDb = {
  user: {
    findFirst(args: {
      where: { id: string } & typeof SUPERVISOR_ROLE_FILTER
      select: { id: true; name: true }
    }): Promise<{ id: string; name: string } | null>
  }
}

export type SupervisorAuthorizationFailure =
  | PinAuthorizationFailure
  /** Loja fora de `SUPERVISOR_PIN_STORE_IDS`: o PIN global não tem vínculo com ela. */
  | "store_not_eligible"
  /** Supervisor do token não existe mais como supervisor. */
  | "supervisor_revoked"
  /** Consumidor escopado chamado sem ação/recurso — erro de programação, fail-closed. */
  | "scope_required"
  | "no_session"

export type SupervisorAuthorizationResult =
  | { ok: true; supervisorId: string; supervisorNome: string | null; payload: PinAuthorizationPayload }
  | { ok: false; reason: SupervisorAuthorizationFailure }

/** Env com as lojas (ids, separados por vírgula) em que o PIN GLOBAL de supervisor vale. */
export const ENV_SUPERVISOR_PIN_STORE_IDS = "SUPERVISOR_PIN_STORE_IDS" as const

/**
 * O PIN global de supervisor vale nesta loja? Lista definida → só as lojas listadas.
 * Lista ausente/vazia → contrato anterior (todas), para não derrubar a operação no deploy.
 */
export function globalSupervisorPinAllowedForStore(storeId: string | null | undefined, env: EnvLike = process.env): boolean {
  const loja = (storeId ?? "").trim()
  if (!loja) return false
  const lista = (env[ENV_SUPERVISOR_PIN_STORE_IDS] ?? "").split(",").map((s) => s.trim()).filter(Boolean)
  return lista.length === 0 || lista.includes(loja)
}

/**
 * Versão ESTRITA, para ações NOVAS que movem dinheiro sob o PIN global (sessão de caixa de outro
 * operador, entrega sem cobrança no caixa): só vale em loja LISTADA. Sem a lista, nega — essas ações
 * não herdam o contrato aberto do F-3 (revisão independente SECURITY-CLOSURE-003, B-1).
 */
export function globalSupervisorPinListedForStore(storeId: string | null | undefined, env: EnvLike = process.env): boolean {
  const loja = (storeId ?? "").trim()
  if (!loja) return false
  const lista = (env[ENV_SUPERVISOR_PIN_STORE_IDS] ?? "").split(",").map((s) => s.trim()).filter(Boolean)
  return lista.includes(loja)
}

async function revalidarSupervisor(
  db: SupervisorLookupDb,
  supervisorId: string,
): Promise<{ id: string; name: string } | null> {
  return db.user.findFirst({
    where: { id: supervisorId, ...SUPERVISOR_ROLE_FILTER },
    select: { id: true, name: true },
  })
}

async function lerToken(): Promise<string | undefined> {
  const jar = await cookies()
  return jar.get(ADMIN_AUTHORIZATION_COOKIE)?.value
}

/**
 * Consumidor ESCOPADO: a co-assinatura precisa ter sido emitida para ESTE solicitante, ESTA
 * loja, ESTA ação e ESTE recurso, por um supervisor que ainda é supervisor.
 */
export async function verifyScopedSupervisorAuthorization(input: {
  session: SessionLike
  storeId: string
  action: string
  resource: string
  db?: SupervisorLookupDb
  /** Ação nova que move dinheiro: exige a loja LISTADA em `SUPERVISOR_PIN_STORE_IDS` (sem lista = nega). */
  exigirLojaListada?: boolean
}): Promise<SupervisorAuthorizationResult> {
  const userId = input.session?.user?.id?.trim()
  if (!userId) return { ok: false, reason: "no_session" }
  const storeId = input.storeId.trim()
  const action = input.action.trim()
  const resource = input.resource.trim()
  if (!storeId || !action || !resource) return { ok: false, reason: "scope_required" }
  const lojaElegivel = input.exigirLojaListada ? globalSupervisorPinListedForStore(storeId) : globalSupervisorPinAllowedForStore(storeId)
  if (!lojaElegivel) return { ok: false, reason: "store_not_eligible" }

  const verification = await verifyPinAuthorizationToken(await lerToken(), resolvePinAuthorizationSecret(), {
    userId,
    storeId,
    action,
    resource,
  })
  if (!verification.ok) return verification

  const supervisor = await revalidarSupervisor(input.db ?? prisma, verification.payload.supervisorId)
  if (!supervisor) return { ok: false, reason: "supervisor_revoked" }
  // Identidade do autorizador vem do TOKEN assinado; o banco só confirma que ainda é supervisor.
  return {
    ok: true,
    supervisorId: verification.payload.supervisorId,
    supervisorNome: supervisor.name?.trim() || null,
    payload: verification.payload,
  }
}

/**
 * Consumidor GENÉRICO ("há supervisor autorizado agora?"): aceita só token genérico (sem
 * ação/recurso) — co-assinatura de uma operação específica não vira autorização ampla.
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
  // A loja do TOKEN (a do consumo quando informada) precisa estar entre as lojas do PIN global.
  if (!globalSupervisorPinAllowedForStore(verification.payload.storeId)) return { ok: false, reason: "store_not_eligible" }

  const supervisor = await revalidarSupervisor(input.db ?? prisma, verification.payload.supervisorId)
  if (!supervisor) return { ok: false, reason: "supervisor_revoked" }
  // Identidade do autorizador vem do TOKEN assinado; o banco só confirma que ainda é supervisor.
  return {
    ok: true,
    supervisorId: verification.payload.supervisorId,
    supervisorNome: supervisor.name?.trim() || null,
    payload: verification.payload,
  }
}
