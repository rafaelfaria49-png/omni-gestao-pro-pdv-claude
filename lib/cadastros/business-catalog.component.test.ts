// @vitest-environment jsdom
import React from "react"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react"
import { businessPresentation, resolveBusinessResource } from "@/lib/store-business-capabilities"
import { getEnterprisePermissions } from "@/lib/auth/enterprise-permissions"
import type { StoreCapabilitiesV1 } from "@/lib/capabilities-persistence-v1"

const h = vi.hoisted(() => ({
  storeId: "loja-a",
  dashboardStats: vi.fn(async (_storeId: string) => ({ kpis: [], saude: [] })),
  readProducts: vi.fn(async () => ({ produtos: [], total: 0 })),
  capabilities: { version: 1, business: { primaryBranch: "padaria" } } as StoreCapabilitiesV1,
  canConfigure: true,
  permitted: true,
  deviceCatalog: true,
  ready: true,
  hydrated: true,
  refresh: vi.fn(async () => {}),
  save: vi.fn(async (_patch: unknown) => {}),
  upsert: vi.fn(async (_id: string, _input: unknown, _opcoes?: { idempotencyKey?: string }) => ({ ok: true, id: "p-new" })),
  vestuarioStatus: vi.fn(async (_storeId: string) => ({ enabled: false })),
}))
vi.mock("@/lib/use-store-business", () => ({ useStoreBusiness: () => ({
  storeId: h.storeId, ready: h.ready, hydrated: h.hydrated, capabilities: h.capabilities, refresh: h.refresh,
  branch: h.capabilities.business?.primaryBranch ?? "assistencia", configured: true,
  permissions: { ...getEnterprisePermissions("ADMIN"), platformAuthority: false, workspace: { iaMestre: false, omniAgent: false }, modules: { ai: false, marketplace: false, service: h.permitted, deviceCatalog: h.permitted && h.deviceCatalog } },
  canConfigure: h.canConfigure, presentation: businessPresentation(h.capabilities), save: h.save,
  resource: (key: Parameters<typeof resolveBusinessResource>[1]) => resolveBusinessResource(h.capabilities, key, undefined, h.permitted),
}) }))
vi.mock("@/lib/auth/use-enterprise-permissions", () => ({ useEnterprisePermissions: () => ({ ...getEnterprisePermissions("ADMIN"), platformAuthority: false, workspace: { iaMestre: false, omniAgent: false }, modules: { ai: false, marketplace: false, service: h.permitted, deviceCatalog: h.permitted && h.deviceCatalog } }) }))
vi.mock("@/lib/loja-ativa", () => ({ useLojaAtiva: () => ({ lojaAtivaId: h.storeId }) }))
vi.mock("@/components/configuracoes-v3/hooks/use-toast", () => ({ useToast: () => ({ toast: vi.fn() }) }))
vi.mock("sonner", () => ({ toast: { error: vi.fn(), success: vi.fn() } }))
vi.mock("@/app/actions/produto-ficha", () => ({
  conferirProdutoExistente: vi.fn(async () => ({ ok: true, porCodigo: null, porSku: null })),
  carregarApoioFicha: vi.fn(async () => ({ fotosLigadas: false, iaLigada: false, fotos: [] })),
  removerFotoProduto: vi.fn(), definirCapaProduto: vi.fn(), escreverDescricaoProduto: vi.fn(),
}))
vi.mock("@/app/actions/produto-texto-livre", () => ({ interpretarProdutoTextoLivre: vi.fn() }))
vi.mock("@/app/actions/estoque", () => ({ getEstoqueResumo: vi.fn(async () => ({})) }))
vi.mock("@/app/actions/cadastro-nomes", () => ({ carregarNomesDaLoja: vi.fn(async () => ({ podeMudar: false, nomes: { categoria: [], marca: [], fornecedor: [], servico: [] }, feitas: [] })), juntarNomesDaLoja: vi.fn(), desfazerNomesDaLoja: vi.fn() }))
vi.mock("@/app/actions/cadastro-consultas", () => ({ buscarEmpresaPorCnpj: vi.fn(), buscarEnderecoPorCep: vi.fn() }))
vi.mock("@/app/actions/cadastro-clube", () => ({ carregarClubeDasCategorias: vi.fn(async () => null), ligarCategoriaAoClube: vi.fn() }))
vi.mock("@/app/actions/cadastros", () => ({
  listCategorias: vi.fn(async () => []), listMarcas: vi.fn(async () => []),
  listCategoriasMarcasUsadasEmProduto: vi.fn(async () => ({ categorias: [], marcas: [] })),
  upsertCategoria: vi.fn(), upsertMarca: vi.fn(), upsertProduto: h.upsert,
  lookupProdutoPorBarcodeLocal: vi.fn(), resolverCodigoBarras: vi.fn(),
  getCadastrosDashboardStats: h.dashboardStats,
  listEquipamentosModelos: vi.fn(), listClientesPaginado: vi.fn(), contarOrdensPorTecnico: vi.fn(), listFornecedores: vi.fn(),
  listProdutosPaginado: h.readProducts, listServicos: vi.fn(), listTecnicos: vi.fn(), listLogsAuditoriaCadastros: vi.fn(),
  upsertEquipamentoModelo: vi.fn(), upsertFornecedor: vi.fn(), upsertTecnico: vi.fn(), updateCliente: vi.fn(),
  upsertServico: vi.fn(), deleteProduto: vi.fn(), getUltimoBatchProdutos: vi.fn(),
}))
// Vestuário P02: Server Actions mockadas como as demais do HUB (o módulo real exige sessão/NextAuth).
vi.mock("@/app/actions/identificacao-etiquetas", () => ({ getIdentificacaoStatus: vi.fn(async () => ({ enabled: false })) }))
vi.mock("@/app/actions/vestuario-catalogo", () => ({
  getVestuarioCatalogoStatus: h.vestuarioStatus,
  listVestuarioCatalogo: vi.fn(async () => ({ ok: true, value: { grades: [], cores: [] } })),
  listVestuarioProdutosGrade: vi.fn(async () => ({ ok: true, value: { items: [], nextCursor: null } })),
  getVestuarioProdutoGrade: vi.fn(), createVestuarioGrade: vi.fn(), updateVestuarioGrade: vi.fn(), addVestuarioTamanho: vi.fn(),
  updateVestuarioTamanho: vi.fn(), reorderVestuarioTamanhos: vi.fn(), createVestuarioCor: vi.fn(), updateVestuarioCor: vi.fn(),
  reorderVestuarioCores: vi.fn(), createVestuarioProdutoGrade: vi.fn(), updateVestuarioProdutoGradeBase: vi.fn(),
  addVestuarioVariantes: vi.fn(), updateVestuarioVariante: vi.fn(),
}))
vi.mock("@/components/cadastros/lovable/components/cadastros/MovimentacaoEstoqueModal", () => ({ MovimentacaoEstoqueModal: () => null, HistoricoEstoqueGeralModal: () => null }))
vi.mock("@/components/cadastros/lovable/components/cadastros/ClienteEditor", () => ({ ClienteEditorDialog: () => null }))
vi.mock("@/components/cadastros/lovable/components/cadastros/ImportacaoHub", () => ({ ImportacaoHub: () => null }))
vi.mock("@/components/dashboard/estoque/produto-compatibilidade-aparelhos", () => ({
  emptyCompatibilidade: () => ({ models: [], aliases: [], status: "nao_verificado", types: [], notes: "" }),
  ProdutoCompatibilidadeAparelhos: () => React.createElement("p", null, "Editor de compatibilidade"),
}))
vi.mock("@/components/dashboard/estoque/produto-acessorios-config", () => ({
  ProdutoAcessoriosConfig: () => React.createElement("p", null, "Configuração de capinhas e películas"),
}))

