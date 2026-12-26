// @vitest-environment jsdom
/**
 * Listas do Cadastros HUB: a busca de clientes vai ao servidor, valores saem em reais, os
 * números são reais e todo botão visível faz o que diz.
 */
import React from "react"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react"
import { businessPresentation, resolveBusinessResource } from "@/lib/store-business-capabilities"
import { getEnterprisePermissions } from "@/lib/auth/enterprise-permissions"
import type { StoreCapabilitiesV1 } from "@/lib/capabilities-persistence-v1"

type Linha = Record<string, unknown>
const h = vi.hoisted(() => ({
  capabilities: { version: 1, business: { primaryBranch: "assistencia" } } as StoreCapabilitiesV1,
  loja: "loja-a" as string | null,
  toastError: vi.fn(),
  listClientesPaginado: vi.fn(),
  listProdutosPaginado: vi.fn(),
  listServicos: vi.fn(async () => [] as unknown[]),
  listFornecedores: vi.fn(async () => [] as unknown[]),
  listTecnicos: vi.fn(async () => [] as unknown[]),
  contarOrdensPorTecnico: vi.fn(async () => ({}) as Record<string, { abertas: number; entregues: number }>),
  listEquipamentosModelos: vi.fn(async () => [] as unknown[]),
  baixarPlanilha: vi.fn(async () => {}),
  painel: vi.fn(),
}))

const permissoes = () => ({ ...getEnterprisePermissions("ADMIN"), platformAuthority: false, workspace: { iaMestre: false, omniAgent: false }, modules: { ai: false, marketplace: true, service: true, deviceCatalog: true } })
vi.mock("@/lib/use-store-business", () => ({ useStoreBusiness: () => ({
  storeId: "loja-a", ready: true, hydrated: true, capabilities: h.capabilities, refresh: vi.fn(),
  branch: "assistencia", configured: true, permissions: permissoes(),
  canConfigure: true, presentation: businessPresentation(h.capabilities), save: vi.fn(),
  resource: (key: Parameters<typeof resolveBusinessResource>[1]) => resolveBusinessResource(h.capabilities, key, undefined, true),
}) }))
vi.mock("@/lib/auth/use-enterprise-permissions", () => ({ useEnterprisePermissions: () => permissoes() }))
vi.mock("@/lib/loja-ativa", () => ({ useLojaAtiva: () => ({ lojaAtivaId: h.loja }) }))
vi.mock("@/components/configuracoes-v3/hooks/use-toast", () => ({ useToast: () => ({ toast: vi.fn() }) }))
vi.mock("sonner", () => ({ toast: { error: h.toastError, success: vi.fn(), info: vi.fn() } }))
vi.mock("@/app/actions/produto-ficha", () => ({
  conferirProdutoExistente: vi.fn(), carregarApoioFicha: vi.fn(async () => ({ fotosLigadas: false, iaLigada: false, fotos: [] })),
  removerFotoProduto: vi.fn(), definirCapaProduto: vi.fn(), escreverDescricaoProduto: vi.fn(),
}))
vi.mock("@/app/actions/produto-texto-livre", () => ({ interpretarProdutoTextoLivre: vi.fn() }))
vi.mock("@/app/actions/estoque", () => ({ getEstoqueResumo: vi.fn(async () => null) }))
vi.mock("@/app/actions/cadastro-nomes", () => ({ carregarNomesDaLoja: vi.fn(async () => ({ podeMudar: false, nomes: { categoria: [], marca: [], fornecedor: [], servico: [] }, feitas: [] })), juntarNomesDaLoja: vi.fn(), desfazerNomesDaLoja: vi.fn() }))
vi.mock("@/app/actions/cadastro-consultas", () => ({ buscarEmpresaPorCnpj: vi.fn(), buscarEnderecoPorCep: vi.fn() }))
vi.mock("@/app/actions/cadastro-clube", () => ({ carregarClubeDasCategorias: vi.fn(async () => null), ligarCategoriaAoClube: vi.fn() }))
vi.mock("@/app/actions/cadastros", () => ({
  listCategorias: vi.fn(async () => []), listMarcas: vi.fn(async () => []),
  listCategoriasMarcasUsadasEmProduto: vi.fn(async () => ({ categorias: [], marcas: [] })),
  upsertCategoria: vi.fn(), upsertMarca: vi.fn(), upsertProduto: vi.fn(),
  lookupProdutoPorBarcodeLocal: vi.fn(), resolverCodigoBarras: vi.fn(),
  getCadastrosDashboardStats: h.painel.mockImplementation(async () => ({
    kpis: [{ label: "Clientes cadastrados", value: 1234, icon: "Users" }], saude: [],
    produtoAlerts: { estoqueBaixo: 0, semPreco: 0, semFornecedor: 0, margemBaixa: 0, prontosMarketplace: 0 },
    ia: { produtosProntosMarketplace: 0, produtosSemImagem: 0, anunciosPendentes: 0, duplicadosEncontrados: 0, produtosSemNcm: 0 },
  })),
  listEquipamentosModelos: h.listEquipamentosModelos, listClientesPaginado: h.listClientesPaginado,
  contarOrdensPorTecnico: h.contarOrdensPorTecnico, listFornecedores: h.listFornecedores,
  listProdutosPaginado: h.listProdutosPaginado, listServicos: h.listServicos, listTecnicos: h.listTecnicos,
  listLogsAuditoriaCadastros: vi.fn(async () => []),
  upsertEquipamentoModelo: vi.fn(), upsertFornecedor: vi.fn(), upsertTecnico: vi.fn(), updateCliente: vi.fn(),
  upsertServico: vi.fn(), deleteProduto: vi.fn(), getUltimoBatchProdutos: vi.fn(async () => null),
}))
vi.mock("@/app/actions/identificacao-etiquetas", () => ({ getIdentificacaoStatus: vi.fn(async () => ({ enabled: false })) }))
vi.mock("@/app/actions/vestuario-catalogo", () => ({ getVestuarioCatalogoStatus: vi.fn(async () => ({ enabled: false })) }))
vi.mock("@/components/cadastros/lovable/components/cadastros/MovimentacaoEstoqueModal", () => ({ MovimentacaoEstoqueModal: () => null, HistoricoEstoqueGeralModal: () => null }))
vi.mock("@/components/cadastros/lovable/components/cadastros/ClienteEditor", () => ({ ClienteEditorDialog: () => null }))
vi.mock("@/components/cadastros/lovable/components/cadastros/ImportacaoHub", () => ({ ImportacaoHub: () => null }))
vi.mock("@/lib/cadastros/planilha-cadastros", async (original) => ({ ...(await original<object>()), baixarPlanilha: h.baixarPlanilha }))

