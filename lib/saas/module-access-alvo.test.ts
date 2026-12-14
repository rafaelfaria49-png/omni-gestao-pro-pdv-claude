import { beforeEach, describe, expect, it, vi } from "vitest"

// OMNI-SAAS-002 · revisão independente P2-06/P2-08 — o modo comercial de `requireModuleApi` vale
// para a loja ALVO da requisição (não para a loja ativa do cookie quando há alvo explícito), e as
// leituras do caixa (necessárias ao fechamento) contam como regularização.
const h = vi.hoisted(() => ({ resposta: vi.fn(async () => null) }))
vi.mock("server-only", () => ({}))
vi.mock("@/auth", () => ({
  auth: vi.fn(async () => ({ user: { id: "u1", role: "ADMIN", accessScope: "STORE", lojaId: "comercial", allowedStoreIds: ["comercial", "legada"] } })),
}))
vi.mock("@/lib/auth/enterprise-permissions", () => ({ canAccessStore: () => true, canUseModule: () => true }))
vi.mock("@/lib/prisma", () => ({ prisma: {} }))
vi.mock("@/lib/saas/enforcement.server", () => ({ respostaEntitlement: h.resposta, exigirEntitlementLojas: vi.fn() }))
import { requireModuleApi } from "@/lib/auth/module-access"

const COOKIE = { cookie: "assistec-active-store=comercial" }

beforeEach(() => vi.clearAllMocks())

describe("requireModuleApi — loja do modo comercial", () => {
  it("alvo explícito (header) decide; a loja ativa do cookie não entra", async () => {
    await requireModuleApi(new Request("http://t/api/ops/caixa/operacao", { method: "POST", headers: { ...COOKIE, "x-assistec-loja-id": "legada" } }), "cash")
    expect(h.resposta).toHaveBeenCalledWith(expect.anything(), ["legada"], "operacao_caixa", expect.any(String))
  })
  it("R-04 (aceito, restritivo): alvo só no corpo — o cookie também entra no modo (rotas que gravam na loja ativa)", async () => {
    await requireModuleApi(new Request("http://t/api/ops/caixa/operacao", { method: "POST", headers: { ...COOKIE, "content-type": "application/json" }, body: JSON.stringify({ storeId: "legada" }) }), "cash")
    expect(h.resposta).toHaveBeenCalledWith(expect.anything(), ["comercial", "legada"], "operacao_caixa", expect.any(String))
  })
  it("sem alvo explícito, vale a loja ativa do cookie", async () => {
    await requireModuleApi(new Request("http://t/api/ops/caixa/operacao", { method: "POST", headers: COOKIE }), "cash")
    expect(h.resposta).toHaveBeenCalledWith(expect.anything(), ["comercial"], "operacao_caixa", expect.any(String))
  })
  it("leitura do caixa (sessões/detalhe para fechar) conta como regularização", async () => {
    await requireModuleApi(new Request("http://t/api/ops/caixa/sessoes?storeId=comercial", { headers: COOKIE }), "cash")
    expect(h.resposta).toHaveBeenCalledWith(expect.anything(), ["comercial"], "regularizacao", expect.any(String))
  })
  it("leitura de outro módulo continua leitura", async () => {
    await requireModuleApi(new Request("http://t/api/ops/estoque-snapshot?storeId=comercial", { headers: COOKIE }), "stock")
    expect(h.resposta).toHaveBeenCalledWith(expect.anything(), ["comercial"], "leitura", expect.any(String))
  })
})
