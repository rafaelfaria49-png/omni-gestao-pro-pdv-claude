import { NextResponse, type NextRequest } from "next/server"
import { auth } from "@/auth"
import type { Session } from "next-auth"
import { ASSISTEC_ACTIVE_STORE_COOKIE } from "@/lib/store-defaults"
import { enterpriseDashboardRedirect, enterpriseStoreCookieRedirect } from "@/lib/auth/proxy-enterprise-dashboard"
import {
  buildLegacyPageRedirectUrl,
  resolveLegacyPageRedirect,
} from "@/lib/navigation/legacy-routes"
import {
  CONTADOR_COOKIE,
  resolveLegacyPortalEnabled,
  verifyContadorSessionToken,
} from "@/lib/contador/auth/legacy-session"
import { isSegmentoContadorExterno } from "@/lib/contador/auth-externa/proxy-publico"
import { isRotaLegadaContador, PORTAL_V2_LOGIN } from "@/lib/contador/legado/rota-legada"
import {
  isIsolatedGestorMoneyPreview,
  isLoyaltyPortalPath,
  isLoyaltyPortalPublicApiPath,
  isPublicPath,
  resolveProxyEntry,
} from "@/lib/auth/proxy-session-gate"
import { stripSessionCookies } from "@/lib/auth/signout-race-guard"
import { MELI_CALLBACK_PATH } from "@/lib/marketplace/mercado-livre/config"

const ADMIN_COOKIE = "assistec_admin_session"

function buildNextWithPath(req: NextRequest): NextResponse {
  const { pathname } = req.nextUrl
  const headers = new Headers(req.headers)
  headers.set("x-omni-pathname", pathname)
  // O callback lê a URL original. Evita duplicar code e state em cabeçalhos internos.
  if (pathname === MELI_CALLBACK_PATH || pathname === MELI_CALLBACK_PATH + "/") {
    headers.delete("x-omni-search")
  } else {
    headers.set("x-omni-search", req.nextUrl.search)
  }
  return NextResponse.next({ request: { headers } })
}

/**
 * GOAL 003D-lite — a entrada passou a depender de SESSÃO, não do selo.
 *
 * O cookie `assistec_sub_v1` deixou de participar de qualquer decisão deste
 * ficheiro: ele nunca provou identidade e, sendo forjável por quem tivesse o
 * segredo, servia de porta lateral. A classificação de rotas vive em
 * `lib/auth/proxy-session-gate.ts` (pura e testada).
 *
 * ⚠️ CONTENÇÃO TEMPORÁRIA: a verificação comercial (assinatura ativa) NÃO é
 * feita aqui — o schema atual não permite resolver a assinatura da empresa de um
 * funcionário sem heurística. Ver `lib/auth/session-entitlement.ts`.
 */