import { CadastrosHub } from "@/components/cadastros/lovable/components/cadastros/CadastrosHub"

const cliente = (id: string, nome: string, over: Linha = {}) => ({
  id, nome, tipo: "PF", telefone: "(14) 99999-0000", email: "", documento: "—", cidade: "Bauru", uf: "", endereco: "", observacoes: "",
  totalGasto: 1039.9, ultimaCompra: "10/03/2026", tags: [], tagsRaw: null, status: "Ativo", ...over,
})
const produto = (id: string, over: Linha = {}) => ({
  id, nome: `Produto ${id}`, sku: id, barras: "", categoria: "Capas", marca: "—", fornecedor: "—", estoque: 2, custo: 10, preco: 39.9,
  margem: 74.93, garantia: 0, status: "Ativo", metadata: null, ...over,
})
/** O Intl separa "R$" do número com espaço não separável. */
const semNbsp = (t: string | null | undefined) => (t ?? "").replace(/\u00a0/g, " ")

beforeEach(() => {
  vi.clearAllMocks()
  h.loja = "loja-a"
  h.listClientesPaginado.mockImplementation(async (_loja: string, o: { q?: string; page?: number }) =>
    o.q ? { clientes: [cliente("c900", "Zulmira Antiga")], total: 1, etiquetas: ["VIP"] }
      : { clientes: [cliente(`c${o.page}`, `Cliente página ${o.page}`)], total: 731, etiquetas: ["VIP"] })
  h.listProdutosPaginado.mockResolvedValue({ produtos: [produto("p1")], total: 1 })
  vi.stubGlobal("fetch", vi.fn(async () => ({ ok: true, json: async () => ({}) })))
})
afterEach(() => { cleanup(); vi.unstubAllGlobals() })

async function abrirAba(nome: string) {
  render(React.createElement(CadastrosHub))
  fireEvent.click(await screen.findByRole("button", { name: new RegExp(`^${nome}$`) }))
}
const ultimaConsulta = () => h.listClientesPaginado.mock.lastCall as [string, Linha]

