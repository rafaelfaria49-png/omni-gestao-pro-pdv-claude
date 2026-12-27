// @vitest-environment jsdom
import React from "react"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react"
import { businessPresentation, resolveBusinessResource } from "@/lib/store-business-capabilities"
import { extrairDeterministico } from "@/lib/cadastros/natural-text"
import type { StoreCapabilitiesV1 } from "@/lib/capabilities-persistence-v1"
import type { ApoioFicha } from "@/app/actions/produto-ficha"

const REPETIDO = { id: "p9", nome: "Película 3D A55", sku: "PEL-A55", barras: "7891234567895", estoque: 14, preco: 29.9, ativo: true, foto: null }
const CODIGO_NOVO = "7891000315507"

const h = vi.hoisted(() => ({
  modulos: { ai: true, marketplace: true } as Record<string, boolean>,
  celular: false,
  apoio: { fotosLigadas: true, iaLigada: true, fotos: [] } as unknown,
  conferir: vi.fn(),
  upsert: vi.fn(),
  interpretar: vi.fn(),
  consultar: vi.fn(),
  descrever: vi.fn(),
  fechar: vi.fn(),
  abrir: vi.fn(),
}))
vi.mock("@/lib/use-store-business", () => ({ useStoreBusiness: () => {
  const capabilities = { version: 1, business: { primaryBranch: "variedades" } } as StoreCapabilitiesV1
  return {
    storeId: "loja-a", ready: true, hydrated: true, capabilities, branch: "variedades", configured: true, canConfigure: true,
    permissions: { platformAuthority: true, modules: h.modulos, hubs: {}, workspace: {} }, presentation: businessPresentation(capabilities),
    resource: (key: Parameters<typeof resolveBusinessResource>[1]) => resolveBusinessResource(capabilities, key),
  }
} }))
vi.mock("sonner", () => ({ toast: { error: vi.fn(), success: vi.fn() } }))
vi.mock("@/app/actions/produto-texto-livre", () => ({ interpretarProdutoTextoLivre: h.interpretar }))
vi.mock("@/app/actions/cadastro-consultas", () => ({ buscarEmpresaPorCnpj: vi.fn() }))
vi.mock("@/app/actions/cadastro-clube", () => ({ carregarClubeDasCategorias: vi.fn(async () => null), ligarCategoriaAoClube: vi.fn() }))
vi.mock("@/app/actions/cadastros", () => ({
  listCategorias: async () => [{ id: "c1", name: "Capinhas", active: true, type: "produto" }], listMarcas: async () => [],
  listCategoriasMarcasUsadasEmProduto: async () => ({ categorias: [], marcas: [] }), listProdutosPaginado: vi.fn(),
  upsertCategoria: vi.fn(), upsertMarca: vi.fn(), upsertFornecedor: vi.fn(), upsertProduto: h.upsert, resolverCodigoBarras: h.consultar,
}))
vi.mock("@/app/actions/produto-ficha", () => ({
  conferirProdutoExistente: h.conferir, carregarApoioFicha: async () => h.apoio as ApoioFicha,
  removerFotoProduto: vi.fn(), definirCapaProduto: vi.fn(), escreverDescricaoProduto: h.descrever,
}))
vi.mock("@/lib/cadastros/produto-ficha/camera", async (original) => ({
  ...(await original<object>()),
  prepararArquivo: async (f: File) => ({ blob: new Blob([f.name]), previa: `blob:${f.name}` }),
}))
vi.mock("@/components/cadastros/lovable/components/cadastros/MovimentacaoEstoqueModal", () => ({ MovimentacaoEstoqueModal: () => null }))
vi.mock("@/components/dashboard/estoque/produto-compatibilidade-aparelhos", () => ({
  emptyCompatibilidade: () => ({ models: [], aliases: [], status: "nao_verificado", types: [], notes: "" }), ProdutoCompatibilidadeAparelhos: () => null,
}))
vi.mock("@/components/dashboard/estoque/produto-acessorios-config", () => ({ ProdutoAcessoriosConfig: () => null }))

