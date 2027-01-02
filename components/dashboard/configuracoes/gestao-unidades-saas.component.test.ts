// @vitest-environment jsdom
import React from "react"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react"

type Guarda = { temRascunhoSujo: () => boolean; solicitarSaida: (trocar: () => void, d: string) => string }
const h = vi.hoisted(() => ({
  guardas: new Set<unknown>(),
  trocou: vi.fn(),
  toast: vi.fn(),
  refresh: vi.fn(async () => {}),
}))
vi.mock("@/lib/loja-ativa", () => ({
  registrarGuardaTrocaLoja: (g: unknown) => { h.guardas.add(g); return () => h.guardas.delete(g) },
  useLojaAtiva: () => {
    const [id, setId] = React.useState("loja-1")
    return {
      lojaAtivaId: id,
      refreshStoresList: h.refresh,
      setLojaAtivaId: (next: string) => {
        const trocar = () => { h.trocou(next); setId(next) }
        for (const g of h.guardas as Set<Guarda>) if (g.temRascunhoSujo()) { g.solicitarSaida(trocar, next); return }
        trocar()
      },
    }
  },
}))
vi.mock("@/hooks/use-toast", () => ({ useToast: () => ({ toast: h.toast }) }))
vi.mock("@/components/dashboard/configuracoes/numeracao-venda-lojas", () => ({ NumeracaoVendaLojas: () => null }))
import { GestaoUnidadesSaas } from "./gestao-unidades-saas"

const CLIENTE = "cliente-00000000-0000-4000-8000-000000000001"
const loja = (id: string, name: string) => ({ id, name, cnpj: "", phone: "", logoUrl: "", address: null, profile: "VARIEDADES", subscriptionPlan: "BRONZE" })
let lojas: ReturnType<typeof loja>[]
let gravacoes: { method: string; url: string; body: Record<string, unknown> }[]
let responderRodape: () => Promise<Response>
const json = (b: unknown, status = 200) => new Response(JSON.stringify(b), { status })

beforeEach(() => {
  vi.clearAllMocks()
  h.guardas.clear()
  gravacoes = []
  lojas = [loja(CLIENTE, "Padaria Teste"), loja("loja-1", "Loja Um"), loja("loja-2", "Loja Dois")]
  responderRodape = async () => json({ settings: { receiptFooter: "Obrigado!" } })
  vi.stubGlobal("fetch", vi.fn(async (url: string, init?: RequestInit) => {
    const method = init?.method ?? "GET"
    if (method === "GET") return url.endsWith("/settings") ? responderRodape() : json({ stores: lojas })
    const body = JSON.parse(String(init!.body)) as Record<string, unknown>
    gravacoes.push({ method, url, body })
    if (method === "POST") return json({ ok: true, store: { ...loja("loja-3", String(body.name)), profile: body.profile } })
    if (url.endsWith("/settings")) return json({ ok: true })
    const id = decodeURIComponent(url.split("/").pop()!)
    return json({ ok: true, store: { ...lojas.find((l) => l.id === id), ...body } })
  }))
})
afterEach(() => { cleanup(); vi.unstubAllGlobals() })

const abrir = async () => {
  render(React.createElement(GestaoUnidadesSaas))
  await screen.findByDisplayValue("Loja Um")
}
const rodape = () => screen.getByLabelText("Rodapé do cupom (por unidade)") as HTMLInputElement
const salvar = () => screen.getByRole("button", { name: "Salvar unidade" }) as HTMLButtonElement
const mudarNome = (de: string, para: string) => fireEvent.change(screen.getByDisplayValue(de), { target: { value: para } })

describe("rodapé do cupom", () => {
  it("salvar antes de carregar não envia o rodapé", async () => {
    responderRodape = () => new Promise(() => {})
    await abrir()
    expect(rodape().disabled).toBe(true)
    mudarNome("Loja Um", "Loja Um Nova")
    fireEvent.click(salvar())
    await waitFor(() => expect(h.toast).toHaveBeenCalledWith(expect.objectContaining({ title: "Unidade salva" })))
    expect(gravacoes.map((g) => g.url)).toEqual(["/api/stores/loja-1"])
  })
  it("consulta com falha: avisa, não envia o rodapé e deixa tentar de novo", async () => {
    responderRodape = async () => json({ settings: null, error: "x" }, 500)
    await abrir()
    await screen.findByText(/Não foi possível carregar o rodapé/)
    mudarNome("Loja Um", "Outro nome")
    fireEvent.click(salvar())
    await waitFor(() => expect(gravacoes).toHaveLength(1))
    expect(gravacoes[0]!.url).toBe("/api/stores/loja-1")
    responderRodape = async () => json({ settings: { receiptFooter: "Obrigado!" } })
    fireEvent.click(screen.getByRole("button", { name: "Tentar novamente" }))
    await waitFor(() => expect(rodape().value).toBe("Obrigado!"))
  })
  it("resposta atrasada de uma loja não aparece na outra", async () => {
    responderRodape = async () => json({}, 500)
    await abrir()
    let atrasada!: (r: Response) => void
    responderRodape = () => new Promise((ok) => { atrasada = ok })
    fireEvent.click(await screen.findByRole("button", { name: "Tentar novamente" }))
    responderRodape = async () => json({ settings: { receiptFooter: "Rodapé da Dois" } })
    const cartao = screen.getByText("Loja Dois").closest('[role="button"]')!
    fireEvent.click([...cartao.querySelectorAll("button")].find((b) => b.textContent === "Gerenciar")!)
    await waitFor(() => expect(rodape().value).toBe("Rodapé da Dois"))
    await act(async () => atrasada(json({ settings: { receiptFooter: "Rodapé da Um" } })))
    expect(rodape().value).toBe("Rodapé da Dois")
  })
  it("editar só o rodapé grava só o rodapé; apagar de propósito também funciona", async () => {
    await abrir()
    await waitFor(() => expect(rodape().value).toBe("Obrigado!"))
    expect(salvar().disabled).toBe(true)
    fireEvent.change(rodape(), { target: { value: "" } })
    fireEvent.click(salvar())
    await waitFor(() => expect(gravacoes).toHaveLength(1))
    expect(gravacoes[0]).toMatchObject({ url: "/api/stores/loja-1/settings", body: { receiptFooter: "" } })
    await waitFor(() => expect(salvar().disabled).toBe(true))
  })
})

