// @vitest-environment jsdom
import React from "react"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { businessPresentation, resolveBusinessResource } from "@/lib/store-business-capabilities"
import { getEnterprisePermissions } from "@/lib/auth/enterprise-permissions"
import { MODULES } from "@/lib/auth/access-policy"
import type { ApoioFicha } from "@/app/actions/produto-ficha"
import type { StoreCapabilitiesV1 } from "@/lib/capabilities-persistence-v1"

/**
 * Categoria explícita e feedback de estoque na ficha canônica (`ProductAIModal`).
 * Writers e leitores são mocks de Server Action: aqui só se prova o que a ficha
 * envia, quando informa sucesso e o que mostra; a persistência real fica no E2E.
 */
const h = vi.hoisted(() => ({
  internal: false,
  capabilities: { version: 1, business: { primaryBranch: "padaria" } } as StoreCapabilitiesV1,
  dictionary: [] as Array<{ id: string; name: string; type: string; active: boolean }>,
  listCategorias: vi.fn(),
  upsertCategoria: vi.fn(),
  upsertMarca: vi.fn(),
  upsertFornecedor: vi.fn(),
  buscarEmpresa: vi.fn(),
  clube: vi.fn(),
  ligar: vi.fn(),
  apoio: {} as Partial<ApoioFicha>,
  upsertProduto: vi.fn(),
  movementProps: null as null | { open: boolean; produto: { estoque: number; metadata?: unknown } | null; onSaved?: (r: { estoqueDepois: number }) => void },
}))

function permissions() {
  const base = getEnterprisePermissions("ADMIN")
  return h.internal
    ? { ...base, platformAuthority: true, modules: Object.fromEntries(MODULES.map((m) => [m, true])) }
    : { ...base, platformAuthority: false, modules: { ...Object.fromEntries(MODULES.map((m) => [m, false])), catalog: true, stock: true } }
}

vi.mock("@/lib/use-store-business", () => ({ useStoreBusiness: () => ({
  storeId: "loja-a", ready: true, hydrated: true, capabilities: h.capabilities, refresh: vi.fn(),
  branch: h.capabilities.business?.primaryBranch ?? "padaria", configured: true, permissions: permissions(),
  canConfigure: true, presentation: businessPresentation(h.capabilities), save: vi.fn(),
  resource: (key: Parameters<typeof resolveBusinessResource>[1]) => resolveBusinessResource(h.capabilities, key, undefined, true),
}) }))
vi.mock("sonner", () => ({ toast: { error: vi.fn(), success: vi.fn() } }))
vi.mock("@/app/actions/produto-ficha", () => ({
  conferirProdutoExistente: vi.fn(async () => ({ ok: true, porCodigo: null, porSku: null })),
  carregarApoioFicha: vi.fn(async () => ({ fotosLigadas: false, iaLigada: false, fotos: [], ...h.apoio })),
  removerFotoProduto: vi.fn(), definirCapaProduto: vi.fn(), escreverDescricaoProduto: vi.fn(),
}))
vi.mock("@/app/actions/produto-texto-livre", () => ({ interpretarProdutoTextoLivre: vi.fn() }))
vi.mock("@/app/actions/cadastro-consultas", () => ({ buscarEmpresaPorCnpj: h.buscarEmpresa }))
vi.mock("@/app/actions/cadastro-clube", () => ({ carregarClubeDasCategorias: h.clube, ligarCategoriaAoClube: h.ligar }))
vi.mock("@/app/actions/cadastros", () => ({
  listCategorias: h.listCategorias, listMarcas: vi.fn(async () => [{ id: "m1", name: "KAIDI", type: "", active: true }]),
  listCategoriasMarcasUsadasEmProduto: vi.fn(async () => ({ categorias: [], marcas: [] })),
  upsertCategoria: h.upsertCategoria, upsertMarca: h.upsertMarca, upsertFornecedor: h.upsertFornecedor, upsertProduto: h.upsertProduto,
  listProdutosPaginado: vi.fn(), lookupProdutoPorBarcodeLocal: vi.fn(), resolverCodigoBarras: vi.fn(),
}))
vi.mock("@/components/cadastros/lovable/components/cadastros/MovimentacaoEstoqueModal", () => ({
  MovimentacaoEstoqueModal: (props: NonNullable<typeof h.movementProps>) => {
    h.movementProps = props
    return props.open ? React.createElement("div", { "data-testid": "movimentacao" }, "Movimentação aberta") : null
  },
}))
vi.mock("@/components/dashboard/estoque/produto-compatibilidade-aparelhos", () => ({
  emptyCompatibilidade: () => ({ models: [], aliases: [], status: "nao_verificado", types: [], notes: "" }),
  ProdutoCompatibilidadeAparelhos: () => null,
}))
vi.mock("@/components/dashboard/estoque/produto-acessorios-config", () => ({ ProdutoAcessoriosConfig: () => null }))

