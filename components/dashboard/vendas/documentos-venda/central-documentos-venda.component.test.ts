// @vitest-environment jsdom
/**
 * OMNI-PDV-DOCUMENTOS-WHATSAPP-001 — central de documentos: telefone do cadastro preenchido,
 * confirmação obrigatória antes do envio, PDF individual/unificado e reenvio.
 */
import { createElement } from "react"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react"

const h = vi.hoisted(() => ({ imprimir: vi.fn(async () => {}) }))
vi.mock("sonner", () => ({ toast: { error: vi.fn(), success: vi.fn() } }))
vi.mock("@/components/aparelhos/api", () => ({ abrirDocumento: h.imprimir }))

import { CentralDocumentosVenda } from "./central-documentos-venda"

const catalogo = {
  ok: true, pedidoId: "VDA-2026-0042", status: "concluida",
  cliente: { nome: "Maria QA", telefone: "5511987654321", telefoneFormatado: "+55 (11) 98765-4321" },
  documentos: [
    { ref: { t: "comprovante" }, chave: "comprovante", titulo: "Comprovante da venda", detalhe: "Todos os itens", impressao: { tipo: "comprovante_venda", pedidoId: "VDA-2026-0042" } },
    { ref: { t: "garantia", av: "av1" }, chave: "garantia:av:av1", titulo: "Termo de garantia GAR-2026-00001", detalhe: "Galaxy", impressao: { tipo: "termo_garantia", aparelhoVendaId: "av1" } },
    { ref: { t: "entrega", av: "av1" }, chave: "entrega:av:av1", titulo: "Termo de entrega", detalhe: "Galaxy", impressao: { tipo: "termo_entrega", aparelhoVendaId: "av1" } },
  ],
  aparelhos: true, whatsapp: { configurado: true },
  envios: [{ id: "msg-1", enviadoEm: "2026-12-19T12:00:00.000Z", arquivo: "Documentos-VDA-2026-0042.pdf", documentos: 3, unificado: true, telefoneMascarado: "••••4321", enviadoPor: "QA", via: "janela", reenvioDe: null }],
}

let chamadas: Array<{ url: string; body: unknown }> = []
beforeEach(() => {
  chamadas = []
  vi.stubGlobal("fetch", vi.fn(async (url: string, init?: RequestInit) => {
    const body = init?.body ? JSON.parse(String(init.body)) : undefined
    chamadas.push({ url, body })
    if (url.startsWith("/api/vendas/documentos?")) return new Response(JSON.stringify(catalogo), { status: 200 })
    if (url === "/api/vendas/documentos/pdf") return new Response(JSON.stringify({ ok: true, url: "/api/vendas/documentos/arquivo?t=tok&storeId=loja-1", expiraEm: "x" }), { status: 200 })
    if (url === "/api/vendas/documentos/whatsapp") return new Response(JSON.stringify({ ok: true, via: "janela", enviados: [{}], telefoneMascarado: "••••4321" }), { status: 200 })
    return new Response("{}", { status: 404 })
  }))
})
afterEach(() => { cleanup(); vi.unstubAllGlobals(); h.imprimir.mockClear() })

const abrir = async () => {
  render(createElement(CentralDocumentosVenda, { open: true, onOpenChange: vi.fn(), storeId: "loja-1", pedidoId: "VDA-2026-0042" }))
  return screen.findByRole("dialog", { name: "Documentos do aparelho" })
}

