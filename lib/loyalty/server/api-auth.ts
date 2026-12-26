/**
 * Autorização e resolução de loja server-side para as rotas `app/api/loyalty/**`
 * e Server Components do HUB.
 *
 * Princípios fail-closed:
 * - Exige sessão NextAuth autenticada (sem bypass legado).
 * - Nunca confia em `storeId`, permissões ou valores enviados pelo cliente sem validar `canAccessStore`.
 * - Deriva `LoyaltyPermissions` a partir de `EnterprisePermissions` no servidor.
 * - Exige `isLoyaltyEnabledForStore(storeId)` (flag allowlist + kill switch).
 * - Mapeia `LoyaltyError` e `ZodError` sem vazar PII ou stack traces.
 */
import { normalizePublicOrigin, resolveDeploymentIdentity } from "@/lib/deploy/deployment-runtime.mjs"
import { NextResponse } from "next/server"
import { ZodError } from "zod"
import { auth } from "@/auth"
import {
  canAccessStore,
  getPermissionsFromSession,
  type EnterprisePermissions,
} from "@/lib/auth/enterprise-permissions"
import { autenticarSupervisorPinInline } from "@/lib/auth/supervisor-pin-inline"
import { storeIdFromAssistecRequestForRead, storeIdFromAssistecRequestForWrite } from "@/lib/store-id-from-request"
import { ASSISTEC_ACTIVE_STORE_COOKIE } from "@/lib/store-defaults"
import {
  LOYALTY_ERROR_MESSAGES_PT,
  LoyaltyError,
  isLoyaltyError,
  loyaltyPermissionsFrom,
  type LoyaltyErrorCode,
  type LoyaltyPermissions,
} from "../contracts"
import { isLoyaltyEnabledForStore } from "../flags"

export type LoyaltyApiContext = {
  userId: string
  userName: string
  storeId: string
  enterprisePermissions: EnterprisePermissions
  permissions: LoyaltyPermissions
}

export type LoyaltyApiGuardResult =
  | { ok: true; ctx: LoyaltyApiContext }
  | { ok: false; response: NextResponse }

const ERROR_HTTP_STATUS: Record<LoyaltyErrorCode, number> = {
  LOYALTY_DISABLED: 403,
  PROGRAM_NOT_ACTIVE: 409,
  MEMBER_NOT_FOUND: 404,
  MEMBER_BLOCKED: 403,
  CONSENT_REQUIRED: 400,
  OFFLINE_BLOCKED: 409,
  QUOTE_STALE: 409,
  QUOTE_EXPIRED: 409,
  INSUFFICIENT_BALANCE: 400,
  REDEEM_CAP_EXCEEDED: 400,
  BENEFIT_NOT_COMBINABLE: 400,
  SELF_BENEFIT_FORBIDDEN: 403,
  SUPERVISOR_REQUIRED: 403,
  COUPON_INVALID: 400,
  COUPON_EXHAUSTED: 409,
  CAMPAIGN_BUDGET_EXHAUSTED: 409,
  ALREADY_CLAIMED: 409,
  IDEMPOTENCY_CONFLICT: 409,
  RULES_INVALID: 400,
  PORTAL_ACCESS_DENIED: 403,
}

const NO_STORE_HEADERS = { "Cache-Control": "no-store" } as const

/**
 * Defesa contra CSRF em mutações (Admin e Portal):
 * bloqueia `Sec-Fetch-Site: cross-site` e valida `Origin` contra o host/URL canônico do app.
 */