import { toast } from "sonner"
import { ProductAIModal } from "@/components/cadastros/lovable/components/cadastros/produto-ia"

/** Reconhecimento de voz do navegador, controlado pelo teste. */
class Reconhecimento {
  static atual: Reconhecimento | null = null
  onresult?: (e: unknown) => void
  onend?: () => void
  onstart?: () => void
  start() { Reconhecimento.atual = this; this.onstart?.() }
  stop() { this.onend?.() }
  abort() {}
  dizer(texto: string, final = true) {
    act(() => this.onresult?.({ resultIndex: 0, results: [Object.assign([{ transcript: texto, confidence: 0.9 }], { isFinal: final })] }))
  }
}

const campo = (rotulo: string) => screen.getByLabelText<HTMLInputElement>(rotulo, { exact: true })
const botao = (nome: string) => screen.getByRole<HTMLButtonElement>("button", { name: nome })
const digitar = (rotulo: string, value: string) => fireEvent.change(campo(rotulo), { target: { value } })
const azul = (rotulo: string) => campo(rotulo).hasAttribute("data-preenchido")

function abrir(props: Partial<React.ComponentProps<typeof ProductAIModal>> = {}) {
  return render(React.createElement(ProductAIModal, { open: true, onClose: h.fechar, storeId: "loja-a", onOpenProduct: h.abrir, ...props }))
}
async function falar(texto: string) {
  fireEvent.click(botao("Falar o produto"))
  Reconhecimento.atual!.dizer(texto)
  await act(async () => { fireEvent.click(botao("Pronto")) })
}

beforeEach(() => {
  h.modulos = { ai: true, marketplace: true }
  h.celular = false
  h.apoio = { fotosLigadas: true, iaLigada: true, fotos: [] }
  Reconhecimento.atual = null
  for (const f of [h.conferir, h.upsert, h.interpretar, h.consultar, h.descrever, h.fechar, h.abrir]) f.mockReset()
  h.conferir.mockImplementation(async (_loja: string, dados: { codigo?: string; sku?: string }) => ({
    ok: true, porCodigo: dados.codigo === REPETIDO.barras ? REPETIDO : null, porSku: dados.sku === REPETIDO.sku ? REPETIDO : null,
  }))
  h.upsert.mockResolvedValue({ ok: true, id: "p-novo" })
  // Leitura determinística real; o nome curto é o que a IA acrescenta.
  h.interpretar.mockImplementation(async (_loja: string, texto: string, opts: { captureSource: string }) => {
    const lido = extrairDeterministico(texto)
    const c = (valor: unknown) => ({ valor, origem: valor === null ? "ausente" : "deterministico", confirmado: valor !== null, estado: valor === null ? "ausente" : "confirmado" })
    return { ok: true, sugestao: {
      textoOriginal: texto, avisos: [], rejeitados: [],
      campos: {
        nome: c("Capinha iPhone 15 Preta"), categoria: c("capinhas"), preco: c(lido.preco?.valor ?? null), custo: c(lido.custo?.valor ?? null), estoque: c(lido.estoque?.valor ?? null),
        ...Object.fromEntries(["marca", "descricao", "fornecedor", "sku", "ean", "garantia", "ncm", "cest"].map((k) => [k, c(null)])),
      },
      proveniencia: { captureSource: opts.captureSource, degradadoLocal: false },
    } }
  })
  vi.stubGlobal("fetch", vi.fn(async () => Response.json({})))
  vi.stubGlobal("SpeechRecognition", Reconhecimento)
  vi.stubGlobal("matchMedia", () => ({ matches: h.celular, addEventListener() {}, removeEventListener() {} }))
  URL.revokeObjectURL = vi.fn()
})
afterEach(() => { cleanup(); vi.unstubAllGlobals() })