import { toast } from "sonner"
import { ProductAIModal } from "@/components/cadastros/lovable/components/cadastros/produto-ia"
import { CadastrosHub } from "@/components/cadastros/lovable/components/cadastros/CadastrosHub"
import { BusinessResourcesCard } from "@/components/configuracoes-v3/features/settings/components/BusinessResourcesCard"

beforeEach(() => {
  h.capabilities = { version: 1, business: { primaryBranch: "padaria" } }
  h.permitted = true
  h.deviceCatalog = true
  h.canConfigure = true
  h.ready = true
  h.hydrated = true
  h.refresh.mockClear()
  h.storeId = "loja-a"
  h.dashboardStats.mockClear()
  h.upsert.mockReset().mockResolvedValue({ ok: true, id: "p-new" })
  h.readProducts.mockClear()
  h.save.mockClear()
  h.vestuarioStatus.mockReset().mockResolvedValue({ enabled: false })
  vi.stubGlobal("fetch", vi.fn(async () => ({ ok: true, json: async () => ({}) })))
})
afterEach(() => { cleanup(); vi.useRealTimers(); vi.unstubAllGlobals() })

function product(initial?: React.ComponentProps<typeof ProductAIModal>["initial"]) {
  return render(React.createElement(ProductAIModal, { open: true, onClose: vi.fn(), storeId: "loja-a", ...(initial ? { productId: "p-existing", initial } : {}) }))
}