describe("Clientes — loja inteira", () => {
  it("mostra o total da loja, valores em reais e troca de página no servidor", async () => {
    await abrirAba("Clientes")
    const linha = (await screen.findByText("Cliente página 1")).closest("tr") as HTMLElement
    expect(semNbsp(linha.textContent)).toContain("R$ 1.039,90")
    expect(screen.getByText("1 a 100 de 731 clientes")).toBeTruthy()
    fireEvent.click(screen.getByRole("button", { name: "Próxima página" }))
    expect(await screen.findByText("Cliente página 2")).toBeTruthy()
    expect(ultimaConsulta()[1]).toMatchObject({ page: 2, pageSize: 100 })
  })

  it("busca e filtros vão ao servidor e voltam para a primeira página", async () => {
    await abrirAba("Clientes")
    await screen.findByText("Cliente página 1")
    fireEvent.click(screen.getByRole("button", { name: "Próxima página" }))
    await screen.findByText("Cliente página 2")
    fireEvent.change(screen.getByPlaceholderText("Nome, telefone, CPF, CNPJ ou cidade"), { target: { value: "zulmira" } })
    expect(await screen.findByText("Zulmira Antiga")).toBeTruthy()
    expect(ultimaConsulta()).toEqual(["loja-a", expect.objectContaining({ q: "zulmira", page: 1 })])
    fireEvent.change(screen.getByLabelText("Etiqueta"), { target: { value: "VIP" } })
    await waitFor(() => expect(ultimaConsulta()[1]).toMatchObject({ page: 1, filters: { tipo: "todos", status: "todos", etiqueta: "VIP" } }))
    expect(screen.getByRole("button", { name: "Limpar filtros" })).toBeTruthy()
  })

  it("resposta atrasada de uma busca antiga não passa por cima da nova", async () => {
    let soltar: (v: unknown) => void = () => {}
    await abrirAba("Clientes")
    await screen.findByText("Cliente página 1")
    h.listClientesPaginado.mockImplementationOnce(() => new Promise((r) => { soltar = r }))
    const busca = screen.getByPlaceholderText("Nome, telefone, CPF, CNPJ ou cidade")
    fireEvent.change(busca, { target: { value: "zu" } })
    await waitFor(() => expect(ultimaConsulta()[1]).toMatchObject({ q: "zu" }))
    fireEvent.change(busca, { target: { value: "zulmira" } })
    await screen.findByText("Zulmira Antiga")
    soltar({ clientes: [cliente("velho", "Resultado velho")], total: 1, etiquetas: [] })
    await Promise.resolve()
    await waitFor(() => expect(screen.getByText("Zulmira Antiga")).toBeTruthy())
    expect(screen.queryByText("Resultado velho")).toBeNull()
  })

  it("falha mostra o erro e nunca diz que não há clientes; exportação não é oferecida", async () => {
    h.listClientesPaginado.mockResolvedValue({ clientes: [], total: 0, etiquetas: [], erro: "Não foi possível carregar os clientes." })
    await abrirAba("Clientes")
    expect((await screen.findByRole("alert")).textContent).toContain("Não foi possível carregar")
    expect(screen.queryByText(/Ainda não há clientes|Nada encontrado/)).toBeNull()
    expect(screen.queryByRole("button", { name: /Exportar/ })).toBeNull()
  })
})

