import { createElement } from "react"
import { renderToStaticMarkup } from "react-dom/server"
import { beforeEach, describe, expect, it, vi } from "vitest"
import { signInAction } from "@/app/actions/auth"
import { LoginForm } from "@/app/login/login-form"
import LoginPage from "@/app/login/page"
import { resolveProxyEntry } from "@/lib/auth/proxy-session-gate"
import { GESTOR_MONEY_DASHBOARD_PATH } from "@/lib/gestor-money/entrada-web"

const mocks = vi.hoisted(() => ({ auth: vi.fn(), signIn: vi.fn(), redirect: vi.fn() }))

vi.mock("@/auth", () => ({ auth: mocks.auth, signIn: mocks.signIn }))
vi.mock("next-auth", () => ({ AuthError: class extends Error {} }))
vi.mock("next/headers", () => ({ headers: async () => new Headers() }))
vi.mock("next/navigation", () => ({ redirect: mocks.redirect }))

function abrirLogin(callbackUrl?: string | string[]) {
  return LoginPage({ searchParams: Promise.resolve({ callbackUrl }) })
}

async function autenticar(...destinos: string[]) {
  const form = new FormData()
  form.set("email", "teste@example.invalid")
  form.set("password", "fixture-local")
  for (const destino of destinos) form.append("callbackUrl", destino)
  await signInAction({ error: null }, form)
}

describe("entrada autenticada do Gestor Money pelo link de atendimento", () => {
  beforeEach(() => {
    vi.resetAllMocks()
    mocks.auth.mockResolvedValue(null)
  })

  it("preserva o destino da rota privada do proxy até o login por credenciais", async () => {
    const entrada = resolveProxyEntry({ pathname: GESTOR_MONEY_DASHBOARD_PATH, pageParam: null, hasSession: false })
    expect(entrada).toEqual({ kind: "redirect-login", callbackUrl: GESTOR_MONEY_DASHBOARD_PATH })
    if (entrada.kind !== "redirect-login") throw new Error("rota financeira exposta sem sessão")

    const page = await abrirLogin(entrada.callbackUrl)
    expect(page.props.continuarGestorMoney).toBe(true)
    const html = renderToStaticMarkup(createElement(LoginForm, page.props))
    expect(html).toContain("Faça login para acessar o Gestor Money")
    expect(html).toContain(`name="callbackUrl" value="${GESTOR_MONEY_DASHBOARD_PATH}"`)
    await autenticar(entrada.callbackUrl)
    expect(mocks.signIn).toHaveBeenCalledWith("credentials", expect.objectContaining({ redirectTo: GESTOR_MONEY_DASHBOARD_PATH }))
  })

  it("mantém o destino exato quando já há sessão e a pessoa chega pelo login", async () => {
    mocks.auth.mockResolvedValue({ user: { id: "usuario" } })
    mocks.redirect.mockImplementation(() => { throw new Error("redirect") })
    await expect(abrirLogin(GESTOR_MONEY_DASHBOARD_PATH)).rejects.toThrow("redirect")
    expect(mocks.redirect).toHaveBeenCalledExactlyOnceWith(GESTOR_MONEY_DASHBOARD_PATH)
  })

  it.each([
    undefined,
    "https://externo.example.invalid/dashboard/gestor-money",
    "//externo.example.invalid",
    "/gestor-money/preview",
    "/dashboard/vendas",
    `${GESTOR_MONEY_DASHBOARD_PATH}?perfil=empresa`,
    [GESTOR_MONEY_DASHBOARD_PATH, "//externo.example.invalid"],
  ].map((callbackUrl) => ({ callbackUrl })))("usa o painel padrão para callback $callbackUrl", async ({ callbackUrl }) => {
    const page = await abrirLogin(callbackUrl)
    expect(page.props.continuarGestorMoney).toBe(false)
    await autenticar(...(typeof callbackUrl === "string" ? [callbackUrl] : callbackUrl ?? []))
    expect(mocks.signIn).toHaveBeenCalledWith("credentials", expect.objectContaining({ redirectTo: "/dashboard" }))
  })
})