export function assertSameOriginRequest(
  req: Request,
  env: Record<string, string | undefined> = process.env,
): NextResponse | null {
  const method = req.method.toUpperCase()
  if (method === "GET" || method === "HEAD" || method === "OPTIONS") return null

  const secFetchSite = req.headers.get("sec-fetch-site")?.trim().toLowerCase()
  if (secFetchSite === "cross-site") {
    return NextResponse.json(
      { ok: false, code: "PORTAL_ACCESS_DENIED", error: "Origem não autorizada para esta operação." },
      { status: 403, headers: NO_STORE_HEADERS },
    )
  }

  const deployment = resolveDeploymentIdentity(env)
  const canonicalOrigin = deployment.platform === "selfhost" ? normalizePublicOrigin(env.OMNI_PUBLIC_URL) : undefined
  if (deployment.platform === "conflict" || (deployment.platform === "selfhost" && !canonicalOrigin)) {
    return NextResponse.json(
      { ok: false, code: "PORTAL_ACCESS_DENIED", error: "Origem não autorizada para esta operação." },
      { status: 403, headers: NO_STORE_HEADERS },
    )
  }

  const originHeader = req.headers.get("origin")?.trim()
  if (!originHeader) return null

  let parsedOrigin: URL
  try {
    parsedOrigin = new URL(originHeader)
  } catch {
    return NextResponse.json(
      { ok: false, code: "PORTAL_ACCESS_DENIED", error: "Cabeçalho Origin inválido." },
      { status: 403, headers: NO_STORE_HEADERS },
    )
  }

  // Na AWS o domínio configurado é a autoridade; cabeçalhos encaminhados não
  // podem acrescentar uma origem. O comportamento Vercel/legado segue intacto.
  if (canonicalOrigin) {
    if (parsedOrigin.origin === canonicalOrigin) return null
    return NextResponse.json(
      { ok: false, code: "PORTAL_ACCESS_DENIED", error: "Origem não autorizada para esta operação." },
      { status: 403, headers: NO_STORE_HEADERS },
    )
  }

  const allowedOrigins = new Set<string>()
  const host = req.headers.get("x-forwarded-host")?.split(",")[0]?.trim() || req.headers.get("host")?.trim()
  if (host) {
    allowedOrigins.add(`https://${host}`)
    allowedOrigins.add(`http://${host}`)
  }
  for (const raw of [
    env.NEXT_PUBLIC_APP_URL,
    env.NEXTAUTH_URL,
    env.AUTH_URL,
    ...(env.LOYALTY_PORTAL_ALLOWED_ORIGINS?.split(",") ?? []),
    env.VERCEL_URL ? `https://${env.VERCEL_URL}` : undefined,
  ]) {
    const trimmed = raw?.trim()
    if (!trimmed) continue
    try {
      allowedOrigins.add(new URL(trimmed).origin)
    } catch {
      // ignora URL malformada
    }
  }
  try {
    allowedOrigins.add(new URL(req.url).origin)
  } catch {
    // ignora
  }

  if (!allowedOrigins.has(parsedOrigin.origin)) {
    return NextResponse.json(
      { ok: false, code: "PORTAL_ACCESS_DENIED", error: "Origem não autorizada para esta operação." },
      { status: 403, headers: NO_STORE_HEADERS },
    )
  }
  return null
}

export function loyaltyErrorResponse(err: unknown): NextResponse {
  if (isLoyaltyError(err)) {
    const status = ERROR_HTTP_STATUS[err.code] ?? 400
    return NextResponse.json(
      {
        ok: false,
        code: err.code,
        error: err.message || LOYALTY_ERROR_MESSAGES_PT[err.code],
        ...(err.details ? { details: err.details } : {}),
      },
      { status, headers: NO_STORE_HEADERS },
    )
  }
  if (err instanceof ZodError) {
    return NextResponse.json(
      {
        ok: false,
        code: "RULES_INVALID",
        error: "Dados de entrada inválidos.",
        issues: err.issues.map((i) => ({ path: i.path.join("."), message: i.message })),
      },
      { status: 400, headers: NO_STORE_HEADERS },
    )
  }
  return NextResponse.json(
    { ok: false, error: "Não foi possível concluir a operação do Clube." },
    { status: 500, headers: NO_STORE_HEADERS },
  )
}

export function jsonOk<T>(data: T, status = 200): NextResponse {
  return NextResponse.json({ ok: true, data }, { status, headers: NO_STORE_HEADERS })
}