describe("Produtos", () => {
  it("preço e margem em pt-BR, sem botões mortos, e a planilha leva todas as páginas do recorte", async () => {
    h.listProdutosPaginado.mockImplementation(async (_l: string, o: { page?: number; pageSize?: number }) => {
      const de = ((o.page ?? 1) - 1) * (o.pageSize ?? 100)
      return { produtos: Array.from({ length: Math.min(o.pageSize ?? 100, 250 - de) }, (_, i) => produto(`p${de + i}`)), total: 250 }
    })
    await abrirAba("Produtos")
    const linha = (await screen.findByText("Produto p0")).closest("tr") as HTMLElement
    expect(semNbsp(linha.textContent)).toContain("R$ 39,90")
    expect(linha.textContent).toContain("74,9%")
    expect(within(linha).queryByRole("button", { name: /Anúncio|Publicar/ })).toBeNull()
    fireEvent.click(screen.getByRole("button", { name: "Exportar" }))
    await waitFor(() => expect(h.baixarPlanilha).toHaveBeenCalledOnce())
    const [lista, , , linhas] = h.baixarPlanilha.mock.calls[0] as unknown as [string, string, unknown, unknown[]]
    expect([lista, linhas.length]).toEqual(["produtos", 250])
  })

  it("uma pendência por vez: a pílula filtra no servidor e o segundo toque volta para todos", async () => {
    h.painel.mockResolvedValueOnce({ produtoAlerts: { semPreco: 3, estoqueBaixo: 2, semFornecedor: 0, margemBaixa: 0 }, kpis: [], saude: [] })
      .mockResolvedValueOnce({ produtoAlerts: { semPreco: 3, estoqueBaixo: 2, semFornecedor: 0, margemBaixa: 0 }, kpis: [], saude: [] })
    await abrirAba("Produtos")
    const semPreco = await screen.findByRole("button", { name: /Sem preço/ })
    expect(semPreco.textContent).toContain("3")
    expect(screen.queryByRole("button", { name: /Sem fornecedor/ })).toBeNull()
    const filtros = () => (h.listProdutosPaginado.mock.lastCall as [string, { filters: Linha; comFoto?: boolean }])[1]
    expect(filtros().comFoto).toBe(true)
    fireEvent.click(semPreco)
    await waitFor(() => expect(filtros().filters).toMatchObject({ preco: "semPreco", estoque: "todos" }))
    fireEvent.click(screen.getByRole("button", { name: /Estoque baixo/ }))
    await waitFor(() => expect(filtros().filters).toMatchObject({ preco: "todos", estoque: "baixo" }))
    fireEvent.click(screen.getByRole("button", { name: /Estoque baixo/ }))
    await waitFor(() => expect(filtros().filters).toMatchObject({ preco: "todos", estoque: "todos" }))
  })

  it("filtra por um fornecedor da loja e diz o que falta em cada produto", async () => {
    h.listFornecedores.mockResolvedValue([{ id: "f1", nome: "Capas do Centro" }])
    h.listProdutosPaginado.mockResolvedValue({ total: 2, produtos: [
      produto("p1", { fornecedor: "Capas do Centro", foto: "https://example.invalid/f.webp" }),
      produto("p2", { preco: 0, fornecedor: "Capas do Centro", foto: null }),
    ] })
    await abrirAba("Produtos")
    const linha = (nome: string) => screen.getByText(nome).closest("tr") as HTMLElement
    await screen.findByText("Produto p1")
    expect(linha("Produto p1").textContent).toContain("Completo")
    expect(linha("Produto p2").textContent).toContain("Falta preço e foto")
    expect(within(linha("Produto p2")).getByRole("button", { name: "Pôr preço em Produto p2" })).toBeTruthy()
    await screen.findByRole("option", { name: "Capas do Centro" })
    fireEvent.change(screen.getByLabelText("Fornecedor"), { target: { value: "nome:Capas do Centro" } })
    await waitFor(() => expect((h.listProdutosPaginado.mock.lastCall as [string, { filters: Linha }])[1].filters).toMatchObject({ fornecedor: "todos", fornecedorNome: "Capas do Centro" }))
  })

  it("se uma página falha, avisa e não baixa planilha pela metade", async () => {
    await abrirAba("Produtos")
    await screen.findByText("Produto p1")
    h.listProdutosPaginado.mockResolvedValue({ produtos: [], total: 0, erroFiltros: { mensagem: "Não foi possível aplicar os filtros." } })
    fireEvent.click(screen.getByRole("button", { name: "Exportar" }))
    await waitFor(() => expect(h.toastError).toHaveBeenCalledWith("Não foi possível aplicar os filtros."))
    expect(h.baixarPlanilha).not.toHaveBeenCalled()
  })
})

