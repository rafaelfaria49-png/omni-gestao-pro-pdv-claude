import { describe, expect, it, vi } from "vitest"

vi.mock("@/auth", () => ({ auth: vi.fn() }))
vi.mock("@/lib/auth/supervisor-pin-inline", () => ({ autenticarSupervisorPinInline: vi.fn() }))
vi.mock("@/lib/store-id-from-request", () => ({
  storeIdFromAssistecRequestForRead: vi.fn(),
  storeIdFromAssistecRequestForWrite: vi.fn(),
}))

import { assertSameOriginRequest } from "./api-auth"

describe("origem de mutações no self-host", () => {
  const canonical = "https://app.example.test"
  const env = {
    OMNI_DEPLOY_PLATFORM: "selfhost", OMNI_DEPLOY_ENV: "production", OMNI_PUBLIC_URL: canonical,
    NEXT_PUBLIC_APP_URL: "https://old.example.test",
  }
  const request = (origin: string, extra: Record<string, string> = {}) =>
    new Request("http://127.0.0.1:3000/api/loyalty", {
      method: "POST",
      headers: { origin, "x-forwarded-host": "spoof.example.test", ...extra },
    })
  it("aceita o domínio canônico atrás do Nginx", () => {
    expect(assertSameOriginRequest(request(canonical), env)).toBeNull()
  })
  it("recusa origem não canônica, conflito e ausência de configuração", () => {
    for (const origin of ["https://old.example.test", "https://spoof.example.test"]) {
      expect(assertSameOriginRequest(request(origin), env)?.status).toBe(403)
    }
    expect(assertSameOriginRequest(request(canonical), { ...env, OMNI_PUBLIC_URL: "" })?.status).toBe(403)
    expect(assertSameOriginRequest(request(canonical), { ...env, VERCEL_ENV: "preview" })?.status).toBe(403)
    expect(assertSameOriginRequest(request(canonical, { "sec-fetch-site": "cross-site" }), env)?.status).toBe(403)
  })
})
