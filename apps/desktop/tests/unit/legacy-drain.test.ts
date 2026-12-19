import { describe, expect, it } from "vitest"
import { LEGACY_PRODUCTION_ORIGIN, PRODUCTION_ORIGIN } from "../../src/shared/build-config"
import { chooseStartOrigin, countLegacyPendingSales, shouldProbeLegacy } from "../../src/shared/legacy-drain"

const state = (sales: unknown[]) => JSON.stringify({ sales })

describe("countLegacyPendingSales", () => {
  it("conta só syncPending === true nas chaves ativas do estado operacional", () => {
    expect(
      countLegacyPendingSales({
        "assistec-pro-ops-v1-loja-1": state([{ syncPending: true }, { syncPending: false }, {}]),
        "assistec-pro-ops-v1-loja-2": state([{ syncPending: true }, { syncPending: "true" }]),
        "assistec-pro-ops-v1": state([{ syncPending: true }]),
      }),
    ).toBe(3)
  })

  it("ignora quarentena, outras chaves e estados sem vendas", () => {
    expect(
      countLegacyPendingSales({
        "assistec-pro-ops-v1-loja-1:quarentena:1700000000000": state([{ syncPending: true }]),
        "assistec-pro-ops-v1x": state([{ syncPending: true }]),
        "outra-chave": state([{ syncPending: true }]),
        "assistec-pro-ops-v1-loja-3": JSON.stringify({ caixa: {} }),
      }),
    ).toBe(0)
  })

  it("valor ilegível conta como pendência (na dúvida, não abandona a origem anterior)", () => {
    expect(countLegacyPendingSales({ "assistec-pro-ops-v1-loja-1": "{corrompido" })).toBe(1)
  })
})

describe("chooseStartOrigin", () => {
  const prod = { channel: "production" as const, origin: PRODUCTION_ORIGIN }

  it("produção no domínio novo: sem pendência ou sonda falha → origem nova", () => {
    expect(chooseStartOrigin(prod, 0)).toEqual({ origin: PRODUCTION_ORIGIN, mode: "primary" })
    expect(chooseStartOrigin(prod, null)).toEqual({ origin: PRODUCTION_ORIGIN, mode: "primary" })
  })

  it("produção com venda pendente na origem anterior → abre a anterior para sincronizar", () => {
    expect(chooseStartOrigin(prod, 2)).toEqual({ origin: LEGACY_PRODUCTION_ORIGIN, mode: "drain-legacy", pending: 2 })
  })

  it("QA e desenvolvimento nunca consultam nem abrem a origem de Produção anterior", () => {
    const qa = { channel: "qa" as const, origin: "https://omni-gestao-abc-rafaelfaria49-4373s-projects.vercel.app" }
    const dev = { channel: "development" as const, origin: "http://127.0.0.1:3000" }
    for (const c of [qa, dev]) {
      expect(shouldProbeLegacy(c)).toBe(false)
      expect(chooseStartOrigin(c, 5)).toEqual({ origin: c.origin, mode: "primary" })
    }
  })
})
