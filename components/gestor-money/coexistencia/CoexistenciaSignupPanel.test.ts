// @vitest-environment jsdom
/**
 * Fluxo administrativo ponta a ponta com a Meta simulada: painel real → SDK/postMessage simulados → Server Actions reais
 * (sessão, papel, uso único) → Graph simulada → resultado na tela. Sem rede, sem banco real, sem token no navegador.
 */
import * as React from "react"
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

const estado = vi.hoisted(() => ({
  sessao: { ok: true, session: { user: { id: "admin-1", role: "SUPER_ADMIN", platformAuthority: true } } } as unknown,
  auditoria: [] as Array<{ action: string; userLabel: string; detail: string; metadata?: string }>,
  graph: [] as Array<{ url: string; method: string }>,
}))

vi.mock("@/lib/auth/guard-enterprise", () => ({ requireEnterpriseSession: async () => estado.sessao }))
vi.mock("@/lib/prisma", () => ({ prisma: {
  logsAuditoria: {
    create: async ({ data }: { data: (typeof estado.auditoria)[number] }) => { estado.auditoria.push(data); return data },
    count: async ({ where }: { where: { action: string; userLabel: string } }) =>
      estado.auditoria.filter(a => a.action === where.action && a.userLabel === where.userLabel).length,
  },
  whatsAppPhoneNumber: { findMany: async () => [] },
} }))

import { CoexistenciaSignupPanel } from "./CoexistenciaSignupPanel"
import { concluirOnboardingCoexistencia, iniciarOnboardingCoexistencia, registrarDesfechoSignupCoexistencia } from "@/app/actions/gestor-money-coexistencia"

const META = "https://www.facebook.com"
const PNID = "111222333", WABA = "444555666"
const TOKEN = "EAAG-token-sintetico-de-negocio-0123456789"
const CODE = "AQD-code-sintetico-de-uso-unico-0123456789"
const evento = (event: string, data: Record<string, unknown> = {}) => JSON.stringify({ type: "WA_EMBEDDED_SIGNUP", event, data })

function graphSimulada() {
  return vi.fn(async (input: string | URL, init?: RequestInit) => {
    const url = String(input)
    estado.graph.push({ url, method: init?.method ?? "GET" })
    const u = new URL(url)
    const r = (body: unknown) => new Response(JSON.stringify(body), { status: 200 })
    if (u.pathname.endsWith("/oauth/access_token")) return r({ access_token: TOKEN })
    if (u.pathname.endsWith("/debug_token")) return r({ data: { app_id: "1474396773642791", is_valid: true,
      scopes: ["whatsapp_business_management", "whatsapp_business_messaging"],
      granular_scopes: [{ scope: "whatsapp_business_management", target_ids: [WABA] }, { scope: "whatsapp_business_messaging", target_ids: [WABA] }] } })
    if (u.pathname.endsWith(`/${WABA}/phone_numbers`)) return r({ data: [{ id: PNID, display_phone_number: "+55 14 99861-0730" }] })
    if (u.pathname.endsWith(`/${WABA}/subscribed_apps`)) return r({ data: [] })
    if (u.pathname.endsWith(`/${PNID}`)) return r({ id: PNID, display_phone_number: "+55 14 99861-0730", is_on_biz_app: true, platform_type: "CLOUD_API" })
    return new Response("{}", { status: 404 })
  })
}

function sdkSimulado(roteiro: (cb: (r: { authResponse?: { code?: string } | null }) => void) => void) {
  const login = vi.fn((cb: (r: { authResponse?: { code?: string } | null }) => void) => { setTimeout(() => roteiro(cb), 0) })
  window.FB = { init: vi.fn(), login }
  return login
}

const enviar = (origin: string, data: string) => window.dispatchEvent(new MessageEvent("message", { origin, data }))

function montar() {
  render(React.createElement(CoexistenciaSignupPanel, {
    iniciar: iniciarOnboardingCoexistencia, concluir: concluirOnboardingCoexistencia, desfecho: registrarDesfechoSignupCoexistencia,
  }))
  return screen.getByRole("button", { name: /Conectar com a Meta/ })
}

beforeEach(() => {
  estado.auditoria.length = 0; estado.graph.length = 0
  estado.sessao = { ok: true, session: { user: { id: "admin-1", role: "SUPER_ADMIN", platformAuthority: true } } }
  vi.stubEnv("GESTOR_MONEY_ENABLED", "true")
  vi.stubEnv("GESTOR_MONEY_COEX_SIGNUP", "ligado")
  vi.stubEnv("GESTOR_MONEY_COEX_APP_ID", "1474396773642791")
  vi.stubEnv("GESTOR_MONEY_COEX_CONFIG_ID", "1323305813272939")
  vi.stubEnv("GESTOR_MONEY_WHATSAPP_APP_SECRET", "segredo-sintetico-do-app-coex")
  vi.stubEnv("AUTH_SECRET", "auth-secret-sintetico-0123456789")
  vi.stubGlobal("fetch", graphSimulada())
})
afterEach(() => { cleanup(); vi.unstubAllEnvs(); vi.unstubAllGlobals(); delete window.FB })

