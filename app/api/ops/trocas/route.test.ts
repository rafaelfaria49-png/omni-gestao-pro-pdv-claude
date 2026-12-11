/**
 * Rota /api/ops/trocas — contrato HTTP das linhas KG (sem banco): formato de `quantidadeKg` aceito
 * pelo schema e recusa dos gatilhos KG mapeada para 409 (nada gravado), nunca 500.
 */
import { beforeEach, describe, expect, it, vi } from "vitest"

const registrarTroca = vi.fn()
vi.mock("@/lib/auth/module-access", () => ({ requireModuleApi: async () => null }))
vi.mock("@/lib/ops-api-gate", () => ({ opsLojaIdFromRequestForWrite: () => "loja-kg" }))
vi.mock("@/lib/auth/api-enterprise-guard", () => ({ apiGuardEnterpriseOrOps: async () => null }))
vi.mock("@/auth", () => ({ auth: async () => null }))
vi.mock("@/lib/prisma", () => ({ prismaEnsureConnected: async () => undefined }))
vi.mock("@/lib/automation/automation-engine", () => ({ handleEvent: vi.fn() }))
vi.mock("@/lib/pdv/trocas/troca-service", async (orig) => ({
  ...(await orig<typeof import("@/lib/pdv/trocas/troca-service")>()),
  registrarTroca: (...a: unknown[]) => registrarTroca(...a),
}))

import { POST } from "./route"

const body = (linhas: unknown[]) => ({ operationId: "trc_kgroutetest0001", pedidoIdOrigem: "KG-1", modo: "vale_credito", clienteDoc: "52998224725", clienteNome: "Cliente", linhas })
const post = (b: unknown) => POST(new Request("http://localhost/api/ops/trocas", { method: "POST", body: JSON.stringify(b) }))

describe("POST /api/ops/trocas — KG", () => {
  beforeEach(() => {
    registrarTroca.mockReset()
    registrarTroca.mockResolvedValue({ replayed: false, simulado: false, resultado: { creditoEmitido: 7 } })
  })

  it("aceita quantidadeKg com ponto e até 3 casas; recusa vírgula, 4 casas e linha com os dois campos", async () => {
    for (const q of ["0.350", "1", "2.5", "0.001"]) expect((await post(body([{ lineIndex: 0, quantidadeKg: q, naoRevendavel: false }]))).status).toBe(200)
    for (const q of ["0,350", "0.3501", "-1", ".5", "1e3"]) expect((await post(body([{ lineIndex: 0, quantidadeKg: q }]))).status).toBe(422)
    expect((await post(body([{ lineIndex: 0, quantidade: 1, quantidadeKg: "0.350" }]))).status).toBe(422)
    expect(registrarTroca).toHaveBeenCalledTimes(4)
    expect(registrarTroca.mock.calls[0]![0]).toMatchObject({ storeId: "loja-kg", linhas: [{ lineIndex: 0, quantidadeKg: "0.350", naoRevendavel: false }] })
  })

  it("recusa dos gatilhos KG (política desligada no meio, teto, escritor) vira 409 com o código do banco", async () => {
    for (const code of ["F8_KG_RETURN_POLICY_DISABLED", "F8_KG_RETURN_EXCEEDS_SOLD", "MANUAL_KG_COMPATIBLE_WRITER_REQUIRED"]) {
      registrarTroca.mockRejectedValueOnce(new Error(`Raw query failed. Code: P0001. Message: ERROR: ${code}`))
      const res = await post(body([{ lineIndex: 0, quantidadeKg: "0.350", naoRevendavel: false }]))
      expect(res.status).toBe(409)
      expect((await res.json()).code).toBe(code)
    }
  })

  it("erro desconhecido continua 500 TROCA_FALHOU", async () => {
    registrarTroca.mockRejectedValueOnce(new Error("boom"))
    const res = await post(body([{ lineIndex: 0, quantidade: 1 }]))
    expect(res.status).toBe(500)
    expect((await res.json()).code).toBe("TROCA_FALHOU")
  })
})