describe("Cadastros adaptados por recursos e produto", () => {
  it("aguarda a unidade ativa para solicitar os indicadores do HUB", async () => {
    h.storeId = ""
    const view = render(React.createElement(CadastrosHub))
    expect(h.dashboardStats).not.toHaveBeenCalled()

    h.storeId = "loja-a"
    view.rerender(React.createElement(CadastrosHub))
    await waitFor(() => expect(h.dashboardStats).toHaveBeenCalledExactlyOnceWith("loja-a"))
  })

  it("padaria nova não renderiza aparelhos, exemplos de celulares ou técnicos", async () => {
    product()
    expect(await screen.findAllByPlaceholderText("Ex.: Pão francês")).toHaveLength(1)
    expect(document.body.textContent).not.toMatch(/capinhas|películas|equipamentos|compatibilidade com aparelhos/i)
    const placeholders = [...document.querySelectorAll("[placeholder]")].map((el) => el.getAttribute("placeholder")).join(" ")
    expect(placeholders).not.toMatch(/iphone|apple|celular|telas|película/i)
    expect(screen.getByText("Garantia (dias)")).toBeTruthy()
    expect(screen.getByText("NCM")).toBeTruthy()
  })
  it("audita também navegação, novo cadastro e atalhos do HUB", async () => {
    render(React.createElement(CadastrosHub))
    await screen.findByText("Padaria / Confeitaria")
    expect(screen.getByRole("link", { name: /configurar ramo/ }).getAttribute("href")).toContain("?sec=geral#ramo-recursos")
    fireEvent.click(screen.getByRole("button", { name: "Novo cadastro" }))
    expect(document.body.textContent).not.toMatch(/técnicos|novo técnico|equipamentos|modelo para OS|diagnóstico/i)
  })
  it("loja mista aplica seções só ao produto explicitamente escolhido", async () => {
    h.capabilities = { version: 1, business: { primaryBranch: "variedades" }, overrides: { "catalog.deviceCompatibility": true, "pdv.accessoryModelColor": true } }
    product()
    expect(screen.queryByText("Editor de compatibilidade")).toBeNull()
    expect(screen.queryByText("Configuração de capinhas e películas")).toBeNull()
    fireEvent.click(screen.getByRole("checkbox", { name: "Possui compatibilidade com aparelhos" }))
    expect(await screen.findByText("Editor de compatibilidade")).toBeTruthy()
    expect(screen.queryByText("Configuração de capinhas e películas")).toBeNull()
    fireEvent.click(screen.getByRole("checkbox", { name: "É um acessório para aparelhos" }))
    expect(screen.getByText("Configuração de capinhas e películas")).toBeTruthy()
  })
  it("alterar uma aplicação omite a aplicação que não foi tocada", async () => {
    h.capabilities = { version: 1, business: { primaryBranch: "variedades" }, overrides: { "catalog.deviceCompatibility": true, "pdv.accessoryModelColor": true } }
    product({ nome: "Misto" })
    fireEvent.click(screen.getByRole("checkbox", { name: "Possui compatibilidade com aparelhos" }))
    fireEvent.click(screen.getByRole("button", { name: "Salvar produto" }))
    await waitFor(() => expect(h.upsert).toHaveBeenCalledOnce())
    expect((h.upsert.mock.calls[0][1] as any).metadata.cadastroRecursos).toEqual({ compatibilidade: true })
  })
  it("grade alterada antes de ocultar o recurso não reenvia false ao salvar campos comuns", async () => {
    h.capabilities = { version: 1, business: { primaryBranch: "variedades" }, overrides: { "catalog.variants": true, "catalog.weight": true } }
    const props = { open: true, onClose: vi.fn(), storeId: "loja-a", productId: "existing", initial: { nome: "Misto", metadata: { comercial: { version: 1, modoVenda: "unidade", unidade: "UN", basePreco: "UN", gradePlanejada: true } } } }
    const ui = render(React.createElement(ProductAIModal, props))
    fireEvent.click(screen.getByRole("checkbox", { name: /Planejar grade/ }))
    h.capabilities = { ...h.capabilities, overrides: { "catalog.variants": false, "catalog.weight": true } }
    ui.rerender(React.createElement(ProductAIModal, props))
    expect(screen.queryByRole("checkbox", { name: /Planejar grade/ })).toBeNull()
    fireEvent.click(screen.getByRole("button", { name: "Salvar produto" }))
    await waitFor(() => expect(h.upsert).toHaveBeenCalledOnce())
    expect((h.upsert.mock.calls[0][1] as any).metadata).not.toHaveProperty("comercial")
  })
  it("categorias não expõem linhas de equipamentos quando assistência está desabilitada", async () => {
    render(React.createElement(CadastrosHub))
    fireEvent.click(screen.getByRole("button", { name: "Categorias e marcas" }))
    expect(await screen.findByText("Categorias de produtos")).toBeTruthy()
    expect(screen.queryByText("Linhas de equipamentos")).toBeNull()
  })
  it("compatibilidade para acessórios não abre cadastros de equipamentos de assistência", async () => {
    h.capabilities = { version: 1, business: { primaryBranch: "acessorios" } }
    render(React.createElement(CadastrosHub))
    await screen.findByText("Acessórios para aparelhos")
    expect(screen.queryByRole("button", { name: "Equipamentos" })).toBeNull()
    expect(screen.queryByRole("button", { name: "Técnicos" })).toBeNull()
  })
  it("assistência sem liberação de catálogo de aparelhos não oferece a aba Equipamentos", async () => {
    h.capabilities = { version: 1, business: { primaryBranch: "assistencia" } }
    h.deviceCatalog = false
    render(React.createElement(CadastrosHub))
    await screen.findByText("Assistência técnica")
    expect(screen.getByRole("button", { name: "Técnicos" })).toBeTruthy()
    expect(screen.queryByRole("button", { name: "Equipamentos" })).toBeNull()
  })
  it("vestuário: catálogo desligado não oferece a aba de grades nem a escolha de modalidade", async () => {
    h.capabilities = { version: 1, business: { primaryBranch: "moda" } }
    render(React.createElement(CadastrosHub))
    await waitFor(() => expect(h.vestuarioStatus).toHaveBeenCalledWith("loja-a"))
    expect(screen.queryByRole("button", { name: "Grades e variações" })).toBeNull()
  })
  it("vestuário: catálogo habilitado pelo servidor mostra a aba de grades da loja ativa", async () => {
    h.capabilities = { version: 1, business: { primaryBranch: "moda" } }
    h.vestuarioStatus.mockResolvedValue({ enabled: true })
    render(React.createElement(CadastrosHub))
    fireEvent.click(await screen.findByRole("button", { name: "Grades e variações" }))
    expect(await screen.findByText("Cadastro de grades e variações (cor × tamanho)")).toBeTruthy()
    expect(h.vestuarioStatus).toHaveBeenCalledWith("loja-a")
  })
  it("edição com seções ocultas omite configurações e preserva o patch", async () => {
    product({ nome: "Mercadoria", garantia: 60, metadata: {
      atributos: { modeloCompativel: "Modelo histórico", descricao: "Descrição" },
      catalogoAparelhos: { version: 1, deviceModelKeys: ["m1"] },
      acessorios: { version: 1, tipo: "capinha", exigeModelo: true, exigeCor: true, usaCoresPadrao: true },
    } })
    fireEvent.click(screen.getByRole("button", { name: "Salvar produto" }))
    await waitFor(() => expect(h.upsert).toHaveBeenCalledOnce())
    const payload = h.upsert.mock.calls[0][1] as Record<string, any>
    expect(payload).not.toHaveProperty("accessoryConfig")
    expect(payload).not.toHaveProperty("active")
    expect(payload.metadata).not.toHaveProperty("catalogoAparelhos")
    expect(payload.metadata).not.toHaveProperty("comercial")
    expect(payload.metadata.atributos ?? {}).not.toHaveProperty("modeloCompativel")
    expect(payload).not.toHaveProperty("garantia")
  })
  it("assistência existente reabre sua configuração pertinente", async () => {
    h.capabilities = { version: 1, business: { primaryBranch: "assistencia" } }
    product({ nome: "Peça", metadata: { atributos: { modeloCompativel: "Modelo A" }, acessorios: { version: 1, tipo: "capinha", exigeModelo: true, exigeCor: false, usaCoresPadrao: true } } })
    expect(await screen.findByText("Editor de compatibilidade")).toBeTruthy()
    expect(screen.getByText("Configuração de capinhas e películas")).toBeTruthy()
    expect(screen.getByDisplayValue("Modelo A")).toBeTruthy()
  })
  it("permissão negada mantém seções ocultas mesmo quando solicitadas", () => {
    h.permitted = false
    h.capabilities = { version: 1, business: { primaryBranch: "assistencia" } }
    product({ metadata: { atributos: { modeloCompativel: "A" } } })
    expect(screen.queryByText("Editor de compatibilidade")).toBeNull()
  })
  it("produto por peso permanece identificado e bloqueado após desativar recurso", () => {
    h.capabilities = { version: 1, business: { primaryBranch: "variedades" }, overrides: { "catalog.weight": false } }
    product({ nome: "Grãos", metadata: { comercial: { version: 1, modoVenda: "peso", unidade: "KG", basePreco: "KG" } } })
    expect((screen.getByRole("combobox", { name: "Forma de venda" }) as HTMLSelectElement).disabled).toBe(true)
    expect(screen.getByText(/Venda bloqueada até a integração/)).toBeTruthy()
  })
  it("declaração comercial inválida avisa e não envia unidade padrão ao salvar", async () => {
    product({ nome: "Histórico", metadata: { comercial: { version: 1, modoVenda: "unidade", unidade: "KG", basePreco: "KG" } } })
    expect(screen.getByRole("alert").textContent).toMatch(/Declaração comercial inválida.*Venda bloqueada/)
    expect(screen.queryByRole("combobox", { name: "Forma de venda" })).toBeNull()
    expect(screen.getByText("Precificação · base comercial a revisar")).toBeTruthy()
    expect(screen.getByLabelText("Preço venda (R$ — base a revisar)")).toBeTruthy()
    expect(screen.getByLabelText("Custo (R$ — base a revisar)")).toBeTruthy()
    expect(screen.queryByText(/valores por UN/)).toBeNull()
    expect(screen.queryByLabelText(/R\$ \/ UN/)).toBeNull()
    fireEvent.click(screen.getByRole("button", { name: "Salvar produto" }))
    await waitFor(() => expect(h.upsert).toHaveBeenCalledOnce())
    expect((h.upsert.mock.calls[0][1] as any).metadata).not.toHaveProperty("comercial")
  })
  it("variedades prepara peso sem exigir ramo padaria", async () => {
    h.capabilities = { version: 1, business: { primaryBranch: "variedades" }, overrides: { "catalog.weight": true } }
    product()
    fireEvent.change(screen.getByRole("textbox", { name: "Nome" }), { target: { value: "Grãos" } })
    fireEvent.change(screen.getByRole("combobox", { name: "Forma de venda" }), { target: { value: "peso" } })
    fireEvent.click(screen.getByRole("button", { name: "Salvar produto" }))
    await waitFor(() => expect(h.upsert).toHaveBeenCalledOnce())
    expect((h.upsert.mock.calls[0][1] as any).metadata.comercial).toEqual({ version: 1, modoVenda: "peso", unidade: "KG", basePreco: "KG" })
    expect(h.capabilities.business?.primaryBranch).toBe("variedades")
  })
})

