import { describe, expect, it } from "vitest"
import { listingStatusLabel } from "./read-only-types"

describe("situação do anúncio", () => {
  it("traduz as situações conhecidas e mantém as desconhecidas como vieram", () => {
    expect(["active", "under_review", "closed"].map(listingStatusLabel)).toEqual(["Ativo", "Em revisão", "Finalizado"])
    expect(["nova_situacao", "constructor"].map(listingStatusLabel)).toEqual(["nova_situacao", "constructor"])
  })
})
