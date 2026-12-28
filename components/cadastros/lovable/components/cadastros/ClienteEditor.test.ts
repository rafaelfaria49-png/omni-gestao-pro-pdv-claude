// @vitest-environment jsdom
import React from "react"
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import type { ClientTextSuggestion } from "@/lib/cadastros/natural-text/cliente-types"
import type { ClienteDTO } from "@/app/actions/cadastros"

type Interpretation = { ok: true; sugestao: ClientTextSuggestion } | { ok: false; message: string }
const h = vi.hoisted(() => ({
  conferir: vi.fn(async (..._: unknown[]): Promise<unknown> => ({ ok: true, cliente: null })),
  cep: vi.fn(async (..._: unknown[]): Promise<unknown> => ({ ok: false, motivo: "indisponivel", message: "sem rede no teste" })),
  extras: vi.fn(async (..._: unknown[]): Promise<unknown> => ({ ok: false })),
  interpret: vi.fn<(store: string, text: string, source: string) => Promise<Interpretation>>(),
  save: vi.fn<(...args: unknown[]) => Promise<{ ok: true; id: string } | { ok: false; message: string }>>(),
}))
vi.mock("@/app/actions/cadastros", () => ({ conferirTelefoneCliente: h.conferir, lerExtrasCliente: h.extras }))
vi.mock("@/app/actions/cadastro-consultas", () => ({ buscarEnderecoPorCep: h.cep }))
vi.mock("@/app/actions/cliente-texto-livre", () => ({ interpretarClienteTextoLivre: h.interpret, salvarClienteRevisado: h.save }))
import { interpretarTextoCliente } from "@/lib/cadastros/natural-text/cliente"
import { EXTRAS_VAZIOS } from "@/lib/cadastros/client-extras"
import { ClienteEditor, ClienteEditorDialog } from "./ClienteEditor"
import { createFakeLocalSpeech } from "@/lib/cadastros/voice-capture/__fixtures__/fake-local-speech"
import { CLIENT_VOICE_POLICY } from "@/lib/cadastros/voice-capture/cliente"

/** Resolve no próprio commit em que o elemento surge, antes do flush assíncrono dos efeitos passivos:
 * reproduz de forma determinística o clique humano que chega logo após o carregamento. */
function atCommit<T extends Element>(find: () => T | null): Promise<T> {
  const now = find()
  if (now) return Promise.resolve(now)
  return new Promise((resolve) => {
    const mo = new MutationObserver(() => { const el = find(); if (el) { mo.disconnect(); resolve(el) } })
    mo.observe(document.body, { subtree: true, childList: true, attributes: true })
  })
}
const props = () => ({ storeId: "loja-a", editing: null, onClose: vi.fn(), onSaved: vi.fn() })
const click = (name: string) => fireEvent.click(screen.getByRole("button", { name }))
/** O campo de texto fica atrás de "Colar texto"; o ditado o abre sozinho. */
function descricao() {
  if (!screen.queryByLabelText("Descreva o novo cliente")) click("Colar texto")
  return screen.getByLabelText("Descreva o novo cliente") as HTMLTextAreaElement
}
/** O botão já aparece enquanto o suporte é conferido; só vale depois de ligado. */
const botaoVozLigado = () => screen.queryAllByRole("button", { name: "Falar o cliente" }).find((b) => !b.hasAttribute("disabled")) ?? null
const vozPronta = () => waitFor(() => { const b = botaoVozLigado(); if (!b) throw new Error("voz ainda não pronta"); return b })
const edit = (label: string, value: string) => fireEvent.change(label === "Descreva o novo cliente" ? descricao() : screen.getByLabelText(label), { target: { value } })
async function suggest(text = "Novo cliente Lia de Teste, telefone 14999998888, mora em Itaí") {
  edit("Descreva o novo cliente", text)
  click("Interpretar texto")
  await screen.findByLabelText("Sugestão: Nome")
}
beforeEach(() => {
  vi.clearAllMocks()
  vi.stubGlobal("React", React)
  h.interpret.mockImplementation(async (_, text) => ({ ok: true, sugestao: interpretarTextoCliente(text) }))
  h.save.mockResolvedValue({ ok: true, id: "synthetic" })
  h.conferir.mockResolvedValue({ ok: true, cliente: null })
})
afterEach(() => { cleanup(); vi.useRealTimers(); localStorage.clear(); sessionStorage.clear(); window.history.replaceState(null, "", "/"); vi.unstubAllGlobals() })

