import "server-only"
import { z } from "zod"
import type { MarketplaceConnection, Prisma } from "@/generated/prisma"
import { prisma } from "@/lib/prisma"
import type { MarketplaceGrant, MarketplaceReadOnlyAdapter } from "../read-only-adapter"
import type { MarketplaceReadConnection, MarketplaceReadPage, MarketplaceSeller } from "../read-only-types"
import { meliNumericId } from "./adapter"
import { MELI_CONNECTION_PREFIX, MELI_STATE_TTL_MS, type MercadoLivreConfig } from "./config"
import { opaqueId, openMeli, sealMeli, sha256 } from "./crypto"
import { MeliFailure, meliFailure } from "./errors"

const provider = "MERCADO_LIVRE" as const
const opaqueIdSchema = z.string().regex(/^[A-Za-z0-9_-]{43}$/)
const intentSchema = z.object({
  storeId: z.string().min(1).max(128),
  userId: z.string().min(1).max(128),
  state: opaqueIdSchema,
  verifier: opaqueIdSchema,
  expiresAt: z.number(),
  sellerId: meliNumericId.optional(),
})
const metadataSchema = z.object({
  state: z.enum(["not_configured", "validated", "reconnect_required", "insufficient_permissions", "disconnected", "communication_error"]),
  seller: z.object({ id: meliNumericId, nickname: z.string().nullable(), siteStatus: z.string().nullable(), testAccount: z.boolean() }).optional(),
  grant: z.object({ id: opaqueIdSchema, appId: z.string(), expiresAt: z.number(), scopes: z.array(z.string()) }).optional(),
  pending: z.object({
    digest: opaqueIdSchema, expiresAt: z.number(), used: z.boolean(), sellerId: meliNumericId.optional(),
  }).optional(),
  renewal: z.object({ id: opaqueIdSchema, expiresAt: z.number() }).optional(),
  retryAt: z.number().optional(),
})
const cursorSchema = z.object({ scrollId: z.string().min(1).max(2048), expiresAt: z.number() })
const REFRESH_AHEAD_MS = 60_000
const CALLBACK_LEASE_MS = 30_000
const RENEWAL_LEASE_MS = 30_000
const CURSOR_TTL_MS = 4 * 60_000

type Actor = Pick<z.infer<typeof intentSchema>, "storeId" | "userId">
type Intent = z.infer<typeof intentSchema>
type Metadata = z.infer<typeof metadataSchema>
type Credentials = Pick<MarketplaceConnection, "accessToken" | "refreshToken">
type Scope = { storeId: string; sellerId: string; grantId: string }
type ReadAuthorization = Scope & {
  accessToken: string
  accessCiphertext: string
  scrollId?: string
}

const emptyCredentials: Credentials = { accessToken: "", refreshToken: "" }

function whereStore(storeId: string) {
  return { id: MELI_CONNECTION_PREFIX + sha256(storeId), storeId, provider }
}

function metadataOf(row: MarketplaceConnection | null): Metadata {
  if (!row) return { state: "not_configured" }
  const parsed = metadataSchema.safeParse(row.metadata)
  if (!parsed.success || (parsed.data.grant && !parsed.data.seller)) throw new MeliFailure("communication_error")
  return parsed.data
}

async function lock(tx: Prisma.TransactionClient, key: string) {
  await tx.$queryRaw`SELECT pg_advisory_xact_lock(hashtextextended(${key}, 0))::text AS lock`
}

// Nenhuma chamada ao provedor acontece com uma transação aberta.
function forStore<T>(
  storeId: string,
  action: (tx: Prisma.TransactionClient, row: MarketplaceConnection | null, metadata: Metadata) => Promise<T>,
) {
  return prisma.$transaction(async (tx) => {
    await lock(tx, `marketplace:mercado-livre:store:${storeId}`)
    const row = await tx.marketplaceConnection.findFirst({ where: whereStore(storeId) })
    return action(tx, row, metadataOf(row))
  }, { isolationLevel: "ReadCommitted" })
}

