import { randomUUID } from "node:crypto"
import { describe, expect, it, vi } from "vitest"

vi.mock("server-only", () => ({}))
import { LOJA_CENTRO, montarCenario, PESSOAL_A, USUARIO_A } from "../cenario-teste"
import type { PerfilAutorizado } from "../tipos"
import { processarTurnoWeb } from "./turno"

function app(aba: PerfilAutorizado, perfis: PerfilAutorizado[] = [PESSOAL_A, LOJA_CENTRO], doBanco: PerfilAutorizado[] = [PESSOAL_A, LOJA_CENTRO]) {
  const c = montarCenario({ perfisA: doBanco })
  return { c, dizer: (texto: string) =>
    processarTurnoWeb(USUARIO_A, aba, { tipo: "texto", id: randomUUID(), texto }, c.deps, undefined, perfis) }
}

describe("conversa no app: vale o perfil dito, em qualquer aba", () => {
  it.each([["Pessoal", PESSOAL_A], ["Empresa", LOJA_CENTRO]] as const)("aba %s", async (_nome, aba) => {
    const loja = app(aba)
    const r = await loja.dizer("paguei 120 de luz da loja no pix")
    expect(r.codigo).toBe("aguardando_confirmacao")
    expect(r.mensagens.join(" ")).toContain(`Perfil: ${LOJA_CENTRO.rotulo}`)
    const pessoal = await app(aba).dizer("gastei 50 no posto no dinheiro, pessoal")
    expect(pessoal.mensagens.join(" ")).toContain("Perfil: Pessoal")
    expect(loja.c.execucao.chamadas).toHaveLength(0)
  })

  it("sem dizer o perfil, pergunta — mesmo depois de já ter usado um", async () => {
    const { c, dizer } = app(PESSOAL_A)
    expect((await dizer("gastei 50 no posto no pix")).mensagens.join(" ")).toMatch(/Em qual perfil devo registrar/)
    expect((await dizer("empresa")).mensagens.join(" ")).toContain(`Perfil: ${LOJA_CENTRO.rotulo}`)
    await dizer("cancelar")
    await dizer("quanto gastei este mês na loja?")
    expect((await dizer("gastei 30 no posto no pix")).mensagens.join(" ")).toMatch(/Em qual perfil devo registrar/)
    expect(c.execucao.chamadas).toHaveLength(0)
  })

  it("consulta sem perfil usa a aba aberta", async () => {
    expect((await app(LOJA_CENTRO).dizer("quanto gastei este mês?")).mensagens.join(" ")).toContain(LOJA_CENTRO.rotulo)
    expect((await app(PESSOAL_A).dizer("quanto gastei este mês?")).mensagens.join(" ")).toContain("Pessoal")
  })

  it("perfil fora da lista ou recusado pelo banco não é usado", async () => {
    for (const a of [app(PESSOAL_A, [PESSOAL_A]), app(PESSOAL_A, [PESSOAL_A, LOJA_CENTRO], [PESSOAL_A])]) {
      expect((await a.dizer("paguei 120 de luz da loja no pix")).codigo).toBe("perfil_indisponivel")
      expect(a.c.execucao.chamadas).toHaveLength(0)
    }
  })

  it("quem só tem um perfil não é perguntado", async () => {
    expect((await app(PESSOAL_A, [PESSOAL_A]).dizer("gastei 50 no posto no dinheiro")).codigo).toBe("aguardando_confirmacao")
  })
})
