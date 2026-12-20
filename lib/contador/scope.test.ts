import { beforeEach, describe, expect, it, vi } from "vitest"

const { authMock, cookiesMock, storeFindUnique } = vi.hoisted(() => ({
  authMock: vi.fn(),
  cookiesMock: vi.fn(),
  storeFindUnique: vi.fn(),
}))

vi.mock("@/auth", () => ({ auth: authMock }))
vi.mock("@/lib/prisma", () => ({ prisma: { store: { findUnique: storeFindUnique } } }))
vi.mock("next/headers", () => ({ cookies: cookiesMock }))

import { requireContadorScope } from "./scope"
import { storeSession } from "@/test/fixtures/store-session"

describe("requireContadorScope", () => {
  beforeEach(() => {
    authMock.mockReset()
    cookiesMock.mockReset()
    cookiesMock.mockResolvedValue({ get: () => ({ value: "loja-ativa" }) })
    storeFindUnique.mockReset()
    storeFindUnique.mockResolvedValue({ organizationId: null, organization: null })
  })

  it("SAAS-003 (R-02): loja EFETIVA comercial sem accountant no plano → sem_permissao (fail-closed)", async () => {
    authMock.mockResolvedValue(storeSession({ id: "user-7", stores: ["loja-ativa"], modules: ["accountant"] }))
    storeFindUnique.mockResolvedValue({ organizationId: "org-1", organization: { subscription: { planoId: "vendas-e-estoque" } } })
    await expect(requireContadorScope()).resolves.toEqual({ ok: false, motivo: "sem_permissao" })
    expect(storeFindUnique).toHaveBeenCalledWith(expect.objectContaining({ where: { id: "loja-ativa" } }))
  })

  it("SAAS-003 (R-02): falha ao ler a loja → sem_permissao; loja inexistente → sem_permissao", async () => {
    authMock.mockResolvedValue(storeSession({ id: "user-7", stores: ["loja-ativa"], modules: ["accountant"] }))
    storeFindUnique.mockRejectedValueOnce(new Error("db"))
    await expect(requireContadorScope()).resolves.toEqual({ ok: false, motivo: "sem_permissao" })
    storeFindUnique.mockResolvedValueOnce(null)
    await expect(requireContadorScope()).resolves.toEqual({ ok: false, motivo: "sem_permissao" })
  })

  it("o gate server-side produz scope nominal com usuario, loja e permissao Contador", async () => {
    authMock.mockResolvedValue(storeSession({ id: "user-7", stores: ["loja-ativa"], modules: ["accountant"] }))

    await expect(requireContadorScope()).resolves.toEqual({
      ok: true,
      storeId: "loja-ativa",
      userId: "user-7",
      permissaoContador: true,
    })
  })

  it("loja ativa fora da membership não produz scope (sem_acesso_loja)", async () => {
    authMock.mockResolvedValue(storeSession({ id: "user-7", stores: ["outra-loja"], modules: ["accountant"] }))
    await expect(requireContadorScope()).resolves.toEqual({ ok: false, motivo: "sem_acesso_loja" })
  })

  it("nao cria scope sem sessao autenticada", async () => {
    authMock.mockResolvedValue(null)
    await expect(requireContadorScope()).resolves.toEqual({ ok: false, motivo: "nao_autenticado" })
  })
})