function writeState(
  tx: Prisma.TransactionClient, storeId: string, metadata: Metadata,
  extra?: Partial<Credentials> & { accountName?: string },
) {
  const status = metadata.state === "validated" ? "CONNECTED" :
    metadata.state === "disconnected" || metadata.state === "not_configured" ? "DISCONNECTED" : "ERROR"
  return tx.marketplaceConnection.update({
    where: whereStore(storeId),
    data: { metadata, status, ...extra },
  })
}

async function audit(tx: Prisma.TransactionClient, actor: Actor, action: "authorized" | "disconnected", sellerId?: string) {
  await tx.logsAuditoria.create({
    data: {
      action: `marketplace.mercado_livre.${action}`,
      userLabel: actor.userId,
      detail: action === "authorized" ? "Autorização de leitura do Mercado Livre confirmada." : "Conexão Mercado Livre desconectada nesta unidade.",
      metadata: JSON.stringify({ storeId: actor.storeId, connectionId: whereStore(actor.storeId).id, sellerId }),
      source: "marketplace",
    },
  })
}

async function checkSellerOwner(tx: Prisma.TransactionClient, storeId: string, sellerId: string) {
  await lock(tx, `marketplace:mercado-livre:seller:${sellerId}`)
  const [store] = await tx.$queryRaw<{ createdAt: Date }[]>`
    SELECT "createdAt" FROM stores WHERE id = ${storeId} FOR KEY SHARE
  `
  if (!store) throw new MeliFailure("invalid_state")
  const id = "meli-seller-owner-v1-" + sha256(sellerId)
  const action = "marketplace.mercado_livre.seller_bound"
  const metadata = JSON.stringify({ storeId, storeCreatedAt: store.createdAt.toISOString(), sellerId })
  // O registro de auditoria fica fora do cascade de Store. O ID é fixo por vendedor.
  const owner = await tx.logsAuditoria.findUnique({ where: { id }, select: { action: true, metadata: true } })
  if (owner) {
    return owner.action === action && owner.metadata === metadata ? { id, action, metadata, exists: true } : null
  }
  // Compatibilidade com conexões verificadas antes do registro durável.
  const previous = await tx.marketplaceConnection.findFirst({
    where: {
      id: { startsWith: MELI_CONNECTION_PREFIX }, provider, storeId: { not: storeId },
      metadata: { path: ["seller", "id"], equals: sellerId },
    },
    select: { id: true },
  })
  return previous ? null : { id, action, metadata, exists: false }
}

async function reserveSeller(tx: Prisma.TransactionClient, actor: Actor, sellerId: string) {
  const owner = await checkSellerOwner(tx, actor.storeId, sellerId)
  if (!owner) throw new MeliFailure("account_mismatch")
  if (owner.exists) return
  const { id, action, metadata } = owner
  await tx.logsAuditoria.create({
    data: { id, action, metadata, source: "marketplace", userLabel: actor.userId, detail: "Vendedor Mercado Livre reservado à unidade." },
  })
}

async function checkSellerBeforeConsent(tx: Prisma.TransactionClient, storeId: string, sellerId: string) {
  if (!(await checkSellerOwner(tx, storeId, sellerId))) throw new MeliFailure("account_mismatch")
  // O lock por vendedor também serializa a consulta e a gravação da intenção conhecida.
  const otherPending = await tx.marketplaceConnection.findFirst({
    where: {
      id: { startsWith: MELI_CONNECTION_PREFIX }, provider, storeId: { not: storeId },
      AND: [
        { metadata: { path: ["pending", "sellerId"], equals: sellerId } },
        { metadata: { path: ["pending", "expiresAt"], gt: Date.now() } },
      ],
    },
    select: { id: true },
  })
  if (otherPending) throw new MeliFailure("operation_in_progress")
}

function sellerAllowed(config: MercadoLivreConfig, seller: MarketplaceSeller | undefined) {
  if (!seller) return true
  if (config.qaSellerId) return seller.id === config.qaSellerId
  return !config.testSellersOnly || seller.testAccount
}