describe("Editor oficial de configuração", () => {
  it("falha concluída exibe erro e permite recarregar sem oferecer edição", async () => {
    h.ready = false
    render(React.createElement(BusinessResourcesCard))
    expect(screen.getByRole("alert").textContent).toContain("Não foi possível carregar")
    expect(screen.queryByRole("combobox", { name: "Ramo principal" })).toBeNull()
    fireEvent.click(screen.getByRole("button", { name: "Tentar novamente" }))
    await waitFor(() => expect(h.refresh).toHaveBeenCalledOnce())
    expect(h.save).not.toHaveBeenCalled()
  })
  it("tentativa em andamento continua como carregamento", () => {
    h.ready = false; h.hydrated = false
    render(React.createElement(BusinessResourcesCard))
    expect(screen.getByRole("status").textContent).toContain("Carregando")
    expect(screen.queryByRole("alert")).toBeNull()
  })
  it("mudar preset envia só o ramo e preserva escolhas explícitas", async () => {
    h.capabilities = { version: 1, business: { primaryBranch: "assistencia" }, overrides: { "pdv.accessoryModelColor": true } }
    render(React.createElement(BusinessResourcesCard))
    fireEvent.change(screen.getByRole("combobox", { name: "Ramo principal" }), { target: { value: "padaria" } })
    expect((screen.getByRole("checkbox", { name: /Acessórios para aparelhos/ }) as HTMLInputElement).checked).toBe(true)
    fireEvent.click(screen.getByRole("button", { name: "Salvar ramo e recursos" }))
    await waitFor(() => expect(h.save).toHaveBeenCalledOnce())
    expect(h.save.mock.calls[0][0]).toEqual({ printerConfig: { capabilities: { version: 1, business: { primaryBranch: "padaria" } } } })
  })
  it("alternar override em objeto troca só enabled e preserva as demais propriedades", async () => {
    h.capabilities = { version: 1, business: { primaryBranch: "variedades" }, overrides: { "catalog.weight": { enabled: true, nota: "balcão" } } }
    render(React.createElement(BusinessResourcesCard))
    fireEvent.click(screen.getByRole("checkbox", { name: /Produtos por peso/ }))
    fireEvent.click(screen.getByRole("button", { name: "Salvar ramo e recursos" }))
    await waitFor(() => expect(h.save).toHaveBeenCalledOnce())
    expect(h.save.mock.calls[0][0]).toEqual({ printerConfig: { capabilities: { version: 1, business: {},
      overrides: { "catalog.weight": { enabled: false, nota: "balcão" } } } } })
  })
  it("marcar e desmarcar a mesma caixa não grava escolha explícita nova", () => {
    h.capabilities = { version: 1, business: { primaryBranch: "padaria" } }
    render(React.createElement(BusinessResourcesCard))
    const box = screen.getByRole("checkbox", { name: /Grade comercial/ })
    fireEvent.click(box)
    fireEvent.click(box)
    expect(screen.getAllByText("Sugestão do ramo").length).toBe(5)
    // IMEI + 9 recursos comerciais avançados + loyalty.hub (Fidelização HUB): todos só por ativação manual.
    expect(screen.getAllByText("Ativação manual").length).toBe(11)
    expect((screen.getByRole("button", { name: "Salvar ramo e recursos" }) as HTMLButtonElement).disabled).toBe(true)
  })
  it.each(["padaria", "assistencia", "acessorios"] as const)("%s: aparelhos por IMEI aparece desligado e como ativação manual, não como sugestão", (branch) => {
    h.capabilities = { version: 1, business: { primaryBranch: branch } }
    render(React.createElement(BusinessResourcesCard))
    const box = screen.getByRole("checkbox", { name: /Aparelhos por IMEI/ }) as HTMLInputElement
    expect(box.checked).toBe(false)
    const row = box.closest("label")!
    expect(row.textContent).toContain("Ativação manual")
    expect(row.textContent).not.toContain("Sugestão do ramo")
    expect(row.textContent).toMatch(/Desligado por padrão em todos os ramos/)
    // A explicação é descrição, não nome: o nome acessível continua curto.
    expect(screen.getByRole("checkbox", { name: /^Aparelhos por IMEI \(compra, venda e garantia\)\s*Ativação manual$/, description: /Desligado por padrão em todos os ramos/ })).toBe(box)
  })
  it("ligar aparelhos por IMEI grava só esse override explícito da unidade", async () => {
    h.capabilities = { version: 1, business: { primaryBranch: "assistencia" } }
    render(React.createElement(BusinessResourcesCard))
    const box = screen.getByRole("checkbox", { name: /Aparelhos por IMEI/ }) as HTMLInputElement
    fireEvent.click(box)
    expect(box.checked).toBe(true)
    expect(box.closest("label")!.textContent).toContain("Escolha explícita")
    fireEvent.click(screen.getByRole("button", { name: "Salvar ramo e recursos" }))
    await waitFor(() => expect(h.save).toHaveBeenCalledOnce())
    expect(h.save.mock.calls[0][0]).toEqual({ printerConfig: { capabilities: { version: 1, business: {},
      overrides: { "catalog.serializedDevices": true } } } })
  })
  it("agrupa recursos por tema, mostra N de M ativos e recolhe/expande o grupo", () => {
    h.capabilities = { version: 1, business: { primaryBranch: "assistencia" } }
    render(React.createElement(BusinessResourcesCard))
    expect(screen.getByRole("button", { name: /Vendas e atendimento/ })).toBeTruthy()
    expect(screen.getByRole("button", { name: /Assistência técnicas*1 de 2 ativos/ })).toBeTruthy()
    expect(screen.getByTestId("business-resources-total").textContent).toMatch(/^3 de 16 ativos$/)
    const trigger = screen.getByRole("button", { name: /Assistência técnicas*1 de 2 ativos/ })
    fireEvent.click(trigger)
    expect(screen.queryByRole("checkbox", { name: /^Assistência técnica/ })).toBeNull()
    fireEvent.click(trigger)
    expect(screen.getByRole("checkbox", { name: /^Assistência técnica/ })).toBeTruthy()
  })
  it("busca ignora acento e filtros separam ativos, desligados e em preparação", () => {
    h.capabilities = { version: 1, business: { primaryBranch: "assistencia" } }
    render(React.createElement(BusinessResourcesCard))
    fireEvent.change(screen.getByRole("searchbox", { name: "Buscar recurso" }), { target: { value: "assistencia tecnica" } })
    expect(screen.getByRole("checkbox", { name: /^Assistência técnica/ })).toBeTruthy()
    expect(screen.queryByRole("checkbox", { name: /Produtos por peso/ })).toBeNull()
    fireEvent.change(screen.getByRole("searchbox", { name: "Buscar recurso" }), { target: { value: "zzzz" } })
    expect(screen.getByText(/Nenhum recurso encontrado/)).toBeTruthy()
    fireEvent.change(screen.getByRole("searchbox", { name: "Buscar recurso" }), { target: { value: "" } })
    fireEvent.click(screen.getByRole("button", { name: "Em preparação" }))
    expect(screen.getByRole("checkbox", { name: /Produtos por peso/ })).toBeTruthy()
    expect(screen.queryByRole("checkbox", { name: /^Assistência técnica/ })).toBeNull()
    fireEvent.click(screen.getByRole("button", { name: "Ativos" }))
    expect(screen.getByRole("checkbox", { name: /^Assistência técnica/ })).toBeTruthy()
    expect(screen.queryByRole("checkbox", { name: /Aparelhos por IMEI/ })).toBeNull()
    fireEvent.click(screen.getByRole("button", { name: "Desligados" }))
    expect(screen.getByRole("checkbox", { name: /Aparelhos por IMEI/ })).toBeTruthy()
    expect(screen.queryByRole("checkbox", { name: /^Assistência técnica/ })).toBeNull()
  })
  it("recurso com dependência ligado sem a dependência mostra o que falta", () => {
    h.capabilities = { version: 1, business: { primaryBranch: "assistencia" }, overrides: { "commercial.refurbishment": true } }
    render(React.createElement(BusinessResourcesCard))
    const box = screen.getByRole("checkbox", { name: /Preparação para revenda/ })
    expect(box.getAttribute("aria-describedby")).toBeTruthy()
    expect(box.closest("label")!.textContent).toMatch(/Requer: Aparelhos por IMEI/)
  })
  it("venda retroativa: limite de dias é salvo como objeto pelo mesmo caminho de patch", async () => {
    h.capabilities = { version: 1, business: { primaryBranch: "assistencia" } }
    render(React.createElement(BusinessResourcesCard))
    expect(screen.queryByLabelText("Limite de dias retroativos")).toBeNull()
    fireEvent.click(screen.getByRole("checkbox", { name: /Venda retroativa/ }))
    const days = screen.getByLabelText("Limite de dias retroativos") as HTMLInputElement
    expect(days.value).toBe("30")
    fireEvent.change(days, { target: { value: "45" } })
    fireEvent.click(screen.getByRole("button", { name: "Salvar ramo e recursos" }))
    await waitFor(() => expect(h.save).toHaveBeenCalledOnce())
    expect(h.save.mock.calls[0][0]).toEqual({ printerConfig: { capabilities: { version: 1, business: {},
      overrides: { "sales.retroactive": { enabled: true, limiteDias: 45 } } } } })
  })
  it("venda retroativa: valor fora de 1..365 não entra no payload (grava só o liga)", async () => {
    h.capabilities = { version: 1, business: { primaryBranch: "assistencia" } }
    render(React.createElement(BusinessResourcesCard))
    const box = screen.getByRole("checkbox", { name: /Venda retroativa/ })
    fireEvent.click(box)
    const days = screen.getByLabelText("Limite de dias retroativos") as HTMLInputElement
    fireEvent.change(days, { target: { value: "400" } })
    expect(days.getAttribute("aria-invalid")).toBe("true")
    fireEvent.click(screen.getByRole("button", { name: "Salvar ramo e recursos" }))
    await waitFor(() => expect(h.save).toHaveBeenCalledOnce())
    expect(h.save.mock.calls[0][0]).toEqual({ printerConfig: { capabilities: { version: 1, business: {},
      overrides: { "sales.retroactive": true } } } })
  })
  it("ligar e desligar aparelhos por IMEI volta à ativação manual sem gravar nada", () => {
    render(React.createElement(BusinessResourcesCard))
    const box = screen.getByRole("checkbox", { name: /Aparelhos por IMEI/ })
    fireEvent.click(box)
    fireEvent.click(box)
    expect(box.closest("label")!.textContent).toContain("Ativação manual")
    expect((screen.getByRole("button", { name: "Salvar ramo e recursos" }) as HTMLButtonElement).disabled).toBe(true)
  })
  it("sem liberação do catálogo de aparelhos a opção de IMEI não é oferecida", () => {
    h.capabilities = { version: 1, business: { primaryBranch: "assistencia" } }
    h.deviceCatalog = false
    render(React.createElement(BusinessResourcesCard))
    expect(screen.queryByRole("checkbox", { name: /Aparelhos por IMEI/ })).toBeNull()
    // Controle positivo: o formulário renderizou e só os recursos de aparelho saíram.
    expect(screen.getByRole("checkbox", { name: /Produtos por peso/ })).toBeTruthy()
    expect(screen.getByRole("checkbox", { name: /Assistência técnica/ })).toBeTruthy()
    expect(screen.queryByRole("checkbox", { name: /Acessórios para aparelhos/ })).toBeNull()
  })
  it("escolha não salva de IMEI na loja A não vaza para a loja B", () => {
    const ui = render(React.createElement(BusinessResourcesCard))
    fireEvent.click(screen.getByRole("checkbox", { name: /Aparelhos por IMEI/ }))
    h.storeId = "loja-b"
    ui.rerender(React.createElement(BusinessResourcesCard))
    expect((screen.getByRole("checkbox", { name: /Aparelhos por IMEI/ }) as HTMLInputElement).checked).toBe(false)
    expect((screen.getByRole("button", { name: "Salvar ramo e recursos" }) as HTMLButtonElement).disabled).toBe(true)
    expect(h.save).not.toHaveBeenCalled()
  })
  it("exibe preparação com honestidade e desabilita edição sem permissão", () => {
    h.canConfigure = false
    render(React.createElement(BusinessResourcesCard))
    expect((screen.getByRole("combobox", { name: "Ramo principal" }) as HTMLSelectElement).disabled).toBe(true)
    expect(document.body.textContent).toMatch(/Venda fracionada.*indisponíveis/)
    expect(document.body.textContent).toMatch(/Estoque por combinação.*indisponíveis/)
  })
})

