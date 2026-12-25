import { describe, expect, it } from "vitest"
import { acharModeloNoTexto, chaveModeloTela, falaDeTela } from "./modelo"
import { dinheiroCurto, garantiaDaTela, garantiaPorExtenso, precificar, precoPelaRegra, promocaoNoAr, REGRA_SUGERIDA, validarConfig, validarOpcoes } from "./regra"
import { perguntaModelo, respostaTela, telaPublica } from "./resposta"

const R = REGRA_SUGERIDA
const m = (modelo: string, marca = "") => ({ id: modelo, marca, modelo })
const TABELA = [
  m("Galaxy A54", "Samsung"), m("Galaxy A32", "Samsung"), m("Galaxy A32 5G", "Samsung"), m("Galaxy S23 Ultra", "Samsung"), m("Galaxy A52s", "Samsung"),
  m("iPhone 13", "Apple"), m("iPhone 13 Pro Max", "Apple"), m("iPhone 11", "Apple"), m("iPhone XR", "Apple"),
  m("Moto G22", "Motorola"), m("Moto G84", "Motorola"), m("Moto Edge 30 Neo", "Motorola"),
  m("Redmi Note 12", "Xiaomi"), m("Redmi 12", "Xiaomi"),
]
const achar = (t: string) => {
  const r = acharModeloNoTexto(t, TABELA)
  return r.tipo === "exato" ? r.modelo.modelo : r.tipo === "duvida" ? `? ${r.candidatos.map((c) => c.modelo).join(" | ")}` : null
}

describe("regra de preço", () => {
  it.each([
    [6000, 26000], [20000, 40000], [20001, 40002], [23000, 46000], [70000, 140000], [70001, 140001],
    [100000, 170000], [100001, 170002], [100100, 170170], [150000, 255000],
  ])("custo %i → preço %i (mesmas faixas aprovadas em outubro)", (custo, preco) => {
    expect(precoPelaRegra(custo, R.faixas)).toBe(preco)
  })
  it("custo ausente, zero, negativo ou quebrado não vira preço", () => {
    for (const c of [undefined, null, 0, -1, 10.5, Number.NaN]) expect(precoPelaRegra(c, R.faixas)).toBeNull()
  })
  it("sobra desconta a tela e só os brindes ligados", () => {
    expect(precificar({ custoCentavos: 24000 }, R)).toEqual({ precoCentavos: 48000, pelaRegra: true, sobraCentavos: 23500 })
    const semBrinde = { ...R, brindes: R.brindes.map((b) => ({ ...b, ativo: false })) }
    expect(precificar({ custoCentavos: 24000 }, semBrinde)?.sobraCentavos).toBe(24000)
  })
  it("preço da loja vence a regra e aparece como diferente", () => {
    expect(precificar({ custoCentavos: 24000, precoManualCentavos: 45000 }, R)).toEqual({ precoCentavos: 45000, pelaRegra: false, sobraCentavos: 20500 })
    expect(precificar({ custoCentavos: 24000, precoManualCentavos: 48000 }, R)?.pelaRegra).toBe(true)
  })
  it("textos de dinheiro e de garantia", () => {
    expect(dinheiroCurto(31000)).toBe("R$ 310")
    expect(dinheiroCurto(170170)).toBe("R$ 1.701,70")
    expect([90, 120, 180, 365, 730, 100].map(garantiaPorExtenso)).toEqual(["90 dias", "4 meses", "6 meses", "1 ano", "2 anos", "100 dias"])
  })
})