describe("campos da ficha completa", () => {
  const lia = (): ClienteDTO => ({ id: "c1", nome: "Lia de Teste", tipo: "PF", telefone: "(14) 99999-8888", email: "", documento: "—", cidade: "Itaí", uf: "", endereco: "", observacoes: "", totalGasto: 0, ultimaCompra: "—", tags: ["Atacado"], tagsRaw: null, status: "Ativo" })
  const guardados = { ...EXTRAS_VAZIOS, rgIe: "12.345", nascimento: "1990-04-02", permiteFiado: true, limiteCredito: 500, carteiraPadrao: "banco-itau", tecnicoResponsavel: "Paulo" }
  const opcoes = { tecnicos: ["Ana"], carteiras: [{ id: "k1", nome: "PagBank" }] }
  const valor = (rotulo: string) => (screen.getByLabelText(rotulo) as HTMLInputElement).value
  const salvar = async () => { fireEvent.click(screen.getByRole("checkbox")); click("Salvar cliente"); await waitFor(() => expect(h.save).toHaveBeenCalledOnce()) }

  it("mostra o que está gravado e devolve igual quando ninguém mexe", async () => {
    h.extras.mockResolvedValueOnce({ ok: true, extras: guardados, tags: ["Atacado", "VIP"], opcoes })
    render(React.createElement(ClienteEditor, { ...props(), editing: lia() }))
    await screen.findByLabelText("RG")
    expect(h.extras).toHaveBeenCalledWith("loja-a", "c1")
    expect([valor("RG"), valor("Data de nascimento"), valor("Limite de crédito"), valor("Etiquetas")]).toEqual(["12.345", "1990-04-02", "500,00", "Atacado, VIP"])
    // Conta e técnico que saíram das opções da loja continuam escolhidos.
    expect([valor("Conta para receber"), valor("Técnico responsável")]).toEqual(["banco-itau", "Paulo"])
    await salvar()
    expect(h.save).toHaveBeenCalledWith("loja-a", "c1", expect.objectContaining({ tags: "Atacado, VIP" }), true, guardados)
  })
  it("cada campo novo chega na gravação", async () => {
    h.extras.mockResolvedValueOnce({ ok: true, extras: EXTRAS_VAZIOS, tags: [], opcoes })
    render(React.createElement(ClienteEditor, props()))
    await waitFor(() => expect(screen.getByRole("option", { name: "Ana" })).toBeTruthy())
    const campos: [string, string][] = [["Nome", "Lia de Teste"], ["RG", "9"], ["Data de nascimento", "1991-05-06"], ["Gênero", "Outro"], ["WhatsApp, se for outro número", "14988887777"], ["Segundo telefone", "1437610000"],
      ["Complemento", "Fundos"], ["Ponto de referência", "Padaria"], ["Limite de crédito", "1.250,50"], ["Conta para receber", "k1"], ["Observação financeira", "Dia 10"], ["De onde veio", "Google"], ["Técnico responsável", "Ana"]]
    for (const [rotulo, v] of campos) edit(rotulo, v)
    fireEvent.blur(screen.getByLabelText("WhatsApp, se for outro número"))
    for (const nome of ["Pode comprar fiado", "Cliente VIP"]) fireEvent.click(within(screen.getByRole("group", { name: nome })).getByLabelText("Sim"))
    fireEvent.click(screen.getByLabelText("Inadimplente"))
    expect(valor("Etiquetas")).toBe("VIP, Inadimplente")
    await salvar()
    expect(h.save).toHaveBeenCalledWith("loja-a", null, expect.objectContaining({ tags: "VIP, Inadimplente" }), true, {
      rgIe: "9", nascimento: "1991-05-06", genero: "Outro", whatsapp: "(14) 98888-7777", telefoneSecundario: "1437610000", complemento: "Fundos", referencia: "Padaria",
      permiteFiado: true, limiteCredito: 1250.5, carteiraPadrao: "k1", obsFinanceiras: "Dia 10", origem: "Google", tecnicoResponsavel: "Ana",
    })
  })
  it("sem conseguir ler os dados, avisa e não manda nada que apague", async () => {
    render(React.createElement(ClienteEditor, { ...props(), editing: lia() }))
    await screen.findByText(/Não deu para carregar complemento/)
    expect(screen.queryByLabelText("RG")).toBeNull()
    await salvar()
    expect(h.save).toHaveBeenCalledWith("loja-a", "c1", expect.anything(), true, undefined)
  })
  it("limite escrito errado não salva", async () => {
    render(React.createElement(ClienteEditor, props()))
    edit("Nome", "Lia de Teste"); edit("Limite de crédito", "quinhentos")
    fireEvent.click(screen.getByRole("checkbox")); click("Salvar cliente")
    expect(await screen.findByText("Confira o limite de crédito.")).toBeTruthy()
    expect(h.save).not.toHaveBeenCalled()
  })
})

