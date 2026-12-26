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

  it("sem dizer o perfil, usa a aba aberta, avisa e troca com uma frase", async () => {
    const { c, dizer } = app(LOJA_CENTRO)
    const r = await dizer("gastei 50 no posto no pix")
    expect(r.codigo).toBe("aguardando_confirmacao")
    expect(r.mensagens.join(" ")).toContain(`Perfil: ${LOJA_CENTRO.rotulo}`)
    expect(r.mensagens.join(" ")).toContain("Usei o perfil aberto na tela. Se mudou, diga “é pessoal”.")
    const trocado = await dizer("É pessoal")
    expect(trocado.mensagens.join(" ")).not.toContain("Usei o perfil")
    expect((await dizer("Nubank")).mensagens.join(" ")).toContain("Perfil: Pessoal")
    expect(c.execucao.chamadas).toHaveLength(0)
  })

  it("citou os dois perfis: pergunta em vez de presumir", async () => {
    const r = await app(PESSOAL_A).dizer("gastei 50 no posto no pix, metade pessoal metade da empresa")
    expect(r.mensagens.join(" ")).toMatch(/Em qual perfil devo registrar/)
  })

  it("“é da empresa” com mais de uma loja pergunta qual", async () => {
    const outra: PerfilAutorizado = { ref: { tipo: "EMPRESA", perfilId: "pf_loja_2", storeId: "store_2" }, rotulo: "Loja Norte" }
    const { dizer } = app(PESSOAL_A, [PESSOAL_A, LOJA_CENTRO, outra], [PESSOAL_A, LOJA_CENTRO, outra])
    await dizer("gastei 50 no posto no dinheiro")
    const r = await dizer("É da empresa")
    expect(r.mensagens.join(" ")).toMatch(/Em qual perfil devo registrar[\s\S]*Loja Norte/)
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