import { ProductAIModal } from "@/components/cadastros/lovable/components/cadastros/produto-ia"

beforeEach(() => {
  h.internal = false
  h.capabilities = { version: 1, business: { primaryBranch: "padaria" } }
  h.dictionary = [{ id: "c1", name: "Bolos", type: "produto", active: true }]
  h.listCategorias.mockReset().mockImplementation(async () => h.dictionary)
  for (const f of [h.upsertCategoria, h.upsertMarca, h.upsertFornecedor, h.buscarEmpresa]) f.mockReset()
  h.clube.mockReset().mockResolvedValue(null)
  h.ligar.mockReset().mockResolvedValue({ ok: true })
  h.apoio = {}
  h.upsertProduto.mockReset().mockResolvedValue({ ok: true, id: "p-new" })
  h.movementProps = null
  vi.stubGlobal("fetch", vi.fn(async () => ({ ok: true, json: async () => ({}) })))
})
afterEach(() => { cleanup(); vi.unstubAllGlobals() })

type Initial = React.ComponentProps<typeof ProductAIModal>["initial"]
function editor(initial?: Initial) {
  return render(React.createElement(ProductAIModal, { open: true, onClose: vi.fn(), storeId: "loja-a", ...(initial ? { productId: "p-1", initial } : {}) }))
}
const categoria = () => screen.getByRole("textbox", { name: "Categoria", hidden: true }) as HTMLInputElement
const nome = () => screen.getByRole("textbox", { name: "Nome", hidden: true }) as HTMLInputElement
async function loaded() { await waitFor(() => expect(h.listCategorias).toHaveBeenCalled()) }

