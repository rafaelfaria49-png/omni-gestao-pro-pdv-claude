// @vitest-environment jsdom
/**
 * "Arrumar nomes": nada muda sem confirmar, o pedido leva exatamente os nomes marcados, dá para
 * desfazer, e só administrador vê. Também: sugestões de nomes já usados nos outros cadastros.
 */
import React from "react"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react"
import { businessPresentation, resolveBusinessResource } from "@/lib/store-business-capabilities"
import { getEnterprisePermissions } from "@/lib/auth/enterprise-permissions"
import type { StoreCapabilitiesV1 } from "@/lib/capabilities-persistence-v1"
import type { NomesDaLoja } from "@/app/actions/cadastro-nomes"

const h = vi.hoisted(() => ({
  capabilities: { version: 1, business: { primaryBranch: "assistencia" } } as unknown,
  carregar: vi.fn(), ligar: vi.fn(), juntar: vi.fn(), desfazer: vi.fn(), avisar: vi.fn(),
  toastError: vi.fn(), toastSuccess: vi.fn(),
  listCategorias: vi.fn(), listMarcas: vi.fn(), upsertCategoria: vi.fn(), upsertMarca: vi.fn(),
  upsertTecnico: vi.fn(async () => ({})), upsertEquipamentoModelo: vi.fn(async () => ({})),
}))
const capabilities = h.capabilities as StoreCapabilitiesV1
const permissoes = () => ({ ...getEnterprisePermissions("ADMIN"), platformAuthority: false, workspace: { iaMestre: false, omniAgent: false }, modules: { ai: false, marketplace: true, service: true, deviceCatalog: true } })
vi.mock("@/lib/use-store-business", () => ({ useStoreBusiness: () => ({
  storeId: "loja-a", ready: true, hydrated: true, capabilities, refresh: vi.fn(), branch: "assistencia", configured: true, permissions: permissoes(),
  canConfigure: true, presentation: businessPresentation(capabilities), save: vi.fn(),
  resource: (key: Parameters<typeof resolveBusinessResource>[1]) => resolveBusinessResource(capabilities, key, undefined, true),
}) }))
vi.mock("@/lib/auth/use-enterprise-permissions", () => ({ useEnterprisePermissions: () => permissoes() }))
vi.mock("@/lib/loja-ativa", () => ({ useLojaAtiva: () => ({ lojaAtivaId: "loja-a" }) }))
vi.mock("@/lib/estoque/catalog-sync", async (original) => ({ ...(await original<object>()), notifyCatalogChanged: h.avisar }))
vi.mock("@/components/configuracoes-v3/hooks/use-toast", () => ({ useToast: () => ({ toast: vi.fn() }) }))
vi.mock("sonner", () => ({ toast: { error: h.toastError, success: h.toastSuccess, info: vi.fn() } }))
vi.mock("@/app/actions/produto-ficha", () => ({
  conferirProdutoExistente: vi.fn(), carregarApoioFicha: vi.fn(async () => ({ fotosLigadas: false, iaLigada: false, fotos: [] })),
  removerFotoProduto: vi.fn(), definirCapaProduto: vi.fn(), escreverDescricaoProduto: vi.fn(),
}))
vi.mock("@/app/actions/produto-texto-livre", () => ({ interpretarProdutoTextoLivre: vi.fn() }))
vi.mock("@/app/actions/estoque", () => ({ getEstoqueResumo: vi.fn(async () => null) }))
vi.mock("@/app/actions/cadastro-nomes", () => ({ carregarNomesDaLoja: h.carregar, juntarNomesDaLoja: h.juntar, desfazerNomesDaLoja: h.desfazer }))
vi.mock("@/app/actions/cadastro-consultas", () => ({ buscarEmpresaPorCnpj: vi.fn(), buscarEnderecoPorCep: vi.fn() }))
vi.mock("@/app/actions/cadastro-clube", () => ({ carregarClubeDasCategorias: vi.fn(async () => null), ligarCategoriaAoClube: h.ligar }))
vi.mock("@/app/actions/cadastros", () => ({
  listCategorias: h.listCategorias, listMarcas: h.listMarcas, upsertCategoria: h.upsertCategoria, upsertMarca: h.upsertMarca,
  listCategoriasMarcasUsadasEmProduto: vi.fn(async () => ({ categorias: [], marcas: [] })),
  upsertProduto: vi.fn(), lookupProdutoPorBarcodeLocal: vi.fn(), resolverCodigoBarras: vi.fn(),
  getCadastrosDashboardStats: vi.fn(async () => ({
    kpis: [], saude: [], produtoAlerts: { estoqueBaixo: 0, semPreco: 0, semFornecedor: 0, margemBaixa: 0, prontosMarketplace: 0 },
    ia: { produtosProntosMarketplace: 0, produtosSemImagem: 0, anunciosPendentes: 0, duplicadosEncontrados: 0, produtosSemNcm: 0 },
  })),
  listEquipamentosModelos: vi.fn(async () => [
    { id: "e1", name: "Galaxy A54", brand: "Samsung", type: "Celular", year: 2023, averageRepairTime: "", active: true, compatibleParts: [], commonDefects: [], recommendedChecklist: [] },
  ]),
  listClientesPaginado: vi.fn(async () => ({ clientes: [], total: 0, etiquetas: [] })), listProdutosPaginado: vi.fn(async () => ({ produtos: [], total: 0 })),
  contarOrdensPorTecnico: vi.fn(async () => ({})), listFornecedores: vi.fn(async () => []), listServicos: vi.fn(async () => []),
  listTecnicos: vi.fn(async () => [
    { id: "t1", name: "Pessoa Um", email: "", phone: "", role: "Técnico", specialty: "", commissionPercent: 0, active: true },
    { id: "t2", name: "Pessoa Dois", email: "", phone: "", role: "Atendente", specialty: "", commissionPercent: 0, active: true },
  ]),
  listLogsAuditoriaCadastros: vi.fn(async () => []), upsertEquipamentoModelo: h.upsertEquipamentoModelo, upsertFornecedor: vi.fn(), upsertTecnico: h.upsertTecnico,
  updateCliente: vi.fn(), upsertServico: vi.fn(), deleteProduto: vi.fn(), getUltimoBatchProdutos: vi.fn(async () => null),
}))
vi.mock("@/app/actions/identificacao-etiquetas", () => ({ getIdentificacaoStatus: vi.fn(async () => ({ enabled: false })) }))
vi.mock("@/app/actions/vestuario-catalogo", () => ({ getVestuarioCatalogoStatus: vi.fn(async () => ({ enabled: false })) }))
vi.mock("@/components/cadastros/lovable/components/cadastros/MovimentacaoEstoqueModal", () => ({ MovimentacaoEstoqueModal: () => null, HistoricoEstoqueGeralModal: () => null }))
vi.mock("@/components/cadastros/lovable/components/cadastros/ClienteEditor", () => ({ ClienteEditorDialog: () => null }))
vi.mock("@/components/cadastros/lovable/components/cadastros/ImportacaoHub", () => ({ ImportacaoHub: () => null }))

