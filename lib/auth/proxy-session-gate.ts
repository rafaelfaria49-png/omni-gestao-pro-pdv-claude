import { CRITICAL_LEGACY_PAGES } from "@/lib/navigation/legacy-routes"

/**
 * Classificação de rotas do proxy (GOAL 003D-lite) — pura, Edge-safe e testável.
 *
 * Substitui o selo `assistec_sub_v1` como condição de entrada. A partir daqui a
 * porta de entrada é UMA só: existe sessão NextAuth válida?
 *
 * ⚠️ CONTENÇÃO TEMPORÁRIA: a verificação comercial (assinatura) NÃO acontece
 * mais no proxy — ver `lib/auth/session-entitlement.ts` para o porquê. Todos os
 * utilizadores autenticados entram da mesma forma, de propósito: com regras
 * diferentes para ADMIN e funcionário, o funcionário contornaria uma assinatura
 * bloqueada que barra o ADMIN.
 */

export function isIsolatedGestorMoneyPreview(pathname: string): boolean {
  return process.env.NODE_ENV !== "production" &&
    process.env.GESTOR_MONEY_ISOLATED_PREVIEW === "1" &&
    (pathname === "/gestor-money/preview" || pathname === "/gestor-money/preview/" ||
      pathname === "/api/gestor-money/assistente/conversa/preview")
}

/** Estáticos, assets, APIs (que se autoprotegem) e rotas de autenticação. */
export function isPublicPath(pathname: string): boolean {
  if (pathname.startsWith("/_next")) return true
  // `/api/**` inclui os callbacks NextAuth (`/api/auth/*`) e o logout: cada rota
  // de API aplica o seu próprio guard server-side.
  if (pathname.startsWith("/api")) return true
  if (pathname === "/favicon.ico") return true
  if (pathname.startsWith("/icon")) return true
  if (pathname === "/apple-icon.png" || pathname === "/apple-touch-icon.png") return true
  if (pathname === "/manifest.webmanifest" || pathname === "/manifest.json") return true
  if (pathname === "/sw.js" || pathname === "/client-privacy-cache.js") return true
  if (pathname === "/privacy" || pathname === "/privacy/") return true
  // Documentos legais exigidos pela Meta (App Review): só estas rotas exatas, nada abaixo delas.
  if (pathname === "/terms" || pathname === "/terms/") return true
  if (pathname === "/data-deletion" || pathname === "/data-deletion/") return true
  // Página pública de download do programa Windows (só informação; o instalador vem da CDN).
  if (pathname === "/baixar" || pathname === "/baixar/") return true
  // Página comercial pública "Vendas e Estoque" e a sua imagem de compartilhamento.
  // Só estas rotas exatas: nada abaixo de `/gestao-lojas/` fica público por herança.
  if (pathname === "/gestao-lojas" || pathname === "/gestao-lojas/") return true
  if (pathname === "/gestao-lojas/opengraph-image" || pathname.startsWith("/gestao-lojas/opengraph-image-")) return true
  if (pathname.startsWith("/workbox-") || pathname.startsWith("/worker-")) return true
  if (/\.(png|svg|ico|webp|jpg|jpeg|gif|webmanifest)$/i.test(pathname)) return true
  if (pathname === "/login" || pathname.startsWith("/login/")) return true
  return isIsolatedGestorMoneyPreview(pathname)
}

/** Regularização comercial e suporte — acessíveis sem entitlement resolvido. */
export function isPlanOrSupport(pathname: string): boolean {
  return (
    pathname === "/meu-plano" ||
    pathname.startsWith("/meu-plano/") ||
    pathname === "/suporte" ||
    pathname.startsWith("/suporte/")
  )
}

export function isLoginAdminPath(pathname: string): boolean {
  return pathname === "/login-admin" || pathname.startsWith("/login-admin/")
}

export function isLoginContadorPath(pathname: string): boolean {
  return pathname === "/login-contador" || pathname.startsWith("/login-contador/")
}