describe("código já cadastrado", () => {
  it("avisa antes de preencher, bloqueia salvar e abre o produto existente", async () => {
    abrir()
    digitar("Código de barras", REPETIDO.barras)
    const aviso = await screen.findByRole("alert")
    expect(aviso.textContent).toContain(REPETIDO.nome)
    expect(h.conferir).toHaveBeenLastCalledWith("loja-a", expect.objectContaining({ codigo: REPETIDO.barras }))
    expect(botao("Salvar produto").disabled).toBe(true)
    expect(campo("Nome").closest("fieldset")?.disabled).toBe(true)
    await act(async () => { fireEvent.click(within(aviso).getByRole("button", { name: "Abrir produto" })) })
    expect(h.abrir).toHaveBeenCalledExactlyOnceWith(REPETIDO)
    expect(h.upsert).not.toHaveBeenCalled()
  })

  it("usar outro código limpa o campo e libera a ficha", async () => {
    abrir()
    digitar("Código de barras", REPETIDO.barras)
    fireEvent.click(within(await screen.findByRole("alert")).getByRole("button", { name: "Usar outro código" }))
    expect(campo("Código de barras").value).toBe("")
    expect(screen.queryByRole("alert")).toBeNull()
    expect(botao("Salvar produto").disabled).toBe(false)
  })

  it("leitor USB com o foco no Nome: o código vai para o lugar certo", async () => {
    abrir()
    digitar("Nome", REPETIDO.barras)
    fireEvent.keyDown(campo("Nome"), { key: "Enter" })
    expect(campo("Nome").value).toBe("")
    expect(campo("Código de barras").value).toBe(REPETIDO.barras)
    expect(await screen.findByRole("alert")).toBeTruthy()
  })

  it("sem conferência a loja continua podendo salvar, e dá para conferir de novo", async () => {
    h.conferir.mockResolvedValueOnce({ ok: false, message: "Não foi possível conferir o código agora." })
    abrir()
    digitar("Código de barras", CODIGO_NOVO)
    expect(await screen.findByText("Não foi possível conferir o código agora.")).toBeTruthy()
    expect(botao("Salvar produto").disabled).toBe(false)
    fireEvent.click(botao("Conferir de novo"))
    expect(await screen.findByText("Código novo")).toBeTruthy()
  })

  it("a base externa só é consultada com clique e nunca traz preço", async () => {
    h.consultar.mockResolvedValue({ ok: true, status: "encontrado", provedor: "cosmos", dados: { nome: "Película A55", marca: "Samsung", preco: 99 }, tentativas: [] })
    abrir()
    digitar("Código de barras", CODIGO_NOVO)
    const buscar = await screen.findByRole("button", { name: "Buscar pelo código" })
    expect(h.consultar).not.toHaveBeenCalled()
    fireEvent.click(buscar)
    fireEvent.click(await screen.findByRole("button", { name: "Usar estes dados" }))
    expect(campo("Nome").value).toBe("Película A55")
    expect(azul("Nome")).toBe(true)
    expect(campo("Preço venda (R$ / UN)").value).toBe("")
    expect(h.upsert).not.toHaveBeenCalled()
  })
})

