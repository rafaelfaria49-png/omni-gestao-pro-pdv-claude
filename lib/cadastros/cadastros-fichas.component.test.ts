// @vitest-environment jsdom
/** Fichas de fornecedor e de serviço: busca por CNPJ, repetidos, categoria nova e valores. */
import React from "react"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react"
import type { FornecedorDTO, ServicoDTO } from "@/app/actions/cadastros"

const h = vi.hoisted(() => ({
  cnpj: vi.fn(), upsertFornecedor: vi.fn(async () => ({ id: "f-new" })), upsertServico: vi.fn(async () => ({ id: "s-new" })),
  upsertCategoria: vi.fn(async (_loja: string, c: { name: string }) => ({ id: "c-new", name: c.name })), listCategorias: vi.fn(async () => [] as unknown[]),
  erro: vi.fn(), certo: vi.fn(), info: vi.fn(),
}))
vi.mock("@/app/actions/cadastro-consultas", () => ({ buscarEmpresaPorCnpj: h.cnpj }))
vi.mock("@/app/actions/cadastros", () => ({ upsertFornecedor: h.upsertFornecedor, upsertServico: h.upsertServico, upsertCategoria: h.upsertCategoria, listCategorias: h.listCategorias }))
vi.mock("sonner", () => ({ toast: { error: h.erro, success: h.certo, info: h.info } }))

import { FornecedorFicha } from "@/components/cadastros/lovable/components/cadastros/FornecedorFicha"
import { ServicoFicha } from "@/components/cadastros/lovable/components/cadastros/ServicoFicha"

const CNPJ = "11.222.333/0001-81"
const OUTRO_CNPJ = "11.444.777/0001-61"
const empresa = { ok: true, empresa: { razaoSocial: "EMPRESA SINTÉTICA LTDA", nomeFantasia: "Sintética Peças", endereco: "Rua A, 10, Centro, Itaí, SP", email: "contato@example.invalid", situacao: "Ativa" } }
const fornecedor = (over: Partial<FornecedorDTO> = {}): FornecedorDTO => ({
  id: "f1", nome: "Capas do Centro", razaoSocial: "", cnpj: CNPJ, contato: "—", whatsapp: "—", email: "—", endereco: "", produtos: "Capas", prazo: "5 dias", pagamento: "—", observacoes: "", alteradoEm: "—", status: "Ativo", ...over,
} as FornecedorDTO)
const servico = (over: Partial<ServicoDTO> = {}): ServicoDTO => ({
  id: "s1", nome: "Troca de tela", categoria: "Telas", tempo: "1 h", custo: 420, preco: 749.9, margem: 44, garantia: 90, termo: "", active: true, status: "Ativo", ...over,
} as ServicoDTO)

const valor = (rotulo: string | RegExp) => (screen.getByLabelText(rotulo) as HTMLInputElement).value
const escrever = (rotulo: string | RegExp, value: string) => fireEvent.change(screen.getByLabelText(rotulo), { target: { value } })
const clicar = (name: string) => fireEvent.click(screen.getByRole("button", { name }))

beforeEach(() => { vi.clearAllMocks(); h.cnpj.mockResolvedValue(empresa); h.listCategorias.mockResolvedValue([]) })
afterEach(cleanup)