function requireAllowedSeller(config: MercadoLivreConfig, seller: MarketplaceSeller | undefined) {
  if (!sellerAllowed(config, seller)) throw new MeliFailure(config.qaSellerId ? "account_mismatch" : "test_seller_required")
}

function vaultContext(kind: string, scope: Scope) {
  return [kind, scope.storeId, scope.sellerId, scope.grantId]
}

function encryptGrant(config: MercadoLivreConfig, scope: Scope, grant: MarketplaceGrant): Credentials {
  return {
    accessToken: sealMeli(config, vaultContext("access-token", scope), grant.accessToken),
    refreshToken: sealMeli(config, vaultContext("refresh-token", scope), grant.refreshToken),
  }
}

function pendingIsActive(metadata: Metadata) {
  return !!metadata.pending && metadata.pending.expiresAt > Date.now()
}

function activeRenewal(metadata: Metadata) {
  return metadata.renewal && metadata.renewal.expiresAt > Date.now()
}

/**
 * Vendedor reservado a esta unidade (M01). Permanece após desconectar, para manter visíveis
 * as importações e os vínculos da mesma conta. Leitura no canal continua exigindo o grant.
 */
export async function reservedMercadoLivreSeller(
  tx: Pick<Prisma.TransactionClient, "marketplaceConnection">, storeId: string, config: MercadoLivreConfig,
): Promise<string | null> {
  if (!config.storeIds.has(storeId)) return null
  const row = await tx.marketplaceConnection.findFirst({ where: whereStore(storeId) })
  const seller = metadataOf(row).seller
  return sellerAllowed(config, seller) ? seller?.id ?? null : null
}

export async function describeMercadoLivre(storeId: string, config: MercadoLivreConfig | null): Promise<MarketplaceReadConnection> {
  const enabled = config?.storeIds.has(storeId) ?? false
  const initial: MarketplaceReadConnection = {
    enabled, state: "not_configured", seller: null, scopes: [], canRead: false, canDisconnect: false,
  }
  if (!enabled || !config) return initial
  const row = await prisma.marketplaceConnection.findFirst({ where: whereStore(storeId) })
  if (!row) return initial
  const metadata = metadataOf(row)
  if (!sellerAllowed(config, metadata.seller)) return { ...initial, state: "insufficient_permissions" }
  const grant = metadata.grant
  const scope = grant && metadata.seller ? { storeId, sellerId: metadata.seller.id, grantId: grant.id } : null
  const hasGrant = !!(scope && grant?.appId === config.clientId &&
    openMeli(config, vaultContext("access-token", scope), row.accessToken) &&
    openMeli(config, vaultContext("refresh-token", scope), row.refreshToken))
  let state: MarketplaceReadConnection["state"] = metadata.state
  if (pendingIsActive(metadata)) state = "awaiting_authorization"
  else if (grant && (!hasGrant || (metadata.renewal && !activeRenewal(metadata)))) state = "reconnect_required"
  else if (grant && state === "validated" && grant.expiresAt <= Date.now()) state = "token_expired"
  return {
    enabled,
    state,
    seller: metadata.seller ?? null,
    scopes: hasGrant ? grant?.scopes ?? [] : [],
    canRead: hasGrant && ["validated", "token_expired", "communication_error"].includes(state),
    canDisconnect: pendingIsActive(metadata) || hasGrant || (!!metadata.seller && state !== "disconnected"),
  }
}

