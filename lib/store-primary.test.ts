import { readFileSync } from "node:fs"
import { describe, expect, it, vi } from "vitest"
import { CLIENT_STORE_ID_PREFIX, isClientStoreId, pickPrimaryStoreId } from "./store-defaults"
import { LEGACY_SESSION_SENTINEL, resolveSeedStoreId } from "./loja-ativa-seed"

const h = vi.hoisted(() => ({ ids: [] as string[] }))
vi.mock("@/auth", () => ({ auth: vi.fn() }))
vi.mock("@/lib/prisma", () => ({
  prisma: { store: { findMany: async () => [...h.ids].sort().map((id) => ({ id })) } },
}))
import { assertStoreDeletable, isProtectedPrimaryStore, resolvePrimaryStoreId } from "./stores-api-access"

const CLIENTE = "cliente-00000000-0000-4000-8000-000000000001"

describe("loja principal nunca é a de um cliente enquanto houver loja própria", () => {
  it("escolhe a primeira loja própria mesmo com cliente antes na ordem por id", () => {
    expect(pickPrimaryStoreId([{ id: CLIENTE }, { id: "loja-1" }, { id: "loja-2" }])).toBe("loja-1")
  })
  it("na conta do próprio cliente, a loja dele é a principal", () => {
    expect(pickPrimaryStoreId([{ id: CLIENTE }])).toBe(CLIENTE)
  })
  it("sem loja não inventa nenhuma", () => {
    expect(pickPrimaryStoreId([])).toBeNull()
    expect(pickPrimaryStoreId([{ id: " " }, { id: null }])).toBeNull()
  })
  it("computador novo abre a loja própria, não a do cliente", () => {
    const lojas = [{ id: CLIENTE }, { id: "loja-1" }]
    expect(resolveSeedStoreId(null, lojas)).toBe("loja-1")
    expect(resolveSeedStoreId(LEGACY_SESSION_SENTINEL, lojas)).toBe("loja-1")
    expect(resolveSeedStoreId(CLIENTE, lojas)).toBe(CLIENTE)
  })
  it("o provisionamento de clientes usa o mesmo prefixo", () => {
    expect(isClientStoreId(CLIENTE)).toBe(true)
    expect(isClientStoreId("loja-1")).toBe(false)
    expect(readFileSync("lib/auth/provision-client.ts", "utf8")).toContain("${CLIENT_STORE_ID_PREFIX}${crypto.randomUUID()}")
    expect(CLIENT_STORE_ID_PREFIX).toBe("cliente-")
  })
  it("o servidor protege a loja própria e não trata a do cliente como principal", async () => {
    h.ids = [CLIENTE, "loja-7", "loja-9"]
    expect(await resolvePrimaryStoreId()).toBe("loja-7")
    expect(await isProtectedPrimaryStore("loja-7")).toBe(true)
    expect(await isProtectedPrimaryStore(CLIENTE)).toBe(false)
    const req = new Request("http://localhost/api/stores/x", { method: "DELETE" })
    expect((await assertStoreDeletable(req, "loja-7"))?.status).toBe(403)
    expect(await assertStoreDeletable(req, "loja-9")).toBeNull()
  })
})