describe("Ficha de fornecedor", () => {
  const abrir = (over: Partial<React.ComponentProps<typeof FornecedorFicha>> = {}) => {
    const props = { storeId: "loja-a", editing: null, fornecedores: [fornecedor()], onAbrirExistente: vi.fn(), onClose: vi.fn(), onSaved: vi.fn(), ...over }
    render(React.createElement(FornecedorFicha, props))
    return props
  }

  it("CNPJ preenche o que está vazio, mantém o digitado e grava só o que está na tela", async () => {
    abrir()
    escrever(/Nome fantasia/, "Meu apelido")
    escrever("CNPJ", "11444777000161")
    expect(valor("CNPJ")).toBe(OUTRO_CNPJ)
    clicar("Buscar empresa")
    expect(await screen.findByText("Achei a empresa e preenchi 3 campos.")).toBeTruthy()
    expect(h.cnpj).toHaveBeenCalledExactlyOnceWith("loja-a", "11444777000161")
    expect([valor(/Nome fantasia/), valor("Razão social"), valor("E-mail")]).toEqual(["Meu apelido", "EMPRESA SINTÉTICA LTDA", "contato@example.invalid"])
    escrever("Entrega em", "5")
    clicar("Salvar fornecedor")
    await waitFor(() => expect(h.upsertFornecedor).toHaveBeenCalledOnce())
    expect(h.upsertFornecedor).toHaveBeenCalledWith("loja-a", expect.objectContaining({ nome: "Meu apelido", cnpj: OUTRO_CNPJ, razaoSocial: "EMPRESA SINTÉTICA LTDA", prazo: "5 dias", active: true }))
  })
  it("Desfazer tira só o que a busca escreveu", async () => {
    abrir()
    escrever("CNPJ", OUTRO_CNPJ); clicar("Buscar empresa")
    await screen.findByText("Achei a empresa e preenchi 4 campos.")
    escrever("E-mail", "meu@example.invalid")
    clicar("Desfazer")
    expect([valor(/Nome fantasia/), valor("Razão social"), valor("E-mail")]).toEqual(["", "", "meu@example.invalid"])
  })
  it("CNPJ errado nem consulta; fonte fora do ar não trava o cadastro", async () => {
    abrir()
    escrever("CNPJ", "11444777000160"); clicar("Buscar empresa")
    expect(screen.getByText("Esse CNPJ não é válido. Confira os 14 números.")).toBeTruthy()
    expect(h.cnpj).not.toHaveBeenCalled()
    h.cnpj.mockRejectedValue(new Error("SYNTHETIC-RAW"))
    escrever("CNPJ", OUTRO_CNPJ); clicar("Buscar empresa")
    expect(await screen.findByText(/A busca de empresa não respondeu/)).toBeTruthy()
    expect(screen.queryByText(/SYNTHETIC-RAW/)).toBeNull()
    escrever(/Nome fantasia/, "À mão"); clicar("Salvar fornecedor")
    await waitFor(() => expect(h.upsertFornecedor).toHaveBeenCalledOnce())
  })
  it("resposta de um CNPJ que já foi trocado é descartada", async () => {
    let responder!: (v: unknown) => void
    h.cnpj.mockImplementationOnce(() => new Promise((r) => { responder = r }))
    abrir()
    escrever("CNPJ", OUTRO_CNPJ); clicar("Buscar empresa"); escrever("CNPJ", "")
    await act(async () => responder(empresa))
    expect(valor(/Nome fantasia/)).toBe("")
    expect(screen.queryByText(/Achei a empresa/)).toBeNull()
  })
  it("CNPJ repetido avisa de quem é, abre o cadastro e não deixa gravar outro", async () => {
    const p = abrir()
    escrever("CNPJ", CNPJ)
    expect(screen.getByRole("alert").textContent).toContain("Este CNPJ já é de Capas do Centro")
    clicar("Abrir cadastro")
    expect(p.onAbrirExistente).toHaveBeenCalledWith(expect.objectContaining({ id: "f1" }))
    escrever(/Nome fantasia/, "Outro nome"); clicar("Salvar fornecedor")
    expect(h.erro).toHaveBeenCalledWith(expect.stringContaining("Já existe o fornecedor “Capas do Centro”"))
    expect(h.upsertFornecedor).not.toHaveBeenCalled()
  })
  it("edição mostra o prazo em dias e não acusa o próprio CNPJ", async () => {
    abrir({ editing: fornecedor() })
    expect(valor("Entrega em")).toBe("5")
    expect(screen.queryByRole("alert")).toBeNull()
    clicar("Salvar fornecedor")
    await waitFor(() => expect(h.upsertFornecedor).toHaveBeenCalledWith("loja-a", expect.objectContaining({ id: "f1", prazo: "5 dias", contato: "" })))
  })
})