export async function startMercadoLivre(
  config: MercadoLivreConfig, adapter: MarketplaceReadOnlyAdapter, actor: Actor, declaredSellerId?: string,
) {
  const intent = await forStore(actor.storeId, async (tx, row, metadata): Promise<Intent> => {
    requireAllowedSeller(config, metadata.seller)
    if (activeRenewal(metadata) || (pendingIsActive(metadata) && metadata.pending?.used)) throw new MeliFailure("operation_in_progress")
    const knownSellerId = metadata.seller?.id
    if (knownSellerId && declaredSellerId && knownSellerId !== declaredSellerId) throw new MeliFailure("account_mismatch")
    if (config.qaSellerId && declaredSellerId && config.qaSellerId !== declaredSellerId) throw new MeliFailure("account_mismatch")
    const sellerId = knownSellerId ?? config.qaSellerId ?? declaredSellerId
    if (sellerId) await checkSellerBeforeConsent(tx, actor.storeId, sellerId)
    const state = opaqueId()
    const expiresAt = Date.now() + MELI_STATE_TTL_MS
    const pending = { digest: sha256(state), expiresAt, used: false, sellerId }
    if (row) await writeState(tx, actor.storeId, { ...metadata, pending })
    else await tx.marketplaceConnection.create({
      data: { ...whereStore(actor.storeId), accountName: "Mercado Livre", metadata: { ...metadata, pending } },
    })
    return { storeId: actor.storeId, userId: actor.userId, state, verifier: opaqueId(), expiresAt, sellerId }
  })
  return {
    authorizationUrl: adapter.authorizationUrl(intent.state, sha256(intent.verifier)),
    cookie: sealMeli(config, ["callback", config.redirectUri], JSON.stringify(intent)),
  }
}

export function parseMercadoLivreIntent(config: MercadoLivreConfig, cookie: string, state: string): Intent | null {
  const opened = openMeli(config, ["callback", config.redirectUri], cookie)
  if (!opened) return null
  const intent = intentSchema.safeParse(JSON.parse(opened))
  if (!intent.success || intent.data.state !== state || intent.data.expiresAt <= Date.now() ||
      (config.qaSellerId && intent.data.sellerId !== config.qaSellerId) ||
      !config.storeIds.has(intent.data.storeId)) return null
  return intent.data
}

export async function finishMercadoLivre(
  config: MercadoLivreConfig, adapter: MarketplaceReadOnlyAdapter, intent: Intent, code: string | null,
) {
  const digest = sha256(intent.state)
  const prepared = await forStore(intent.storeId, async (tx, _row, metadata) => {
    const pending = metadata.pending
    if (!pending || pending.used || pending.digest !== digest || pending.sellerId !== intent.sellerId ||
        !pendingIsActive(metadata)) throw new MeliFailure("invalid_state")
    const sellerId = intent.sellerId ?? metadata.seller?.id
    if (code && sellerId) {
      const owner = await checkSellerOwner(tx, intent.storeId, sellerId)
      // Outra loja pode ter obtido admissão enquanto o lock por vendedor estava ocupado.
      if (!pendingIsActive(metadata)) throw new MeliFailure("invalid_state")
      if (!owner) {
        await writeState(tx, intent.storeId, { ...metadata, pending: undefined })
        return { accepted: false as const }
      }
    }
    // A tentativa é consumida antes da chamada externa, inclusive se o provedor falhar.
    await writeState(tx, intent.storeId, {
      ...metadata, pending: { ...pending, used: true, sellerId, expiresAt: Date.now() + CALLBACK_LEASE_MS },
    })
    return { accepted: true as const, sellerId }
  })
  if (!prepared.accepted) throw new MeliFailure("account_mismatch")
  try {
    if (!code) throw new MeliFailure("denied")
    const grant = await adapter.exchangeCode(code, intent.verifier)
    if (prepared.sellerId && prepared.sellerId !== grant.sellerId) throw new MeliFailure("account_mismatch")
    const seller = await adapter.identifySeller(grant.accessToken)
    if (grant.sellerId !== seller.id) throw new MeliFailure("account_mismatch")
    requireAllowedSeller(config, seller)
    await forStore(intent.storeId, async (tx, _row, metadata) => {
      const pending = metadata.pending
      if (!pending?.used || pending.digest !== digest || !pendingIsActive(metadata)) throw new MeliFailure("invalid_state")
      if (metadata.seller && metadata.seller.id !== seller.id) throw new MeliFailure("account_mismatch")
      await reserveSeller(tx, intent, seller.id)
      if (!pendingIsActive(metadata)) throw new MeliFailure("invalid_state")
      const grantId = opaqueId()
      await writeState(tx, intent.storeId, {
        state: "validated",
        seller,
        grant: { id: grantId, appId: config.clientId, expiresAt: grant.expiresAt, scopes: grant.scopes },
      }, {
        ...encryptGrant(config, { storeId: intent.storeId, sellerId: seller.id, grantId }, grant),
        accountName: seller.nickname || "Mercado Livre",
      })
      await audit(tx, intent, "authorized", seller.id)
    })
  } catch (error) {
    const failure = meliFailure(error)
    await forStore(intent.storeId, async (tx, _row, metadata) => {
      if (metadata.pending?.digest !== digest) return
      const denied = failure.code === "denied" || failure.code === "account_mismatch"
      const insufficient = failure.code === "insufficient_permissions" || failure.code === "test_seller_required"
      const state = metadata.grant || denied ? metadata.state : insufficient ? "insufficient_permissions" :
        failure.code === "reconnect_required" ? "reconnect_required" : "communication_error"
      await writeState(tx, intent.storeId, { ...metadata, pending: undefined, state })
    })
    throw failure
  }
}

