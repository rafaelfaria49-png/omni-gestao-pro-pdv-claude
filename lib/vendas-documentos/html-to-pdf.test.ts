// @vitest-environment node
import { readFileSync } from "node:fs"
import path from "node:path"
import { describe, expect, it } from "vitest"
import { PDFDocument } from "pdf-lib"
import {
  renderComprovanteVendaUnico, renderTermoEntrega, renderTermoGarantia, type ComprovanteVendaDoc, type GarantiaSnapshot,
} from "@/lib/aparelhos/documents"
import { calcularGarantia } from "@/lib/aparelhos/warranty"
import { documentosParaPdf, parseDocumento, textoDoDocumento } from "./html-to-pdf"

const fonte = new Uint8Array(readFileSync(path.join(process.cwd(), "lib/identificacao/assets/NotoSans-Regular.ttf")))

const snap: GarantiaSnapshot = {
  versao: "v1", numeroGarantia: "GAR-2026-00123", politicaVersao: 2,
  loja: { nome: "Loja Sintética", cnpj: "00.000.000/0001-00", telefone: "(00) 0000-0000", email: "", endereco: { rua: "Rua Exemplo", numero: "100", cidade: "São Paulo", uf: "SP" } },
  cliente: { nome: "Maria Aparecida da Conceição", documentoMascarado: "***.456.789-**", telefone: "" },
  aparelho: {
    codigoInterno: "AP-000123", marca: "Apple", modelo: "iPhone 13", variante: "", armazenamento: "128 GB", memoriaRam: "", cor: "Azul",
    condicao: "seminovo", condicaoLabel: "Seminovo", imei1: "354678123456014", imei2: "", serial: "", estadoFisico: "Leves marcas", bateriaSaude: 87, acessoriosEntregues: "Cabo USB-C",
  },
  venda: { pedidoId: "VDA-2026-0042", dataVenda: "2026-11-20", preco: 3299.9, operador: "Operador Sintético" },
  garantia: { ...calcularGarantia("2026-11-20", 90), fabricanteInfo: "" },
  condicoes: ["A garantia cobre defeitos de funcionamento.", "Não cobre quedas ou umidade."],
  observacoes: "",
}

const comprovante: ComprovanteVendaDoc = {
  loja: { nome: "Loja Sintética", cnpj: "00.000.000/0001-00", telefone: "" },
  cliente: { nome: "Maria", documentoMascarado: "***.456.789-**" },
  pedidoId: "VDA-2026-0042", dataVenda: "2026-11-20", operador: "Operador",
  itens: [
    { nome: "iPhone 13 128 GB", quantidade: 1, valor: 3299.9, aparelho: { numeroGarantia: "GAR-2026-00123", imei: "354678123456014", legalDias: 90, contratualDias: 90, coberturaFim: "2027-05-19", cortesias: ["Película"] } },
    { nome: "Película", quantidade: 1, valor: 0, brinde: true },
  ],
  total: 3299.9,
  pagamentos: [{ label: "Pix", valor: 3299.9 }],
}

describe("HTML do documento → blocos", () => {
  it("lê o termo de garantia com rótulos, cobertura, condições e assinaturas", () => {
    const html = renderTermoGarantia(snap, "a4")
    const { title, blocks } = parseDocumento(html)
    expect(title).toBe("Garantia GAR-2026-00123")
    const texto = textoDoDocumento(html)
    expect(texto).toContain("Termo de garantia GAR-2026-00123")
    expect(texto).toContain("IMEI 1: 354678123456014")
    expect(texto).toContain("Garantia legal (inclusa)\n90 dias")
    expect(texto).toContain("Garantia total")
    expect(texto).toContain("A garantia cobre defeitos de funcionamento.")
    expect(texto).not.toMatch(/window\.print|<|&amp;/)
    expect(blocks.find((b) => b.kind === "sign")).toMatchObject({ cols: [["Maria Aparecida da Conceição", "Cliente"], ["Operador Sintético", "Responsável pela loja"]] })
    expect(blocks.filter((b) => b.kind === "li").map((b) => (b as { n: number }).n)).toEqual([1, 2])
  })

  it("comprovante e termo de entrega; aviso de SEM EFEITO vira faixa", () => {
    const c = textoDoDocumento(renderComprovanteVendaUnico(comprovante, "a4", "SEM EFEITO — venda cancelada. Segunda via apenas para consulta."))
    expect(c.split("\n")[0]).toBe("SEM EFEITO — venda cancelada. Segunda via apenas para consulta.")
    expect(c).toContain("Película (cortesia): sem cobrança")
    expect(c).toContain("Total da venda: R$")
    const e = textoDoDocumento(renderTermoEntrega(snap, "a4", false, { cortesias: ["Capa"] }))
    expect(e).toContain("Termo de entrega e recebimento")
    expect(e).toContain("Cortesias: Capa (sem cobrança)")
  })
})

describe("PDF", () => {
  it("um documento por PDF e vários num PDF único (cada um em página nova)", async () => {
    const termo = renderTermoGarantia(snap, "a4")
    const um = await documentosParaPdf([{ html: termo }], { titulo: "Documentos da venda VDA-2026-0042", fonte })
    const tres = await documentosParaPdf(
      [{ html: renderComprovanteVendaUnico(comprovante, "a4") }, { html: termo }, { html: renderTermoEntrega(snap, "a4") }],
      { titulo: "Documentos da venda VDA-2026-0042", fonte },
    )
    expect(Buffer.from(um.slice(0, 5)).toString()).toBe("%PDF-")
    const d1 = await PDFDocument.load(um)
    const d3 = await PDFDocument.load(tres)
    expect(d1.getPageCount()).toBeGreaterThanOrEqual(1)
    expect(d3.getPageCount()).toBeGreaterThanOrEqual(3)
    expect(d3.getTitle()).toBe("Documentos da venda VDA-2026-0042")
    const [w, h] = [d1.getPage(0).getWidth(), d1.getPage(0).getHeight()]
    expect([Math.round(w), Math.round(h)]).toEqual([595, 842])
  })

  it("texto longo pagina sem estourar e lista vazia é erro", async () => {
    const longo = { ...snap, condicoes: Array.from({ length: 80 }, (_, i) => `Condição ${i + 1}: ${"texto ".repeat(30)}`) }
    const pdf = await PDFDocument.load(await documentosParaPdf([{ html: renderTermoGarantia(longo, "a4") }], { titulo: "x", fonte }))
    expect(pdf.getPageCount()).toBeGreaterThan(2)
    await expect(documentosParaPdf([], { titulo: "x", fonte })).rejects.toThrow()
  })
})
