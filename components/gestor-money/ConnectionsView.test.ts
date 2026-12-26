// @vitest-environment jsdom
import * as React from "react"
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react"
import { afterEach, describe, expect, it, vi } from "vitest"
import { ConnectionsView } from "@/components/gestor-money/ConnectionsView"

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
  vi.useRealTimers()
})

function servidorFalso() {
  const s = { pendente: null as { expiraEm: string } | null }
  const json = (b: unknown) => new Response(JSON.stringify(b), { status: 200 })
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string, init?: RequestInit) => {
      if (url.endsWith("/pareamento") && init?.method === "POST") {
        const expiraEm = new Date(Date.now() + 600_000).toISOString()
        s.pendente = { expiraEm }
        return json({ ok: true, codigo: "TEST-2345", expiraEm, qr: "omnimoney://parear?codigo=TEST-2345" })
      }
      // Latência real entre gerar o código e a recarga: é nela que o código sumia.
      await new Promise((r) => setTimeout(r, 40))
      if (url.includes("/capturas")) return json({ ok: true, itens: [] })
      return json({ ok: true, dispositivos: [], pareamentoPendente: s.pendente, eventos: [], capturasPendentes: 0 })
    }),
  )
  return s
}

async function gerar() {
  render(
    React.createElement(ConnectionsView, {
      demonstracao: false,
      perfilNome: "Teste",
      onAbrirWhatsApp: () => {},
      onLancarCaptura: () => {},
      versaoCapturas: 0,
    }),
  )
  fireEvent.click(await screen.findByTestId("gm-conexoes-gerar"))
}

describe("ConnectionsView — código de pareamento", () => {
  it("mantém código e QR visíveis desde o primeiro clique", async () => {
    servidorFalso()
    await gerar()
    // Espera a recarga posterior à geração assentar: o defeito apagava o código logo após exibi-lo.
    await new Promise((r) => setTimeout(r, 150))
    expect(screen.getByTestId("gm-conexoes-codigo").textContent).toBe("TEST-2345")
    expect(screen.getByRole("img", { name: /QR Code/ })).toBeTruthy()
  })

  it("fecha o código quando o servidor informa que ele foi usado", async () => {
    const s = servidorFalso()
    await gerar()
    await screen.findByTestId("gm-conexoes-codigo")
    s.pendente = null
    await waitFor(() => expect(screen.queryByTestId("gm-conexoes-codigo")).toBeNull(), { timeout: 7000 })
  }, 10_000)
})