describe("HUB real client editor: human review and temporary capture", () => {
  it("reviews/corrects, applies, then saves only after explicit confirmation", async () => {
    const p = props(); render(React.createElement(ClienteEditor, p))
    await suggest()
    expect(h.save).not.toHaveBeenCalled()
    expect((screen.getByLabelText("Nome") as HTMLInputElement).value).toBe("")
    edit("Sugestão: Nome", "Lia Corrigida de Teste")
    click("Aplicar aos campos vazios")
    expect((screen.getByLabelText("Nome") as HTMLInputElement).value).toBe("Lia Corrigida de Teste")
    expect((screen.getByLabelText("Telefone ou WhatsApp") as HTMLInputElement).value).toBe("(14) 99999-8888")
    expect(screen.getByRole("button", { name: "Salvar cliente" }).hasAttribute("disabled")).toBe(true)
    fireEvent.click(screen.getByRole("checkbox"))
    edit("Cidade", "Cidade de Teste")
    expect((screen.getByRole("checkbox") as HTMLInputElement).checked).toBe(false)
    fireEvent.click(screen.getByRole("checkbox"))
    click("Salvar cliente")
    await waitFor(() => expect(h.save).toHaveBeenCalledOnce())
    expect(h.save).toHaveBeenCalledWith("loja-a", null, expect.objectContaining({ nome: "Lia Corrigida de Teste", cidade: "Cidade de Teste", documento: "" }), true, EXTRAS_VAZIOS)
    expect(JSON.stringify(h.save.mock.calls)).not.toContain("Novo cliente")
    await waitFor(() => expect(p.onSaved).toHaveBeenCalledOnce())
  })
  it("preserves manual data and does not apply ambiguous documents", async () => {
    render(React.createElement(ClienteEditor, props()))
    edit("Nome", "Operador de Teste")
    await suggest("Nome Lia de Teste, CPF 11111111111")
    click("Aplicar aos campos vazios")
    expect((screen.getByLabelText("Nome") as HTMLInputElement).value).toBe("Operador de Teste")
    expect((screen.getByLabelText("CPF") as HTMLInputElement).value).toBe("")
    expect(h.save).not.toHaveBeenCalled()
  })
  it("cancels and discards without writing, including a response arriving after discard", async () => {
    let resolve!: (value: Interpretation) => void
    h.interpret.mockImplementation(() => new Promise((r) => { resolve = r }))
    const p = props(); render(React.createElement(ClienteEditor, p))
    edit("Descreva o novo cliente", "Lia de Teste"); click("Interpretar texto")
    click("Descartar sugestões")
    await act(async () => resolve({ ok: true, sugestao: interpretarTextoCliente("Lia de Teste") }))
    expect(screen.queryByLabelText("Sugestão: Nome")).toBeNull()
    click("Cancelar")
    expect(p.onClose).toHaveBeenCalledOnce(); expect(h.save).not.toHaveBeenCalled()
  })
  it("invalidates old requests on text change and accepts only the newest response", async () => {
    const pending: ((value: Interpretation) => void)[] = []
    h.interpret.mockImplementation(() => new Promise((r) => pending.push(r)))
    render(React.createElement(ClienteEditor, props()))
    edit("Descreva o novo cliente", "Primeira de Teste"); click("Interpretar texto")
    edit("Descreva o novo cliente", "Segunda de Teste"); click("Interpretar texto")
    await act(async () => pending[1]({ ok: true, sugestao: interpretarTextoCliente("Segunda de Teste") }))
    await act(async () => pending[0]({ ok: true, sugestao: interpretarTextoCliente("Primeira de Teste") }))
    expect((screen.getByLabelText("Sugestão: Nome") as HTMLInputElement).value).toBe("Segunda de Teste")
  })
  it("clears capture and ignores late results when the HUB switches stores", async () => {
    let resolve!: (value: Interpretation) => void
    h.interpret.mockImplementation(() => new Promise((r) => { resolve = r }))
    const p = props(); const view = render(React.createElement(ClienteEditor, { ...p, key: "loja-a" }))
    edit("Descreva o novo cliente", "Lia de Teste"); click("Interpretar texto")
    view.rerender(React.createElement(ClienteEditor, { ...p, key: "loja-b", storeId: "loja-b" }))
    await act(async () => resolve({ ok: true, sugestao: interpretarTextoCliente("Lia de Teste") }))
    expect(descricao().value).toBe("")
    expect(screen.queryByLabelText("Sugestão: Nome")).toBeNull()
    expect(h.save).not.toHaveBeenCalled()
  })
  it("blocks invalid human corrections and displays duplicate refusal without automatically merging", async () => {
    render(React.createElement(ClienteEditor, props()))
    edit("Nome", "Lia de Teste"); edit("CPF", "11111111111")
    fireEvent.click(screen.getByRole("checkbox")); click("Salvar cliente")
    expect(h.save).not.toHaveBeenCalled()
    expect(screen.getByText(/CPF\/CNPJ inválido/)).toBeTruthy()
    edit("CPF", "52998224725")
    h.save.mockResolvedValueOnce({ ok: false, message: "Conflito de identidade nesta loja. Operação bloqueada." })
    fireEvent.click(screen.getByRole("checkbox")); click("Salvar cliente")
    await screen.findByText("Conflito de identidade nesta loja. Operação bloqueada.")
    expect(h.save).toHaveBeenCalledOnce()
    expect((screen.getByRole("checkbox") as HTMLInputElement).checked).toBe(false)
  })
  it("query/storage flags cannot turn generic (possibly remote) speech engines into voice capture", () => {
    const speech = vi.fn(), prefixedSpeech = vi.fn(), microphone = vi.fn(), permission = vi.fn(), devices = vi.fn()
    vi.stubGlobal("isSecureContext", true)
    vi.stubGlobal("SpeechRecognition", speech)
    vi.stubGlobal("webkitSpeechRecognition", prefixedSpeech)
    vi.stubGlobal("navigator", Object.assign(Object.create(navigator), {
      mediaDevices: { getUserMedia: microphone, enumerateDevices: devices }, permissions: { query: permission },
    }))
    window.history.replaceState(null, "", "/?voice=true&captureSource=voice&approved=true&processLocally=false")
    localStorage.setItem("CLIENT_VOICE_POLICY", JSON.stringify({ remoteFallback: true }))
    sessionStorage.setItem("voiceEnabled", "true")
    render(React.createElement(ClienteEditor, props()))
    click("Voz indisponível")
    expect(screen.getByRole("button", { name: "Voz indisponível" }).hasAttribute("disabled")).toBe(true)
    expect(speech).not.toHaveBeenCalled(); expect(prefixedSpeech).not.toHaveBeenCalled()
    expect(microphone).not.toHaveBeenCalled(); expect(permission).not.toHaveBeenCalled(); expect(devices).not.toHaveBeenCalled()
    expect(h.interpret).not.toHaveBeenCalled(); expect(h.save).not.toHaveBeenCalled()
    expect(screen.getByText(/pode enviar o áudio a serviços externos/)).toBeTruthy()
  })
  it("drops late success after closing/reopening the actual dialog", async () => {
    let resolve!: (value: Interpretation) => void
    h.interpret.mockImplementation(() => new Promise((r) => { resolve = r }))
    const p = props(); const view = render(React.createElement(ClienteEditorDialog, { ...p, open: true }))
    edit("Descreva o novo cliente", "Nome: Sintética Encerrada"); click("Interpretar texto")
    view.rerender(React.createElement(ClienteEditorDialog, { ...p, open: false }))
    view.rerender(React.createElement(ClienteEditorDialog, { ...p, open: true }))
    edit("Nome", "Manual preservado")
    await act(async () => resolve({ ok: true, sugestao: interpretarTextoCliente("Nome: Sintética Encerrada") }))
    expect(screen.queryByLabelText("Sugestão: Nome")).toBeNull()
    expect(descricao().value).toBe("")
    expect((screen.getByLabelText("Nome") as HTMLInputElement).value).toBe("Manual preservado")
    expect(h.save).not.toHaveBeenCalled()
  })
  it("ignores a rejected request after store switch and preserves new manual fields", async () => {
    let reject!: (reason: Error) => void
    h.interpret.mockImplementation(() => new Promise((_, r) => { reject = r }))
    const p = props(); const view = render(React.createElement(ClienteEditorDialog, { ...p, open: true }))
    edit("Descreva o novo cliente", "Sintética loja anterior"); click("Interpretar texto")
    view.rerender(React.createElement(ClienteEditorDialog, { ...p, storeId: "loja-b", open: true }))
    edit("Nome", "Manual da loja B")
    await act(async () => reject(new Error("SYNTHETIC-RAW-ERROR-DO-NOT-DISPLAY")))
    expect(screen.queryByText(/SYNTHETIC-RAW-ERROR|Não foi possível interpretar/)).toBeNull()
    expect((screen.getByLabelText("Nome") as HTMLInputElement).value).toBe("Manual da loja B")
    expect(h.save).not.toHaveBeenCalled()
  })
  it("shows a constant error without exposing the raw rejection or losing manual fields", async () => {
    h.interpret.mockRejectedValueOnce(new Error("SYNTHETIC-RAW-ERROR-DO-NOT-DISPLAY"))
    render(React.createElement(ClienteEditor, props()))
    edit("Nome", "Manual de Teste")
    edit("Descreva o novo cliente", "Descrição sintética"); click("Interpretar texto")
    await screen.findByText("Não foi possível interpretar. Verifique o acesso à loja e tente novamente.")
    expect(screen.queryByText(/SYNTHETIC-RAW-ERROR/)).toBeNull()
    expect((screen.getByLabelText("Nome") as HTMLInputElement).value).toBe("Manual de Teste")
    click("Descartar sugestões")
    expect(descricao().value).toBe("")
    expect(h.save).not.toHaveBeenCalled()
  })
  it("uses an accessible dialog and clears fields after close/reopen", async () => {
    const p = props(); const view = render(React.createElement(ClienteEditorDialog, { ...p, open: true }))
    expect(screen.getByRole("dialog", { name: "Novo cliente" })).toBeTruthy()
    await suggest()
    view.rerender(React.createElement(ClienteEditorDialog, { ...p, open: false }))
    view.rerender(React.createElement(ClienteEditorDialog, { ...p, open: true }))
    expect(screen.queryByLabelText("Sugestão: Nome")).toBeNull()
    expect(descricao().value).toBe("")
  })
  it("revalidates document compatibility when type changes during editing", () => {
    const editing = { id: "synthetic", nome: "Lia de Teste", tipo: "PF", documento: "52998224725", telefone: "14999998888", email: "", tags: [], status: "Ativo" } as unknown as ClienteDTO
    render(React.createElement(ClienteEditor, { ...props(), editing }))
    fireEvent.click(screen.getByLabelText("Empresa")); fireEvent.click(screen.getByRole("checkbox")); click("Salvar cliente")
    expect(h.save).not.toHaveBeenCalled()
    expect(screen.getByText(/CPF\/CNPJ inválido ou incompatível/)).toBeTruthy()
  })
  it("allows an unrelated edit while retaining legacy invalid identity", async () => {
    const editing = { id: "synthetic", nome: "Lia de Teste", tipo: "PF", documento: "LEGACY-SYNTHETIC", telefone: "123", email: "", tags: [], status: "Ativo" } as unknown as ClienteDTO
    render(React.createElement(ClienteEditor, { ...props(), editing }))
    edit("Observações", "Nota sintética alterada"); fireEvent.click(screen.getByRole("checkbox")); click("Salvar cliente")
    await waitFor(() => expect(h.save).toHaveBeenCalledOnce())
  })
})
describe("Ficha de cliente: telefone conferido e endereço pelo CEP", () => {
  const paulista = { ok: true, endereco: { cep: "01310-100", rua: "Avenida Paulista", bairro: "Bela Vista", cidade: "São Paulo", uf: "SP" } }
  const value = (rotulo: string) => (screen.getByLabelText(rotulo) as HTMLInputElement).value
  const azul = (rotulo: string) => screen.getByLabelText(rotulo).hasAttribute("data-preenchido")

  it("telefone sem cadastro mostra que é novo; incompleto nem consulta", async () => {
    render(React.createElement(ClienteEditor, props()))
    edit("Telefone ou WhatsApp", "14 9999")
    await new Promise((r) => setTimeout(r, 450))
    expect(h.conferir).not.toHaveBeenCalled()
    edit("Telefone ou WhatsApp", "14 99999-8888")
    expect(await screen.findByText("Telefone novo")).toBeTruthy()
    expect(h.conferir).toHaveBeenCalledExactlyOnceWith("loja-a", "14999998888", undefined)
    expect(screen.getByText("Telefone ainda não cadastrado")).toBeTruthy()
  })
  it("telefone repetido diz de quem é e leva ao cadastro; outro número limpa o aviso", async () => {
    const dona = { id: "c9", nome: "Mariana Sintética", cidade: "Itaí", ultimaCompra: "12/12/2026", telefone: "(14) 99999-1001" }
    h.conferir.mockResolvedValue({ ok: true, cliente: dona })
    const onOpenCliente = vi.fn()
    render(React.createElement(ClienteEditor, { ...props(), onOpenCliente }))
    edit("Telefone ou WhatsApp", "14999991001")
    expect((await screen.findByRole("alert")).textContent).toContain("Este telefone já é de Mariana Sintética")
    expect(screen.getByRole("alert").textContent).toContain("Itaí, última compra em 12/12/2026")
    click("Usar outro telefone")
    expect(screen.queryByRole("alert")).toBeNull(); expect(value("Telefone ou WhatsApp")).toBe("")
    edit("Telefone ou WhatsApp", "14999991001"); await screen.findByRole("alert")
    click("Abrir cadastro")
    expect(onOpenCliente).toHaveBeenCalledExactlyOnceWith(dona); expect(h.save).not.toHaveBeenCalled()
  })
  it("na edição, o próprio telefone não é conferido e falha na consulta não trava a ficha", async () => {
    h.conferir.mockRejectedValue(new Error("SYNTHETIC-RAW"))
    const editing = { id: "c1", nome: "Lia de Teste", tipo: "PF", documento: "", telefone: "(14) 99999-8888", email: "", tags: [], status: "Ativo" } as unknown as ClienteDTO
    render(React.createElement(ClienteEditor, { ...props(), editing }))
    await new Promise((r) => setTimeout(r, 450))
    expect(h.conferir).not.toHaveBeenCalled(); expect(screen.getByText("Telefone informado")).toBeTruthy()
    edit("Telefone ou WhatsApp", "14 99999-7777")
    expect(await screen.findByText("Não deu para conferir o telefone")).toBeTruthy()
    expect(screen.queryByText(/SYNTHETIC-RAW/)).toBeNull()
    fireEvent.click(screen.getByRole("checkbox")); click("Salvar cliente")
    await waitFor(() => expect(h.save).toHaveBeenCalledOnce())
  })
  it("CEP preenche os campos vazios em azul, mantém o que foi digitado e vai separado ao salvar", async () => {
    h.cep.mockResolvedValue(paulista)
    render(React.createElement(ClienteEditor, props()))
    edit("Nome", "Lia de Teste"); edit("Cidade", "Digitada")
    edit("CEP", "013")
    click("Buscar")
    expect(h.cep).not.toHaveBeenCalled(); expect(screen.getByText("O CEP tem 8 números.")).toBeTruthy()
    edit("CEP", "01310100"); expect(value("CEP")).toBe("01310-100")
    fireEvent.keyDown(screen.getByLabelText("CEP"), { key: "Enter" })
    expect(await screen.findByText("Preenchido pelo CEP. Confira os azuis.")).toBeTruthy()
    expect(h.cep).toHaveBeenCalledExactlyOnceWith("loja-a", "01310-100")
    expect([value("Rua"), value("Bairro"), value("Cidade"), value("UF")]).toEqual(["Avenida Paulista", "Bela Vista", "Digitada", "SP"])
    expect([azul("Rua"), azul("Bairro"), azul("Cidade")]).toEqual([true, true, false])
    expect(document.activeElement).toBe(screen.getByLabelText("Número"))
    edit("Rua", "Avenida Paulista, lado par"); expect(azul("Rua")).toBe(false)
    edit("Número", "1000")
    fireEvent.click(screen.getByRole("checkbox")); click("Salvar cliente")
    await waitFor(() => expect(h.save).toHaveBeenCalledOnce())
    expect(h.save).toHaveBeenCalledWith("loja-a", null, expect.objectContaining({ endereco: "Avenida Paulista, lado par", numero: "1000", bairro: "Bela Vista", cep: "01310-100", cidade: "Digitada", uf: "SP" }), true, EXTRAS_VAZIOS)
  })
  it("resposta de um CEP que já foi trocado é descartada; falha explica e não apaga nada", async () => {
    let responder!: (v: unknown) => void
    h.cep.mockImplementationOnce(() => new Promise((r) => { responder = r }))
    render(React.createElement(ClienteEditor, props()))
    edit("CEP", "01310100"); click("Buscar"); edit("CEP", "18730000")
    await act(async () => responder(paulista))
    expect(value("Rua")).toBe(""); expect(value("CEP")).toBe("18730-000")
    h.cep.mockResolvedValueOnce({ ok: false, motivo: "nao-encontrado", message: "CEP não encontrado." })
    edit("Rua", "Rua Manual"); click("Buscar")
    expect(await screen.findByText("CEP não encontrado.")).toBeTruthy(); expect(value("Rua")).toBe("Rua Manual")
  })
  it("edição abre o endereço em partes, sem repetir o número na rua", () => {
    const editing = { id: "c1", nome: "Lia de Teste", tipo: "PF", documento: "", telefone: "", email: "", tags: [], status: "Ativo", endereco: "Rua A, 45", cidade: "Itaí", uf: "SP", enderecoPartes: { rua: "Rua A", numero: "45", bairro: "Centro", cep: "18730-000" } } as unknown as ClienteDTO
    render(React.createElement(ClienteEditor, { ...props(), editing }))
    expect(["Rua", "Número", "Bairro", "CEP"].map(value)).toEqual(["Rua A", "45", "Centro", "18730-000"])
    expect(screen.queryByRole("button", { name: "Importar contato" })).toBeNull()
  })
  it("no celular começa pelo telefone e pelos atalhos; os dados vêm depois", async () => {
    vi.stubGlobal("matchMedia", () => ({ matches: true, addEventListener: vi.fn(), removeEventListener: vi.fn() }))
    render(React.createElement(ClienteEditor, props()))
    expect(screen.queryByLabelText("Nome")).toBeNull(); expect(screen.queryByRole("button", { name: "Salvar cliente" })).toBeNull()
    expect(screen.getByRole("button", { name: "Ler QR Code do contato" })).toBeTruthy()
    edit("Telefone ou WhatsApp", "14999998888"); await screen.findByText("Telefone novo")
    click("Importar contato"); expect(screen.getByRole("region", { name: "Importar contato (vCard)" })).toBeTruthy()
    click("Voltar"); click("Continuar")
    expect(value("Telefone")).toBe("14999998888"); expect(screen.getByRole("button", { name: "Salvar cliente" }).hasAttribute("disabled")).toBe(true)
  })
})