export async function disconnectMercadoLivre(config: MercadoLivreConfig, actor: Actor) {
  await forStore(actor.storeId, async (tx, row, metadata) => {
    requireAllowedSeller(config, metadata.seller)
    if (!row || (metadata.state === "disconnected" && !metadata.pending)) return
    if (activeRenewal(metadata) || (pendingIsActive(metadata) && metadata.pending?.used)) throw new MeliFailure("operation_in_progress")
    await writeState(tx, actor.storeId, { state: "disconnected", seller: metadata.seller }, emptyCredentials)
    await audit(tx, actor, "disconnected", metadata.seller?.id)
  })
}

function readCursor(config: MercadoLivreConfig, scope: Scope, cursor: string | undefined) {
  if (cursor === undefined) return undefined
  const opened = openMeli(config, vaultContext("listings-page", scope), cursor)
  const parsed = opened && cursorSchema.safeParse(JSON.parse(opened))
  if (!parsed || !parsed.success || parsed.data.expiresAt <= Date.now()) throw new MeliFailure("invalid_cursor")
  return parsed.data.scrollId
}

async function prepareRead(config: MercadoLivreConfig, storeId: string, cursor: string | undefined) {
  return forStore(storeId, async (tx, row, metadata) => {
    const grant = metadata.grant
    requireAllowedSeller(config, metadata.seller)
    if (pendingIsActive(metadata) || activeRenewal(metadata)) throw new MeliFailure("operation_in_progress")
    if (metadata.state === "insufficient_permissions" || metadata.state === "disconnected") throw new MeliFailure(metadata.state)
    if (!row || !metadata.seller || !grant || grant.appId !== config.clientId) throw new MeliFailure("reconnect_required")
    const scope = { storeId, sellerId: metadata.seller.id, grantId: grant.id }
    const scrollId = readCursor(config, scope, cursor)
    if (metadata.retryAt && metadata.retryAt > Date.now()) {
      throw new MeliFailure("rate_limited", Math.ceil((metadata.retryAt - Date.now()) / 1000))
    }
    const accessToken = openMeli(config, vaultContext("access-token", scope), row.accessToken)
    const refreshToken = openMeli(config, vaultContext("refresh-token", scope), row.refreshToken)
    if (metadata.renewal || !accessToken || !refreshToken) {
      await writeState(tx, storeId, { state: "reconnect_required", seller: metadata.seller }, emptyCredentials)
      return { kind: "reconnect" as const }
    }
    if (grant.expiresAt > Date.now() + REFRESH_AHEAD_MS) {
      return { kind: "ready" as const, ...scope, accessToken, accessCiphertext: row.accessToken, scrollId }
    }
    // O marcador é durável: se o worker morrer depois de o provedor rotacionar o token, outra
    // instância pede nova autorização em vez de reenviar o refresh token de uso único.
    const renewal = { id: opaqueId(), expiresAt: Date.now() + RENEWAL_LEASE_MS }
    await writeState(tx, storeId, { ...metadata, renewal })
    return { kind: "renew" as const, ...scope, renewalId: renewal.id, refreshToken, scrollId }
  })
}