describe("falar o produto", () => {
  it("mostra ao vivo, preenche em azul, corrige por fala e desfaz só o que a fala mudou", async () => {
    abrir()
    await screen.findByText("Novo produto")
    fireEvent.click(botao("Falar o produto"))
    Reconhecimento.atual!.dizer("capinha preta custo doze", false)
    expect(campo("Custo (R$ / UN)").value).toBe("12,00")
    fireEvent.click(botao("Descartar fala"))
    expect(campo("Custo (R$ / UN)").value).toBe("")
    expect(h.interpretar).not.toHaveBeenCalled()

    await falar("capinha iPhone 15 preta custo doze reais venda trinta e nove e noventa dez unidades")
    expect(await screen.findByText("Preenchi 5 campos.")).toBeTruthy()
    expect(["Nome", "Categoria", "Custo (R$ / UN)", "Preço venda (R$ / UN)", "Estoque inicial"].map((r) => [campo(r).value, azul(r)])).toEqual([
      ["Capinha iPhone 15 Preta", true], ["Capinhas", true], ["12,00", true], ["39,90", true], ["10", true],
    ])
    expect(h.interpretar).toHaveBeenLastCalledWith("loja-a", expect.stringContaining("39,90"), { captureSource: "voice" })
    expect(screen.getByText(/Lucro de R\$\s27,90 por unidade, margem de 69,9%/)).toBeTruthy()

    await falar("muda o preço para trinta e cinco")
    expect(campo("Preço venda (R$ / UN)").value).toBe("35")
    expect(h.interpretar).toHaveBeenCalledOnce()
    fireEvent.click(botao("Desfazer"))
    expect(campo("Preço venda (R$ / UN)").value).toBe("39,90")
    expect(campo("Nome").value).toBe("Capinha iPhone 15 Preta")

    digitar("Nome", "Capinha iPhone 15 Preta fosca")
    expect(azul("Nome")).toBe(false)
    expect(h.upsert).not.toHaveBeenCalled()
  })

  it("não troca o que a pessoa já digitou", async () => {
    abrir()
    digitar("Preço venda (R$ / UN)", "50")
    digitar("Nome", "Minha capinha")
    await falar("capinha preta custo doze venda trinta")
    expect(await screen.findByText(/Mantive o que já estava em preço/)).toBeTruthy()
    expect([campo("Nome").value, campo("Preço venda (R$ / UN)").value, campo("Custo (R$ / UN)").value]).toEqual(["Minha capinha", "50", "12,00"])
  })

  it("falha da IA devolve a frase para a pessoa corrigir", async () => {
    h.interpretar.mockRejectedValueOnce(new Error("rede"))
    abrir()
    await falar("capinha preta custo doze")
    expect((await screen.findByLabelText<HTMLTextAreaElement>("Descreva o produto em uma frase")).value).toBe("capinha preta custo doze")
    expect(campo("Nome").value).toBe("")
  })

  it("navegador sem voz oferece a frase escrita", async () => {
    vi.stubGlobal("SpeechRecognition", undefined)
    abrir()
    fireEvent.click(await screen.findByRole("button", { name: "Descrever o produto" }))
    fireEvent.change(screen.getByLabelText("Descreva o produto em uma frase"), { target: { value: "capinha preta custo 12 venda 30" } })
    await act(async () => { fireEvent.click(botao("Preencher")) })
    expect(campo("Preço venda (R$ / UN)").value).toBe("30,00")
    expect(h.interpretar).toHaveBeenCalledExactlyOnceWith("loja-a", expect.any(String), { captureSource: "text" })
  })

  it("descrição da IA entra em azul e só depois de pedir", async () => {
    h.descrever.mockResolvedValue({ ok: true, descricao: "Capinha preta de encaixe firme." })
    abrir()
    digitar("Nome", "Capinha preta")
    const escrever = await screen.findByRole("button", { name: "Escrever com IA" })
    expect(h.descrever).not.toHaveBeenCalled()
    await act(async () => { fireEvent.click(escrever) })
    expect(campo("Descrição").value).toBe("Capinha preta de encaixe firme.")
    expect(h.descrever.mock.calls[0][1]).not.toHaveProperty("preco")
  })
})

