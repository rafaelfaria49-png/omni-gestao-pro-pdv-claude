/**
 * Supervisor INDIVIDUAL por PIN — OMNI-SUPERVISOR-PIN-STRUCTURAL-SECURITY-004 (fecha o achado F-3).
 *
 * Antes: um único PIN GLOBAL (`User`, sem loja, sem empresa, sem vínculo com conta real) co-assinava em
 * qualquer loja onde o operador tivesse sessão. A contenção da 003 (`SUPERVISOR_PIN_STORE_IDS`) só
 * restringia ONDE o segredo único valia — continuava um segredo compartilhado, sem dono.
 *
 * Agora (aditivo, convive com o legado durante a transição):
 *  - `SupervisorCredential` — PIN de UMA pessoa (`AdminUser`), só em hash (HMAC+bcrypt), com versão
 *    (rotação/revogação invalida tokens), validade e bloqueio persistente por tentativas erradas.
 *  - `SupervisorStoreGrant` — vínculo supervisor ↔ loja (e ações). Sem vínculo ativo, não vale na loja.
 *    Além do vínculo, a pessoa precisa CONTINUAR com pertença real à loja (`AdminUserStore`/`lojaId`, ou
 *    autoridade de plataforma), conta ativa e papel de supervisor (SUPER_ADMIN/ADMIN/GERENTE).
 *    Administrador global NÃO co-assina em loja nenhuma sem vínculo explícito: o PIN operacional nunca
 *    vira acesso irrestrito de plataforma.
 *  - `SupervisorStorePolicy` — cutover por loja: `legacyGlobalPinAllowed=false` desliga o PIN global ali.
 *
 * Tudo é REVALIDADO no consumo (não só na emissão): revogar o vínculo, a credencial, a pertença à loja,
 * desativar a conta ou rebaixar o papel corta a autorização na hora — inclusive tokens de 15 min já
 * emitidos.
 *
 * Esquema ausente (migration ainda não aplicada): detectado por `to_regclass` (nunca derruba uma
 * transação) e tratado como "sem supervisores individuais" — o legado segue exatamente como antes.
 *
 * Nenhum PIN, hash ou token entra em log ou retorno.
 */
import bcrypt from "bcryptjs"
import type { Prisma } from "@/generated/prisma"
import { prisma } from "@/lib/prisma"
import { isPlatformAuthority } from "@/lib/auth/access-policy"
import { isBlockedLegacySupervisorPin } from "@/lib/auth/pin-authorization"
import { dummySupervisorPinHash, isBcryptHash, resolvePinHashPepper, verifySupervisorPin } from "@/lib/auth/pin-hash"
import { authenticateSupervisorPin, SUPERVISOR_ROLE_FILTER } from "@/lib/auth/verify-supervisor-pin"

type EnvLike = Record<string, string | undefined>

/** Papéis (`AdminUser.role`) que podem ser supervisor individual. */
export const SUPERVISOR_INDIVIDUAL_ROLES: readonly string[] = ["SUPER_ADMIN", "ADMIN", "GERENTE"] as const
/** Tentativas erradas DIRIGIDAS a um supervisor antes do bloqueio persistente. */
export const SUPERVISOR_MAX_FAILED_ATTEMPTS = 5
export const SUPERVISOR_LOCK_MINUTES = 15
/** Acima disto, o pedido sem `supervisorId` é recusado (bcrypt por candidato) — escolha o supervisor. */
export const SUPERVISOR_MAX_CANDIDATES_WITHOUT_SELECTION = 8

/** Quem co-assinou. `legacy_global` = PIN global (`User`); `store` = supervisor individual. */
export type SupervisorRef =
  | { kind: "legacy_global"; supervisorId: string }
  | {
      kind: "store"
      /** `AdminUser.id` — a pessoa. */
      supervisorId: string
      credentialId: string
      grantVersion: number
      /** Presente em tokens: rotação/revogação invalida. Ausente em registros persistidos (dispensa). */
      credentialVersion?: number
    }

export type SupervisorRevalidado = { id: string; name: string }

/** Contexto de uso: loja e ação da co-assinatura. `strict` = ação nova que move dinheiro. */
export type SupervisorUsoCtx = { storeId: string; action?: string | null; strict?: boolean; now?: Date; travarVinculo?: boolean }