import { CadastrosHub } from "@/components/cadastros/lovable/components/cadastros/CadastrosHub"

const n = (nome: string, total: number, cadastrado = false) => ({ nome, total, cadastrado })
const dados = (over: Partial<NomesDaLoja> = {}): NomesDaLoja => ({
  podeMudar: true,
  nomes: {
    categoria: [n("Eletrônicos", 38, true), n("eletronicos", 2), n("brinquedos", 33), n("Mochilas", 2)],
    marca: [n("KAIDI", 30, true)],
    fornecedor: [n("WORDCELL PRIME", 16), n("WORD CELL PRIME", 0, true), n("WORDCELL", 7), n("Planeta", 1)],
    servico: [n("SOFTWARE E DADOS", 6, true), n("SOFWARE E DADOS", 1, true)],
  },
  feitas: [], ...over,
})
const cat = (id: string, name: string, type = "produto") => ({ id, name, type, active: true })
const abrirAba = async (nome: string) => {
  render(React.createElement(CadastrosHub))
  fireEvent.click(await screen.findByRole("button", { name: nome }))
}
const abrirJanela = async () => {
  await abrirAba("Categorias e marcas")
  fireEvent.click(await screen.findByRole("button", { name: "Arrumar nomes" }))
  return screen.findByRole("dialog", { name: "Arrumar nomes" })
}