describe("validação", () => {
  it("aceita a sugestão e recusa garantia abaixo da lei", () => {
    expect(validarConfig(JSON.parse(JSON.stringify(R)))).toEqual({ ok: true, value: R })
    const curta = JSON.parse(JSON.stringify(R)); curta.qualidades.entrada.garantiaDias = 30
    expect(validarConfig(curta)).toMatchObject({ ok: false, message: expect.stringContaining("90 dias") })
  })
  it("recusa faixa fora de ordem, multiplicador menor que 1 e nome repetido", () => {
    const muda = (f: (c: typeof R) => void) => { const c = JSON.parse(JSON.stringify(R)); f(c); return validarConfig(c).ok }
    expect(muda((c) => { c.faixas[1].ate = 10_000 })).toBe(false)
    expect(muda((c) => { c.faixas[1].valor = 90 })).toBe(false)
    expect(muda((c) => { c.qualidades.top.nome = "entrada" })).toBe(false)
    expect(validarConfig(null).ok).toBe(false)
  })
  it("a última faixa nunca tem limite: todo custo tem regra", () => {
    const c = JSON.parse(JSON.stringify(R)); c.faixas[3].ate = 200_000
    const r = validarConfig(c)
    expect(r.ok && r.value.faixas[3].ate).toBeNull()
  })
  it("opções: vazio é recusado e campo estranho não é gravado", () => {
    expect(validarOpcoes({}).ok).toBe(false)
    expect(validarOpcoes({ entrada: { custoCentavos: 0 } }).ok).toBe(false)
    expect(validarOpcoes({ entrada: { custoCentavos: 11000, x: 1 }, outra: { custoCentavos: 1 } })).toEqual({ ok: true, value: { entrada: { custoCentavos: 11000 } } })
  })
})

describe("achar o modelo na mensagem", () => {
  it.each([
    ["quanto fica a tela do a54?", "Galaxy A54"],
    ["tela do samsung A 54 quanto é", "Galaxy A54"],
    ["troca tela iphone13", "iPhone 13"],
    ["tela do iPhone 13 Pro Max", "iPhone 13 Pro Max"],
    ["iphone 13promax quebrou a tela", "iPhone 13 Pro Max"],
    ["minha tela quebrou, é um s23 ultra, quanto fica?", "Galaxy S23 Ultra"],
    ["tela redmi note 12", "Redmi Note 12"],
    ["tela do redmi 12", "Redmi 12"],
    ["display do g84", "Moto G84"],
    ["tela a32 5g", "Galaxy A32 5G"],
    ["tela do a32", "Galaxy A32"],
    ["tela iphone xr", "iPhone XR"],
    ["vcs tem tela pro a54?", "Galaxy A54"],
    ["quanto a tela pro iphone 13", "iPhone 13"],
    ["tela do moto edge 30 neo", "Moto Edge 30 Neo"],
  ])("%s → %s", (texto, esperado) => expect(achar(texto)).toBe(esperado))

  it("variante que a loja não tem nunca recebe o preço do modelo parecido", () => {
    expect(achar("tela do iphone 13 pro")).toBe("? iPhone 13 Pro Max")
    expect(achar("tela do a54 ultra")).toBeNull()
    expect(achar("tela do g84 plus")).toBeNull()
    expect(achar("tela do redmi note 12 pro")).toBeNull()
    expect(achar("tela do iphone xr max")).toBeNull()
    expect(achar("quanto a tela do iphone?")).toBeNull()
    expect(achar("tela do iphone 11 pro max")).toBeNull()
  })
  it("na dúvida, pergunta em vez de chutar", () => {
    expect(achar("tela do s23")).toBe("? Galaxy S23 Ultra")
    expect(achar("tela a54 5g")).toBe("? Galaxy A54")
    expect(achar("quanto a tela do a54 e do g22?")).toBe("? Galaxy A54 | Moto G22")
  })
  it("marca diferente e número solto não casam", () => {
    expect(achar("tela do motorola a54")).toBeNull()
    expect(achar("a tela quebrou dia 13")).toBeNull()
    expect(achar("tela do infinix note 12")).toBeNull()
    expect(achar("note 12 quebrou a tela")).toBeNull()
  })
  it("chave igual para o mesmo aparelho escrito de jeitos diferentes", () => {
    expect(chaveModeloTela("Samsung", "Galaxy A54")).toBe(chaveModeloTela("samsung", "a 54"))
    expect(chaveModeloTela("Apple", "iPhone 13 ProMax")).toBe(chaveModeloTela("", "iphone 13 pro max"))
    expect(chaveModeloTela("Samsung", "Galaxy S23")).not.toBe(chaveModeloTela("Samsung", "Galaxy S23 Ultra"))
  })
  it("fala de tela, não de película", () => {
    expect(falaDeTela("tem frontal do g84?")).toBe(true)
    expect(falaDeTela("película pra tela do a54")).toBe(false)
    expect(falaDeTela("boa tarde")).toBe(false)
  })
})