describe("loja principal", () => {
  it("só a unidade em uso leva a etiqueta Em uso, e ela acompanha a troca", async () => {
    await abrir()
    const cartao = (nome: string) => screen.getByText(nome).closest('[role="button"]')!
    expect(screen.getAllByText("Em uso")).toHaveLength(1)
    expect(cartao("Loja Um").textContent).toContain("Em uso")
    fireEvent.click(cartao("Loja Dois"))
    await screen.findByDisplayValue("Loja Dois")
    expect(screen.getAllByText("Em uso")).toHaveLength(1)
    expect(cartao("Loja Dois").textContent).toContain("Em uso")
  })

  it("a loja do cliente, primeira por id, não recebe a etiqueta Principal", async () => {
    await abrir()
    const etiquetas = screen.getAllByText("Principal")
    expect(etiquetas).toHaveLength(1)
    expect(etiquetas[0]!.closest('[role="button"]')!.textContent).toContain("Loja Um")
  })
})

describe("nova unidade", () => {
  it("abrir e cancelar não cria nada; sem nome não deixa criar", async () => {
    await abrir()
    fireEvent.click(screen.getByRole("button", { name: "Nova unidade" }))
    expect((screen.getByRole("button", { name: "Criar unidade" }) as HTMLButtonElement).disabled).toBe(true)
    fireEvent.click(screen.getByRole("button", { name: "Cancelar" }))
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull())
    expect(gravacoes).toEqual([])
  })
  it("cria com o nome digitado e continua na loja atual", async () => {
    await abrir()
    fireEvent.click(screen.getByRole("button", { name: "Nova unidade" }))
    fireEvent.change(screen.getByLabelText("Nome da unidade"), { target: { value: "  Loja do Centro " } })
    fireEvent.click(screen.getByRole("button", { name: "Criar unidade" }))
    await screen.findByText("Loja do Centro")
    expect(gravacoes).toEqual([{ method: "POST", url: "/api/stores", body: { name: "Loja do Centro", profile: "VARIEDADES" } }])
    expect(h.trocou).not.toHaveBeenCalled()
    expect(screen.getByDisplayValue("Loja Um")).toBeTruthy()
  })
})

describe("trocar de loja com alteração não salva", () => {
  const gerenciar = (nome: string) => {
    const cartao = screen.getByText(nome).closest('[role="button"]')!
    fireEvent.click([...cartao.querySelectorAll("button")].find((b) => b.textContent === "Gerenciar")!)
  }
  it("pergunta; continuar editando mantém a loja e o texto; descartar troca", async () => {
    await abrir()
    mudarNome("Loja Um", "Editado")
    gerenciar("Loja Dois")
    await screen.findByText("Alterações não salvas")
    expect(h.trocou).not.toHaveBeenCalled()
    fireEvent.click(screen.getByRole("button", { name: "Continuar editando" }))
    await waitFor(() => expect(screen.queryByRole("alertdialog")).toBeNull())
    expect(screen.getByDisplayValue("Editado")).toBeTruthy()
    gerenciar("Loja Dois")
    fireEvent.click(await screen.findByRole("button", { name: "Descartar e trocar unidade" }))
    await screen.findByDisplayValue("Loja Dois")
    expect(h.trocou).toHaveBeenCalledWith("loja-2")
  })
  it("sem alteração, troca direto; depois de salvar também", async () => {
    await abrir()
    mudarNome("Loja Um", "Editado")
    fireEvent.click(salvar())
    await waitFor(() => expect(salvar().disabled).toBe(true))
    gerenciar("Loja Dois")
    await screen.findByDisplayValue("Loja Dois")
    expect(screen.queryByText("Alterações não salvas")).toBeNull()
  })
  it("dentro de Configurações a pergunta é do shell: não registra guarda própria", async () => {
    render(React.createElement(GestaoUnidadesSaas, { embed: true }))
    await screen.findByDisplayValue("Loja Um")
    expect(h.guardas.size).toBe(0)
  })
})
