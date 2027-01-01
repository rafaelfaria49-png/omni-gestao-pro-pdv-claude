/** Resposta automática: o que pode e o que nunca pode sair sem uma pessoa (núcleo puro). */
import { describe, expect, it } from "vitest"
import { lerAjuste, lerAssunto, MAXIMO_POR_CONVERSA, mesmoTelefone, podeResponder, problemaDoAjuste, type MensagemRecente } from "./regra"

describe("assunto da mensagem", () => {
  it.each([
    ["quanto fica a tela do a12?", "precoTela"], ["Oi, qual o valor pra trocar a tela do moto g22", "precoTela"], ["vocês têm tela pro A54?", "precoTela"],
    ["meu celular já ficou pronto?", "statusOs"], ["como está o meu aparelho?", "statusOs"], ["minha garantia vale até quando?", "garantia"],
    ["que horas vocês fecham hoje?", "horario"], ["Qual o endereço da loja?", "horario"], ["estão abertos no sábado?", "horario"],
    ["tem capinha do iphone 11?", "produto"],
  ])("%s → %s", (t, assunto) => expect(lerAssunto(t)?.assunto).toBe(assunto))

  it.each([
    "quanto fica a tela do a12 com desconto?", "faz por 200 a tela do a12?", "dá pra parcelar a tela do a12?", "quero cancelar o conserto",
    "a tela que vocês colocaram parou de funcionar", "quero meu dinheiro de volta", "vou no procon", "quero falar com um atendente", "me chama o gerente",
    "quanto eu devo?", "me manda o boleto", "já ficou pronto? é urgente", "qual o valor da tela do a12? e da bateria?", "[Áudio]", "", "oi", "obrigado",
    `minha história é longa ${"e continua ".repeat(40)} quanto custa a tela do a12`,
  ])("fica para uma pessoa: %s", (t) => expect(lerAssunto(t)).toBeNull())
})

describe("limites da conversa", () => {
  const agora = new Date("2027-01-02T12:00:00Z")
  const ha = (horas: number, de: MensagemRecente["de"], body = "x"): MensagemRecente => ({ createdAt: new Date(agora.getTime() - horas * 3_600_000), body, de })
  it("atendente escreveu há pouco: espera; depois de três horas, volta", () => {
    expect(podeResponder([ha(1, "loja")], "r", agora)).toBe(false)
    expect(podeResponder([ha(4, "loja")], "r", agora)).toBe(true)
  })
  it("quem pediu uma pessoa ou reclamou não recebe mais resposta automática no dia", () => {
    expect(podeResponder([ha(5, "cliente", "quero falar com um atendente")], "r", agora)).toBe(false)
    expect(podeResponder([ha(5, "cliente", "vocês trocaram a tela e parou de funcionar")], "r", agora)).toBe(false)
    expect(podeResponder([ha(5, "cliente", "quanto custa a tela?")], "r", agora)).toBe(true)
  })
  it("não repete a mesma resposta e para no máximo por conversa", () => {
    expect(podeResponder([ha(1, "automatica", "r")], "r", agora)).toBe(false)
    expect(podeResponder([ha(1, "automatica", "outra")], "r", agora)).toBe(true)
    expect(podeResponder(Array.from({ length: MAXIMO_POR_CONVERSA }, (_, i) => ha(1, "automatica", `r${i}`)), "r", agora)).toBe(false)
  })
})

describe("ajuste da loja", () => {
  it("o que falta ou é estranho vale como desligado", () => {
    expect(lerAjuste(undefined, null)).toMatchObject({ modo: "desligado", config: { assuntos: { precoTela: false, produto: false, statusOs: false, garantia: false, horario: false }, textoHorario: "" } })
    expect(lerAjuste("LIGADO", { assuntos: { precoTela: "sim" } })).toMatchObject({ modo: "desligado", config: { assuntos: { precoTela: false } } })
  })
  it("não liga sem assunto nem com horário em branco", () => {
    expect(problemaDoAjuste(lerAjuste("ligado", {}))).toMatch(/pelo menos um assunto/)
    expect(problemaDoAjuste(lerAjuste("ensaio", { assuntos: { horario: true } }))).toMatch(/horário/)
    expect(problemaDoAjuste(lerAjuste("ligado", { assuntos: { horario: true }, textoHorario: "Das 8h às 18h" }))).toBeNull()
  })
})

describe("mesmo telefone", () => {
  it("aceita com e sem 55, com e sem o 9; separa DDD diferente", () => {
    expect(mesmoTelefone("5514991110001", "(14) 99111-0001")).toBe(true)
    expect(mesmoTelefone("551491110001", "14991110001")).toBe(true)
    expect(mesmoTelefone("5511991110001", "(14) 99111-0001")).toBe(false)
    expect(mesmoTelefone("991110001", "991110001")).toBe(false)
  })
})