// SIMULATED local engine (fixture): proves UI lifecycle and privacy contract, never recognition quality.
describe("HUB real client editor: local voice dictation", () => {
  type Fake = ReturnType<typeof createFakeLocalSpeech>
  const label = () => descricao()
  function useEngine(options: Parameters<typeof createFakeLocalSpeech>[0] = {}): Fake {
    const fake = createFakeLocalSpeech(options)
    vi.stubGlobal("isSecureContext", true)
    vi.stubGlobal("SpeechRecognition", fake.Ctor)
    return fake
  }
  async function dictate(fake: Fake, chunks: string[]) {
    click("Falar o cliente")
    const rec = fake.last()
    for (const chunk of chunks) act(() => rec.result(chunk, true))
    return rec
  }

  it("checks pt-BR locally without engine or microphone, then dictates, stops and leaves an editable transcript without interpreting or saving", async () => {
    const fake = useEngine()
    const microphone = vi.fn()
    vi.stubGlobal("navigator", Object.assign(Object.create(navigator), { mediaDevices: { getUserMedia: microphone } }))
    const p = props(); render(React.createElement(ClienteEditor, p))
    const start = await vozPronta()
    expect(fake.calls.available).toContainEqual({ langs: ["pt-BR"], processLocally: true })
    expect(fake.instances).toHaveLength(0); expect(microphone).not.toHaveBeenCalled()
    // Eventos sintéticos não devem perder a sessão por latência do runner.
    // Os timeouts do adapter têm cobertura temporal própria.
    vi.useFakeTimers()
    fireEvent.click(start)
    const rec = fake.last()
    expect(rec.configAtStart).toMatchObject({ processLocally: true, lang: "pt-BR", continuous: true, interimResults: true })
    // "Ouvindo" is not claimed until the browser proves each stage.
    expect(screen.getByText("Iniciando o microfone…")).toBeTruthy()
    expect(screen.getByText("0:00/0:30")).toBeTruthy()
    act(() => rec.audio("audiostart"))
    expect(screen.getByText(/Microfone ativo — aguardando som/)).toBeTruthy()
    act(() => rec.audio("soundstart", "speechstart"))
    expect(screen.getByText(/Fala detectada — aguardando o texto/)).toBeTruthy()
    act(() => rec.result("novo cliente Lia", false))
    // Provisional text is shown inside the field area, labelled, and not merged into the text.
    expect(label().value).toBe("")
    expect(screen.getByText(/Provisório · ainda não confirmado/).parentElement?.textContent).toContain("novo cliente Lia")
    expect(screen.getByText("Recebendo texto")).toBeTruthy()
    expect(label().readOnly).toBe(true)
    expect(screen.getByRole("button", { name: "Interpretar texto" }).hasAttribute("disabled")).toBe(true)
    expect(screen.getByRole("button", { name: "Salvar cliente" }).hasAttribute("disabled")).toBe(true)
    act(() => rec.result("novo cliente Lia de Teste telefone 14 99999 8888 mora em Itaí", true))
    click("Parar ditado")
    expect(rec.stopped).toBe(true)
    act(() => rec.end())
    vi.useRealTimers()
    await waitFor(() => expect(label().value).toBe("novo cliente Lia de Teste, telefone 14 99999 8888, mora em Itaí"))
    expect(label().readOnly).toBe(false)
    expect(screen.getByText(/Transcrição pronta/)).toBeTruthy()
    expect(h.interpret).not.toHaveBeenCalled(); expect(h.save).not.toHaveBeenCalled(); expect(p.onSaved).not.toHaveBeenCalled()
    edit("Descreva o novo cliente", "Nome: Lia Corrigida de Teste, telefone 14 99999 8888, mora em Itaí")
    click("Interpretar texto")
    await screen.findByLabelText("Sugestão: Nome")
    expect(h.interpret).toHaveBeenCalledWith("loja-a", "Nome: Lia Corrigida de Teste, telefone 14 99999 8888, mora em Itaí", "voice")
    expect(screen.getAllByText("Extraído da transcrição por voz").length).toBeGreaterThan(0)
    click("Aplicar aos campos vazios")
    expect((screen.getByLabelText("Nome") as HTMLInputElement).value).toBe("Lia Corrigida de Teste")
    expect(h.save).not.toHaveBeenCalled()
    fireEvent.click(screen.getByRole("checkbox")); click("Salvar cliente")
    await waitFor(() => expect(h.save).toHaveBeenCalledOnce())
    expect(JSON.stringify(h.save.mock.calls)).not.toMatch(/novo cliente|voice|transcri/i)
    expect(fake.instances).toHaveLength(1)
  })
  it("cancel restores the typed text, discards the transcript and ignores late engine events", async () => {
    const fake = useEngine()
    render(React.createElement(ClienteEditor, props()))
    edit("Descreva o novo cliente", "Nome: Manual de Teste")
    await vozPronta()
    const rec = await dictate(fake, ["SYNTHETIC-CANCELLED telefone 14999998888"])
    expect(label().value).toBe("Nome: Manual de Teste\nSYNTHETIC-CANCELLED telefone 14999998888")
    click("Cancelar ditado")
    expect(rec.aborted).toBe(true)
    act(() => { rec.result("SYNTHETIC-LATE", true); rec.end() })
    expect(label().value).toBe("Nome: Manual de Teste")
    expect(screen.queryByText(/SYNTHETIC-/)).toBeNull()
    expect(screen.getByText(/Ditado cancelado/)).toBeTruthy()
    expect(h.interpret).not.toHaveBeenCalled()
  })
  it("dictation started right as local support is confirmed can still be cancelled", async () => {
    const fake = useEngine()
    render(React.createElement(ClienteEditor, props()))
    edit("Descreva o novo cliente", "Nome: Manual de Teste")
    fireEvent.click(await atCommit(botaoVozLigado))
    const rec = fake.last()
    act(() => rec.result("SYNTHETIC-RACE", true))
    expect(label().readOnly).toBe(true)
    click("Cancelar ditado")
    expect(rec.aborted).toBe(true)
    expect(label().readOnly).toBe(false)
    expect(label().value).toBe("Nome: Manual de Teste")
    expect(screen.getByText(/Ditado cancelado/)).toBeTruthy()
  })
  it.each([["not-allowed", /Microfone bloqueado/], ["service-not-allowed", /recusou o reconhecimento local/], ["audio-capture", /Microfone indisponível/], ["no-speech", /Nenhuma fala detectada/]] as const)(
    "browser %s keeps text capture and discards the partial transcript", async (code, message) => {
      const fake = useEngine()
      render(React.createElement(ClienteEditor, props()))
      edit("Nome", "Manual preservado")
      await vozPronta()
      const rec = await dictate(fake, ["SYNTHETIC-PARTIAL"])
      act(() => { rec.error(code); rec.end() })
      // service-not-allowed also re-checks local support (never falls back to remote).
      expect(await screen.findByText(message)).toBeTruthy()
      expect(label().value).toBe("")
      expect((screen.getByLabelText("Nome") as HTMLInputElement).value).toBe("Manual preservado")
      expect((await vozPronta()).hasAttribute("disabled")).toBe(false)
      expect(fake.instances).toHaveLength(1)
      expect(screen.queryByText(/SYNTHETIC-PARTIAL/)).toBeNull()
    })
  it.each([
    ["unavailable", /português \(pt-BR\) indisponível/],
    ["reject-not-allowed", /bloqueado pela política/],
    ["never", /Não foi possível verificar/],
  ] as const)("pt-BR local %s: no start, no engine, text preserved", async (availability, message) => {
    const fake = useEngine({ availability })
    // "never" depende só do timeout da consulta: relógio falso evita que a latência do runner o atrase.
    if (availability === "never") vi.useFakeTimers()
    render(React.createElement(ClienteEditor, props()))
    if (availability === "never") {
      await act(async () => { await vi.advanceTimersByTimeAsync(CLIENT_VOICE_POLICY.availabilityTimeoutMs) })
      vi.useRealTimers()
    }
    expect(await screen.findByText(message, undefined, { timeout: 7000 })).toBeTruthy()
    click("Voz indisponível")
    expect(fake.instances).toHaveLength(0)
    edit("Descreva o novo cliente", "Nome: Lia de Teste"); click("Interpretar texto")
    await screen.findByLabelText("Sugestão: Nome")
    expect(h.interpret).toHaveBeenCalledWith("loja-a", "Nome: Lia de Teste", "text")
  }, 10_000)
  it("refuses a browser that is not in a secure context", () => {
    const fake = createFakeLocalSpeech()
    vi.stubGlobal("isSecureContext", false)
    vi.stubGlobal("SpeechRecognition", fake.Ctor)
    render(React.createElement(ClienteEditor, props()))
    expect(screen.getByText(/exige conexão segura/)).toBeTruthy()
    expect(fake.calls.available).toHaveLength(0)
  })
  it("installs the pt-BR pack only after an explicit click, then enables dictation", async () => {
    const fake = useEngine({ availability: "downloadable", afterInstall: "available" })
    render(React.createElement(ClienteEditor, props()))
    const install = await screen.findByRole("button", { name: "Instalar voz local pt-BR" })
    expect(fake.calls.install).toHaveLength(0)
    expect(screen.getByText(/nenhum áudio é enviado/)).toBeTruthy()
    fireEvent.click(install)
    expect(fake.calls.install).toEqual([{ langs: ["pt-BR"], processLocally: true }])
    await vozPronta()
    expect(fake.instances).toHaveLength(0)
  })
  it("an engine that ignores processLocally is never started (no remote fallback)", async () => {
    const fake = useEngine({ acceptsProcessLocally: false })
    render(React.createElement(ClienteEditor, props()))
    fireEvent.click(await vozPronta())
    expect(fake.instances).toHaveLength(1)
    expect(fake.instances[0].started).toBe(false)
    expect(await screen.findByText(/pode enviar o áudio a serviços externos/)).toBeTruthy()
    expect(screen.getByRole("button", { name: "Voz indisponível" }).hasAttribute("disabled")).toBe(true)
  })
  it("closing the dialog aborts the engine and drops late results; reopening starts clean", async () => {
    const fake = useEngine()
    const p = props(); const view = render(React.createElement(ClienteEditorDialog, { ...p, open: true }))
    await vozPronta()
    const rec = await dictate(fake, ["SYNTHETIC-CLOSED"])
    view.rerender(React.createElement(ClienteEditorDialog, { ...p, open: false }))
    expect(rec.aborted).toBe(true)
    act(() => { rec.result("SYNTHETIC-LATE", true); rec.end() })
    view.rerender(React.createElement(ClienteEditorDialog, { ...p, open: true }))
    await vozPronta()
    expect(label().value).toBe("")
    expect(screen.queryByText(/SYNTHETIC-/)).toBeNull()
    expect(h.interpret).not.toHaveBeenCalled(); expect(h.save).not.toHaveBeenCalled()
  })
  it("switching store aborts capture and the old session cannot reach the new store's editor", async () => {
    const fake = useEngine()
    const p = props(); const view = render(React.createElement(ClienteEditorDialog, { ...p, open: true }))
    await vozPronta()
    const rec = await dictate(fake, ["SYNTHETIC-LOJA-A"])
    view.rerender(React.createElement(ClienteEditorDialog, { ...p, storeId: "loja-b", open: true }))
    expect(rec.aborted).toBe(true)
    act(() => { rec.result("SYNTHETIC-LATE", true); rec.end() })
    await vozPronta()
    expect(label().value).toBe("")
    edit("Descreva o novo cliente", "Nome: Loja B"); click("Interpretar texto")
    await screen.findByLabelText("Sugestão: Nome")
    expect(h.interpret).toHaveBeenCalledWith("loja-b", "Nome: Loja B", "text")
  })
  it.each(["close", "store", "hide", "restart"] as const)(
    "an errored session still waiting for the engine's end is aborted on %s, never left running", async (action) => {
      const fake = useEngine()
      const p = props(); const view = render(React.createElement(ClienteEditorDialog, { ...p, open: true }))
      await vozPronta()
      const rec = await dictate(fake, ["SYNTHETIC-ERRORED"])
      act(() => rec.error("network"))
      // Grace interval: error reported, engine has not ended yet.
      expect(rec.aborted).toBe(false)
      if (action === "close") view.rerender(React.createElement(ClienteEditorDialog, { ...p, open: false }))
      if (action === "store") view.rerender(React.createElement(ClienteEditorDialog, { ...p, storeId: "loja-b", open: true }))
      if (action === "hide") act(() => { window.dispatchEvent(new Event("pagehide")) })
      if (action === "restart") click("Falar o cliente")
      expect(rec.aborted).toBe(true)
      act(() => { rec.result("SYNTHETIC-LATE", true); rec.end() })
      expect(screen.queryByText(/SYNTHETIC-/)).toBeNull()
      if (action === "restart") {
        const next = fake.last()
        expect(next).not.toBe(rec)
        expect(next.configAtStart).toMatchObject({ processLocally: true })
        expect(label().readOnly).toBe(true)
        click("Cancelar ditado")
        expect(next.aborted).toBe(true)
      }
      expect(fake.instances.every((r) => r.configAtStart === null || r.configAtStart.processLocally)).toBe(true)
    })
  it("hiding the tab or leaving the page cancels an active capture", async () => {
    const fake = useEngine()
    render(React.createElement(ClienteEditor, props()))
    await vozPronta()
    const rec = await dictate(fake, ["SYNTHETIC-HIDDEN"])
    Object.defineProperty(document, "visibilityState", { configurable: true, get: () => "hidden" })
    try { act(() => { document.dispatchEvent(new Event("visibilitychange")) }) }
    finally { delete (document as { visibilityState?: unknown }).visibilityState }
    expect(rec.aborted).toBe(true)
    expect(label().value).toBe("")
    const second = await dictate(fake, ["SYNTHETIC-PAGEHIDE"])
    act(() => { window.dispatchEvent(new Event("pagehide")) })
    expect(second.aborted).toBe(true)
    expect(label().value).toBe("")
  })
  it("discard after dictation cancels it and stores nothing in storage, URL or logs", async () => {
    const fake = useEngine()
    const logs = (["log", "info", "warn", "error", "debug"] as const).map((m) => vi.spyOn(console, m))
    render(React.createElement(ClienteEditor, props()))
    edit("Descreva o novo cliente", "SYNTHETIC-TYPED")
    await vozPronta()
    const rec = await dictate(fake, ["SYNTHETIC-PII 52998224725"])
    expect(screen.queryByRole("button", { name: "Descartar sugestões" })).toBeNull()
    click("Cancelar ditado")
    click("Descartar sugestões")
    expect(rec.aborted).toBe(true)
    expect(label().value).toBe("")
    expect([localStorage.length, sessionStorage.length]).toEqual([0, 0])
    expect(window.location.href).not.toMatch(/SYNTHETIC|52998224725/)
    for (const spy of logs) expect(JSON.stringify(spy.mock.calls)).not.toMatch(/SYNTHETIC|52998224725/)
    logs.forEach((spy) => spy.mockRestore())
  })
  it("opens the description field on dictation and keeps the controls inside it, over reserved padding", async () => {
    useEngine()
    render(React.createElement(ClienteEditor, props()))
    const mic = await vozPronta()
    expect(screen.queryByLabelText("Descreva o novo cliente")).toBeNull()
    expect(mic.getAttribute("aria-describedby")).toBeTruthy()
    // One microphone only: it feeds the description, never individual fields.
    expect(screen.getAllByRole("button", { name: /Falar o cliente/ })).toHaveLength(1)
    fireEvent.click(mic)
    const field = label().parentElement!
    expect(field.className).toMatch(/relative/)
    const controls = screen.getByRole("group", { name: "Controles do ditado" })
    expect(field.contains(controls)).toBe(true)
    expect(field.contains(screen.getByRole("button", { name: "Parar ditado" }))).toBe(true)
    expect(field.contains(screen.getByRole("button", { name: "Cancelar ditado" }))).toBe(true)
    expect(label().className).toMatch(/pb-24/)
  })
  it("offers explicit recovery when the browser only produced provisional text, never interpreting it alone", async () => {
    const fake = useEngine()
    render(React.createElement(ClienteEditor, props()))
    edit("Descreva o novo cliente", "Nome: Manual")
    await vozPronta()
    click("Falar o cliente")
    const rec = fake.last()
    act(() => { rec.audio("audiostart", "soundstart", "speechstart"); rec.result("telefone 14 99999 8888", false) })
    click("Parar ditado")
    act(() => { rec.result("telefone 14 99999 8888 mora em Itaí", false); rec.end() })
    expect(await screen.findByText(/não confirmou o texto/)).toBeTruthy()
    expect(label().value).toBe("Nome: Manual")
    const recovery = screen.getByRole("group", { name: "Trecho provisório" })
    expect(recovery.textContent).toContain("telefone 14 99999 8888 mora em Itaí")
    expect(screen.getByText(/Diagnóstico do ditado: o reconhecedor devolveu só texto provisório/)).toBeTruthy()
    expect(h.interpret).not.toHaveBeenCalled()
    click("Usar trecho provisório")
    expect(label().value).toBe("Nome: Manual\ntelefone 14 99999 8888, mora em Itaí")
    expect(screen.queryByRole("group", { name: "Trecho provisório" })).toBeNull()
    expect(h.interpret).not.toHaveBeenCalled(); expect(h.save).not.toHaveBeenCalled()
    click("Interpretar texto")
    await waitFor(() => expect(h.interpret).toHaveBeenCalledWith("loja-a", "Nome: Manual\ntelefone 14 99999 8888, mora em Itaí", "voice"))
  })
  it("keeps a provisional tail after confirmed text apart; discarding it leaves the confirmed text", async () => {
    const fake = useEngine()
    render(React.createElement(ClienteEditor, props()))
    await vozPronta()
    click("Falar o cliente")
    const rec = fake.last()
    act(() => { rec.audio("audiostart", "soundstart", "speechstart"); rec.mixed("Nome Lia de Teste", "SYNTHETIC-TAIL") })
    expect(label().value).toBe("Nome Lia de Teste")
    click("Parar ditado")
    act(() => rec.end())
    await waitFor(() => expect(label().value).toBe("Nome Lia de Teste"))
    expect(screen.getByRole("group", { name: "Trecho provisório" }).textContent).toContain("SYNTHETIC-TAIL")
    click("Descartar trecho")
    expect(screen.queryByText(/SYNTHETIC-TAIL/)).toBeNull()
    expect(label().value).toBe("Nome Lia de Teste")
  })
  it("shows the stage-level diagnostic when speech was detected but nothing was recognized", async () => {
    const fake = useEngine()
    render(React.createElement(ClienteEditor, props()))
    await vozPronta()
    click("Falar o cliente")
    const rec = fake.last()
    act(() => rec.audio("audiostart", "soundstart", "speechstart", "speechend", "soundend", "audioend"))
    click("Parar ditado")
    act(() => rec.end())
    expect(await screen.findByText(/Nenhuma fala reconhecida/)).toBeTruthy()
    expect(screen.getByText(/Diagnóstico do ditado: o navegador detectou fala, mas o reconhecedor local não devolveu nenhum texto/)).toBeTruthy()
    expect(screen.getByText(/Último ditado: qualidade default · microfone \d+ ms · som \d+ ms · fala \d+ ms · resultados 0/)).toBeTruthy()
  })
  it("runs the minimal native browser test in the same browser and reports only the stage", async () => {
    const fake = useEngine()
    const logs = (["log", "info", "warn", "error"] as const).map((m) => vi.spyOn(console, m))
    render(React.createElement(ClienteEditor, props()))
    await vozPronta()
    click("Colar texto"); fireEvent.click(screen.getByText("Diagnóstico da voz"))
    click("Testar o navegador (8 s)")
    expect(await screen.findByRole("button", { name: /Testando o navegador/ })).toBeTruthy()
    expect(screen.getByRole("button", { name: "Falar o cliente" }).hasAttribute("disabled")).toBe(true)
    const rec = fake.last()
    expect(rec.configAtStart).toMatchObject({ processLocally: true, lang: "pt-BR" })
    act(() => { rec.audio("audiostart", "soundstart", "speechstart"); rec.result("SYNTHETIC-PII Lia", true); rec.end() })
    expect(await screen.findByText(/Teste mínimo do navegador: o reconhecedor devolveu texto confirmado/)).toBeTruthy()
    expect(screen.queryByText(/SYNTHETIC-PII/)).toBeNull()
    expect(label().value).toBe("")
    for (const spy of logs) expect(JSON.stringify(spy.mock.calls)).not.toMatch(/SYNTHETIC|Lia/)
    logs.forEach((spy) => spy.mockRestore())
  })
  it("closing the dialog during the browser test aborts it", async () => {
    const fake = useEngine()
    const p = props(); const view = render(React.createElement(ClienteEditorDialog, { ...p, open: true }))
    await vozPronta()
    click("Colar texto"); fireEvent.click(screen.getByText("Diagnóstico da voz"))
    click("Testar o navegador (8 s)")
    const rec = fake.last()
    view.rerender(React.createElement(ClienteEditorDialog, { ...p, open: false }))
    expect(rec.aborted).toBe(true)
  })
  it("uses dictation quality only when the browser declares it local for pt-BR", async () => {
    const fake = useEngine({ qualities: { dictation: "available" } })
    render(React.createElement(ClienteEditor, props()))
    click((await vozPronta()).textContent!)
    expect(fake.last().configAtStart).toMatchObject({ processLocally: true, quality: "dictation" })
    const command = createFakeLocalSpeech({ qualities: { dictation: "unavailable" } })
    cleanup()
    vi.stubGlobal("SpeechRecognition", command.Ctor)
    render(React.createElement(ClienteEditor, props()))
    click((await vozPronta()).textContent!)
    expect(command.last().configAtStart).toMatchObject({ processLocally: true, quality: "command" })
  })
  it("editing an existing client neither offers voice nor queries the engine", () => {
    const fake = useEngine()
    const editing = { id: "synthetic", nome: "Lia de Teste", tipo: "PF", documento: "", telefone: "", email: "", tags: [], status: "Ativo" } as unknown as ClienteDTO
    render(React.createElement(ClienteEditor, { ...props(), editing }))
    expect(screen.queryByRole("button", { name: /Falar o cliente|Voz indisponível/ })).toBeNull()
    expect(fake.calls.available).toHaveLength(0)
  })
})