/** Portal do cliente final (login CPF / pagamentos) — sem sessão do ERP. */
export function isClientePortalPath(pathname: string): boolean {
  return pathname === "/portal" || pathname.startsWith("/portal/")
}

/**
 * Omni Loyalty — rotas públicas do Clube (`/clube`, ativação presencial, cadastro e regulamento).
 * Separadas das páginas autenticadas da carteira (`/clube/carteira/**`), que validam sessão
 * independente do portal a cada requisição.
 */
const LOYALTY_PUBLIC_PAGE_PATHS = new Set([
  "/clube",
  "/clube/ativar",
  "/clube/cadastro",
  "/clube/regulamento",
])

export function isLoyaltyPublicPagePath(pathname: string): boolean {
  const norm = pathname.length > 1 ? pathname.replace(/\/$/, "") : pathname
  return LOYALTY_PUBLIC_PAGE_PATHS.has(norm)
}

export function isLoyaltyPortalWalletPath(pathname: string): boolean {
  return pathname === "/clube/carteira" || pathname.startsWith("/clube/carteira/")
}

/** Segmento completo do portal do Clube (não usa sessão ERP; carteira valida sessão própria). */
export function isLoyaltyPortalPath(pathname: string): boolean {
  return isLoyaltyPublicPagePath(pathname) || isLoyaltyPortalWalletPath(pathname)
}

/**
 * Allowlist ESTRITA de endpoints públicos do portal do Clube (ativação por código único,
 * regras públicas sem PII, verificação de PIN/Passkey vinculada ao cookie HMAC do dispositivo).
 * NUNCA incluir `/api/loyalty/**` de forma genérica.
 */
export const LOYALTY_PORTAL_PUBLIC_API_PATHS: ReadonlySet<string> = new Set([
  "/api/loyalty/portal/public",
  "/api/loyalty/portal/activate",
  "/api/loyalty/portal/pin",
  "/api/loyalty/portal/passkey/auth/options",
  "/api/loyalty/portal/passkey/auth/verify",
])

export function isLoyaltyPortalPublicApiPath(pathname: string): boolean {
  const norm = pathname.length > 1 ? pathname.replace(/\/$/, "") : pathname
  return LOYALTY_PORTAL_PUBLIC_API_PATHS.has(norm)
}

/** Rotas alcançáveis sem sessão: públicas, regularização e portas de login. */
export function isOpenPath(pathname: string): boolean {
  return (
    isPublicPath(pathname) ||
    isClientePortalPath(pathname) ||
    isLoyaltyPortalPath(pathname) ||
    isPlanOrSupport(pathname) ||
    isLoginAdminPath(pathname) ||
    isLoginContadorPath(pathname)
  )
}

export type ProxyEntryDecision =
  | { kind: "allow" }
  | { kind: "redirect-login"; callbackUrl: string }

/**
 * Decide a entrada de uma rota que já passou pelas exceções do proxy
 * (assets, `/api`, portal, regularização, logins e segmento do contador externo).
 *
 * `/` é a landing comercial: pública. A exceção é `/?page=<legado>` apontando
 * para uma página crítica do ERP — aí exige-se sessão, senão seria um caminho
 * lateral para dentro do produto.
 */
export function resolveProxyEntry(args: {
  pathname: string
  pageParam: string | null
  hasSession: boolean
}): ProxyEntryDecision {
  const { pathname, pageParam, hasSession } = args

  if (isOpenPath(pathname)) return { kind: "allow" }

  if (pathname === "/") {
    if (!hasSession && pageParam && CRITICAL_LEGACY_PAGES.has(pageParam)) {
      return { kind: "redirect-login", callbackUrl: `/?page=${encodeURIComponent(pageParam)}` }
    }
    return { kind: "allow" }
  }

  if (!hasSession) return { kind: "redirect-login", callbackUrl: pathname }

  return { kind: "allow" }
}