async function recordFailure(
  tx: Prisma.TransactionClient, storeId: string, metadata: Metadata, failure: MeliFailure, refreshing: boolean,
) {
  if (failure.code === "invalid_cursor") return
  if (failure.code === "rate_limited") {
    await writeState(tx, storeId, {
      ...metadata, state: "communication_error", renewal: undefined, retryAt: Date.now() + (failure.retryAfter ?? 30) * 1000,
    })
    return
  }
  const state = failure.code === "account_mismatch" ? "reconnect_required" :
    failure.code === "insufficient_permissions" || failure.code === "reconnect_required" ? failure.code : "communication_error"
  if (refreshing || state !== "communication_error") {
    await writeState(tx, storeId, { state, seller: metadata.seller }, emptyCredentials)
  } else {
    await writeState(tx, storeId, { ...metadata, state, retryAt: undefined })
  }
}

async function authorizeRead(
  config: MercadoLivreConfig, adapter: MarketplaceReadOnlyAdapter, storeId: string, cursor: string | undefined,
): Promise<ReadAuthorization> {
  const prepared = await prepareRead(config, storeId, cursor)
  if (prepared.kind === "reconnect") throw new MeliFailure("reconnect_required")
  if (prepared.kind === "ready") return prepared
  let grant: MarketplaceGrant
  try {
    grant = await adapter.refresh(prepared.refreshToken)
    if (grant.sellerId !== prepared.sellerId) throw new MeliFailure("account_mismatch")
  } catch (error) {
    const failure = meliFailure(error)
    await forStore(storeId, async (tx, _row, metadata) => {
      if (metadata.renewal?.id === prepared.renewalId) await recordFailure(tx, storeId, metadata, failure, true)
    })
    throw failure
  }
  const credentials = encryptGrant(config, prepared, grant)
  await forStore(storeId, async (tx, _row, metadata) => {
    if (metadata.renewal?.id !== prepared.renewalId || metadata.grant?.id !== prepared.grantId) throw new MeliFailure("reconnect_required")
    await writeState(tx, storeId, {
      ...metadata,
      state: "validated",
      renewal: undefined,
      retryAt: undefined,
      grant: { ...metadata.grant, expiresAt: grant.expiresAt, scopes: grant.scopes },
    }, credentials)
  })
  return {
    storeId, sellerId: prepared.sellerId, grantId: prepared.grantId, scrollId: prepared.scrollId,
    accessToken: grant.accessToken, accessCiphertext: credentials.accessToken,
  }
}

export async function readMercadoLivreAds(
  config: MercadoLivreConfig, adapter: MarketplaceReadOnlyAdapter, storeId: string, cursor?: string,
): Promise<MarketplaceReadPage> {
  return (await readMercadoLivreAdsScoped(config, adapter, storeId, cursor)).page
}

/** Mesma leitura, informando o vendedor cujo grant foi usado (a importação confere com o seu escopo). */
export async function readMercadoLivreAdsScoped(
  config: MercadoLivreConfig, adapter: MarketplaceReadOnlyAdapter, storeId: string, cursor?: string,
): Promise<{ page: MarketplaceReadPage; sellerId: string }> {
  const authorization = await authorizeRead(config, adapter, storeId, cursor)
  const startedAt = Date.now()
  let page: MarketplaceReadPage
  try {
    page = await adapter.listAds(authorization.accessToken, authorization.sellerId, authorization.scrollId)
  } catch (error) {
    const failure = meliFailure(error)
    await forStore(storeId, async (tx, row, metadata) => {
      if (metadata.grant?.id === authorization.grantId && row?.accessToken === authorization.accessCiphertext &&
          !metadata.renewal && !pendingIsActive(metadata)) {
        await recordFailure(tx, storeId, metadata, failure, false)
      }
    })
    throw failure
  }
  await forStore(storeId, async (tx, _row, metadata) => {
    if (metadata.grant?.id !== authorization.grantId || pendingIsActive(metadata)) throw new MeliFailure("reconnect_required")
    if (metadata.state === "communication_error" && !metadata.retryAt && !metadata.renewal) {
      await writeState(tx, storeId, { ...metadata, state: "validated" })
    }
  })
  return { sellerId: authorization.sellerId, page: {
    ...page,
    nextCursor: page.nextCursor && sealMeli(config, vaultContext("listings-page", authorization), JSON.stringify({
      scrollId: page.nextCursor, expiresAt: startedAt + CURSOR_TTL_MS,
    })),
  } }
}