/** Mínimo do cliente Prisma (global ou transação). */
export type SupervisorDb = Pick<Prisma.TransactionClient, "user" | "supervisorCredential" | "supervisorStorePolicy" | "$queryRaw">

// ─── Env do PIN GLOBAL (contenção da 003, mantida para o legado) ──────────────────────────────────

/** Env com as lojas (ids, separados por vírgula) em que o PIN GLOBAL de supervisor vale. */
export const ENV_SUPERVISOR_PIN_STORE_IDS = "SUPERVISOR_PIN_STORE_IDS" as const

function lojasDoPinGlobal(env: EnvLike): string[] {
  return (env[ENV_SUPERVISOR_PIN_STORE_IDS] ?? "").split(",").map((s) => s.trim()).filter(Boolean)
}

/** PIN GLOBAL nesta loja pela env? Lista ausente/vazia → contrato anterior (todas). */
export function globalSupervisorPinAllowedForStore(storeId: string | null | undefined, env: EnvLike = process.env): boolean {
  const loja = (storeId ?? "").trim()
  if (!loja) return false
  const lista = lojasDoPinGlobal(env)
  return lista.length === 0 || lista.includes(loja)
}

/** Versão ESTRITA (ações novas que movem dinheiro): só loja LISTADA. Sem lista, nega. */
export function globalSupervisorPinListedForStore(storeId: string | null | undefined, env: EnvLike = process.env): boolean {
  const loja = (storeId ?? "").trim()
  if (!loja) return false
  return lojasDoPinGlobal(env).includes(loja)
}

// ─── Detecção do esquema (migration aplicada?) ────────────────────────────────────────────────────

let esquemaOverrideTests: boolean | null = null

/**
 * As três tabelas existem? `to_regclass` nunca lança — seguro dentro de transação (uma consulta a
 * tabela inexistente abortaria a transação do chamador). A decisão acompanha migrations e rollback.
 */
export async function supervisorIndividualInstalado(db: Pick<SupervisorDb, "$queryRaw"> = prisma): Promise<boolean> {
  if (esquemaOverrideTests !== null) return esquemaOverrideTests
  const rows = await db.$queryRaw<Array<{ ok: boolean }>>`
    SELECT (to_regclass('supervisor_credentials') IS NOT NULL
        AND to_regclass('supervisor_store_grants') IS NOT NULL
        AND to_regclass('supervisor_store_policies') IS NOT NULL) AS ok`
  return rows[0]?.ok === true
}

/** Só testes: força o resultado da detecção (null = volta a detectar). */
export function __setSupervisorIndividualInstaladoForTests(ok: boolean | null): void {
  esquemaOverrideTests = ok
}

// ─── Política do legado por loja ─────────────────────────────────────────────────────────────────

/**
 * O PIN GLOBAL vale nesta loja? Env (lista) E política da loja (cutover). `strict` exige a loja
 * LISTADA na env (ações novas que movem dinheiro não herdam o contrato aberto do F-3).
 */
export async function legacyGlobalPinAllowedForStore(
  db: Pick<SupervisorDb, "supervisorStorePolicy" | "$queryRaw">,
  storeId: string,
  opts: { strict?: boolean } = {},
  env: EnvLike = process.env,
): Promise<boolean> {
  const envOk = opts.strict ? globalSupervisorPinListedForStore(storeId, env) : globalSupervisorPinAllowedForStore(storeId, env)
  if (!envOk) return false
  if (!(await supervisorIndividualInstalado(db))) return true
  const politica = await db.supervisorStorePolicy.findUnique({ where: { storeId }, select: { legacyGlobalPinAllowed: true } })
  return politica?.legacyGlobalPinAllowed !== false
}

// ─── Regras do supervisor individual ─────────────────────────────────────────────────────────────

type ContaSupervisor = {
  id: string
  name: string
  active: boolean
  role: string
  accessScope: string | null
  lojaId: string | null
  mustChangePassword: boolean
  adminUserStores: Array<{ storeId: string }>
  _count: { adminUserStores: number }
}

const SELECT_CONTA = (storeId: string) =>
  ({
    id: true,
    name: true,
    active: true,
    role: true,
    accessScope: true,
    lojaId: true,
    mustChangePassword: true,
    adminUserStores: { where: { storeId }, select: { storeId: true } },
    _count: { select: { adminUserStores: true } },
  }) as const