describe("Ficha de serviço", () => {
  const telas = { id: "c1", name: "Telas", type: "servico" as const, active: true }
  const abrir = (over: Partial<React.ComponentProps<typeof ServicoFicha>> = {}) => {
    const props = { storeId: "loja-a", editing: null, servicos: [servico()], categorias: [telas], onCategorias: vi.fn(), onClose: vi.fn(), onSaved: vi.fn(), ...over } as React.ComponentProps<typeof ServicoFicha>
    render(React.createElement(ServicoFicha, props))
    return props
  }
  const semNbsp = () => (document.body.textContent ?? "").replace(/\u00a0/g, " ")

  it("mostra quanto sobra e grava os números lidos em pt-BR", async () => {
    abrir()
    escrever("Nome do serviço", "Troca de bateria"); escrever("Categoria", "Telas")
    escrever(/Quanto custa para você/, "420"); escrever(/Quanto você cobra/, "749,90")
    expect(semNbsp()).toContain("R$ 329,90"); expect(semNbsp()).toContain("Margem 44,0%")
    fireEvent.click(screen.getByLabelText("45 min")); fireEvent.click(screen.getByLabelText("90 dias"))
    clicar("Salvar serviço")
    await waitFor(() => expect(h.upsertServico).toHaveBeenCalledOnce())
    expect(h.upsertServico).toHaveBeenCalledWith("loja-a", expect.objectContaining({ nome: "Troca de bateria", categoria: "Telas", tempo: "45 min", custo: 420, preco: 749.9, garantia: 90, active: true }))
  })
  it("valor que não é número é apontado no campo e nada é gravado", () => {
    abrir()
    escrever("Nome do serviço", "Limpeza"); escrever("Categoria", "Telas"); escrever(/Quanto você cobra/, "abc")
    clicar("Salvar serviço")
    expect(screen.getByText("Confira o preço. Use só números e vírgula, como 749,90.")).toBeTruthy()
    expect(document.activeElement).toBe(screen.getByLabelText(/Quanto você cobra/))
    expect(h.upsertServico).not.toHaveBeenCalled()
  })
  it("cria a categoria sem sair da ficha; igual a uma existente só é selecionada", async () => {
    h.listCategorias.mockResolvedValue([telas, { id: "c-new", name: "Baterias", type: "servico", active: true }])
    const p = abrir()
    escrever("Categoria", "__criar__"); escrever("Nova categoria", "TELAS"); clicar("Criar e usar")
    expect(h.upsertCategoria).not.toHaveBeenCalled(); expect(valor("Categoria")).toBe("Telas")
    escrever("Categoria", "__criar__"); escrever("Nova categoria", "Baterias"); clicar("Criar e usar")
    await waitFor(() => expect(h.upsertCategoria).toHaveBeenCalledWith("loja-a", { name: "Baterias", type: "servico", active: true }))
    await waitFor(() => expect(p.onCategorias).toHaveBeenCalledWith(expect.arrayContaining([expect.objectContaining({ name: "Baterias" })])))
  })
  it("mesmo nome na mesma categoria é barrado; tempo e garantia fora da lista continuam na edição", async () => {
    abrir()
    escrever("Nome do serviço", "TROCA  de tela"); escrever("Categoria", "Telas"); clicar("Salvar serviço")
    expect(h.erro).toHaveBeenCalledWith(expect.stringContaining("Já existe o serviço “Troca de tela”"))
    expect(h.upsertServico).not.toHaveBeenCalled()
    cleanup()
    abrir({ editing: servico({ tempo: "3 dias", garantia: 30 }) })
    expect([valor("Outro tempo médio"), valor("Garantia em dias")]).toEqual(["3 dias", "30"])
    clicar("Salvar serviço")
    await waitFor(() => expect(h.upsertServico).toHaveBeenCalledWith("loja-a", expect.objectContaining({ id: "s1", tempo: "3 dias", garantia: 30, preco: 749.9 })))
  })
})