beforeEach(() => {
  vi.clearAllMocks()
  h.carregar.mockResolvedValue(dados())
  h.juntar.mockResolvedValue({ ok: true, registros: 35 })
  h.desfazer.mockResolvedValue({ ok: true, registros: 4 })
  h.ligar.mockResolvedValue({ ok: true })
  h.listCategorias.mockResolvedValue([cat("c1", "Eletrônicos"), cat("c2", "Mochilas"), cat("c3", "Limpeza", "geral")])
  h.listMarcas.mockResolvedValue([cat("m1", "KAIDI", "")])
  vi.stubGlobal("fetch", vi.fn(async () => ({ ok: true, json: async () => ({}) })))
})
afterEach(() => { cleanup(); vi.unstubAllGlobals() })

describe("Arrumar nomes", () => {
  it("só grava depois de confirmar, com exatamente os nomes marcados", async () => {
    const janela = await abrirJanela()
    fireEvent.click(within(janela).getByRole("button", { name: "Corrigir 2 nomes em 35 produtos" }))
    expect(h.juntar).not.toHaveBeenCalled()
    expect(within(janela).getByRole("alert").textContent).toContain("Corrigir 2 nomes em 35 produtos?")
    fireEvent.click(within(janela).getByRole("button", { name: "Voltar" }))
    expect(h.juntar).not.toHaveBeenCalled()

    fireEvent.click(within(janela).getByRole("checkbox", { name: "Corrigir Eletrônicos, eletronicos" }))
    fireEvent.change(within(janela).getByRole("textbox", { name: "brinquedos fica como" }), { target: { value: "Brinquedos e jogos" } })
    fireEvent.click(within(janela).getByRole("button", { name: "Corrigir 1 nome em 33 produtos" }))
    fireEvent.click(within(janela).getByRole("button", { name: "Confirmar mudança" }))
    await waitFor(() => expect(h.juntar).toHaveBeenCalledExactlyOnceWith("loja-a", { tipo: "categoria", trocas: [{ de: ["brinquedos"], para: "Brinquedos e jogos" }] }))
    await waitFor(() => expect(h.avisar).toHaveBeenCalledWith("loja-a"))
    await waitFor(() => expect(h.carregar).toHaveBeenCalledTimes(2))
    expect(await within(janela).findByText("Pronto. 35 produtos corrigidos.")).toBeTruthy()
  })

  it("nomes parecidos só se juntam quando a pessoa marca os iguais", async () => {
    const janela = await abrirJanela()
    fireEvent.click(within(janela).getByRole("radio", { name: /^Fornecedores/ }))
    // O segundo é o de "Escolher à mão", recolhido.
    const [outro] = within(janela).getAllByRole("checkbox", { name: "WORDCELL" })
    expect(within(janela).getByRole("button", { name: "Marque os que são iguais" })).toHaveProperty("disabled", true)
    fireEvent.click(outro)
    const cartao = outro.closest("label")!.parentElement!.parentElement!
    expect(within(cartao).getByRole("textbox", { name: "Nome que fica" })).toHaveProperty("value", "WORD CELL PRIME")
    fireEvent.click(within(cartao).getByRole("button", { name: "Juntar em 23 produtos" }))
    expect(within(janela).getByRole("alert").textContent).toContain("por “WORD CELL PRIME” em 23 produtos?")
    fireEvent.click(within(janela).getByRole("button", { name: "Confirmar mudança" }))
    await waitFor(() => expect(h.juntar).toHaveBeenCalledOnce())
    const [, pedido] = h.juntar.mock.calls[0]
    expect(pedido.tipo).toBe("fornecedor")
    expect(pedido.trocas).toHaveLength(1)
    expect([...pedido.trocas[0].de].sort()).toEqual(["WORD CELL PRIME", "WORDCELL", "WORDCELL PRIME"])
    expect(pedido.trocas[0].para).toBe("WORD CELL PRIME")
  })

  it("erro do servidor fica na tela, sem dizer que mudou", async () => {
    h.juntar.mockResolvedValue({ ok: false, message: "Alguém mudou estes nomes agora. Confira de novo." })
    const janela = await abrirJanela()
    fireEvent.click(within(janela).getByRole("button", { name: /^Corrigir 2 nomes/ }))
    fireEvent.click(within(janela).getByRole("button", { name: "Confirmar mudança" }))
    expect(await within(janela).findByText("Alguém mudou estes nomes agora. Confira de novo.")).toBeTruthy()
    expect(h.toastSuccess).not.toHaveBeenCalled()
    expect(h.avisar).not.toHaveBeenCalled()

    h.juntar.mockRejectedValue(new Error("rede"))
    fireEvent.click(within(janela).getByRole("button", { name: "Confirmar mudança" }))
    await waitFor(() => expect(within(janela).getByRole("alert").textContent).not.toContain("Alguém mudou"))
    expect(h.toastSuccess).not.toHaveBeenCalled()
  })

  it("mostra as mudanças feitas e desfaz com confirmação", async () => {
    const troca = { tipo: "marca" as const, quando: "2026-12-26T14:20:00Z", quem: "Pessoa", registros: 4 }
    h.carregar.mockResolvedValue(dados({ feitas: [
      { id: "j2", ...troca, trocas: [{ de: ["Kaidi"], para: "KAIDI" }], desfeita: false },
      { id: "j1", ...troca, trocas: [{ de: ["altomex"], para: "ALTOMEX" }], desfeita: true },
    ] }))
    const janela = await abrirJanela()
    expect(within(janela).getAllByRole("button", { name: "Desfazer", hidden: true })).toHaveLength(1)
    fireEvent.click(within(janela).getByRole("button", { name: "Desfazer", hidden: true }))
    expect(h.desfazer).not.toHaveBeenCalled()
    fireEvent.click(within(janela).getByRole("button", { name: "Desfazer mudança" }))
    await waitFor(() => expect(h.desfazer).toHaveBeenCalledExactlyOnceWith("loja-a", "j2"))
    expect(await within(janela).findByText("Desfeito. 4 produtos voltaram ao nome anterior.")).toBeTruthy()
  })

  it("quem não é administrador não vê o cartão, e a falha oferece tentar de novo", async () => {
    h.carregar.mockResolvedValue(dados({ podeMudar: false }))
    await abrirAba("Categorias e marcas")
    await screen.findByText("Mochilas")
    expect(screen.queryByText("Nomes repetidos")).toBeNull()
    cleanup()
    h.carregar.mockRejectedValueOnce(new Error("rede")).mockResolvedValue(dados())
    await abrirAba("Categorias e marcas")
    fireEvent.click(await screen.findByRole("button", { name: "Tentar de novo" }))
    expect(await screen.findByRole("button", { name: "Arrumar nomes" })).toBeTruthy()
  })
})