describe("Serviços, fornecedores, técnicos e equipamentos", () => {
  it("serviços: valores em reais, filtros de verdade e planilha do que está na tela", async () => {
    const servico = (id: string, nome: string, over: Linha) => ({ id, nome, categoria: "Telas", tempo: "—", custo: 12.5, preco: 199.9, margem: 93.75, garantia: 90, termo: "", active: true, status: "Ativo", ...over })
    h.listServicos.mockResolvedValue([servico("s1", "Troca de tela", {}), servico("s2", "Limpeza", { categoria: "Geral", status: "Inativo", active: false })])
    await abrirAba("Serviços")
    await screen.findByText("Troca de tela")
    const tela = semNbsp(document.body.textContent)
    for (const t of ["R$ 199,90", "R$ 12,50", "93,8%"]) expect(tela).toContain(t)
    fireEvent.change(screen.getByLabelText("Categoria"), { target: { value: "Geral" } })
    expect(screen.queryByText("Troca de tela")).toBeNull()
    fireEvent.click(screen.getByRole("button", { name: "Exportar" }))
    await waitFor(() => expect(h.baixarPlanilha).toHaveBeenCalledWith("servicos", "Serviços", expect.anything(), [expect.objectContaining({ id: "s2" })]))
    fireEvent.change(screen.getByLabelText("Situação"), { target: { value: "Ativo" } })
    expect(screen.getByText(/Nada encontrado em serviços/)).toBeTruthy()
    fireEvent.click(screen.getByRole("button", { name: "Limpar filtros" }))
    expect(screen.getByText("Troca de tela")).toBeTruthy()
    expect(screen.getByText("Limpeza")).toBeTruthy()
  })

  it("fornecedores: aparece o que ele fornece, sem data que não é de compra", async () => {
    const f = (id: string, nome: string, cnpj: string) => ({ id, nome, razaoSocial: "", cnpj, contato: "—", whatsapp: "—", email: "—", endereco: "", produtos: "Capas e películas", prazo: "—", pagamento: "—", observacoes: "", alteradoEm: "02/12/2026", status: "Ativo" })
    h.listFornecedores.mockResolvedValue([f("f1", "Com Documento", "11.222.333/0001-81"), f("f2", "Sem Documento", "—")])
    await abrirAba("Fornecedores")
    await screen.findByText("Com Documento")
    expect(screen.queryByText("Última compra")).toBeNull()
    expect(screen.getAllByText("Capas e películas")).toHaveLength(2)
    expect(screen.queryByRole("button", { name: /Exportar/ })).toBeNull()
    fireEvent.change(screen.getByLabelText("CNPJ"), { target: { value: "sem" } })
    expect(screen.queryByText("Com Documento")).toBeNull()
    expect(screen.getByText("Sem Documento")).toBeTruthy()
  })

  it("técnicos: ordens reais; se a contagem falhar mostra traço, nunca zero inventado", async () => {
    const t = { id: "t1", name: "José", email: "", phone: "", role: "Técnico", specialty: "", commissionPercent: 7.5, active: true }
    h.listTecnicos.mockResolvedValue([t])
    h.contarOrdensPorTecnico.mockResolvedValue({ t1: { abertas: 4, entregues: 17 } })
    await abrirAba("Técnicos")
    expect((await screen.findByText("17")).previousElementSibling?.textContent).toBe("OS entregues")
    expect(screen.getByText("4").previousElementSibling?.textContent).toBe("OS abertas")
    expect(screen.getByText("Comissão 7,5%")).toBeTruthy()
    cleanup()
    h.contarOrdensPorTecnico.mockRejectedValue(new Error("x"))
    await abrirAba("Técnicos")
    await screen.findByText("José")
    expect(screen.getByText("OS abertas").nextElementSibling?.textContent).toBe("—")
  })

  it("equipamentos: sem promessa de recurso que não existe", async () => {
    h.listEquipamentosModelos.mockResolvedValue([{ id: "e1", name: "Galaxy A54", brand: "Samsung", type: "Celular", year: 2023, averageRepairTime: "", active: true, compatibleParts: [], commonDefects: [], recommendedChecklist: [] }])
    await abrirAba("Equipamentos")
    await screen.findByText("Galaxy A54")
    expect(screen.queryByText(/diagnóstico IA|Marketing|Base IA/i)).toBeNull()
    for (const b of screen.getAllByRole("button")) expect(b.getAttribute("title") ?? "").not.toMatch(/em breve/i)
  })
})

describe("Painel inicial", () => {
  it("mostra o número sem variação inventada", async () => {
    render(React.createElement(CadastrosHub))
    expect(await screen.findByText("1.234")).toBeTruthy()
    expect(screen.queryByText("+0")).toBeNull()
  })
})

describe("Enquanto a loja não é conhecida", () => {
  it.each([
    ["Clientes", () => h.listClientesPaginado],
    ["Produtos", () => h.listProdutosPaginado],
    ["Fornecedores", () => h.listFornecedores],
  ])("%s espera a loja antes de consultar o servidor", async (aba, consulta) => {
    h.loja = null
    const { rerender } = render(React.createElement(CadastrosHub))
    fireEvent.click(await screen.findByRole("button", { name: aba }))
    expect(screen.getByText("Carregando dados da unidade…")).toBeTruthy()
    expect(consulta()).not.toHaveBeenCalled()
    h.loja = "loja-a"
    rerender(React.createElement(CadastrosHub))
    await waitFor(() => expect(consulta()).toHaveBeenCalled())
    expect(consulta().mock.calls.map(([loja]: unknown[]) => loja)).not.toContain("")
    expect(screen.queryByText("Carregando dados da unidade…")).toBeNull()
  })
})