/** Pertença REAL à loja — mesma regra do login (`auth.ts`): vínculos; sem vínculos, `lojaId`; ou plataforma. */
export function contaPertenceALoja(conta: Pick<ContaSupervisor, "role" | "accessScope" | "lojaId" | "adminUserStores" | "_count">, storeId: string): boolean {
  if (isPlatformAuthority({ role: conta.role, accessScope: conta.accessScope })) return true
  if (conta._count.adminUserStores > 0) return conta.adminUserStores.some((s) => s.storeId === storeId)
  return (conta.lojaId ?? "") === storeId
}

export function contaPodeSerSupervisor(conta: Pick<ContaSupervisor, "active" | "role" | "mustChangePassword">): boolean {
  return conta.active === true && !conta.mustChangePassword && SUPERVISOR_INDIVIDUAL_ROLES.includes(String(conta.role).toUpperCase())
}

/** Ação permitida pelo vínculo. Vazio = todas; autorização genérica (sem ação) só com vínculo pleno. */
export function vinculoPermiteAcao(actions: readonly string[], action: string | null | undefined): boolean {
  if (actions.length === 0) return true
  const a = (action ?? "").trim()
  return a.length > 0 && actions.includes(a)
}

const vigente = (expiresAt: Date | null, now: Date) => expiresAt == null || expiresAt.getTime() > now.getTime()

type CredencialCarregada = {
  id: string
  adminUserId: string
  pinHash: string
  credentialVersion: number
  active: boolean
  expiresAt: Date | null
  revokedAt: Date | null
  failedAttempts: number
  lockedUntil: Date | null
  adminUser: ContaSupervisor
  grants: Array<{ storeId: string; grantVersion: number; active: boolean; revokedAt: Date | null; expiresAt: Date | null; actions: string[] }>
}

/** A credencial (já carregada com conta + vínculo DESTA loja) vale para este uso agora? */
function credencialValeNaLoja(c: CredencialCarregada, ctx: SupervisorUsoCtx, now: Date): boolean {
  if (!c.active || c.revokedAt || !vigente(c.expiresAt, now) || !isBcryptHash(c.pinHash)) return false
  if (!contaPodeSerSupervisor(c.adminUser) || !contaPertenceALoja(c.adminUser, ctx.storeId)) return false
  // Defesa em profundidade: o vínculo é o DESTA loja mesmo que a consulta traga outros.
  const g = c.grants.find((x) => x.storeId === ctx.storeId)
  if (!g || !g.active || g.revokedAt || !vigente(g.expiresAt, now)) return false
  return vinculoPermiteAcao(g.actions, ctx.action)
}

const SELECT_CREDENCIAL = (storeId: string) =>
  ({
    id: true,
    adminUserId: true,
    pinHash: true,
    credentialVersion: true,
    active: true,
    expiresAt: true,
    revokedAt: true,
    failedAttempts: true,
    lockedUntil: true,
    adminUser: { select: SELECT_CONTA(storeId) },
    grants: { where: { storeId }, select: { storeId: true, grantVersion: true, active: true, revokedAt: true, expiresAt: true, actions: true } },
  }) as const

/**
 * Revalidação no CONSUMO (fora ou dentro de transação). `null` = não autoriza mais.
 * - legado: loja ainda aceita o PIN global (env + política) e o `User` segue com papel ADMIN;
 * - individual: credencial ativa/vigente/na mesma versão do token, conta ativa com papel de supervisor,
 *   pertença real à loja e vínculo ativo/vigente que cobre a ação.
 */