describe("Categoria explícita na experiência do cliente", () => {
  it("texto digitado com Enter ou saída do campo nunca grava nem vira categoria", async () => {
    editor()
    await loaded()
    fireEvent.change(categoria(), { target: { value: "Pães" } })
    fireEvent.keyDown(categoria(), { key: "Enter" })
    fireEvent.blur(categoria())
    expect(h.upsertCategoria).not.toHaveBeenCalled()
    expect(categoria().value).toBe("")
    expect(screen.getByText(/"Pães" não está na lista desta loja/)).toBeTruthy()
    // O texto não some calado: salvar espera a decisão, e "Deixar em branco" não o envia.
    fireEvent.change(nome(), { target: { value: "Pão francês" } })
    fireEvent.click(screen.getByRole("button", { name: "Salvar produto" }))
    expect((await screen.findByRole("alert")).textContent).toBe("Categoria “Pães” não está na lista. Escolha uma das opções antes de salvar.")
    expect(h.upsertProduto).not.toHaveBeenCalled()
    fireEvent.click(screen.getByRole("button", { name: "Deixar em branco" }))
    fireEvent.click(screen.getByRole("button", { name: "Salvar produto" }))
    await waitFor(() => expect(h.upsertProduto).toHaveBeenCalledOnce())
    expect(h.upsertProduto.mock.calls[0][1]).not.toHaveProperty("categoria")
  })

  it("teclado real: Enter não cria, Tab chega ao botão e Enter nele abre a janela com o texto pendente", async () => {
    const user = userEvent.setup()
    editor()
    await loaded()
    await user.click(categoria())
    await user.keyboard("Salgados")
    await user.keyboard("{Enter}")
    await user.tab()
    const button = screen.getByRole("button", { name: "Nova categoria" })
    expect(document.activeElement).toBe(button)
    expect(categoria().value).toBe("")
    expect(h.upsertCategoria).not.toHaveBeenCalled()
    await user.keyboard("{Enter}")
    const dialog = await screen.findByRole("dialog", { name: "Nova categoria" })
    const input = within(dialog).getByRole("textbox", { name: "Nome da categoria" }) as HTMLInputElement
    expect(input.value).toBe("Salgados")
    expect(document.activeElement).toBe(input)
  })

  it("teclado real: setas + Enter selecionam uma categoria existente sem gravar", async () => {
    h.dictionary = [
      { id: "c1", name: "Bolos", type: "produto", active: true },
      { id: "c3", name: "Bolachas", type: "produto", active: true },
    ]
    const user = userEvent.setup()
    editor()
    await loaded()
    await waitFor(() => expect(h.listCategorias).toHaveBeenCalled())
    await user.click(categoria())
    await user.keyboard("bol")
    await user.keyboard("{ArrowDown}{ArrowDown}{Enter}")
    expect(categoria().value).toBe("Bolos")
    expect(h.upsertCategoria).not.toHaveBeenCalled()
  })

  it("lista longa: a opção ativa pelas setas é rolada para a área visível antes do Enter", async () => {
    h.dictionary = Array.from({ length: 30 }, (_, i) => ({ id: `c${i}`, name: `Categoria ${String(i).padStart(2, "0")}`, type: "produto", active: true }))
    const scrolled: string[] = []
    const original = HTMLElement.prototype.scrollIntoView
    HTMLElement.prototype.scrollIntoView = function (this: HTMLElement) { scrolled.push(this.textContent ?? "") }
    try {
      const user = userEvent.setup()
      editor()
      await loaded()
      await user.click(categoria())
      await user.keyboard("categoria")
      for (let i = 0; i < 25; i += 1) await user.keyboard("{ArrowDown}")
      expect(scrolled.at(-1)).toBe("Categoria 24")
      await user.keyboard("{Enter}")
      expect(categoria().value).toBe("Categoria 24")
    } finally {
      HTMLElement.prototype.scrollIntoView = original
    }
  })

  it("busca seleciona o nome canônico existente, sem criar", async () => {
    editor()
    await loaded()
    fireEvent.change(categoria(), { target: { value: "  bolos " } })
    fireEvent.blur(categoria())
    expect(categoria().value).toBe("Bolos")
    expect(h.upsertCategoria).not.toHaveBeenCalled()
  })

  it("Nova categoria grava pelo writer canônico uma vez, seleciona o nome devolvido e relê a lista", async () => {
    let release!: (value: { id: string; name: string }) => void
    h.upsertCategoria.mockImplementation(() => new Promise((resolve) => { release = resolve }))
    editor()
    await loaded()
    fireEvent.change(nome(), { target: { value: "Pão de queijo" } })
    fireEvent.change(categoria(), { target: { value: "  pães " } })
    fireEvent.blur(categoria())
    fireEvent.click(screen.getByRole("button", { name: "Nova categoria" }))
    const dialog = await screen.findByRole("dialog", { name: "Nova categoria" })
    const input = within(dialog).getByRole("textbox", { name: "Nome da categoria" }) as HTMLInputElement
    expect(input.value).toBe("pães")
    const save = within(dialog).getByRole("button", { name: "Salvar categoria" })
    fireEvent.click(save)
    fireEvent.click(save)
    fireEvent.submit(input.form!)
    await waitFor(() => expect(h.upsertCategoria).toHaveBeenCalledTimes(1))
    expect(h.upsertCategoria).toHaveBeenCalledWith("loja-a", { name: "Pães", type: "produto", active: true })
    // Loja sem o Clube: nenhuma pergunta e nenhuma gravação a mais.
    expect(within(dialog).queryByRole("combobox")).toBeNull()
    expect(h.ligar).not.toHaveBeenCalled()
    // Antes da confirmação não há sucesso nem seleção.
    expect(screen.queryByText(/salva nesta loja e selecionada/)).toBeNull()
    expect(categoria().value).toBe("")
    const readsBefore = h.listCategorias.mock.calls.length
    h.dictionary = [...h.dictionary, { id: "c2", name: "Pães", type: "produto", active: true }]
    await act(async () => { release({ id: "c2", name: "Pães" }) })
    await waitFor(() => expect(screen.queryByRole("dialog", { name: "Nova categoria" })).toBeNull())
    expect(categoria().value).toBe("Pães")
    expect(screen.getByText('Categoria "Pães" salva nesta loja e selecionada.')).toBeTruthy()
    await waitFor(() => expect(h.listCategorias.mock.calls.length).toBeGreaterThan(readsBefore))
    expect(nome().value).toBe("Pão de queijo")
    fireEvent.click(screen.getByRole("button", { name: "Salvar produto" }))
    await waitFor(() => expect(h.upsertProduto).toHaveBeenCalledOnce())
    expect(h.upsertProduto.mock.calls[0][1]).toMatchObject({ categoria: "Pães", nome: "Pão de queijo" })
  })

  it("falha do writer mantém a janela com erro e não seleciona categoria fictícia", async () => {
    h.upsertCategoria.mockRejectedValue(new Error("Sem permissão para Cadastros."))
    editor()
    await loaded()
    fireEvent.click(screen.getByRole("button", { name: "Nova categoria" }))
    const dialog = await screen.findByRole("dialog", { name: "Nova categoria" })
    fireEvent.change(within(dialog).getByRole("textbox", { name: "Nome da categoria" }), { target: { value: "Salgados" } })
    fireEvent.click(within(dialog).getByRole("button", { name: "Salvar categoria" }))
    expect(await within(dialog).findByRole("alert")).toHaveProperty("textContent", expect.stringMatching(/Não foi possível confirmar a criação/))
    expect(categoria().value).toBe("")
    expect(screen.queryByText(/salva nesta loja e selecionada/)).toBeNull()
    expect(screen.queryByRole("option", { name: "Salgados" })).toBeNull()
  })

  it("nome vazio não grava; cancelar fecha sem gravar e preserva o rascunho do produto", async () => {
    editor()
    await loaded()
    fireEvent.change(nome(), { target: { value: "Rascunho preservado" } })
    const trigger = screen.getByRole("button", { name: "Nova categoria" })
    trigger.focus()
    fireEvent.click(trigger)
    let dialog = await screen.findByRole("dialog", { name: "Nova categoria" })
    fireEvent.click(within(dialog).getByRole("button", { name: "Salvar categoria" }))
    expect(within(dialog).getByRole("alert").textContent).toBe("Informe o nome da categoria.")
    fireEvent.click(within(dialog).getByRole("button", { name: "Cancelar" }))
    await waitFor(() => expect(screen.queryByRole("dialog", { name: "Nova categoria" })).toBeNull())
    await waitFor(() => expect(document.activeElement).toBe(trigger))
    fireEvent.click(screen.getByRole("button", { name: "Nova categoria" }))
    dialog = await screen.findByRole("dialog", { name: "Nova categoria" })
    fireEvent.keyDown(dialog, { key: "Escape" })
    await waitFor(() => expect(screen.queryByRole("dialog", { name: "Nova categoria" })).toBeNull())
    expect(h.upsertCategoria).not.toHaveBeenCalled()
    expect(nome().value).toBe("Rascunho preservado")
    expect(screen.getByRole("button", { name: "Salvar produto" })).toBeTruthy()
  })
})