describe("renomear em Categorias e marcas", () => {
  const editar = async (nome: string, novo: string) => {
    await abrirAba("Categorias e marcas")
    await screen.findByRole("button", { name: "Arrumar nomes" })
    fireEvent.click(screen.getByTitle(`Editar ${nome}`))
    fireEvent.change(screen.getByRole("textbox", { name: /^Nome/ }), { target: { value: novo } })
    fireEvent.click(screen.getByRole("button", { name: "Salvar" }))
  }
  it("corrige também os produtos que usam o nome", async () => {
    h.juntar.mockResolvedValue({ ok: true, registros: 2 })
    await editar("Mochilas", "Mochilas e bolsas")
    await waitFor(() => expect(h.juntar).toHaveBeenCalledExactlyOnceWith("loja-a", { tipo: "categoria", trocas: [{ de: ["Mochilas"], para: "Mochilas e bolsas" }] }))
    expect(h.upsertCategoria).not.toHaveBeenCalled()
    await waitFor(() => expect(h.toastSuccess).toHaveBeenCalledWith("Nome corrigido também em 2 produtos."))
  })
  it("tag geral não está em produtos: continua no caminho de sempre", async () => {
    h.upsertCategoria.mockResolvedValue({})
    await editar("Limpeza", "Limpeza geral")
    await waitFor(() => expect(h.upsertCategoria).toHaveBeenCalledWith("loja-a", expect.objectContaining({ id: "c3", name: "Limpeza geral", type: "geral" })))
    expect(h.juntar).not.toHaveBeenCalled()
  })
})