function isReadOnlyGrant(grant: Metadata["grant"], config: MercadoLivreConfig) {
  return grant?.appId === config.clientId && grant.scopes.length === 2 &&
    grant.scopes.includes("read") && grant.scopes.includes("offline_access")
}

/** Resolve somente a identidade M01 ativa e inequívoca. A gravação usa a mesma trava da conexão. */
export async function routeMercadoLivreNotification<T>(
  config: MercadoLivreConfig, sellerId: string,
  accept: (tx: Prisma.TransactionClient, storeId: string) => Promise<T>,
): Promise<T | null> {
  const matches = await prisma.marketplaceConnection.findMany({
    where: {
      id: { startsWith: MELI_CONNECTION_PREFIX }, provider,
      storeId: { in: [...config.storeIds] }, metadata: { path: ["seller", "id"], equals: sellerId },
    },
    select: { storeId: true },
    take: 2,
  })
  if (matches.length !== 1) return null
  const { storeId } = matches[0]
  return forStore(storeId, async (tx, _row, metadata) => {
    if (metadata.seller?.id !== sellerId || !sellerAllowed(config, metadata.seller) ||
        !isReadOnlyGrant(metadata.grant, config) || pendingIsActive(metadata) ||
        !["validated", "communication_error"].includes(metadata.state) ||
        !(await checkSellerOwner(tx, storeId, sellerId))) return null
    return accept(tx, storeId)
  })
}

/** Reusa o cofre e a renovação M01. A projeção só pode ser gravada sob o mesmo grant. */
export async function withMercadoLivreLifecycleRead<T, R>(
  config: MercadoLivreConfig, adapter: MarketplaceReadOnlyAdapter, storeId: string, sellerId: string,
  read: (token: string) => Promise<T>, apply: (tx: Prisma.TransactionClient, result: T) => Promise<R>,
): Promise<R> {
  if (!config.storeIds.has(storeId)) throw new MeliFailure("not_configured")
  const assertGrant = (metadata: Metadata, grantId?: string) => {
    if (metadata.seller?.id !== sellerId || !sellerAllowed(config, metadata.seller)) throw new MeliFailure("account_mismatch")
    if (!isReadOnlyGrant(metadata.grant, config)) throw new MeliFailure("insufficient_permissions")
    if (pendingIsActive(metadata) || (grantId && metadata.grant?.id !== grantId) ||
        !["validated", "communication_error"].includes(metadata.state)) throw new MeliFailure("reconnect_required")
  }
  await forStore(storeId, async (_tx, _row, metadata) => assertGrant(metadata))
  const authorization = await authorizeRead(config, adapter, storeId, undefined)
  if (authorization.sellerId !== sellerId) throw new MeliFailure("account_mismatch")
  let result: T
  try {
    result = await read(authorization.accessToken)
  } catch (error) {
    const failure = meliFailure(error)
    // Um 403 de capacidade M03–M07 não revoga o grant de leitura M01/M02.
    if (failure.code === "reconnect_required" || failure.code === "rate_limited") {
      await forStore(storeId, async (tx, row, metadata) => {
        if (metadata.grant?.id === authorization.grantId && row?.accessToken === authorization.accessCiphertext &&
            !metadata.renewal && !pendingIsActive(metadata)) {
          await recordFailure(tx, storeId, metadata, failure, false)
        }
      })
    }
    throw failure
  }
  return forStore(storeId, async (tx, _row, metadata) => {
    assertGrant(metadata, authorization.grantId)
    return apply(tx, result)
  })
}