describe("Grupo do Clube ao criar categoria", () => {
  const clube = { podeLigar: true, grupos: [{ code: "gerais", label: "Outros acessórios", cashback: "1% a 3%" }], nomes: { salgados: "gerais" } }
  const abrir = async (digitado: string) => {
    editor()
    await loaded()
    fireEvent.click(screen.getByRole("button", { name: "Nova categoria" }))
    const dialog = await screen.findByRole("dialog", { name: "Nova categoria" })
    fireEvent.change(within(dialog).getByRole("textbox", { name: "Nome da categoria" }), { target: { value: digitado } })
    return dialog
  }
  const salvar = (dialog: HTMLElement) => fireEvent.click(within(dialog).getByRole("button", { name: "Salvar categoria" }))

  it("quem salva antes de o Clube responder ainda recebe a pergunta", async () => {
    let responder!: (c: typeof clube) => void
    h.clube.mockImplementation(() => new Promise((resolve) => { responder = resolve }))
    h.upsertCategoria.mockResolvedValue({ id: "c9", name: "Tripés" })
    const dialog = await abrir("Tripés")
    salvar(dialog)
    await act(async () => { responder(clube) })
    expect((await within(dialog).findByRole("alert")).textContent).toBe("Escolha o grupo do Clube ou “Sem cashback nem pontos”.")
    expect(h.upsertCategoria).not.toHaveBeenCalled()
    fireEvent.change(within(dialog).getByRole("combobox", { name: /^Grupo no Clube/ }), { target: { value: "gerais" } })
    salvar(dialog)
    await waitFor(() => expect(h.ligar).toHaveBeenCalledExactlyOnceWith("loja-a", { nome: "Tripés", grupo: "gerais" }))
    await waitFor(() => expect(categoria().value).toBe("Tripés"))
  })

  it("nome que já está no Clube só informa; “sem cashback” grava sem mexer no Clube", async () => {
    h.clube.mockResolvedValue(clube)
    h.upsertCategoria.mockResolvedValue({ id: "c9", name: "Brindes" })
    const dialog = await abrir("Salgados")
    expect(await within(dialog).findByText(/está em Outros acessórios \(1% a 3%\)/)).toBeTruthy()
    fireEvent.change(within(dialog).getByRole("textbox", { name: "Nome da categoria" }), { target: { value: "Brindes" } })
    fireEvent.change(within(dialog).getByRole("combobox", { name: /^Grupo no Clube/ }), { target: { value: "sem" } })
    salvar(dialog)
    await waitFor(() => expect(h.upsertCategoria).toHaveBeenCalledOnce())
    await waitFor(() => expect(screen.queryByRole("dialog", { name: "Nova categoria" })).toBeNull())
    expect(h.ligar).not.toHaveBeenCalled()
  })

  it("mesma categoria com outra escrita herda o grupo, sem perguntar", async () => {
    h.clube.mockResolvedValue({ ...clube, nomes: { bolos: "gerais" } })
    h.upsertCategoria.mockResolvedValue({ id: "c9", name: "Bôlos" })
    const dialog = await abrir("Bôlos")
    await within(dialog).findByText(/está em Outros acessórios/)
    salvar(dialog)
    await waitFor(() => expect(h.ligar).toHaveBeenCalledExactlyOnceWith("loja-a", { nome: "Bôlos", grupo: "gerais" }))
  })

  it("Clube que não gravou: a janela fica aberta e diz o que aconteceu; tentar de novo resolve", async () => {
    h.clube.mockResolvedValue(clube)
    h.upsertCategoria.mockResolvedValue({ id: "c9", name: "Tripés" })
    h.ligar.mockResolvedValueOnce({ ok: false, message: "Não foi possível mudar o Clube agora. Tente de novo." })
    const dialog = await abrir("Tripés")
    fireEvent.change(await within(dialog).findByRole("combobox", { name: /^Grupo no Clube/ }), { target: { value: "gerais" } })
    salvar(dialog)
    expect((await within(dialog).findByRole("alert")).textContent).toContain("A categoria foi salva, mas não entrou no Clube.")
    expect(categoria().value).toBe("")
    salvar(dialog)
    await waitFor(() => expect(categoria().value).toBe("Tripés"))
    expect(h.ligar).toHaveBeenCalledTimes(2)
  })

  it("sem conseguir ler o Clube, avisa uma vez e deixa salvar", async () => {
    h.clube.mockRejectedValue(new Error("rede"))
    h.upsertCategoria.mockResolvedValue({ id: "c9", name: "Tripés" })
    const dialog = await abrir("Tripés")
    expect(await within(dialog).findByText(/Não foi possível conferir o Clube agora/)).toBeTruthy()
    salvar(dialog)
    await waitFor(() => expect(categoria().value).toBe("Tripés"))
    expect(h.ligar).not.toHaveBeenCalled()
  })
})