describe("grupo do Clube", () => {
  const clube = (over: object = {}) => ({
    podeLigar: true, grupos: [{ code: "gerais", label: "Outros acessórios", cashback: "1% a 3%" }, { code: "cabos", label: "Cabos", cashback: "3% a 7%" }],
    nomes: { "eletrônicos": "gerais", brinquedos: "gerais", mochilas: "gerais", cabos: "cabos" }, ...over,
  })
  const escolher = (campo: HTMLElement, valor: string) => fireEvent.change(campo, { target: { value: valor } })
  const marcarAMao = (janela: HTMLElement, nomes: string[], final: string) => {
    for (const nome of nomes) fireEvent.click(within(janela).getByRole("checkbox", { name: nome, hidden: true }))
    const campos = within(janela).getAllByRole("textbox", { name: "Nome que fica", hidden: true })
    fireEvent.change(campos[campos.length - 1], { target: { value: final } })
    fireEvent.click(within(janela).getByRole("button", { name: /^(Renomear|Juntar \d)/, hidden: true }))
  }

  it("Arrumar nomes: o nome novo já vem com o grupo de hoje, e a escolha vai junto", async () => {
    h.carregar.mockResolvedValue(dados({ clube: clube() }))
    const janela = await abrirJanela()
    fireEvent.click(within(janela).getByRole("checkbox", { name: "Corrigir Eletrônicos, eletronicos" }))
    fireEvent.change(within(janela).getByRole("textbox", { name: "brinquedos fica como" }), { target: { value: "brinquedos e jogos" } })
    fireEvent.click(within(janela).getByRole("button", { name: "Corrigir 1 nome em 33 produtos" }))
    const grupo = within(janela).getByRole<HTMLSelectElement>("combobox", { name: "Grupo de “Brinquedos e jogos” no Clube" })
    expect(grupo.value).toBe("gerais")
    escolher(grupo, "cabos")
    fireEvent.click(within(janela).getByRole("button", { name: "Confirmar mudança" }))
    await waitFor(() => expect(h.juntar).toHaveBeenCalledExactlyOnceWith("loja-a", { tipo: "categoria", trocas: [{ de: ["brinquedos"], para: "brinquedos e jogos", grupo: "cabos" }] }))
  })

  it("nomes de grupos diferentes: não grava sem escolher; “sem cashback” é uma escolha", async () => {
    h.carregar.mockResolvedValue(dados({ clube: clube({ nomes: { "eletrônicos": "cabos", mochilas: "gerais" } }) }))
    const janela = await abrirJanela()
    marcarAMao(janela, ["Eletrônicos", "Mochilas"], "Diversos")
    fireEvent.click(within(janela).getByRole("button", { name: "Confirmar mudança" }))
    expect(within(janela).getByRole("alert").textContent).toContain("Escolha o grupo do Clube para “Diversos”.")
    expect(h.juntar).not.toHaveBeenCalled()
    escolher(within(janela).getByRole("combobox", { name: "Grupo de “Diversos” no Clube" }), "sem")
    fireEvent.click(within(janela).getByRole("button", { name: "Confirmar mudança" }))
    await waitFor(() => expect(h.juntar).toHaveBeenCalledOnce())
    expect(h.juntar.mock.calls[0][1].trocas).toEqual([expect.objectContaining({ para: "Diversos", grupo: null })])
  })

  it("várias correções: uma pergunta por nome final, com a que falta escolher primeiro", async () => {
    h.carregar.mockResolvedValue(dados({
      nomes: { ...dados().nomes, categoria: [n("brinquedos", 3), n("mochilas", 2), n("capas", 1)] },
      clube: clube({ nomes: { brinquedos: "gerais", mochilas: "gerais", capas: "cabos" } }),
    }))
    const janela = await abrirJanela()
    for (const [de, para] of [["brinquedos", "Presentes"], ["mochilas", "Diversos"], ["capas", "Diversos"]])
      fireEvent.change(within(janela).getByRole("textbox", { name: `${de} fica como` }), { target: { value: para } })
    fireEvent.click(within(janela).getByRole("button", { name: "Corrigir 3 nomes em 6 produtos" }))
    const campos = within(janela).getAllByRole<HTMLSelectElement>("combobox")
    expect(campos.map((c) => c.value)).toEqual(["", "gerais"])
    escolher(campos[0], "cabos")
    fireEvent.click(within(janela).getByRole("button", { name: "Confirmar mudança" }))
    await waitFor(() => expect(h.juntar).toHaveBeenCalledOnce())
    expect(h.juntar.mock.calls[0][1].trocas.map((t: { para: string; grupo: string }) => [t.para, t.grupo])).toEqual([["Presentes", "gerais"], ["Diversos", "cabos"], ["Diversos", "cabos"]])
  })

  it("nome final que já está no Clube não pergunta, mas avisa quando o cashback muda", async () => {
    h.carregar.mockResolvedValue(dados({ clube: clube() }))
    const janela = await abrirJanela()
    marcarAMao(janela, ["Mochilas"], "Cabos")
    expect(within(janela).queryByRole("combobox")).toBeNull()
    expect(within(janela).getByText("O cashback muda para parte dos produtos: “Cabos” fica em Cabos (3% a 7%).")).toBeTruthy()
    fireEvent.click(within(janela).getByRole("button", { name: "Confirmar mudança" }))
    await waitFor(() => expect(h.juntar).toHaveBeenCalledExactlyOnceWith("loja-a", { tipo: "categoria", trocas: [{ de: ["Mochilas"], para: "Cabos" }] }))
  })

  const abrirForm = async (titulo: string | null, nome: string) => {
    await abrirAba("Categorias e marcas")
    await screen.findByRole("button", { name: "Arrumar nomes" })
    fireEvent.click(titulo ? screen.getByTitle(titulo) : screen.getAllByRole("button", { name: "Novo" })[0])
    if (nome) fireEvent.change(screen.getByRole("textbox", { name: /^Nome/ }), { target: { value: nome } })
  }
  const campoGrupo = () => screen.getByRole<HTMLSelectElement>("combobox", { name: /^Grupo no Clube/ })
  const salvar = () => fireEvent.click(screen.getByRole("button", { name: "Salvar" }))

  it("Nova categoria: exige escolher e liga pelo nome que ficou gravado", async () => {
    h.carregar.mockResolvedValue(dados({ clube: clube() }))
    h.upsertCategoria.mockResolvedValue({ id: "c9", name: "Tripés" })
    await abrirForm(null, "tripés")
    salvar()
    await waitFor(() => expect(h.toastError).toHaveBeenCalledWith("Escolha o grupo do Clube ou “Sem cashback nem pontos”."))
    expect(h.upsertCategoria).not.toHaveBeenCalled()
    escolher(campoGrupo(), "gerais")
    salvar()
    await waitFor(() => expect(h.ligar).toHaveBeenCalledExactlyOnceWith("loja-a", { nome: "Tripés", grupo: "gerais" }))
    await waitFor(() => expect(h.toastSuccess).toHaveBeenCalledWith("Categoria cadastrada."))
  })

  it("Clube que não respondeu ao gravar: diz que a categoria ficou salva, mas fora do Clube", async () => {
    h.carregar.mockResolvedValue(dados({ clube: clube() }))
    h.upsertCategoria.mockResolvedValue({ id: "c9", name: "Tripés" })
    h.ligar.mockResolvedValue({ ok: false, message: "Não foi possível mudar o Clube agora. Tente de novo." })
    await abrirForm(null, "Tripés")
    escolher(campoGrupo(), "gerais")
    salvar()
    await waitFor(() => expect(h.toastError).toHaveBeenCalledWith(expect.stringContaining("A categoria foi salva, mas não entrou no Clube.")))
    expect(h.toastSuccess).not.toHaveBeenCalled()
  })

  it("só categoria de produto pergunta; marca, serviço e tag não", async () => {
    h.carregar.mockResolvedValue(dados({ clube: clube() }))
    await abrirForm(null, "Tripés")
    expect(campoGrupo()).toBeTruthy()
    fireEvent.change(screen.getByRole("combobox", { name: "Tipo" }), { target: { value: "servico" } })
    expect(screen.queryByRole("combobox", { name: /^Grupo no Clube/ })).toBeNull()
  })

  it("Editar: renomear leva o grupo de hoje; categoria fora do Clube pode entrar sem mudar o nome", async () => {
    h.carregar.mockResolvedValue(dados({ clube: clube({ nomes: { mochilas: "gerais" } }) }))
    await abrirForm("Editar Mochilas", "Mochilas e bolsas")
    expect(campoGrupo().value).toBe("gerais")
    salvar()
    await waitFor(() => expect(h.juntar).toHaveBeenCalledExactlyOnceWith("loja-a", { tipo: "categoria", trocas: [{ de: ["Mochilas"], para: "Mochilas e bolsas", grupo: "gerais" }] }))
    cleanup()
    h.upsertCategoria.mockResolvedValue({ id: "c1", name: "Eletrônicos" })
    await abrirForm("Editar Eletrônicos", "")
    expect(campoGrupo().value).toBe("sem")
    escolher(campoGrupo(), "cabos")
    salvar()
    await waitFor(() => expect(h.ligar).toHaveBeenCalledExactlyOnceWith("loja-a", { nome: "Eletrônicos", grupo: "cabos" }))
  })

  it("quem não cuida do Clube vê o aviso, sem a lista de grupos", async () => {
    h.carregar.mockResolvedValue(dados({ clube: clube({ podeLigar: false }) }))
    h.upsertCategoria.mockResolvedValue({ id: "c9", name: "Tripés" })
    await abrirForm(null, "Tripés")
    expect(screen.getByText(/ainda não está no Clube/)).toBeTruthy()
    expect(screen.queryByRole("combobox", { name: /^Grupo no Clube/ })).toBeNull()
    salvar()
    await waitFor(() => expect(h.upsertCategoria).toHaveBeenCalledOnce())
    expect(h.ligar).not.toHaveBeenCalled()
  })
})