describe("fotos", () => {
  const escolher = async (...nomes: string[]) => {
    const entrada = document.querySelector<HTMLInputElement>('input[type="file"]')!
    await waitFor(() => expect(entrada.disabled).toBe(false))
    await act(async () => { fireEvent.change(entrada, { target: { files: nomes.map((n) => new File([n], n, { type: "image/jpeg" })) } }) })
  }

  it("só sobem depois de salvar; falha não repete o cadastro e permite tentar de novo", async () => {
    let n = 0
    const guardadas: Array<{ id: string; url: string; capa: boolean }> = []
    vi.stubGlobal("fetch", vi.fn(async () => {
      n += 1
      if (n === 2) return Response.json({ error: "Sem espaço agora." }, { status: 503 })
      guardadas.push({ id: `f${n}`, url: `https://x.test/${n}.jpg`, capa: guardadas.length === 0 })
      return Response.json({ fotos: guardadas })
    }))
    abrir()
    digitar("Nome", "Capinha")
    await escolher("a.jpg", "b.jpg")
    expect(within(screen.getByRole("region", { name: "Fotos do produto" })).getByText("2 de 8")).toBeTruthy()
    expect(fetch).not.toHaveBeenCalled()

    fireEvent.click(botao("Salvar produto"))
    const aviso = await screen.findByRole("alert")
    expect(aviso.textContent).toContain("Produto salvo. 1 foto não foi enviada. Sem espaço agora.")
    expect(h.fechar).not.toHaveBeenCalled()

    // O aviso aparece um instante antes de o salvamento liberar os botões.
    await waitFor(() => expect(botao("Tentar de novo").disabled).toBe(false))
    fireEvent.click(botao("Tentar de novo"))
    await waitFor(() => expect(h.fechar).toHaveBeenCalledOnce())
    expect(h.upsert).toHaveBeenCalledOnce()
    expect(fetch).toHaveBeenCalledTimes(3)
  })

  it("fotos que demoram: a ficha diz que o produto já foi salvo, deixa fechar e avisa se elas falharem", async () => {
    let falhar!: () => void
    vi.stubGlobal("fetch", vi.fn(() => new Promise((_, reject) => { falhar = () => reject(new Error("Failed to fetch")) })))
    const ui = abrir()
    digitar("Nome", "Capinha")
    await escolher("a.jpg")
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] })
    try {
      await act(async () => { fireEvent.click(botao("Salvar produto")) })
      expect(fetch).toHaveBeenCalledOnce()
      await act(async () => { await vi.advanceTimersByTimeAsync(20_100) })
      expect(screen.getByRole("alert").textContent).toContain("O produto já foi salvo, mas as fotos ainda não.")
      fireEvent.click(botao("Fechar a ficha"))
      expect(h.fechar).toHaveBeenCalledOnce()
      ui.unmount(); vi.mocked(toast.error).mockClear()
      await act(async () => { falhar() })
      expect(toast.error).toHaveBeenCalledExactlyOnceWith("As fotos de “Capinha” não foram guardadas.", expect.anything())
    } finally { vi.useRealTimers() }
  })

  it("servidor sem armazenamento: diz a verdade e deixa salvar sem fotos", async () => {
    h.apoio = { fotosLigadas: false, iaLigada: false, fotos: [] }
    abrir()
    expect(await screen.findByText(/As fotos ainda não estão ligadas neste servidor/)).toBeTruthy()
    expect(document.querySelector<HTMLInputElement>('input[type="file"]')?.disabled ?? true).toBe(true)
    digitar("Nome", "Capinha")
    fireEvent.click(botao("Salvar produto"))
    await waitFor(() => expect(h.fechar).toHaveBeenCalledOnce())
    expect(fetch).not.toHaveBeenCalled()
  })
})