describe("resposta para o cliente", () => {
  const a54 = { id: "1", marca: "Samsung", modelo: "Galaxy A54", opcoes: { entrada: { custoCentavos: 11000 }, premium: { custoCentavos: 24000 }, top: { custoCentavos: 42000 } } }
  it("traz preço, garantia e brinde, e nunca o custo nem a sobra", () => {
    const t = respostaTela(telaPublica(a54, R))
    expect(t).toContain("temos 3 opções")
    expect(t).toContain("*Entrada: R$ 310*")
    expect(t).toContain("*Premium: R$ 480*")
    expect(t).toContain("*Top: R$ 840*")
    expect(t).toContain("Garantia de 6 meses.")
    expect(t).toContain("a película e a capinha vão de brinde")
    expect(JSON.stringify(telaPublica(a54, R))).not.toMatch(/custo|sobra|11000|24000|42000/i)
    expect(t).not.toMatch(/R\$ (110|240|420|195|235|415)\b/)
  })
  it("uma opção só, sem brinde", () => {
    const sem = { ...R, brindes: R.brindes.map((b) => ({ ...b, ativo: false })) }
    const t = respostaTela(telaPublica({ ...a54, opcoes: { top: { custoCentavos: 110000 } } }, sem))
    expect(t).toContain("A troca da tela do Galaxy A54 fica assim:")
    expect(t).toContain("*Top: R$ 1.870*")
    expect(t).toContain("Já está incluída a troca. Quer agendar?")
  })
  it("pergunta do modelo", () => {
    expect(perguntaModelo([m("Galaxy S23 Ultra")])).toContain("é o Galaxy S23 Ultra?")
    expect(perguntaModelo([m("A"), m("B"), m("C")])).toContain("A, B ou C?")
  })
})

describe("garantia por modelo e promoção", () => {
  const promo = { ...R, promocao: { ate: "2027-01-31", garantias: { premium: 365 } } }
  const a54 = { id: "1", marca: "Samsung", modelo: "Galaxy A54", opcoes: { entrada: { custoCentavos: 11000 }, premium: { custoCentavos: 24000 } } }

  it("o modelo pode ter garantia própria", () => {
    const opcoes = validarOpcoes({ premium: { custoCentavos: 24000, garantiaDias: 270 } })
    expect(opcoes).toEqual({ ok: true, value: { premium: { custoCentavos: 24000, garantiaDias: 270 } } })
    expect(respostaTela(telaPublica({ ...a54, opcoes: { premium: { custoCentavos: 24000, garantiaDias: 270 } } }, R))).toContain("Garantia de 9 meses.")
    for (const ruim of [30, 89, 90.5, "90", 1826]) expect(validarOpcoes({ top: { custoCentavos: 42000, garantiaDias: ruim } }).ok).toBe(false)
  })
  it("vale até o fim do último dia e volta sozinha ao normal", () => {
    expect(garantiaDaTela("premium", undefined, promo, "2027-01-31")).toEqual({ dias: 365, promocao: { ate: "2027-01-31", normalDias: 180 } })
    expect(garantiaDaTela("premium", undefined, promo, "2027-02-01")).toEqual({ dias: 180, promocao: null })
    expect(garantiaDaTela("entrada", undefined, promo, "2027-01-31")).toEqual({ dias: 90, promocao: null })
    expect(promocaoNoAr(R, "2027-01-31")).toBeNull()
  })
  it("nunca diminui a garantia que o modelo já tem", () => {
    expect(garantiaDaTela("premium", { custoCentavos: 1, garantiaDias: 730 }, promo, "2027-01-10")).toEqual({ dias: 730, promocao: null })
  })
  it("a resposta deixa claro que o prazo é da troca, e não da garantia", () => {
    const t = respostaTela(telaPublica(a54, promo, "2027-01-10"))
    expect(t).toContain("Promoção: garantia de 1 ano para trocas feitas até 31/01 (o normal é 6 meses).")
    expect(t).toContain("Garantia de 90 dias.")
    expect(respostaTela(telaPublica(a54, promo, "2027-02-01"))).not.toMatch(/promoção/i)
  })
  it("só aceita promoção com data real e garantia maior", () => {
    const com = (promocao: unknown) => validarConfig({ ...R, promocao })
    expect(com({ ate: "2027-01-31", garantias: { entrada: 90, premium: 365 } })).toEqual({ ok: true, value: promo })
    for (const ruim of [
      { ate: "", garantias: { premium: 365 } }, { ate: "2027-02-30", garantias: { premium: 365 } }, { ate: "2027-01-31", garantias: {} },
      { ate: "2027-01-31", garantias: { premium: 90 } }, { ate: "2027-01-31", garantias: { top: 5000 } }, "2027-01-31",
    ]) expect(com(ruim).ok).toBe(false)
    expect(validarConfig(R)).toEqual({ ok: true, value: R })
    expect(com(null)).toEqual({ ok: true, value: R })
  })
})

