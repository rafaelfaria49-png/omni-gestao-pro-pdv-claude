import { randomUUID } from "node:crypto"
import { describe, expect, it } from "vitest"
import { ErroConversaWeb, lerTurnoWeb } from "@/lib/gestor-money-assistente/web/turno"
import { MAX_ANEXO_CONVERSA } from "@/lib/gestor-money/conversation"

function request(body: BodyInit, headers: Record<string, string>) {
  return new Request("http://localhost/api/gestor-money/assistente/conversa", { method: "POST", headers, body })
}

describe("validação da conversa web", () => {
  it("exige cabeçalho da aplicação e rejeita identidades no turno", async () => {
    const entrada = { tipo: "texto", id: randomUUID(), texto: "quanto gastei?" }
    await expect(lerTurnoWeb(request(JSON.stringify(entrada), { "Content-Type": "application/json" })))
      .rejects.toMatchObject({ status: 403 })
    const headers = { "Content-Type": "application/json", "x-gestor-money-conversa": "1" }
    await expect(lerTurnoWeb(request(JSON.stringify({ ...entrada, userId: "outro" }), headers)))
      .rejects.toMatchObject({ status: 422 })
    await expect(lerTurnoWeb(request(JSON.stringify(entrada), headers))).resolves.toEqual(entrada)
  })

  it("recusa uma mídia maior que o limite mesmo sem Content-Length", async () => {
    const form = new FormData()
    form.set("tipo", "documento")
    form.set("id", randomUUID())
    form.set("arquivo", new File([new Uint8Array(MAX_ANEXO_CONVERSA + 64 * 1024)], "grande.pdf"))
    await expect(lerTurnoWeb(request(form, { "x-gestor-money-conversa": "1" })))
      .rejects.toEqual(expect.objectContaining<Partial<ErroConversaWeb>>({ status: 413 }))
  })
})