export async function requireLoyaltyApi(
  req: Request,
  opts: {
    mode: "read" | "write"
    check: (p: LoyaltyPermissions, e: EnterprisePermissions) => boolean
    forbiddenMessage?: string
    requireStoreEnabled?: boolean
    env?: Record<string, string | undefined>
  },
): Promise<LoyaltyApiGuardResult> {
  if (opts.mode === "write") {
    const csrfBlocked = assertSameOriginRequest(req, opts.env ?? process.env)
    if (csrfBlocked) return { ok: false, response: csrfBlocked }
  }

  const session = await auth()
  if (!session?.user?.id) {
    return {
      ok: false,
      response: NextResponse.json({ ok: false, error: "Não autenticado." }, { status: 401, headers: NO_STORE_HEADERS }),
    }
  }
  if (session.user.mustChangePassword) {
    return {
      ok: false,
      response: NextResponse.json(
        { ok: false, error: "Altere sua senha antes de continuar." },
        { status: 403, headers: NO_STORE_HEADERS },
      ),
    }
  }

  const requestedStoreId =
    opts.mode === "write"
      ? storeIdFromAssistecRequestForWrite(req) ?? storeIdFromAssistecRequestForRead(req)
      : storeIdFromAssistecRequestForRead(req)

  const fallbackStoreId = session.user.lojaId || session.user.allowedStoreIds?.[0] || null
  const storeId = (requestedStoreId || fallbackStoreId || "").trim()

  if (!storeId || !canAccessStore(session, storeId)) {
    return {
      ok: false,
      response: NextResponse.json(
        { ok: false, error: "Sem permissão para esta unidade." },
        { status: 403, headers: NO_STORE_HEADERS },
      ),
    }
  }

  const enterprisePermissions = getPermissionsFromSession(session, storeId)
  const permissions = loyaltyPermissionsFrom(enterprisePermissions)
  if (!opts.check(permissions, enterprisePermissions)) {
    return {
      ok: false,
      response: NextResponse.json(
        { ok: false, error: opts.forbiddenMessage ?? "Sem permissão para esta operação do Clube." },
        { status: 403, headers: NO_STORE_HEADERS },
      ),
    }
  }

  const requireEnabled = opts.requireStoreEnabled ?? true
  if (requireEnabled && !isLoyaltyEnabledForStore(storeId, opts.env)) {
    return {
      ok: false,
      response: loyaltyErrorResponse(new LoyaltyError("LOYALTY_DISABLED", { reason: "FLAG" })),
    }
  }

  return {
    ok: true,
    ctx: {
      userId: session.user.id,
      userName: session.user.name || session.user.email || "Operador",
      storeId,
      enterprisePermissions,
      permissions,
    },
  }
}

/**
 * Valida PIN individual de um 2º supervisor pela infraestrutura oficial por loja
 * (`autenticarSupervisorPinInline`: vínculo com a loja, política da loja, rate limit e auditoria).
 * Recusa PIN vazio, legado bloqueado, fora de escopo ou PIN do próprio operador.
 */
export async function resolveSecondSupervisorApprover(
  supervisorPin: string | null | undefined,
  actorUserId: string,
  opts?: { storeId?: string; acao?: string; supervisorId?: string | null },
): Promise<{ id: string; name: string }> {
  const pin = typeof supervisorPin === "string" ? supervisorPin.trim() : ""
  if (!pin) throw new LoyaltyError("SUPERVISOR_REQUIRED", { reason: "PIN_AUSENTE" })
  const storeId = opts?.storeId?.trim() || ""
  if (!storeId) throw new LoyaltyError("SUPERVISOR_REQUIRED", { reason: "LOJA_AUSENTE" })
  const r = await autenticarSupervisorPinInline({
    userId: actorUserId,
    storeId,
    pin,
    supervisorId: opts?.supervisorId ?? null,
    acao: opts?.acao ?? "loyalty_supervisor_action",
  })
  if (!r.ok) {
    throw new LoyaltyError("SUPERVISOR_REQUIRED", { reason: r.code, message: r.error })
  }
  if (r.id === actorUserId) {
    throw new LoyaltyError("SELF_BENEFIT_FORBIDDEN", { reason: "APROVADOR_IGUAL_ATOR" })
  }
  return { id: r.id, name: r.name }
}

/**
 * Resolve o contexto autenticado em Server Components do HUB (`/dashboard/fidelizacao/**`).
 * Retorna `null` fora de sessão autenticada, sem acesso à loja ou com o Clube desligado na loja.
 */
export async function resolveLoyaltyServerContext(
  env: Record<string, string | undefined> = process.env,
): Promise<LoyaltyApiContext | null> {
  try {
    const session = await auth()
    if (!session?.user?.id || session.user.mustChangePassword) return null
    const { cookies } = await import("next/headers")
    const cookieStore = await cookies()
    const cookieStoreId = cookieStore.get(ASSISTEC_ACTIVE_STORE_COOKIE)?.value?.trim() || null
    const candidate =
      cookieStoreId && canAccessStore(session, cookieStoreId)
        ? cookieStoreId
        : session.user.lojaId || session.user.allowedStoreIds?.[0] || null
    if (!candidate || !canAccessStore(session, candidate)) return null
    if (!isLoyaltyEnabledForStore(candidate, env)) return null
    const enterprisePermissions = getPermissionsFromSession(session, candidate)
    const permissions = loyaltyPermissionsFrom(enterprisePermissions)
    if (!permissions.viewHub) return null
    return {
      userId: session.user.id,
      userName: session.user.name || session.user.email || "Operador",
      storeId: candidate,
      enterprisePermissions,
      permissions,
    }
  } catch {
    return null
  }
}