describe("Embedded Signup v5 (Coexistence) — fluxo administrativo com Meta simulada", () => {
  it("conclui com evento Meta + code, ignora origem forjada e não expõe token", async () => {
    const login = sdkSimulado(cb => {
      enviar("https://evil.example", evento("FINISH_WHATSAPP_BUSINESS_APP_ONBOARDING",
        { phone_number_id: "990099", messaging_account_ids: ["880088"], is_on_biz_app: true }))
      enviar(META, evento("FINISH_WHATSAPP_BUSINESS_APP_ONBOARDING",
        { phone_number_id: PNID, messaging_account_ids: [WABA], is_on_biz_app: true, business_id: "1" }))
      cb({ authResponse: { code: CODE } })
    })
    fireEvent.click(montar())
    await waitFor(() => expect(screen.getByText(/validado em Coexistence/)).toBeTruthy())
    expect(screen.getByText(/\+5514\*\*\*\*0730/)).toBeTruthy()
    expect(login).toHaveBeenCalledWith(expect.any(Function), { config_id: "1323305813272939", response_type: "code",
      override_default_response_type: true, extras: { version: "v5" } })
    expect(document.body.innerHTML).not.toContain(TOKEN)
    expect(JSON.stringify(estado.auditoria)).not.toContain(TOKEN)
    expect(estado.graph.some(g => /990099|880088/.test(g.url))).toBe(false)
    expect(estado.graph.every(g => g.method === "GET" && !/register|smb_app_data/.test(g.url))).toBe(true)
  })

  it("cancelamento na Meta: nada é validado, desfecho auditado", async () => {
    sdkSimulado(cb => { enviar(META, evento("CANCEL", { current_step: "PHONE_NUMBER_SETUP" })); cb({ authResponse: null }) })
    fireEvent.click(montar())
    await waitFor(() => expect(screen.getByText(/Conexão cancelada/)).toBeTruthy())
    await waitFor(() => expect(estado.auditoria.some(a => a.userLabel === "coex:r:CANCELADO")).toBe(true))
    expect(estado.graph).toHaveLength(0)
  })

  it("número fora do WhatsApp Business App é recusado no navegador e no servidor", async () => {
    sdkSimulado(cb => { enviar(META, evento("FINISH", { phone_number_id: PNID, messaging_account_ids: [WABA], is_on_biz_app: false })); cb({ authResponse: { code: CODE } }) })
    fireEvent.click(montar())
    await waitFor(() => expect(screen.getByText(/não está no WhatsApp Business App/)).toBeTruthy())
    expect(estado.graph).toHaveLength(0)
    // Mesmo chamando a action direto com o evento forjado como "concluído" de outra origem, o servidor recusa.
    const ini = await iniciarOnboardingCoexistencia()
    if (!ini.ok) throw new Error("iniciar")
    const r = await concluirOnboardingCoexistencia({ estado: ini.dados.estado, origem: "https://evil.example",
      evento: evento("FINISH_WHATSAPP_BUSINESS_APP_ONBOARDING", { phone_number_id: PNID, messaging_account_ids: [WABA], is_on_biz_app: true }), code: CODE })
    expect(r).toMatchObject({ ok: false, codigo: "EVENTO_INVALIDO" })
  })

  it("não SUPER_ADMIN, sem autoridade de plataforma ou flag desligada: actions indisponíveis", async () => {
    estado.sessao = { ok: true, session: { user: { id: "admin-2", role: "ADMIN", platformAuthority: true } } }
    expect(await iniciarOnboardingCoexistencia()).toEqual({ ok: false, erro: "Indisponível." })
    estado.sessao = { ok: true, session: { user: { id: "admin-2", role: "SUPER_ADMIN", platformAuthority: false } } }
    expect(await iniciarOnboardingCoexistencia()).toEqual({ ok: false, erro: "Indisponível." })
    estado.sessao = { ok: true, session: { user: { id: "admin-1", role: "SUPER_ADMIN", platformAuthority: true } } }
    const ini = await iniciarOnboardingCoexistencia()
    if (!ini.ok) throw new Error("iniciar")
    // Estado emitido para admin-1 não serve para outro SUPER_ADMIN.
    estado.sessao = { ok: true, session: { user: { id: "admin-3", role: "SUPER_ADMIN", platformAuthority: true } } }
    expect(await concluirOnboardingCoexistencia({ estado: ini.dados.estado, origem: META, evento: "{}", code: CODE }))
      .toMatchObject({ ok: false, codigo: "OUTRO_USUARIO" })
    vi.stubEnv("GESTOR_MONEY_COEX_SIGNUP", "")
    expect(await iniciarOnboardingCoexistencia()).toEqual({ ok: false, erro: "Indisponível." })
    await act(async () => {})
  })
})