describe("Marca e fornecedor escolhidos da lista", () => {
  const texto = (rotulo: string) => screen.getByRole("textbox", { name: rotulo, hidden: true }) as HTMLInputElement
  const botao = (name: string | RegExp) => screen.getByRole("button", { name, hidden: true })
  const FORNECEDORES = [
    { nome: "WORD CELL PRIME", cnpj: "11.222.333/0001-81", total: 27, cadastrado: true, ativo: true },
    { nome: "Atacado Parado", cnpj: "", total: 0, cadastrado: true, ativo: false },
    { nome: "MATHEUS", cnpj: "", total: 39, cadastrado: false, ativo: true },
  ]
  async function comFornecedores() {
    h.apoio = { fornecedores: FORNECEDORES, tags: ["Promoção", "Copa"] }
    editor()
    await loaded()
    fireEvent.focus(texto("Fornecedor"))
    await waitFor(() => expect(botao("WORD CELL PRIME")).toBeTruthy())
  }

  it("a conta de administrador tem os mesmos botões, e Enter também não cria", async () => {
    h.internal = true
    editor()
    await loaded()
    fireEvent.change(categoria(), { target: { value: "Pães" } })
    fireEvent.keyDown(categoria(), { key: "Enter" })
    fireEvent.change(texto("Marca"), { target: { value: "Altomex" } })
    fireEvent.blur(texto("Marca"))
    for (const nome of ["Nova categoria", "Nova marca", "Novo fornecedor"]) expect(botao(nome)).toBeTruthy()
    expect(h.upsertCategoria).not.toHaveBeenCalled()
    expect(h.upsertMarca).not.toHaveBeenCalled()
  })

  it("marca nova é salva como foi escrita e fica selecionada", async () => {
    h.upsertMarca.mockResolvedValue({ id: "m2", name: "ALTOMEX" })
    editor()
    await loaded()
    fireEvent.click(botao("Nova marca"))
    const dialog = await screen.findByRole("dialog", { name: "Nova marca" })
    fireEvent.change(within(dialog).getByRole("textbox", { name: "Nome da marca" }), { target: { value: "ALTOMEX" } })
    fireEvent.click(within(dialog).getByRole("button", { name: "Salvar marca" }))
    await waitFor(() => expect(texto("Marca").value).toBe("ALTOMEX"))
    expect(h.upsertMarca).toHaveBeenCalledExactlyOnceWith("loja-a", { name: "ALTOMEX", type: "", active: true })
  })

  it("“wordcell” pergunta se é WORD CELL PRIME, e um toque resolve", async () => {
    await comFornecedores()
    expect(screen.queryByRole("button", { name: "Atacado Parado", hidden: true })).toBeNull()
    fireEvent.change(texto("Fornecedor"), { target: { value: "wordcell" } })
    fireEvent.blur(texto("Fornecedor"))
    expect(screen.getByText(/"wordcell" não está na lista desta loja\. Seria um destes\?/)).toBeTruthy()
    fireEvent.click(botao("Usar WORD CELL PRIME"))
    expect(texto("Fornecedor").value).toBe("WORD CELL PRIME")
    expect(screen.queryByText(/não está na lista/)).toBeNull()
    fireEvent.change(nome(), { target: { value: "Cabo" } })
    fireEvent.click(botao("Salvar produto"))
    await waitFor(() => expect(h.upsertProduto).toHaveBeenCalledOnce())
    expect(h.upsertProduto.mock.calls[0][1]).toMatchObject({ fornecedor: "WORD CELL PRIME" })
  })

  it("novo fornecedor pelo CNPJ: preenche, avisa do parecido, salva e seleciona", async () => {
    await comFornecedores()
    h.buscarEmpresa.mockResolvedValue({ ok: true, empresa: { cnpj: "19131243000197", nomeFantasia: "Distribuidora Aurora", razaoSocial: "AURORA LTDA", endereco: "Rua Um, 10", telefone: "", email: "compras@aurora.test", situacao: "Ativa" } })
    h.upsertFornecedor.mockResolvedValue({ id: "f9" })
    fireEvent.click(botao("Novo fornecedor"))
    const dialog = await screen.findByRole("dialog", { name: "Novo fornecedor" })
    const campo = (name: string) => within(dialog).getByRole("textbox", { name }) as HTMLInputElement
    fireEvent.change(campo("Nome do fornecedor"), { target: { value: "Word Cell" } })
    expect(within(dialog).getByRole("button", { name: "Usar WORD CELL PRIME" })).toBeTruthy()
    fireEvent.change(campo("Nome do fornecedor"), { target: { value: "" } })
    fireEvent.change(campo("CNPJ (opcional)"), { target: { value: "19131243000197" } })
    await act(async () => { fireEvent.click(within(dialog).getByRole("button", { name: "Buscar" })) })
    expect(campo("Nome do fornecedor").value).toBe("Distribuidora Aurora")
    await act(async () => { fireEvent.click(within(dialog).getByRole("button", { name: "Salvar fornecedor" })) })
    expect(h.upsertFornecedor).toHaveBeenCalledExactlyOnceWith("loja-a", {
      nome: "Distribuidora Aurora", cnpj: "19.131.243/0001-97", whatsapp: "", razaoSocial: "AURORA LTDA", endereco: "Rua Um, 10", email: "compras@aurora.test",
    })
    expect(texto("Fornecedor").value).toBe("Distribuidora Aurora")
    expect(screen.getByText('Fornecedor "Distribuidora Aurora" salvo nesta loja e selecionado.')).toBeTruthy()
  })

  it("fornecedor repetido não é gravado de novo: inativo e CNPJ de outro avisam", async () => {
    await comFornecedores()
    fireEvent.click(botao("Novo fornecedor"))
    const dialog = await screen.findByRole("dialog", { name: "Novo fornecedor" })
    const salvar = () => act(async () => { fireEvent.click(within(dialog).getByRole("button", { name: "Salvar fornecedor" })) })
    fireEvent.change(within(dialog).getByRole("textbox", { name: "Nome do fornecedor" }), { target: { value: "atacado parado" } })
    await salvar()
    expect(within(dialog).getByRole("alert").textContent).toMatch(/inativo\. Reative em Fornecedores/)
    fireEvent.change(within(dialog).getByRole("textbox", { name: "Nome do fornecedor" }), { target: { value: "Outro nome" } })
    fireEvent.change(within(dialog).getByRole("textbox", { name: "CNPJ (opcional)" }), { target: { value: "11222333000181" } })
    await salvar()
    expect(within(dialog).getByRole("alert").textContent).toMatch(/Esse CNPJ já é de WORD CELL PRIME/)
    expect(h.upsertFornecedor).not.toHaveBeenCalled()
  })

  it("“Salvar e cadastrar outro” mantém o fornecedor e envia no próximo produto", async () => {
    await comFornecedores()
    fireEvent.mouseDown(botao("MATHEUS"))
    fireEvent.change(nome(), { target: { value: "Primeiro" } })
    fireEvent.click(botao("Salvar e cadastrar outro"))
    expect(await screen.findByText("Primeiro foi salvo. Preencha o próximo produto. O fornecedor MATHEUS foi mantido.")).toBeTruthy()
    expect(texto("Fornecedor").value).toBe("MATHEUS")
    expect(categoria().value).toBe("")
    fireEvent.change(nome(), { target: { value: "Segundo" } })
    fireEvent.click(botao("Salvar produto"))
    await waitFor(() => expect(h.upsertProduto).toHaveBeenCalledTimes(2))
    expect(h.upsertProduto.mock.calls[1][1]).toMatchObject({ nome: "Segundo", fornecedor: "MATHEUS" })
  })

  it("tags já usadas entram com um toque, sem repetir", async () => {
    await comFornecedores()
    fireEvent.change(texto("Tags"), { target: { value: "natal, prom" } })
    fireEvent.click(botao("Promoção"))
    expect(texto("Tags").value).toBe("natal, Promoção")
    fireEvent.click(botao("Copa"))
    fireEvent.click(botao("Promoção"))
    expect(texto("Tags").value).toBe("natal, Copa")
  })
})

