// @vitest-environment jsdom
/**
 * Implantação no painel de Aparelhos: venda retroativa cenário D (idempotência da submissão, avisos)
 * e identificação universal com identificadores sempre mascarados.
 */
import React from "react"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react"
import { aparelhoPermissionsForRole } from "@/lib/aparelhos/permissions"
import { POLITICA_PADRAO } from "@/lib/aparelhos/policy"
import { luhnCheckDigit } from "@/lib/aparelhos/imei"

vi.mock("sonner", () => ({ toast: { error: vi.fn(), success: vi.fn() } }))
const h = vi.hoisted(() => ({ operacional: true }))
vi.mock("@/lib/use-store-business", () => ({ useStoreBusiness: () => ({ resource: () => ({ operational: h.operacional }) }) }))

import { IdentificarCodigo, RegularizarVendaBotao, identificadoresMascarados, validarRegularizacao } from "./ImplantacaoAparelhos"

const IMEI = "35678921234567" + String(luhnCheckDigit("35678921234567"))
const gerente = aparelhoPermissionsForRole("gerente")
const vendedor = aparelhoPermissionsForRole("vendedor")
type Chamada = { url: string; method: string; body: Record<string, unknown> | null }
let chamadas: Chamada[] = []
let respostas: Array<{ status: number; body: unknown }> = []

beforeEach(() => {
  chamadas = []; respostas = []; h.operacional = true
  vi.stubGlobal("fetch", vi.fn(async (url: string, init?: { method?: string; body?: string }) => {
    chamadas.push({ url, method: init?.method ?? "GET", body: init?.body ? JSON.parse(init.body) : null })
    const r = respostas.shift() ?? { status: 404, body: { ok: false, error: "inesperado" } }
    return { ok: r.status >= 200 && r.status < 300, status: r.status, json: async () => r.body }
  }))
})
afterEach(() => { cleanup(); vi.unstubAllGlobals() })

const preencher = (id: string, value: string) => fireEvent.change(document.getElementById(id)!, { target: { value } })

describe("regularização de aparelho vendido antes da implantação (cenário D)", () => {
  it("validação local espelha o servidor", () => {
    const hoje = "2026-11-28"
    const ok = { pedidoId: "VDA-1", dataVenda: "2025-01-10", dataEntrega: "2025-01-12", preco: "1.200,00", contratualDias: 0, justificativa: "Venda anterior ao sistema",
      marca: "Apple", modelo: "iPhone 11", armazenamento: "", cor: "", condicao: "usado", imei1: IMEI, serial: "" }
    expect(validarRegularizacao(ok, hoje)).toBeNull()
    expect(validarRegularizacao({ ...ok, dataVenda: "2026-12-01" }, hoje)).toMatch(/futura/)
    expect(validarRegularizacao({ ...ok, dataEntrega: "2025-01-01" }, hoje)).toMatch(/entrega/)
    expect(validarRegularizacao({ ...ok, justificativa: "curta" }, hoje)).toMatch(/Justifique/)
    expect(validarRegularizacao({ ...ok, imei1: "" }, hoje)).toMatch(/IMEI ou o número de série/)
  })

  it("oculto sem o modo de implantação ou sem permissão de liberar", () => {
    const props = { storeId: "loja-a", politica: POLITICA_PADRAO, onFicha: () => {}, onChanged: () => {} }
    render(React.createElement(RegularizarVendaBotao, { ...props, perms: vendedor }))
    expect(screen.queryByRole("button", { name: /Regularizar aparelho/ })).toBeNull()
    cleanup(); h.operacional = false
    render(React.createElement(RegularizarVendaBotao, { ...props, perms: gerente }))
    expect(screen.queryByRole("button", { name: /Regularizar aparelho/ })).toBeNull()
  })

  it("nova tentativa reusa o operationId; mostra garantia vencida e o bloqueio de cancelamento", async () => {
    render(React.createElement(RegularizarVendaBotao, { storeId: "loja-a", perms: gerente, politica: POLITICA_PADRAO, onFicha: () => {}, onChanged: () => {} }))
    fireEvent.click(screen.getByRole("button", { name: /Regularizar aparelho/ }))
    expect(await screen.findByText(/Não cria estoque, caixa, recebimento nem nova venda/)).toBeTruthy()
    preencher("rv-pedido", "VDA-2025-0007")
    preencher("rv-data-venda", "2025-01-10")
    preencher("rv-data-entrega", "2025-01-12")
    preencher("rv-preco", "1200")
    preencher("rv-just", "Venda de 2025 antes do controle por IMEI")
    preencher("rv-marca", "Apple")
    preencher("rv-modelo", "iPhone 11")
    preencher("rv-imei1", IMEI)
    respostas.push({ status: 503, body: { ok: false, error: "Falha temporária" } })
    fireEvent.click(screen.getByRole("button", { name: "Regularizar" }))
    expect(await screen.findByText("Falha temporária")).toBeTruthy()
    respostas.push({ status: 200, body: { ok: true, replay: false, aparelhoId: "ap-9", numeroGarantia: "GAR-2026-00001", coberturaFim: "2025-04-12", garantiaVencida: true } })
    fireEvent.click(screen.getByRole("button", { name: "Regularizar" }))
    expect(await screen.findByText(/já venceu/)).toBeTruthy()
    expect(screen.getByText(/Cancelamento ou troca genérica desta venda fica bloqueado/)).toBeTruthy()
    const posts = chamadas.filter((c) => c.method === "POST" && c.url.endsWith("/aparelhos/regularizar-venda"))
    expect(posts).toHaveLength(2)
    expect(posts[1]!.body!.operationId).toBe(posts[0]!.body!.operationId)
    expect(posts[0]!.body).toMatchObject({ pedidoId: "VDA-2025-0007", dataVenda: "2025-01-10", dataEntrega: "2025-01-12", precoVenda: 1200, aparelho: { imei1: IMEI } })
  })
})

describe("identificar código", () => {
  it("mascara identificadores mesmo para quem tem permissão de ver completo", () => {
    expect(identificadoresMascarados({ imei1: IMEI, serial: "C02XYZ1234", identificadoresMascarados: false })).toEqual({ imei: `••••••••••${IMEI.slice(-5)}`, serial: "••••••1234" })
    expect(identificadoresMascarados({ imei1: "••••••••••12345", serial: null, identificadoresMascarados: true })).toEqual({ imei: "••••••••••12345", serial: "" })
  })

  it("busca pela lista existente e abre a ficha sem expor o IMEI completo", async () => {
    const onFicha = vi.fn()
    respostas.push({ status: 200, body: { ok: true, total: 1, page: 1, pageSize: 10, itens: [
      { id: "ap-1", codigoInterno: "APA-000001", marca: "Apple", modelo: "iPhone 13", armazenamento: "128 GB", imei1: IMEI, serial: null, identificadoresMascarados: false, status: "disponivel" },
    ] } })
    render(React.createElement(IdentificarCodigo, { storeId: "loja-a", onFicha }))
    preencher("apa-identificar", "APA-000001")
    fireEvent.submit(document.getElementById("apa-identificar")!.closest("form")!)
    const item = await screen.findByText("APA-000001")
    expect(chamadas[0]!.url).toBe("/api/aparelhos?q=APA-000001&pageSize=10")
    expect(document.body.textContent).not.toContain(IMEI)
    fireEvent.click(item)
    await waitFor(() => expect(onFicha).toHaveBeenCalledWith("ap-1"))
  })
})