describe("telas · frases do jeito que o cliente escreve", () => {
  const loja = ["Galaxy A54", "Galaxy A14", "Galaxy A15", "Galaxy S23", "Galaxy S23 Ultra", "Moto G22", "Moto G84", "Redmi Note 12", "Redmi Note 12 Pro", "iPhone 11", "iPhone 11 Pro Max", "iPhone 13", "iPhone XR"]
    .map((modelo, i) => ({ id: String(i), marca: "", modelo }))
  const ler = (frase: string) => {
    if (!falaDeTela(frase)) return "não é tela"
    const r = acharModeloNoTexto(frase, loja)
    return r.tipo === "exato" ? r.modelo.modelo : "perguntar"
  }
  it.each([
    ["oi quanto fica a tela do a54", "Galaxy A54"], ["qto tela a54?", "Galaxy A54"], ["troca de tela a 54", "Galaxy A54"], ["telinha do a54 quebrou kkk", "Galaxy A54"],
    ["meu cel caiu e quebrou o vidro, é um A54", "Galaxy A54"], ["o celular da minha filha é um a15 a tela trincou", "Galaxy A15"], ["tela a54 e bateria", "Galaxy A54"],
    ["display do moto g22 quanto custa", "Moto G22"], ["meu touch parou de funcionar moto g22", "Moto G22"], ["tela do g84", "Moto G84"],
    ["tela s23ultra", "Galaxy S23 Ultra"], ["tela redmi note 12", "Redmi Note 12"], ["tela redmi note 12 pro", "Redmi Note 12 Pro"],
    ["boa tarde, vc troca tela de iphone 11?", "iPhone 11"], ["tela ip11", "iPhone 11"], ["tela do i11", "iPhone 11"], ["tela iphone 11 promax", "iPhone 11 Pro Max"], ["qnt ta a tela do iphone xr", "iPhone XR"],
  ])("%s → %s", (frase, modelo) => expect(ler(frase)).toBe(modelo))
  it.each(["quanto custa trocar a tela?", "tela do samsung", "tela do a53", "tela do iphone 12", "tela do iphone onze", "tela a cinquenta e quatro", "Preço de tela Samsung Galaxy A54 5G"])(
    "sem certeza não há preço: %s", (frase) => expect(ler(frase)).toBe("perguntar"))
  it.each(["tem capinha do a54?", "tem pelicula pro a54", "película de tela a54", "troca bateria iphone 11", "bom dia", "meu celular ficou pronto?"])(
    "outro assunto: %s", (frase) => expect(ler(frase)).toBe("não é tela"))
  it.each(["comprei uma tela aí e veio com defeito", "a tela que vocês trocaram do meu a54 parou", "quero falar com alguém sobre a tela do a54", "vou reclamar da tela do a54"])(
    "reclamação ou pedido de uma pessoa nunca recebe preço: %s", (frase) => expect(ler(frase)).toBe("não é tela"))
})