describe("dados do anúncio e módulos da loja", () => {
  it("grava só o que foi informado, dentro de metadata.anuncio", async () => {
    abrir()
    digitar("Nome", "Capinha")
    fireEvent.change(screen.getByLabelText("Condição"), { target: { value: "novo" } })
    digitar("Peso (g)", "80")
    fireEvent.click(botao("Salvar produto"))
    await waitFor(() => expect(h.upsert).toHaveBeenCalledOnce())
    expect(h.upsert.mock.calls[0][1].metadata.anuncio).toEqual({ condicao: "novo", pesoG: 80 })
  })

  it("cada item da lista leva ao campo, mesmo dentro de linha recolhida", async () => {
    abrir()
    await screen.findByText("Arraste ou escolha fotos")
    const lista = within(screen.getByRole("region", { name: "Pronto para o Mercado Livre" }))
    const item = (nome: string) => lista.getByRole("button", { name: nome })
    expect(lista.getAllByRole("button").map((b) => b.textContent)).toEqual(
      ["Fotos", "Nome", "Marca", "Preço", "Código de barras", "Modelo", "Condição", "Embalagem"].map((r) => `${r}: falta preencher`),
    )
    for (const [nome, rotulo] of [["Nome", "Nome"], ["Marca", "Marca"], ["Preço", "Preço venda (R$ / UN)"], ["Código de barras", "Código de barras"]] as const) {
      fireEvent.click(item(`${nome}: falta preencher`))
      expect(document.activeElement).toBe(campo(rotulo))
    }
    fireEvent.click(item("Fotos: falta preencher"))
    expect(document.activeElement?.textContent).toBe("Arraste ou escolha fotos")
    const peso = document.getElementById("ficha-anuncio-pesoG")
    expect(peso?.closest("details")?.open).toBe(false)
    fireEvent.click(item("Embalagem: falta preencher"))
    expect(peso?.closest("details")?.open).toBe(true)
    expect(document.activeElement).toBe(peso)
    digitar("Nome", "Capinha iPhone 15")
    expect(item("Nome: preenchido")).toBeTruthy()
    expect(lista.getByText("1 de 8")).toBeTruthy()
  })
  it("loja sem IA e sem Mercado Livre não vê promessa", async () => {
    h.modulos = {}
    abrir()
    await screen.findByText(/Sem código\? Preencha direto abaixo/)
    expect(screen.queryByRole("button", { name: /Falar o produto|Descrever o produto|Escrever com IA/ })).toBeNull()
    expect(document.body.textContent).not.toMatch(/Mercado Livre|Dados do anúncio|Exemplo de fala/)
  })
})

describe("celular", () => {
  beforeEach(() => { h.celular = true })

  it("começa pelos caminhos rápidos e código novo segue sozinho para a ficha", async () => {
    abrir()
    expect(["Ler código de barras", "Falar o produto", "Tirar fotos"].map((n) => Boolean(botao(n)))).toEqual([true, true, true])
    expect(screen.queryByRole("button", { name: "Salvar produto" })).toBeNull()
    digitar("Código de barras", CODIGO_NOVO)
    expect(await screen.findByRole("button", { name: "Salvar produto" })).toBeTruthy()
    expect(campo("Código de barras").value).toBe(CODIGO_NOVO)
  })

  it("código repetido ocupa a tela, sem formulário nem salvar", async () => {
    abrir()
    digitar("Código de barras", REPETIDO.barras)
    expect((await screen.findByRole("alert")).textContent).toContain(REPETIDO.nome)
    expect(screen.queryByRole("button", { name: "Salvar produto" })).toBeNull()
    fireEvent.click(botao("Abrir produto"))
    await waitFor(() => expect(h.abrir).toHaveBeenCalledOnce())
  })

  it("sem código vai direto ao Nome; editar abre já na ficha", async () => {
    const { unmount } = abrir()
    fireEvent.click(botao("Preencher sem código"))
    await waitFor(() => expect(document.activeElement).toBe(campo("Nome")))
    unmount()
    abrir({ productId: "p1", initial: { nome: "Capinha azul", barras: CODIGO_NOVO, preco: 12, custo: 15 } })
    expect(botao("Salvar produto")).toBeTruthy()
    expect(screen.getByText(/Prejuízo de R\$\s3,00 por unidade/)).toBeTruthy()
  })
})