const authProxy = auth(async (req) => {
  const { pathname } = req.nextUrl
  const session = req.auth
  const nextWithPath = () => buildNextWithPath(req)

  if (session?.user?.mustChangePassword && !pathname.startsWith("/api/auth/") &&
      pathname !== "/api/account/password" && pathname !== "/conta/seguranca" &&
      !pathname.startsWith("/_next/") && !/\.(png|svg|ico|webp|jpg|css|js)$/.test(pathname)) {
    if (pathname.startsWith("/api/")) {
      return NextResponse.json({ ok: false, error: "Altere sua senha antes de continuar." }, { status: 403 })
    }
    return NextResponse.redirect(new URL("/conta/seguranca", req.url))
  }

  // Omni Loyalty — defesa em profundidade no proxy:
  // - `/api/loyalty/**` NUNCA entra em allowlist pública genérica: APIs administrativas exigem sessão ERP.
  // - `/api/loyalty/portal/**` só libera a allowlist estrita de entrada; demais exigem cookie de sessão do portal.
  // - `/clube/**` usa `Referrer-Policy: no-referrer` para nunca vazar código de ativação via Referer.
  if (pathname === "/api/loyalty" || pathname.startsWith("/api/loyalty/")) {
    if (pathname.startsWith("/api/loyalty/portal/")) {
      if (!isLoyaltyPortalPublicApiPath(pathname)) {
        const portalCookie = req.cookies.get("omni_loyalty_portal_session")?.value?.trim()
        if (!portalCookie) {
          return NextResponse.json({ ok: false, code: "PORTAL_ACCESS_DENIED", error: "Sessão do portal ausente." }, { status: 401 })
        }
      }
      return nextWithPath()
    }
    if (!session?.user) {
      return NextResponse.json({ ok: false, error: "Não autenticado." }, { status: 401 })
    }
    return nextWithPath()
  }

  if (isLoyaltyPortalPath(pathname)) {
    const res = nextWithPath()
    res.headers.set("Referrer-Policy", "no-referrer")
    if (pathname.startsWith("/clube/carteira") || pathname.startsWith("/clube/ativar")) {
      res.headers.set("Cache-Control", "private, no-store, max-age=0, must-revalidate")
    }
    return res
  }

  if (isPublicPath(pathname)) {
    return nextWithPath()
  }

  // GOAL 014 (ajuste G3 #4): o segmento do portal externo do contador NÃO é ERP —
  // não exige sessão do ERP. Público SOMENTE nas 3 rotas exatas de
  // `CONTADOR_EXTERNO_ROTAS_PUBLICAS` (classificação pura em
  // `lib/contador/auth-externa/proxy-publico.ts`); todo o restante do segmento se
  // autoprotege no servidor, falhando fechado (páginas server-validam a sessão
  // externa; APIs respondem 401/403). O gate de sessão externa no proxy é GOAL 015.
  // `Referrer-Policy: no-referrer`: o token de convite trafega no fragmento
  // (`#token=`) e nunca pode vazar via Referer (R-1).
  if (isSegmentoContadorExterno(pathname)) {
    const res = nextWithPath()
    res.headers.set("Referrer-Policy", "no-referrer")
    return res
  }

  // GOAL 019 (gate G4): portal legado ENCERRADO por redirect para o portal v2.
  //
  // Precisa vir ANTES de `resolveProxyEntry`, porque `/login-contador` é rota aberta
  // (`isLoginContadorPath`) e seria liberada antes de chegar ao trecho do legado lá
  // embaixo. `isSegmentoContadorExterno` já retornou acima, então `/contador-externo`
  // nunca alcança esta linha — e `isRotaLegadaContador` recusa esse segmento de novo,
  // para o redirect não depender da ordem dos blocos.
  //
  // Com o kill-switch na posição padrão (off) NENHUMA sessão legada é consultada: o
  // cookie `assistec_contador_session` deixa de abrir qualquer porta. Reabrir o
  // legado é ato deliberado (`CONTADOR_LEGACY_PORTAL=on`) e devolve exatamente o
  // comportamento anterior, incluindo o gate de sessão original.
  if (isRotaLegadaContador(pathname)) {
    if (!resolveLegacyPortalEnabled()) {
      const u = req.nextUrl.clone()
      u.pathname = PORTAL_V2_LOGIN
      u.search = ""
      return NextResponse.redirect(u)
    }
  }

  const pageParam = req.nextUrl.searchParams.get("page")
  const entry = resolveProxyEntry({ pathname, pageParam, hasSession: !!session })
  if (entry.kind === "redirect-login") {
    const loginUrl = new URL("/login", req.url)
    loginUrl.searchParams.set("callbackUrl", entry.callbackUrl)
    return NextResponse.redirect(loginUrl)
  }

  // Daqui para baixo: rota aberta a todos, ou rota privada com sessão válida.

  // Atalhos legados `/?page=…` só resolvem para quem já está autenticado; para
  // anónimo, `/` permanece a landing comercial.
  if (session && pathname === "/" && pageParam) {
    const target = resolveLegacyPageRedirect(pageParam)
    if (target) {
      const dest = buildLegacyPageRedirectUrl(pageParam, req.nextUrl.searchParams)
      const u = req.nextUrl.clone()
      const destUrl = new URL(dest, req.url)
      u.pathname = destUrl.pathname
      u.search = destUrl.search
      return NextResponse.redirect(u)
    }
  }

  if (pathname.startsWith("/dashboard") && session?.user) {
    const sess = session as unknown as Session
    const storeCookie = req.cookies.get(ASSISTEC_ACTIVE_STORE_COOKIE)?.value
    const storeDeny = enterpriseStoreCookieRedirect(req.nextUrl.origin, sess, storeCookie)
    if (storeDeny) {
      const res = NextResponse.redirect(storeDeny)
      res.cookies.delete(ASSISTEC_ACTIVE_STORE_COOKIE)
      return res
    }
    const denied = enterpriseDashboardRedirect(req.nextUrl.origin, pathname, sess, storeCookie)
    if (denied) return NextResponse.redirect(denied)
  }

  if (pathname === "/logs-sistema" || pathname.startsWith("/logs-sistema/")) {
    const admin = String(req.cookies.get(ADMIN_COOKIE)?.value || "").trim()
    if (!admin) {
      // Rota privada sem sessão vai ao login canônico — nunca à landing comercial.
      // Sem `callbackUrl`: o login NextAuth não emite `assistec_admin_session` (só o
      // PIN de supervisor emite), então voltar para cá após o login reabriria este
      // mesmo redirect em loop.
      const u = req.nextUrl.clone()
      u.pathname = "/login"
      u.search = ""
      return NextResponse.redirect(u)
    }
  }

  // GOAL 019: só é alcançável com `CONTADOR_LEGACY_PORTAL=on` — com o kill-switch na
  // posição padrão o bloco G4 acima já redirecionou para o portal v2. Preservado
  // INTACTO de propósito: é o comportamento exato para onde o rollback do G4 volta.
  if (pathname === "/contador" || pathname.startsWith("/contador/")) {
    const redirectToLogin = () => {
      const u = req.nextUrl.clone()
      u.pathname = "/login-contador"
      u.searchParams.set("next", pathname)
      return NextResponse.redirect(u)
    }
    if (!resolveLegacyPortalEnabled()) return redirectToLogin()
    const secret = process.env.CONTADOR_SESSION_SECRET?.trim()
    if (!secret) return redirectToLogin()
    const token = req.cookies.get(CONTADOR_COOKIE)?.value
    const result = await verifyContadorSessionToken(token, secret)
    if (!result.ok) return redirectToLogin()
  }

  return nextWithPath()
})

export async function proxy(req: NextRequest, ev: unknown) {
  const { pathname } = req.nextUrl
  if (isIsolatedGestorMoneyPreview(pathname)) return buildNextWithPath(req)

  // Rotas `/api/auth/*` (incluindo `/api/auth/csrf`, `/api/auth/session` e `/api/auth/signout`)
  // já são tratadas diretamente pelo Auth.js com proteção própria; passar pelo wrapper `auth()`
  // aqui executaria `getSession()` redundante e emitiria `Set-Cookie` concorrente.
  if (pathname === "/api/auth" || pathname.startsWith("/api/auth/")) {
    return buildNextWithPath(req)
  }

  const response = (await (authProxy as (r: NextRequest, ctx: unknown) => Promise<Response | undefined>)(req, ev))
    ?? buildNextWithPath(req)

  // Garantia stateless entre funções isoladas (Vercel): o proxy nunca reemite nem limpa
  // o cookie `authjs.session-token*`, preservando todos os demais cookies (ex.: `assistec-active-store`).
  return stripSessionCookies(response)
}

export { proxy as default }

export const config = {
  matcher: ["/((?!_next/static|_next/image).*)"],
}