describe("Estoque na ficha: unidade, motivo do bloqueio e releitura", () => {
  const base = { nome: "Produto", estoque: 0 }
  it("produto UN: unidade junto ao saldo, movimentação abre e o saldo confirmado aparece na ficha", async () => {
    const onSaved = vi.fn()
    render(React.createElement(ProductAIModal, { open: true, onClose: vi.fn(), onSaved, storeId: "loja-a", productId: "p-1", initial: { ...base, metadata: {} } }))
    const saldo = screen.getByRole("textbox", { name: "Estoque atual" }) as HTMLInputElement
    expect(saldo.value).toBe("0")
    expect(document.querySelector("#produto-estoque-unidade")?.getAttribute("data-unidade")).toBe("UN")
    expect(document.querySelector("[data-estoque-bloqueio]")).toBeNull()
    const move = screen.getByRole("button", { name: "Movimentar estoque" }) as HTMLButtonElement
    expect(move.disabled).toBe(false)
    fireEvent.click(move)
    expect(screen.getByTestId("movimentacao")).toBeTruthy()
    expect(h.movementProps?.produto).toMatchObject({ estoque: 0, metadata: {} })
    await act(async () => { h.movementProps?.onSaved?.({ estoqueDepois: 7 }) })
    expect(saldo.value).toBe("7")
    expect(screen.getByText("Movimentação registrada. Saldo atual: 7 UN.")).toBeTruthy()
    expect(onSaved).toHaveBeenCalledOnce()
    // Salvar os demais dados depois da movimentação não envia saldo.
    fireEvent.change(nome(), { target: { value: "Produto renomeado" } })
    fireEvent.click(screen.getByRole("button", { name: "Salvar produto" }))
    await waitFor(() => expect(h.upsertProduto).toHaveBeenCalledOnce())
    expect(h.upsertProduto.mock.calls[0][1]).not.toHaveProperty("estoque")
  })

  it("KG em preparação: botão desabilitado com motivo visível e associado, sem abrir gravação", () => {
    editor({ ...base, metadata: { comercial: { version: 1, modoVenda: "peso", unidade: "KG", basePreco: "KG" } } })
    const move = screen.getByRole("button", { name: "Movimentar estoque" }) as HTMLButtonElement
    expect(move.disabled).toBe(true)
    const reason = document.querySelector('[data-estoque-bloqueio="peso_em_preparacao"]')
    expect(reason?.textContent).toMatch(/Movimentação indisponível: venda por peso em preparação/)
    expect(move.getAttribute("aria-describedby")).toBe(reason?.id)
    expect(document.querySelector("#produto-estoque-unidade")?.getAttribute("data-unidade")).toBe("KG")
    expect(document.body.textContent).not.toMatch(/Use Movimentar estoque para entrada/)
    fireEvent.click(move)
    expect(screen.queryByTestId("movimentacao")).toBeNull()
  })

  it("declaração comercial inválida recebe orientação própria e unidade a revisar", () => {
    editor({ ...base, metadata: { comercial: { version: 2, modoVenda: "unidade", unidade: "UN", basePreco: "UN" } } })
    expect((screen.getByRole("button", { name: "Movimentar estoque" }) as HTMLButtonElement).disabled).toBe(true)
    const reason = document.querySelector('[data-estoque-bloqueio="declaracao_invalida"]')
    expect(reason?.textContent).toMatch(/declaração comercial inválida/)
    expect(reason?.textContent).not.toMatch(/peso em preparação/)
    expect(document.querySelector("#produto-estoque-unidade")?.textContent).toBe("unidade a revisar")
  })
})