export async function revalidarSupervisor(db: SupervisorDb, ref: SupervisorRef, ctx: SupervisorUsoCtx): Promise<SupervisorRevalidado | null> {
  const storeId = (ctx.storeId ?? "").trim()
  if (!storeId || !ref.supervisorId) return null
  if (ref.kind === "legacy_global") {
    if (ctx.travarVinculo) {
      // A troca de política prende a mesma loja, inclusive se a primeira linha ainda não existe.
      await db.$queryRaw`SELECT "id" FROM "stores" WHERE "id" = ${storeId} FOR SHARE`
      await db.$queryRaw`SELECT "id" FROM "users" WHERE "id" = ${ref.supervisorId} FOR SHARE`
    }
    if (!(await legacyGlobalPinAllowedForStore(db, storeId, { strict: ctx.strict }))) return null
    const u = await db.user.findFirst({ where: { id: ref.supervisorId, ...SUPERVISOR_ROLE_FILTER }, select: { id: true, name: true } })
    return u ? { id: u.id, name: u.name } : null
  }
  if (!(await supervisorIndividualInstalado(db))) return null
  // A revogação usa a mesma ordem de travas: credencial → vínculo.
  if (ctx.travarVinculo) {
    await db.$queryRaw`SELECT "id" FROM "admin_users" WHERE "id" = ${ref.supervisorId} FOR UPDATE`
    await db.$queryRaw`SELECT "id" FROM "admin_user_stores" WHERE "adminUserId" = ${ref.supervisorId} ORDER BY "id" FOR SHARE`
    await db.$queryRaw`SELECT "id" FROM "supervisor_credentials" WHERE "id" = ${ref.credentialId} FOR SHARE`
    await db.$queryRaw`SELECT "id" FROM "supervisor_store_grants" WHERE "credentialId" = ${ref.credentialId} AND "storeId" = ${storeId} FOR SHARE`
  }
  const now = ctx.now ?? new Date()
  const c = (await db.supervisorCredential.findUnique({
    where: { id: ref.credentialId },
    select: SELECT_CREDENCIAL(storeId),
  })) as CredencialCarregada | null
  if (!c || c.adminUserId !== ref.supervisorId) return null
  if (ref.credentialVersion !== undefined && ref.credentialVersion !== c.credentialVersion) return null
  if (ref.grantVersion !== c.grants.find((g) => g.storeId === storeId)?.grantVersion) return null
  if (!credencialValeNaLoja(c, { ...ctx, storeId }, now)) return null
  return { id: c.adminUser.id, name: c.adminUser.name }
}

export class SupervisorNaoAutorizadoParaEscrita extends Error {
  constructor() {
    super("Supervisor não está mais autorizado. Solicite uma nova autorização.")
  }
}

/** Mantém a autorização válida até o commit do writer que consome a co-assinatura. */
export async function exigirSupervisorNaEscrita(
  tx: SupervisorDb,
  ref: SupervisorRef,
  ctx: { storeId: string; action: string; expiraEmSegundos?: number },
): Promise<void> {
  const supervisor = await revalidarSupervisor(tx, ref, { ...ctx, travarVinculo: true })
  if (!supervisor || (ctx.expiraEmSegundos !== undefined && ctx.expiraEmSegundos * 1000 <= Date.now())) {
    throw new SupervisorNaoAutorizadoParaEscrita()
  }
}

// ─── Autenticação do PIN numa loja (emissão e rotas que recebem o PIN no corpo) ──────────────────

export type AutenticacaoSupervisorLoja =
  | { ok: true; ref: SupervisorRef; nome: string }
  | {
      ok: false
      /**
       * `no_match` PIN errado/sem supervisor · `locked` supervisor escolhido está bloqueado ·
       * `ambiguous` o PIN casa com mais de um supervisor da loja (escolher quem) ·
       * `selection_required` loja com supervisores demais para busca sem escolha.
       */
      reason: "no_match" | "locked" | "ambiguous" | "selection_required"
    }

async function queimarTempo(pin: string): Promise<void> {
  await bcrypt.compare(pin, await dummySupervisorPinHash())
}

async function registrarFalhaDirigida(c: Pick<CredencialCarregada, "id" | "credentialVersion">, now: Date): Promise<void> {
  // Atômico (duas falhas concorrentes não se perdem) e vale entre instâncias.
  // As colunas são `timestamp` SEM fuso gravadas em UTC pelo Prisma: o instante vai como texto ISO e é
  // convertido explicitamente para UTC — um Date cru seria convertido pelo fuso da SESSÃO do banco.
  const bloqueadoAte = new Date(now.getTime() + SUPERVISOR_LOCK_MINUTES * 60_000).toISOString()
  await prisma.$executeRaw`
    UPDATE "supervisor_credentials"
       SET "failedAttempts" = "failedAttempts" + 1,
           "lockedUntil" = CASE WHEN "failedAttempts" + 1 >= ${SUPERVISOR_MAX_FAILED_ATTEMPTS}
                                THEN (${bloqueadoAte}::timestamptz AT TIME ZONE 'UTC')
                                ELSE "lockedUntil" END,
           "updatedAt" = (${now.toISOString()}::timestamptz AT TIME ZONE 'UTC')
     WHERE "id" = ${c.id} AND "credentialVersion" = ${c.credentialVersion} AND "active" = true`
}