describe("sugestões do que a loja já usa", () => {
  it("cargo do técnico: um toque preenche, e o rótulo continua ligado ao campo", async () => {
    await abrirAba("Técnicos")
    fireEvent.click(await screen.findByRole("button", { name: "Novo técnico" }))
    const cargo = screen.getByRole<HTMLInputElement>("textbox", { name: "Cargo" })
    const grupo = screen.getByRole("group", { name: "Cargos já usados" })
    fireEvent.click(within(grupo).getByRole("button", { name: "Atendente" }))
    expect(cargo.value).toBe("Atendente")
    fireEvent.change(cargo, { target: { value: "tec" } })
    expect(within(screen.getByRole("group", { name: "Cargos já usados" })).getAllByRole("button").map((b) => b.textContent)).toEqual(["Técnico"])
    fireEvent.click(screen.getByRole("button", { name: "Técnico" }))
    fireEvent.change(screen.getByRole("textbox", { name: /^Nome/ }), { target: { value: "Pessoa Três" } })
    fireEvent.click(screen.getByRole("button", { name: "Salvar" }))
    await waitFor(() => expect(h.upsertTecnico).toHaveBeenCalledWith("loja-a", expect.objectContaining({ name: "Pessoa Três", role: "Técnico" })))
  })
  it("marca e tipo do equipamento", async () => {
    await abrirAba("Equipamentos")
    fireEvent.click(await screen.findByRole("button", { name: "Novo equipamento" }))
    fireEvent.click(within(screen.getByRole("group", { name: "Marcas já usadas" })).getByRole("button", { name: "Samsung" }))
    fireEvent.click(within(screen.getByRole("group", { name: "Tipos já usados" })).getByRole("button", { name: "Celular" }))
    expect(screen.getByRole<HTMLInputElement>("textbox", { name: "Marca" }).value).toBe("Samsung")
    fireEvent.change(screen.getByRole("textbox", { name: /^Nome \/ Modelo/ }), { target: { value: "Galaxy A55" } })
    fireEvent.click(screen.getByRole("button", { name: "Salvar" }))
    await waitFor(() => expect(h.upsertEquipamentoModelo).toHaveBeenCalledWith("loja-a", expect.objectContaining({ name: "Galaxy A55", brand: "Samsung", type: "Celular" })))
  })
})
