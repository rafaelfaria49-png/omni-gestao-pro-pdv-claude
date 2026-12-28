// @vitest-environment jsdom
import React from "react"
import { afterEach, describe, expect, it, vi } from "vitest"
import { cleanup, fireEvent, render, screen } from "@testing-library/react"
import { MercadoLivreOperations } from "@/components/marketplace/MercadoLivreOperations"

const time = "2026-12-12T11:00:00.000Z"
const row = {
  externalId: "104090", status: "paid", externalDate: time, updatedAt: time,
  summary: { currency: "BRL", total: 20, paid: 20, payments: [], pack: null, shipment: null, cancelCode: null },
}
const line = { variationId: "", quantity: 1, unitPrice: "10", variantId: null, condition: "activation_blocked", allocations: [] }
const detail = { ...row, history: [], items: [
  { ...line, lineKey: "MLB1:", listingId: "MLB1", title: "Película", productId: "produto-1" },
  { ...line, lineKey: "MLB2:", listingId: "MLB2", title: "Capinha", productId: null },
] }

function show(source: "official" | "synthetic") {
  vi.stubGlobal("fetch", vi.fn(async (_url: string, init: RequestInit) => Response.json(
    JSON.parse(String(init.body)).action === "detail" ? { order: detail } : {
      enabled: true, source, connection: "validated", canRead: true, count: 1, pageSize: 20, jobs: [], jobTotals: [], proposals: [], cases: [],
      orders: [{ ...row, items: detail.items }], deposits: [], policy: { depositoIds: [], safetyMargin: 0, paused: false },
    })))
  render(React.createElement(MercadoLivreOperations, { storeId: "loja-qa" }))
}

afterEach(() => { cleanup(); vi.unstubAllGlobals() })

describe("tela de pedidos do Mercado Livre", () => {
  it("com pedidos reais, mostra só a consulta e deixa claro que nada mexe no estoque", async () => {
    show("official")
    fireEvent.click(await screen.findByRole("button", { name: "Ver pedido" }))
    await screen.findByRole("heading", { name: "Pedido #104090" })
    expect(screen.getByText(/Pedidos reais da conta conectada, sem mexer no estoque/)).toBeTruthy()
    expect(screen.getByText("Somente leitura")).toBeTruthy()
    expect(screen.getByText(/Produto produto-1 · Consulta, sem reserva de estoque/)).toBeTruthy()
    expect(screen.getByText(/MLB2.*Sem vínculo confirmado/)).toBeTruthy()
    expect(screen.getByRole("button", { name: "Enfileirar busca" })).toBeTruthy()
    for (const name of ["Salvar configuração", "Enfileirar reconciliação"]) expect(screen.queryByRole("button", { name })).toBeNull()
    expect(screen.queryByText("Cancelamentos, devoluções e reclamações")).toBeNull()
  })

  it("no laboratório, mantém o modo sombra", async () => {
    show("synthetic")
    expect(await screen.findByRole("button", { name: "Enfileirar reconciliação" })).toBeTruthy()
    expect(screen.getByText("Homologação oficial pendente · Dados sintéticos")).toBeTruthy()
  })
})
