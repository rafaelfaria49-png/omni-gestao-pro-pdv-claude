import { describe, expect, it } from "vitest"
import { assuntoDaMensagem, pareceReclamacao, pedeUmaPessoa } from "./conversa-assunto"

const telas = [
  { id: "1", marca: "Samsung", modelo: "Galaxy A54" },
  { id: "2", marca: "Samsung", modelo: "Galaxy S23 Ultra" },
]
const rotulo = (t: string) => assuntoDaMensagem(t, telas)?.rotulo ?? null

describe("assunto da conversa", () => {
  it.each([
    ["Oi, quanto fica a tela do A54?", "Preço de tela"],
    ["vcs tem tela do s23?", "Falta confirmar o modelo"],
    ["quanto custa trocar a tela?", "Falta confirmar o modelo"],
    ["a tela que vocês trocaram do meu a54 parou, quero falar com alguém", "Reclamação"],
    ["quero falar com um atendente", "Quer falar com uma pessoa"],
    ["minha os ja ficou pronta?", "Andamento da OS"],
    ["oi, boa tarde", null],
    ["[Áudio]", null],
    ["", null],
  ])("%s → %s", (texto, esperado) => expect(rotulo(texto)).toBe(esperado))

  it("a ficha cita o aparelho certo da tabela", () =>
    expect(assuntoDaMensagem("tela do a54 quanto?", telas)?.frase).toBe("Quer o preço da tela do Galaxy A54."))

  it.each([
    "comprei uma capinha aí e veio com defeito",
    "vocês arrumaram semana passada e não está ligando",
    "parou de novo",
    "quero meu dinheiro de volta",
    "vou no procon",
    "a tela que trocou ficou com manchas",
  ])("é reclamação: %s", (t) => expect(pareceReclamacao(t)).toBe(true))

  it.each([
    "meu celular não liga, quanto fica para arrumar?",
    "quebrou a tela do meu a54, quanto fica?",
    "comprei com vocês ontem, sem problema nenhum, quero mais uma",
    "meu primo trocou a tela aí, quanto fica a do a54?",
    "peguei o celular ontem, obrigado!",
  ])("não é reclamação: %s", (t) => expect(pareceReclamacao(t)).toBe(false))

  it("quem reclama e pede atendente conta como reclamação", () =>
    expect(pedeUmaPessoa("comprei e veio com defeito, quero um atendente")).toBe("reclamacao"))
})
