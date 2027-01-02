import { describe, expect, it } from "vitest"
import { modelosPara } from "./desenho"
import { caber, encaixar } from "./encaixe"
import { contraste, corLegivel, lerMarca, MARCA_PADRAO, precoDaArte, textoSobre } from "./marca"
import { areaVisivel, coresDoLogo, recortarFundoLiso, temTransparencia } from "./pixels"
import { conferirTextos, montarLegenda, nomeParaArte, textosPadrao } from "./textos"
import { MODELOS } from "./tipos"

describe("Marca", () => {
  it("campo inválido volta ao padrão e a loja nunca fica sem nome", () => {
    expect(lerMarca(null, { nome: "Loja A" })).toEqual({ ...MARCA_PADRAO, nome: "Loja A" })
    const m = lerMarca({ nome: "  Loja\n<b>B  ", corPrincipal: "red", corEscura: "#abcdef", logoUrl: "javascript:alert(1)", parcelas: 900, parcelaMinima: -5, outro: 1 })
    expect(m).toMatchObject({ nome: "Loja b B", corPrincipal: MARCA_PADRAO.corPrincipal, corEscura: "#ABCDEF", logoUrl: "", parcelas: 24, parcelaMinima: 1 })
    expect(m).not.toHaveProperty("outro")
  })
  it("o texto é legível sobre qualquer cor escolhida", () => {
    for (const fundo of ["#FFFFFF", "#FFE600", "#D9182D", "#0057FF", "#777777", "#000000"]) {
      expect(contraste(fundo, textoSobre(fundo))).toBeGreaterThanOrEqual(3)
      expect(contraste(fundo, corLegivel(fundo, "#FF9A4D", "#D9182D"))).toBeGreaterThanOrEqual(3)
    }
  })
})

describe("Preço da arte", () => {
  const espaco = (t: string | null | undefined) => t?.replace(/\u00a0/g, " ")
  it("sai do cadastro, com parcela que nunca soma menos que o preço", () => {
    const p = precoDaArte(1890, { parcelas: 10, parcelaMinima: 20 })
    expect([espaco(p?.valor), espaco(p?.parcelas)]).toEqual(["R$ 1.890", "ou 10x de R$ 189 sem juros"])
    expect(espaco(precoDaArte(100, { parcelas: 3, parcelaMinima: 20 })?.parcelas)).toBe("ou 3x de R$ 33,34 sem juros")
    expect(espaco(precoDaArte(0.1 + 0.2, { parcelas: 0, parcelaMinima: 20 })?.valor)).toBe("R$ 0,30")
  })
  it("respeita a parcela mínima e não inventa preço", () => {
    expect(espaco(precoDaArte(59.9, { parcelas: 10, parcelaMinima: 20 })?.parcelas)).toBe("ou 2x de R$ 29,95 sem juros")
    expect(precoDaArte(30, { parcelas: 10, parcelaMinima: 20 })?.parcelas).toBeNull()
    for (const v of [0, -1, Number.NaN, Number.POSITIVE_INFINITY]) expect(precoDaArte(v, { parcelas: 10, parcelaMinima: 20 })).toBeNull()
  })
})

describe("Textos", () => {
  const item = { tipo: "produto" as const, nome: "CABO USB TIPO C 2M", estoque: 4 }
  const padrao = textosPadrao(item, "novo")
  const ia = (extra: Record<string, unknown>) => conferirTextos({
    nome: "Cabo USB tipo C", titulo1: "Carrega de verdade.", titulo2: "Sem ficar na mão.", titulo3: "Um pra cada canto.", titulo4: "Bateria cheia.", titulo5: "Longe da tomada.", titulo6: "Leva na bolsa.",
    legenda: "Acabou a bateria no meio do dia? {preco}. Passa aqui na loja.", hashtags: "#cabo celular #usb", ...extra,
  }, padrao, item.nome, "imperdível, corra")

  it("sem IA já sai uma arte completa", () => {
    expect(nomeParaArte("CABO USB TIPO C 2M")).toBe("Cabo USB tipo C 2M")
    expect(nomeParaArte("Capa iPhone 15 Pro")).toBe("Capa iPhone 15 Pro")
    for (const m of MODELOS) expect(padrao.titulos[m].length).toBeGreaterThan(3)
    expect(montarLegenda(padrao, { valor: "R$ 39,90", parcelas: null }, "WhatsApp (14) 99111-0001"))
      .toBe("Cabo USB tipo C 2M. R$ 39,90. Passe na loja ou chame a gente.\n\nWhatsApp (14) 99111-0001")
  })
  it("sem estoque não anuncia pronta entrega", () => {
    expect(Object.values(textosPadrao({ ...item, estoque: 0 }).titulos).join(" ")).not.toMatch(/entrega|Tem na loja/)
  })
  it("aceita o que a IA escreveu bem", () => {
    const t = ia({})
    expect(t.titulos.cor).toBe("Carrega de verdade.")
    expect(new Set(Object.values(t.titulos)).size).toBe(6)
    expect(t.hashtags).toBe("#cabo #celular #usb")
    expect(montarLegenda(t, { valor: "R$ 39,90", parcelas: null }, "")).toContain("R$ 39,90. Passa aqui")
  })
  it("corta preço, desconto, garantia, número e palavra proibida que a IA inventar", () => {
    const t = ia({ titulo1: "Só R$ 9,90.", titulo2: "50% hoje.", titulo3: "Corra já.", legenda: "Cabo reforçado para o dia a dia da casa. Garantia de 1 ano! Desconto só hoje. Aguenta 3000 dobras. {preco}. Imperdível!" })
    expect(Object.values(t.titulos).join(" ")).not.toMatch(/R\$|%|Corra/)
    expect(t.legenda).toBe("Cabo reforçado para o dia a dia da casa. {preco}.")
  })
  it("resposta vazia ou estragada volta ao texto padrão", () => {
    expect(conferirTextos({}, padrao, item.nome, "")).toEqual(padrao)
    expect(conferirTextos({ nome: 3, titulo1: null, legenda: ["x"], hashtags: {} }, padrao, item.nome, "")).toEqual(padrao)
  })
  it("o que a pessoa disse no pedido pode aparecer", () => {
    const t = conferirTextos({ titulo1: "Garantia de 90 dias.", legenda: "Troca de tela com garantia de 90 dias. Traga na loja." }, padrao, "Troca de tela com garantia de 90 dias", "")
    expect(t.titulos.cor).toBe("Garantia de 90 dias.")
    expect(t.legenda).toContain("garantia de 90 dias")
  })
  it("sem preço, a frase do preço some inteira; sem a marca do preço, ele entra no fim", () => {
    expect(montarLegenda({ legenda: "Bonito e leve. Sai por {preco}. Vem ver.", hashtags: "" }, null, "")).toBe("Bonito e leve. Vem ver.")
    expect(montarLegenda({ legenda: "Bonito e leve.", hashtags: "#a" }, { valor: "R$ 10", parcelas: null }, "")).toBe("Bonito e leve. R$ 10.\n\n#a")
  })
})