describe("Cadastro manual: números, patch e confirmação", () => {
  const input = (name: string | RegExp) => screen.getByLabelText(name) as HTMLInputElement
  const fill = (name: string | RegExp, value: string) => fireEvent.change(input(name), { target: { value } })
  const save = () => fireEvent.click(screen.getByRole("button", { name: "Salvar produto" }))
  const next = () => fireEvent.click(screen.getByRole("button", { name: "Salvar e cadastrar outro" }))

  it("padaria recolhe complementos e fiscal, identifica UN e foca o nome", () => {
    product()
    expect(screen.getByText("Fornecedor, garantia e tags").closest("details")?.open).toBe(false)
    expect(screen.getByText("Dados fiscais do produto").closest("details")?.open).toBe(false)
    expect(input("Código interno (SKU)").placeholder).toBe("Opcional")
    expect(screen.queryByText("Margem")).toBeNull()
    expect(input("Preço venda (R$ / UN)")).toBeTruthy()
    expect(document.activeElement).toBe(input("Nome"))
  })
  it("dinheiro brasileiro chega numérico; códigos e custo vazios são omitidos", async () => {
    product(); fill("Nome", "Bolo"); fill(/Preço venda/, "1.234,56"); save()
    await waitFor(() => expect(h.upsert).toHaveBeenCalledOnce())
    expect(h.upsert.mock.calls[0][1]).toMatchObject({ nome: "Bolo", preco: 1234.56, estoque: 0 })
    for (const key of ["custo", "sku", "barras", "garantia"]) expect(h.upsert.mock.calls[0][1]).not.toHaveProperty(key)
  })
  it.each([["Preço venda (R$ / UN)", "abc"], ["Custo (R$ / UN)", "NaN"], ["Preço venda (R$ / UN)", "Infinity"], ["Preço venda (R$ / UN)", "-1"], ["Estoque inicial", "1,5"], ["Estoque inicial", "1.5"]])("recusa %s = %s sem perder preenchimento", async (label, raw) => {
    product(); fill("Nome", "Pão"); fill(label, raw); next()
    await waitFor(() => expect(screen.getByRole("alert").textContent).toMatch(/inválido/))
    expect(input(label).value).toBe(raw); expect(input("Nome").value).toBe("Pão"); expect(h.upsert).not.toHaveBeenCalled()
  })
  it("zero explícito é enviado; preço vazio permanece omitido", async () => {
    product(); fill("Nome", "Pão sem preço"); fill(/Custo/, "0"); save()
    await waitFor(() => expect(h.upsert).toHaveBeenCalledOnce())
    expect(h.upsert.mock.calls[0][1]).toMatchObject({ custo: 0, estoque: 0 })
    expect(h.upsert.mock.calls[0][1]).not.toHaveProperty("preco")
  })
  it("rejeição confirmada mantém a ficha e permite corrigir", async () => {
    h.upsert.mockResolvedValueOnce({ ok: false, type: "VALIDATION_ERROR", message: "Produto já cadastrado nesta loja." } as never)
    product(); fill("Nome", "Bolo"); fill(/Preço venda/, "5,20"); next()
    await screen.findByRole("alert")
    expect(input("Nome").value).toBe("Bolo"); expect(input(/Preço venda/).value).toBe("5,20")
    await waitFor(() => expect((screen.getByRole("button", { name: "Salvar produto" }) as HTMLButtonElement).disabled).toBe(false))
  })
  it("duplo clique só envia uma vez; reset aguarda resposta e descarta id e dados específicos", async () => {
    let resolve!: (result: { ok: boolean; id: string }) => void
    h.upsert.mockImplementationOnce(() => new Promise((done) => { resolve = done }))
    product({ nome: "Primeiro", sku: "SKU-ANTERIOR", barras: "789123", preco: 5, custo: 2, estoque: 8, garantia: 90,
      metadata: { atributos: { descricao: "Detalhes anteriores" }, fiscal: { ncm: "39269090" } } })
    next(); next(); expect(h.upsert).toHaveBeenCalledOnce(); expect(input("Nome").value).toBe("Primeiro")
    resolve({ ok: true, id: "p-existing" })
    await waitFor(() => expect(input("Nome").value).toBe(""))
    // A ficha nova recebe o foco logo depois de aparecer: espera o foco, não só o campo vazio.
    await waitFor(() => expect(document.activeElement).toBe(input("Nome")))
    for (const label of ["Código interno (SKU)", "Código de barras", "Preço venda (R$ / UN)", "Custo (R$ / UN)", "Garantia (dias)", "Descrição", "NCM"]) expect(input(label).value).toBe("")
    expect(input("Estoque inicial").value).toBe("0"); expect(screen.getByRole("status").textContent).toContain("Primeiro foi salvo")
    fill("Nome", "Segundo"); save()
    await waitFor(() => expect(h.upsert).toHaveBeenCalledTimes(2))
    expect(h.upsert.mock.calls[1][1]).toMatchObject({ nome: "Segundo", estoque: 0, metadata: {} })
    for (const key of ["id", "barras", "sku", "garantia", "custo", "preco"]) expect(h.upsert.mock.calls[1][1]).not.toHaveProperty(key)
  })
  it("resposta perdida exige consulta sem retry e preserva o formulário", async () => {
    h.upsert.mockRejectedValueOnce(new Error("Resposta perdida"))
    product(); fill("Nome", "Talvez salvo"); next()
    await waitFor(() => expect(screen.getByRole("alert").textContent).toContain("pode ter sido gravado"))
    expect(input("Nome").value).toBe("Talvez salvo"); save(); expect(h.upsert).toHaveBeenCalledOnce()
    fireEvent.click(screen.getByRole("button", { name: "Verificar cadastro na loja" }))
    await waitFor(() => expect(h.readProducts).toHaveBeenCalledWith("loja-a", { q: "Talvez salvo", pageSize: 10 }))
    await screen.findByText(/Isso não confirma que a gravação falhou/); expect(h.upsert).toHaveBeenCalledOnce()
  })
  it.each(["loja", "fechar"])("resposta antiga não preenche ou fecha outra ficha (%s)", async (change) => {
    let resolve!: (result: { ok: boolean; id: string }) => void
    h.upsert.mockImplementationOnce(() => new Promise((done) => { resolve = done }))
    const onClose = vi.fn(), onSaved = vi.fn(), props = { open: true, onClose: vi.fn(), storeId: "loja-a" }
    const actual = { ...props, onClose, onSaved }
    const ui = render(React.createElement(ProductAIModal, actual))
    fill("Nome", "Antigo"); next()
    if (change === "loja") { h.storeId = "loja-b"; ui.rerender(React.createElement(ProductAIModal, { ...actual, storeId: "loja-b" })) }
    else { ui.rerender(React.createElement(ProductAIModal, { ...actual, open: false })); ui.rerender(React.createElement(ProductAIModal, actual)) }
    fill("Nome", "Novo rascunho"); resolve({ ok: true, id: "antigo" })
    await waitFor(() => expect(input("Nome").value).toBe("Novo rascunho"))
    expect(onClose).not.toHaveBeenCalled(); expect(onSaved).not.toHaveBeenCalled()
  })
  it("cada clique em salvar leva um número próprio; editar não leva", async () => {
    const chaves = () => h.upsert.mock.calls.map((call) => call[2]?.idempotencyKey)
    h.upsert.mockResolvedValueOnce({ ok: false, type: "VALIDATION_ERROR", message: "Revise o nome." } as never)
    const ui = product(); fill("Nome", "Bolo"); save()
    await screen.findByRole("alert")
    // O aviso aparece um instante antes de o botão voltar a aceitar clique.
    await waitFor(() => expect((screen.getByRole("button", { name: "Salvar produto" }) as HTMLButtonElement).disabled).toBe(false)); save()
    await waitFor(() => expect(h.upsert).toHaveBeenCalledTimes(2))
    for (const chave of chaves()) expect(chave).toMatch(/^[A-Za-z0-9.:_-]{8,160}$/)
    expect(new Set(chaves()).size).toBe(2)
    ui.unmount(); product({ nome: "Legado", preco: 5 }); fill(/Preço venda/, "6,00"); save()
    await waitFor(() => expect(h.upsert).toHaveBeenCalledTimes(3))
    expect(chaves()[2]).toBeUndefined()
  })

  describe("salvamento que não responde", () => {
    type Resposta = { ok: boolean; id?: string; type?: string; message?: string }
    let responder!: (r: Resposta) => void, cair!: (e: Error) => void
    const onClose = vi.fn(), onSaved = vi.fn()
    const passar = (ms: number) => act(async () => { await vi.advanceTimersByTimeAsync(ms) })
    const fecharNoX = () => fireEvent.click(screen.getByRole("button", { name: "Fechar cadastro" }))
    const DEMORA = /Está demorando mais que o normal/
    /** Quem usa a ficha a desmonta quando ela pede para fechar. */
    function Tela({ inicial }: { inicial?: { nome: string } }) {
      const [open, setOpen] = React.useState(true)
      return React.createElement(ProductAIModal, { open, storeId: "loja-a", onSaved, onClose: () => { onClose(); setOpen(false) }, ...(inicial ? { productId: "p-existing", initial: inicial } : {}) })
    }
    async function salvarSemResposta(inicial?: { nome: string }) {
      for (const f of [onClose, onSaved, toast.error, toast.success]) vi.mocked(f).mockClear()
      h.upsert.mockImplementationOnce(() => new Promise((resolve, reject) => { responder = resolve as never; cair = reject }))
      render(React.createElement(Tela, { inicial }))
      await act(async () => {})
      vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] })
      fill("Nome", "Bolo"); save()
      await passar(0)
      expect(h.upsert).toHaveBeenCalledOnce()
    }

    it("antes de 20 segundos não avisa nem fecha; depois avisa e deixa fechar", async () => {
      await salvarSemResposta()
      await passar(19_900)
      expect(screen.queryByText(DEMORA)).toBeNull()
      fecharNoX(); expect(onClose).not.toHaveBeenCalled()
      await passar(200)
      expect(screen.getByRole("alert").textContent).toMatch(/O produto ainda pode ser salvo.*confira a lista antes de cadastrar de novo/)
      expect(input("Nome").value).toBe("Bolo")
      save(); expect(h.upsert).toHaveBeenCalledOnce()
      fecharNoX(); expect(onClose).toHaveBeenCalledOnce()
      expect(screen.queryByRole("dialog")).toBeNull()
    })
    it("resposta que chega com o aviso aberto segue o caminho normal", async () => {
      await salvarSemResposta(); await passar(20_100)
      await act(async () => { responder({ ok: true, id: "p-new" }) })
      expect(toast.success).toHaveBeenCalledExactlyOnceWith("Produto salvo com sucesso.", { description: "Bolo" })
      expect(onClose).toHaveBeenCalledOnce(); expect(onSaved).toHaveBeenCalledOnce()
    })
    it("fechou na espera e gravou: avisa pelo nome e atualiza a lista", async () => {
      await salvarSemResposta(); await passar(20_100)
      fireEvent.click(screen.getByRole("button", { name: "Fechar a ficha" }))
      expect(toast.success).not.toHaveBeenCalled(); expect(onSaved).not.toHaveBeenCalled()
      await act(async () => { responder({ ok: true, id: "p-new" }) })
      expect(toast.success).toHaveBeenCalledExactlyOnceWith("Produto salvo com sucesso.", { description: "Bolo" })
      expect(onSaved).toHaveBeenCalledOnce(); expect(toast.error).not.toHaveBeenCalled()
    })
    it("fechou na espera e não gravou, ou ficou sem resposta: nunca anuncia sucesso", async () => {
      await salvarSemResposta(); await passar(20_100); fecharNoX()
      await act(async () => { responder({ ok: false, type: "VALIDATION_ERROR", message: "Preço inválido." }) })
      expect(toast.error).toHaveBeenCalledExactlyOnceWith("“Bolo” não foi salvo.", { description: "Preço inválido." })
      expect(onSaved).not.toHaveBeenCalled()
      cleanup(); vi.useRealTimers(); h.upsert.mockClear()
      await salvarSemResposta(); await passar(20_100); fecharNoX()
      await act(async () => { cair(new Error("Failed to fetch")) })
      expect(toast.error).toHaveBeenCalledExactlyOnceWith("Não foi possível confirmar se “Bolo” foi salvo.", { description: "Confira a lista antes de cadastrar de novo." })
      expect(toast.success).not.toHaveBeenCalled()
    })
    it("na edição o aviso fala das mudanças", async () => {
      await salvarSemResposta({ nome: "Legado" }); await passar(20_100)
      expect(screen.getByRole("alert").textContent).toMatch(/As mudanças ainda podem ser salvas/)
    })
  })
  it("editar só preço omite complementos e metadata não alterados", async () => {
    product({ nome: "Legado", sku: "S", barras: "789", garantia: 90, preco: 12.345, custo: 3,
      metadata: { fiscal: { ncm: "39269090", cest: "1700600", cst: "010" }, atributos: { descricao: "Original", tags: ["a"], modeloCompativel: "Modelo" }, desconhecido: true } })
    fill(/Preço venda/, "20,00"); save()
    await waitFor(() => expect(h.upsert).toHaveBeenCalledOnce())
    expect(h.upsert.mock.calls[0][1]).toEqual({ id: "p-existing", nome: "Legado", preco: 20, metadata: {} })
  })
})