async function confirmarPinValido(c: CredencialCarregada, ctx: SupervisorUsoCtx, now: Date): Promise<AutenticacaoSupervisorLoja> {
  const grant = c.grants.find((g) => g.storeId === ctx.storeId)
  if (!grant) return { ok: false, reason: "no_match" }
  // O resultado do bcrypt pode chegar depois de uma rotação ou de um bloqueio concorrente.
  const atualizado = await prisma.supervisorCredential.updateMany({
    where: {
      id: c.id,
      credentialVersion: c.credentialVersion,
      active: true,
      revokedAt: null,
      OR: [{ lockedUntil: null }, { lockedUntil: { lte: now } }],
    },
    data: { failedAttempts: 0, lockedUntil: null },
  })
  if (atualizado.count !== 1) return { ok: false, reason: "no_match" }
  const ref = {
    kind: "store" as const,
    supervisorId: c.adminUserId,
    credentialId: c.id,
    credentialVersion: c.credentialVersion,
    grantVersion: grant.grantVersion,
  }
  const supervisor = await revalidarSupervisor(prisma, ref, ctx)
  return supervisor ? { ok: true, ref, nome: supervisor.name } : { ok: false, reason: "no_match" }
}

/**
 * Autentica um PIN NESTA loja. Ordem: supervisores individuais com vínculo válido na loja; depois,
 * só sem `supervisorId` e só se a loja ainda aceita, o PIN global legado. Nunca consulta PIN de
 * supervisor de outra loja. O PIN nunca é logado nem devolvido.
 *
 * Com `supervisorId` (pessoa escolhida na tela): compara só com ela; erro conta para o bloqueio
 * persistente DELA. Sem `supervisorId`: compara com os supervisores da loja (até
 * `SUPERVISOR_MAX_CANDIDATES_WITHOUT_SELECTION`); colisão de PIN entre dois deles → `ambiguous`
 * (sem autorizar nenhum).
 */
export async function autenticarSupervisorNaLoja(
  input: { pin: string; storeId: string; supervisorId?: string | null; action?: string | null; strict?: boolean; now?: Date },
  env: EnvLike = process.env,
): Promise<AutenticacaoSupervisorLoja> {
  const pin = (input.pin ?? "").trim()
  const storeId = (input.storeId ?? "").trim()
  const escolhido = (input.supervisorId ?? "").trim()
  const now = input.now ?? new Date()
  if (!pin || !storeId || isBlockedLegacySupervisorPin(pin) || !resolvePinHashPepper(env)) {
    await queimarTempo(pin || "x")
    return { ok: false, reason: "no_match" }
  }

  const ctx: SupervisorUsoCtx = { storeId, action: input.action, strict: input.strict, now }
  let candidatas: CredencialCarregada[] = []
  if (await supervisorIndividualInstalado()) {
    candidatas = (await prisma.supervisorCredential.findMany({
      where: {
        active: true,
        revokedAt: null,
        ...(escolhido ? { adminUserId: escolhido } : {}),
        grants: { some: { storeId, active: true, revokedAt: null } },
      },
      select: SELECT_CREDENCIAL(storeId),
      orderBy: { createdAt: "asc" },
      take: SUPERVISOR_MAX_CANDIDATES_WITHOUT_SELECTION + 1,
    })) as CredencialCarregada[]
    // Se a busca foi truncada, exigir escolha antes do filtro evita ocultar uma segunda correspondência.
    if (!escolhido && candidatas.length > SUPERVISOR_MAX_CANDIDATES_WITHOUT_SELECTION) {
      return { ok: false, reason: "selection_required" }
    }
    candidatas = candidatas.filter((c) => credencialValeNaLoja(c, ctx, now))
  }

  if (escolhido) {
    const c = candidatas[0]
    if (!c) {
      await queimarTempo(pin)
      return { ok: false, reason: "no_match" }
    }
    if (c.lockedUntil && c.lockedUntil.getTime() > now.getTime()) {
      await queimarTempo(pin)
      return { ok: false, reason: "locked" }
    }
    if (!(await verifySupervisorPin(pin, c.pinHash, env))) {
      await registrarFalhaDirigida(c, now)
      return { ok: false, reason: "no_match" }
    }
    return confirmarPinValido(c, ctx, now)
  }

  const casam: CredencialCarregada[] = []
  for (const c of candidatas) {
    if (c.lockedUntil && c.lockedUntil.getTime() > now.getTime()) continue
    if (await verifySupervisorPin(pin, c.pinHash, env)) casam.push(c)
  }
  if (casam.length > 1) return { ok: false, reason: "ambiguous" }
  if (casam.length === 1) {
    const c = casam[0]!
    return confirmarPinValido(c, ctx, now)
  }

  if (await legacyGlobalPinAllowedForStore(prisma, storeId, { strict: input.strict }, env)) {
    const legado = await authenticateSupervisorPin(pin, env)
    if (legado) return { ok: true, ref: { kind: "legacy_global", supervisorId: legado.id }, nome: legado.name }
    return { ok: false, reason: "no_match" }
  }
  if (candidatas.length === 0) await queimarTempo(pin)
  return { ok: false, reason: "no_match" }
}

