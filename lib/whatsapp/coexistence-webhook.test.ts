import { describe, expect, it, vi } from "vitest"

vi.mock("@/lib/prisma", () => ({ prisma: {} }))

import { parseHistory, parseMessageEchoes, parseStateSync } from "@/lib/whatsapp/coexistence-webhook"

describe("coexistence-webhook parsers", () => {
  it("eco do celular vira saída para o destinatário, com a data original", () => {
    const r = parseMessageEchoes({
      message_echoes: [
        { from: "5514998568812", to: "5514991112222", id: "wamid.E1", timestamp: "1766200000", type: "text", text: { body: "Seu aparelho está pronto" } },
        { from: "5514998568812", id: "wamid.sem-destino", type: "text", text: { body: "x" } },
      ],
    })
    expect(r).toHaveLength(1)
    expect(r[0]).toMatchObject({ wamid: "wamid.E1", direction: "outbound", peerDigits: "5514991112222", body: "Seu aparelho está pronto" })
    expect(r[0]!.at.toISOString()).toBe(new Date(1766200000 * 1000).toISOString())
  })

  it("histórico separa entrada (from = cliente) e saída da loja; coleta erros", () => {
    const r = parseHistory({
      history: [
        {
          metadata: { phase: 0, chunk_order: 1, progress: 100 },
          threads: [
            {
              id: "5514991112222",
              messages: [
                { from: "5514991112222", id: "wamid.H1", timestamp: "1766100000", type: "text", text: { body: "Oi" } },
                { from: "5514998568812", to: "5514991112222", id: "wamid.H2", timestamp: "1766100060", type: "document", document: { filename: "os.pdf" } },
              ],
            },
          ],
        },
        { errors: [{ code: 2593109 }] },
      ],
    })
    expect(r.messages.map((m) => [m.wamid, m.direction, m.body])).toEqual([
      ["wamid.H1", "inbound", "Oi"],
      ["wamid.H2", "outbound", "[Documento: os.pdf]"],
    ])
    expect(r.errorCodes).toEqual([2593109])
  })

  it("contatos do app: só type=contact com telefone", () => {
    const r = parseStateSync({
      state_sync: [
        { type: "contact", contact: { full_name: "Maria Cliente", phone_number: "+55 14 99111-2222" }, action: "add" },
        { type: "contact", contact: { full_name: "Sem fone" }, action: "add" },
        { type: "other" },
      ],
    })
    expect(r).toEqual([{ phoneDigits: "5514991112222", name: "Maria Cliente", remove: false }])
  })
})