describe("Central de documentos da venda", () => {
  it("preenche o telefone do cadastro e só envia depois da confirmação explícita", async () => {
    const dlg = await abrir()
    expect(within(dlg).getByLabelText(/Telefone do cliente/)).toHaveProperty("value", "+55 (11) 98765-4321")
    fireEvent.click(within(dlg).getByRole("button", { name: "Enviar por WhatsApp" }))
    const confirma = await screen.findByRole("alertdialog", { name: "Confirmar envio por WhatsApp" })
    expect(confirma.textContent).toContain("+55 (11) 98765-4321")
    expect(chamadas.some((c) => c.url.endsWith("/whatsapp"))).toBe(false)
    fireEvent.click(within(confirma).getByRole("button", { name: "Confirmar envio" }))
    await waitFor(() => expect(chamadas.some((c) => c.url.endsWith("/whatsapp"))).toBe(true))
    expect(chamadas.find((c) => c.url.endsWith("/whatsapp"))!.body).toEqual({
      pedidoId: "VDA-2026-0042", documentos: catalogo.documentos.map((d) => d.ref), unificado: true, telefone: "+55 (11) 98765-4321", confirmado: true,
    })
    expect(await screen.findByRole("status")).toHaveProperty("textContent", expect.stringContaining("Registrado no WhatsApp HUB"))
  })

  it("“Voltar” na confirmação não envia nada; formato individual vai como unificado=false", async () => {
    const dlg = await abrir()
    fireEvent.click(within(dlg).getByLabelText("Um arquivo por documento"))
    fireEvent.click(within(dlg).getByLabelText("Selecionar Termo de entrega"))
    fireEvent.click(within(dlg).getByRole("button", { name: "Enviar por WhatsApp" }))
    fireEvent.click(within(await screen.findByRole("alertdialog")).getByRole("button", { name: "Voltar" }))
    expect(chamadas.some((c) => c.url.endsWith("/whatsapp"))).toBe(false)
    fireEvent.click(within(dlg).getByRole("button", { name: "Enviar por WhatsApp" }))
    fireEvent.click(within(await screen.findByRole("alertdialog")).getByRole("button", { name: "Confirmar envio" }))
    await waitFor(() => expect(chamadas.some((c) => c.url.endsWith("/whatsapp"))).toBe(true))
    expect(chamadas.find((c) => c.url.endsWith("/whatsapp"))!.body).toMatchObject({ unificado: false, documentos: [{ t: "comprovante" }, { t: "garantia", av: "av1" }] })
  })

  it("PDF individual e PDF único dos selecionados pedem link privado", async () => {
    const dlg = await abrir()
    fireEvent.click(within(dlg).getByRole("button", { name: "Baixar PDF — Termo de garantia GAR-2026-00001" }))
    await waitFor(() => expect(chamadas.filter((c) => c.url.endsWith("/pdf"))).toHaveLength(1))
    // O mock registra a chamada quando o fetch é disparado, antes da resposta: enquanto o 1º PDF
    // não termina, `ocupado` mantém todos os botões desabilitados (trava contra operações
    // simultâneas) e um clique ali é ignorado. Espera a conclusão antes do 2º clique.
    const selecionados = within(dlg).getByRole("button", { name: "Baixar selecionados em um PDF" })
    await waitFor(() => expect(selecionados).toHaveProperty("disabled", false))
    fireEvent.click(selecionados)
    await waitFor(() => expect(chamadas.filter((c) => c.url.endsWith("/pdf"))).toHaveLength(2))
    const [um, todos] = chamadas.filter((c) => c.url.endsWith("/pdf"))
    expect(um!.body).toEqual({ pedidoId: "VDA-2026-0042", documentos: [{ t: "garantia", av: "av1" }] })
    expect((todos!.body as { documentos: unknown[] }).documentos).toHaveLength(3)
  })

  it("impressão A4/80 mm continua pelas rotas existentes; reenvio exige confirmação", async () => {
    const dlg = await abrir()
    fireEvent.click(within(dlg).getByRole("button", { name: "Garantia 80 mm" }))
    expect(h.imprimir).toHaveBeenCalledWith("loja-1", { tipo: "termo_garantia", aparelhoVendaId: "av1", formato: "80mm" }, "venda")
    fireEvent.click(within(dlg).getByRole("button", { name: "Reenviar" }))
    const confirma = await screen.findByRole("alertdialog")
    expect(confirma.textContent).toContain("••••4321")
    fireEvent.click(within(confirma).getByRole("button", { name: "Confirmar reenvio" }))
    await waitFor(() => expect(chamadas.find((c) => c.url.endsWith("/whatsapp"))?.body).toEqual({ pedidoId: "VDA-2026-0042", reenvioDe: "msg-1", confirmado: true }))
  })
})