describe("Encaixe do título", () => {
  const medir = (t: string) => t.length * 0.55
  const caixa = { largura: 950, altura: 350, maximo: 236, entrelinha: 0.95, linhas: 3 }
  it("nunca passa da caixa, do menor ao maior título", () => {
    for (const t of ["Ar", "Janeiro pede ar.", "Tela quebrada tem conserto.", "Uma frase comprida demais para caber numa linha só da arte", "Otorrinolaringologistaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa"]) {
      const e = encaixar(medir, t, caixa)
      expect(e.linhas.join(" ")).toBe(t)
      expect(e.altura).toBeLessThanOrEqual(caixa.altura + 0.01)
      expect(e.tamanho).toBeLessThanOrEqual(caixa.maximo)
      for (const l of e.linhas) expect(medir(l) * e.tamanho).toBeLessThanOrEqual(caixa.largura + 0.01)
    }
  })
  it("não deixa palavra solta quando há uma quebra equilibrada do mesmo tamanho", () => {
    expect(encaixar(medir, "Da tela pro álbum.", { ...caixa, maximo: 120 }).linhas).not.toEqual(["Da", "tela pro álbum."])
  })
  it("título vazio não quebra a arte", () => { expect(encaixar(medir, "  ", caixa)).toEqual({ linhas: [], tamanho: 0, altura: 0 }) })
  it("foto cabe sem distorcer", () => { expect(caber(200, 400, { largura: 100, altura: 100 })).toEqual({ largura: 50, altura: 100 }) })
})

describe("Recorte grátis do fundo liso", () => {
  const [L, A] = [60, 40]
  const quadro = (fundo: number[], pintar?: (x: number, y: number) => number[] | null) => {
    const px = new Uint8ClampedArray(L * A * 4)
    for (let y = 0; y < A; y++) for (let x = 0; x < L; x++) px.set([...(pintar?.(x, y) ?? fundo), 255], (y * L + x) * 4)
    return px
  }
  const produto = (x: number, y: number) => (x >= 20 && x < 40 && y >= 10 && y < 30 ? (x >= 28 && x < 32 && y >= 18 && y < 22 ? [255, 255, 255] : [20, 30, 40]) : null)
  const alfa = (px: Uint8ClampedArray, x: number, y: number) => px[(y * L + x) * 4 + 3]

  it("tira o fundo branco e mantém o branco de dentro do produto", () => {
    const px = quadro([252, 252, 252], produto)
    expect(recortarFundoLiso(px, L, A)).toBe(true)
    expect([alfa(px, 0, 0), alfa(px, 30, 20), alfa(px, 25, 15)]).toEqual([0, 255, 255])
    expect(areaVisivel(px, L, A)).toEqual({ x: 20, y: 10, largura: 20, altura: 20 })
    expect(temTransparencia(px)).toBe(true)
  })
  it("foto de balcão, fundo escuro e folha em branco ficam como estão", () => {
    const sujo = quadro([250, 250, 250], (x, y) => [(x * 37 + y * 91) % 255, 120, 80])
    const copia = sujo.slice()
    expect(recortarFundoLiso(sujo, L, A)).toBe(false)
    expect(sujo).toEqual(copia)
    expect(recortarFundoLiso(quadro([30, 30, 30], produto), L, A)).toBe(false)
    expect(recortarFundoLiso(quadro([255, 255, 255]), L, A)).toBe(false)
  })
  it("lê as cores do logo e não inventa a que ele não tem", () => {
    const logo = quadro([255, 255, 255], (x) => (x < 30 ? [217, 24, 45] : x < 45 ? [18, 20, 24] : x < 52 ? [255, 154, 77] : null))
    expect(coresDoLogo(logo)).toEqual({ principal: "#D9182D", escura: "#121418", destaque: "#FF9A4D" })
    expect(coresDoLogo(quadro([255, 255, 255]))).toEqual({ principal: null, escura: null, destaque: null })
  })
  it("cada tipo de foto abre só modelos que combinam", () => {
    expect(modelosPara(null)).not.toContain("foto")
    expect(modelosPara({ recortada: false })[0]).toBe("foto")
    expect(modelosPara({ recortada: true })).not.toContain("foto")
  })
})