/** Supervisores individuais válidos na loja (para a tela escolher quem co-assina). Só id e nome. */
export async function listarSupervisoresDaLoja(storeId: string, now: Date = new Date()): Promise<Array<{ id: string; nome: string }>> {
  const sid = (storeId ?? "").trim()
  if (!sid || !(await supervisorIndividualInstalado())) return []
  const rows = (await prisma.supervisorCredential.findMany({
    where: { active: true, revokedAt: null, grants: { some: { storeId: sid, active: true, revokedAt: null } } },
    select: SELECT_CREDENCIAL(sid),
    orderBy: { createdAt: "asc" },
  })) as CredencialCarregada[]
  return rows
    .filter((c) => credencialValeNaLoja(c, { storeId: sid }, now) || credencialValeNaLojaParaAlgumaAcao(c, sid, now))
    .map((c) => ({ id: c.adminUserId, nome: c.adminUser.name.trim() || "Supervisor" }))
}

function credencialValeNaLojaParaAlgumaAcao(c: CredencialCarregada, storeId: string, now: Date): boolean {
  const acoes = c.grants[0]?.actions ?? []
  return acoes.some((a) => credencialValeNaLoja(c, { storeId, action: a }, now))
}

/** Lê a referência do supervisor gravada em token/registro. Ausência de `kind` = legado. */
export function supervisorRefDe(input: {
  supervisorId?: unknown
  supervisorKind?: unknown
  credentialId?: unknown
  credentialVersion?: unknown
  grantVersion?: unknown
}): SupervisorRef | null {
  const supervisorId = typeof input.supervisorId === "string" ? input.supervisorId.trim() : ""
  if (!supervisorId) return null
  if (input.supervisorKind === "store") {
    const credentialId = typeof input.credentialId === "string" ? input.credentialId.trim() : ""
    const grantVersion = input.grantVersion
    if (!credentialId || typeof grantVersion !== "number" || !Number.isInteger(grantVersion) || grantVersion < 1) return null
    const v = input.credentialVersion
    return { kind: "store", supervisorId, credentialId, grantVersion, ...(typeof v === "number" && Number.isInteger(v) ? { credentialVersion: v } : {}) }
  }
  if (input.supervisorKind !== undefined && input.supervisorKind !== null && input.supervisorKind !== "legacy_global") return null
  return { kind: "legacy_global", supervisorId }
}

/** A dispensa acompanha a versão do vínculo. A rotação normal do PIN invalida cookies, mas preserva dispensas. */
export function camposSupervisorRef(ref: SupervisorRef): { supervisorKind: SupervisorRef["kind"]; credentialId?: string; grantVersion?: number } {
  return ref.kind === "store"
    ? { supervisorKind: "store", credentialId: ref.credentialId, grantVersion: ref.grantVersion }
    : { supervisorKind: "legacy_global" }
}
