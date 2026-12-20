// @vitest-environment node
//
// OMNI-PDV-DOCUMENTOS-WHATSAPP-001 — central de documentos da venda (PDF + WhatsApp) contra
// PostgreSQL REAL e descartável + motor canônico de venda. A Meta é substituída por dublês
// injetados (nada sai para a internet); todo o resto (venda, garantia, HUB) é real.
// Sem ambiente = BLOQUEIO_EXPLICITO_PG.
import { afterAll, beforeAll, describe, expect, it } from "vitest"
import { Prisma, PrismaClient } from "@/generated/prisma"

function exigirBancoLocal(): string {
  const url = (process.env.APARELHOS_TEST_DATABASE_URL ?? "").trim()
  if (!url) throw new Error("BLOQUEIO_EXPLICITO_PG: defina APARELHOS_TEST_DATABASE_URL (PostgreSQL descartável preparado).")
  if (!["127.0.0.1", "localhost", "::1"].includes(new URL(url).hostname)) throw new Error("BLOQUEIO_EXPLICITO_PG: somente loopback.")
  for (const k of ["DATABASE_URL", "DIRECT_URL"]) {
    if ((process.env[k] ?? "").trim() !== url) throw new Error(`BLOQUEIO_EXPLICITO_PG: ${k} deve ser igual a APARELHOS_TEST_DATABASE_URL.`)
  }
  return url
}

const db = new PrismaClient({ datasourceUrl: exigirBancoLocal() })

import * as svc from "@/lib/aparelhos/service"
import { aparelhoPermissionsForRole } from "@/lib/aparelhos/permissions"
import { luhnCheckDigit } from "@/lib/aparelhos/imei"
import { upsertVendaInTransaction, type SalePayload } from "@/lib/ops-upsert-venda"
import { catalogoDaVenda, enviarPorWhatsApp, gerarPdf, listarEnvios, validarRefs, type DocsCtx, type EnvioDeps } from "@/lib/vendas-documentos/service"
import type { DocRef } from "@/lib/vendas-documentos/contrato"

type Db = Parameters<typeof svc.listarAparelhos>[2]
type SDb = Parameters<typeof catalogoDaVenda>[2]
const D = db as unknown as Db
const S = db as unknown as SDb
const sufixo = Date.now().toString(36)
const LOJA = `loja-docs-wa-${sufixo}`
const CPF = "52998224725"
const TEL_CADASTRO = "(11) 98765-4321"
const TEL_DIGITOS = "5511987654321"
let imeiSeq = 300000
const imei = () => { const body = `3567893${String(imeiSeq++).padStart(7, "0")}`; return body + String(luhnCheckDigit(body)) }
const ADMIN: svc.AparelhoCtx = { storeId: LOJA, actorId: "dono", actorLabel: "QA ADMIN", perms: aparelhoPermissionsForRole("ADMIN") }
const ctx = (role = "CAIXA", aparelhos = true): DocsCtx => ({ storeId: LOJA, actorId: `${role}-1`, actorLabel: `QA ${role}`, role, platform: false, aparelhos })

let cliente = ""
let sessao = ""
let seq = 0
const imeis: string[] = []

function ok<T extends { ok: boolean }>(r: T): Extract<T, { ok: true }> {
  if (!r.ok) throw new Error(`esperava ok, veio ${(r as unknown as { code: string }).code}: ${(r as unknown as { message: string }).message}`)
  return r as Extract<T, { ok: true }>
}

async function liberado(modelo: string) {
  const i = imei()
  imeis.push(i)
  const r = ok(await svc.cadastrarAparelho(ADMIN, {
    marca: "Samsung", modelo, armazenamento: "128 GB", cor: "Preto", condicao: "usado", imei1: i,
    custoAquisicao: 300, despesas: 0, precoVenda: 550, garantiaContratualDias: 90, checklist: { liga: "PASS" }, acessorios: {},
  }, D))
  ok(await svc.registrarConferenciaRestricao(ADMIN, r.aparelho.id, { resultado: "sem_restricao", fonte: "QA" }, D))
  ok(await svc.liberarParaVenda(ADMIN, r.aparelho.id, D))
  return db.aparelhoFisico.findUniqueOrThrow({ where: { id: r.aparelho.id } })
}

type Linha = { produtoId: string; price: number; aparelhoId?: string; contratualDias?: number }
function venda(linhas: Linha[]): SalePayload & { id: string } {
  const total = linhas.reduce((s, l) => s + l.price, 0)
  return {
    id: `VDA-DOCSWA-${sufixo}-${++seq}`,
    at: new Date().toISOString(),
    total,
    clienteId: cliente, customerName: "Maria QA",
    sessaoId: sessao,
    paymentBreakdown: { pix: total },
    lines: linhas.map((l) => ({
      inventoryId: l.produtoId, produtoId: l.produtoId, name: "Galaxy QA", quantity: 1, unitPrice: l.price, lineTotal: l.price,
      ...(l.aparelhoId ? { deviceSale: { version: 1, aparelhoId: l.aparelhoId, contratualDias: l.contratualDias ?? 90 } } : {}),
    })),
  } as SalePayload & { id: string }
}

const vender = (sale: SalePayload) =>
  db.$transaction((tx) => upsertVendaInTransaction(tx, LOJA, sale, "Operador QA", { enforceStock: true, requireCaixaSession: true }), { timeout: 20_000 })

/** Fotografia de tudo que reimpressão/envio NUNCA pode alterar. */
async function estadoProtegido() {
  const [produtos, movEstoque, movFin, receber, pagar, sessoes, operacoes, vendas, garantias, unidades] = await Promise.all([
    db.produto.findMany({ where: { storeId: LOJA }, orderBy: { id: "asc" }, select: { id: true, stock: true, price: true } }),
    db.movimentacaoEstoque.findMany({ where: { storeId: LOJA }, orderBy: { id: "asc" } }),
    db.movimentacaoFinanceira.findMany({ where: { storeId: LOJA }, orderBy: { id: "asc" } }),
    db.contaReceberTitulo.findMany({ where: { storeId: LOJA }, orderBy: { id: "asc" } }),
    db.contaPagarTitulo.findMany({ where: { storeId: LOJA }, orderBy: { id: "asc" } }),
    db.sessaoCaixa.findMany({ where: { storeId: LOJA }, orderBy: { id: "asc" } }),
    db.caixaOperacao.findMany({ where: { storeId: LOJA }, orderBy: { id: "asc" } }),
    db.venda.findMany({ where: { storeId: LOJA }, orderBy: { id: "asc" }, select: { id: true, status: true, payload: true, total: true } }),
    db.aparelhoVenda.findMany({ where: { storeId: LOJA }, orderBy: { id: "asc" } }),
    db.aparelhoFisico.findMany({ where: { storeId: LOJA }, orderBy: { id: "asc" }, select: { id: true, status: true, produtoId: true } }),
  ])
  return JSON.stringify({ produtos, movEstoque, movFin, receber, pagar, sessoes, operacoes, vendas, garantias, unidades })
}

/** Dublê da Meta: guarda o que receberia, sem rede. */
function meta() {
  const uploads: Array<{ bytes: Uint8Array; filename: string; mimeType: string }> = []
  const docs: Array<{ toDigits: string; mediaId: string; filename: string; caption?: string }> = []
  const templates: Array<{ toDigits: string; templateName: string; components?: unknown }> = []
  let n = 0
  const deps: EnvioDeps = {
    creds: async () => ({ phoneNumberId: "PNID-QA", accessToken: "token-qa" }),
    upload: async (_c, input) => { uploads.push(input); return `media-${++n}` },
    enviarDocumento: async (_c, input) => { docs.push(input); return { messages: [{ id: `wamid.doc.${n}` }] } },
    enviarTemplate: async (_c, input) => { templates.push(input); return { messages: [{ id: `wamid.tpl.${n}` }] } },
    env: {},
  }
  return { deps, uploads, docs, templates }
}

async function abrirJanela() {
  // Cliente falou com a loja há 1 hora (janela de atendimento de 24 h aberta).
  const contato = (await db.whatsAppContact.findFirst({ where: { storeId: LOJA, phoneDigits: TEL_DIGITOS } }))
    ?? (await db.whatsAppContact.create({ data: { storeId: LOJA, phoneDigits: TEL_DIGITOS, displayName: "Maria QA" } }))
  const conv = (await db.whatsAppConversation.findFirst({ where: { storeId: LOJA, contactId: contato.id } }))
    ?? (await db.whatsAppConversation.create({ data: { storeId: LOJA, contactId: contato.id, status: "open" } }))
  await db.whatsAppMessage.create({ data: { storeId: LOJA, conversationId: conv.id, direction: "inbound", body: "Oi", createdAt: new Date(Date.now() - 3600_000) } })
}

let vendaAparelho = ""
let vendaPendente = ""
let vendaOutra = ""
let avId = ""

beforeAll(async () => {
  await db.store.create({ data: { id: LOJA, name: "Loja Documentos QA", cnpj: "00.000.000/0001-00", moduleAccess: Prisma.DbNull } })
  await db.storeSettings.create({ data: { storeId: LOJA, printerConfig: { capabilities: { version: 1, overrides: { "catalog.serializedDevices": true } } } } })
  cliente = (await db.cliente.create({ data: { storeId: LOJA, name: "Maria QA", document: CPF, phone: TEL_CADASTRO } })).id
  sessao = (await db.sessaoCaixa.create({ data: { storeId: LOJA, operador: "Caixa QA" } })).id
  const a = await liberado("S23 docs")
  const s1 = venda([{ produtoId: a.produtoId, price: 550, aparelhoId: a.id }])
  await vender(s1)
  vendaAparelho = s1.id
  avId = (await db.aparelhoVenda.findFirstOrThrow({ where: { aparelhoId: a.id } })).id
  const b = await liberado("A07 pendente docs")
  const s2 = venda([{ produtoId: b.produtoId, price: 450 }])
  await vender(s2)
  vendaPendente = s2.id
  const c = await liberado("A15 outra venda")
  const s3 = venda([{ produtoId: c.produtoId, price: 500, aparelhoId: c.id }])
  await vender(s3)
  vendaOutra = s3.id
}, 60_000)
afterAll(async () => { await db.$disconnect() })

describe("Catálogo da venda", () => {
  it("lista comprovante + termo de garantia + termo de entrega e o telefone do cadastro", async () => {
    const cat = ok(await catalogoDaVenda(ctx(), vendaAparelho, S, { creds: async () => null }))
    expect(cat.documentos.map((d) => d.chave)).toEqual(["comprovante", `garantia:av:${avId}`, `entrega:av:${avId}`])
    expect(cat.cliente).toMatchObject({ nome: "Maria QA", telefone: TEL_DIGITOS, telefoneFormatado: "+55 (11) 98765-4321" })
    expect(cat.whatsapp.configurado).toBe(false)
    expect(cat.documentos[1]!.impressao).toEqual({ tipo: "termo_garantia", aparelhoVendaId: avId })
  })

  it("aparelho vendido SEM IMEI aparece pela linha (garantia reservada)", async () => {
    const cat = ok(await catalogoDaVenda(ctx(), vendaPendente, S, { creds: async () => null }))
    expect(cat.documentos.map((d) => d.chave)).toEqual(["comprovante", "garantia:linha:0", "entrega:linha:0"])
    expect(cat.documentos[1]!.detalhe).toMatch(/IMEI pendente/)
  })

  it("loja sem Aparelhos: só o comprovante; venda de outra loja não existe", async () => {
    const cat = ok(await catalogoDaVenda(ctx("CAIXA", false), vendaAparelho, S, { creds: async () => null }))
    expect(cat.documentos.map((d) => d.chave)).toEqual(["comprovante"])
    expect(await catalogoDaVenda({ ...ctx(), storeId: `outra-${sufixo}` }, vendaAparelho, S)).toMatchObject({ ok: false, code: "VENDA_NAO_ENCONTRADA" })
  })

  it("termo de OUTRA venda é recusado (nunca mistura documentos)", async () => {
    const outra = ok(await catalogoDaVenda(ctx(), vendaOutra, S, { creds: async () => null }))
    const refAlheia = outra.documentos[1]!.ref
    expect(await validarRefs(ctx(), vendaAparelho, [refAlheia], S)).toMatchObject({ ok: false, code: "DOCUMENTO_FORA_DA_VENDA" })
    expect(await validarRefs(ctx(), vendaAparelho, [{ t: "garantia", linha: 0 }], S)).toMatchObject({ ok: false, code: "DOCUMENTO_FORA_DA_VENDA" })
  })
})

describe("PDF", () => {
  const refs = (): DocRef[] => [{ t: "comprovante" }, { t: "garantia", av: avId }, { t: "entrega", av: avId }]

  it("individual e unificado, sem alterar estoque, caixa, financeiro nem garantia", async () => {
    const antes = await estadoProtegido()
    const um = ok(await gerarPdf(ctx(), vendaAparelho, [{ t: "garantia", av: avId }], S))
    expect(Buffer.from(um.bytes.slice(0, 5)).toString()).toBe("%PDF-")
    expect(um.arquivo).toBe(`Garantia-${vendaAparelho}.pdf`)
    const todos = ok(await gerarPdf(ctx(), vendaAparelho, refs(), S))
    expect(todos.arquivo).toBe(`Documentos-${vendaAparelho}.pdf`)
    expect(todos.bytes.length).toBeGreaterThan(um.bytes.length)
    const { PDFDocument } = await import("pdf-lib")
    const p1 = await PDFDocument.load(um.bytes)
    const p3 = await PDFDocument.load(todos.bytes)
    expect(p3.getPageCount()).toBeGreaterThanOrEqual(3)
    expect(p1.getTitle()).toBe(`Documentos da venda ${vendaAparelho}`)
    // Nome de arquivo e metadados sem CPF / IMEI / telefone.
    for (const t of [um.arquivo, todos.arquivo, p1.getTitle() ?? ""]) {
      expect(t).not.toContain(CPF)
      for (const i of imeis) expect(t).not.toContain(i)
    }
    // Termo pendente (sem IMEI) também gera PDF.
    ok(await gerarPdf(ctx(), vendaPendente, [{ t: "garantia", linha: 0 }], S))
    expect(await estadoProtegido()).toBe(antes)
  })
})

describe("WhatsApp", () => {
  it("exige confirmação, telefone válido e WhatsApp configurado — sem enviar nada", async () => {
    const m = meta()
    const base = { pedidoId: vendaAparelho, refs: [{ t: "comprovante" } as DocRef], unificado: true, telefone: TEL_CADASTRO }
    expect(await enviarPorWhatsApp(ctx(), { ...base, confirmado: false }, S, m.deps)).toMatchObject({ ok: false, code: "CONFIRMACAO_OBRIGATORIA" })
    expect(await enviarPorWhatsApp(ctx(), { ...base, telefone: "123", confirmado: true }, S, m.deps)).toMatchObject({ ok: false, code: "TELEFONE_INVALIDO" })
    expect(await enviarPorWhatsApp(ctx(), { ...base, confirmado: true }, S, { ...m.deps, creds: async () => null })).toMatchObject({ ok: false, code: "WHATSAPP_NAO_CONFIGURADO" })
    expect(m.uploads).toHaveLength(0)
  })

  it("fora da janela de 24 h e sem modelo aprovado: recusa sem subir arquivo", async () => {
    const m = meta()
    const r = await enviarPorWhatsApp(ctx(), { pedidoId: vendaAparelho, refs: [{ t: "comprovante" }], unificado: true, telefone: TEL_CADASTRO, confirmado: true }, S, m.deps)
    expect(r).toMatchObject({ ok: false, code: "FORA_JANELA_24H" })
    expect(m.uploads).toHaveLength(0)
    expect(await db.whatsAppMessage.count({ where: { storeId: LOJA, direction: "outbound" } })).toBe(0)
  })

  it("fora da janela COM modelo aprovado: documento vai no cabeçalho do template, por media id", async () => {
    const m = meta()
    m.deps.env = { WHATSAPP_TEMPLATE_DOCUMENTOS_VENDA: "documentos_venda" }
    const r = ok(await enviarPorWhatsApp(ctx(), { pedidoId: vendaAparelho, refs: [{ t: "comprovante" }], unificado: true, telefone: TEL_CADASTRO, confirmado: true }, S, m.deps))
    expect(r.via).toBe("template")
    expect(m.templates).toHaveLength(1)
    expect(m.templates[0]).toMatchObject({ toDigits: TEL_DIGITOS, templateName: "documentos_venda" })
    expect(JSON.stringify(m.templates[0]!.components)).toContain('"document":{"id":"media-1"')
    expect(JSON.stringify(m.templates[0]!.components)).not.toContain("link")
  })

  it("unificado e individual dentro da janela: PDFs privados (media id), registrados no HUB, sem efeitos colaterais", async () => {
    await abrirJanela()
    const antes = await estadoProtegido()
    const refs: DocRef[] = [{ t: "comprovante" }, { t: "garantia", av: avId }, { t: "entrega", av: avId }]

    const m1 = meta()
    const uni = ok(await enviarPorWhatsApp(ctx(), { pedidoId: vendaAparelho, refs, unificado: true, telefone: TEL_CADASTRO, confirmado: true }, S, m1.deps))
    expect(uni.via).toBe("janela")
    expect(uni.enviados).toHaveLength(1)
    expect(m1.uploads).toHaveLength(1)
    expect(m1.uploads[0]!.mimeType).toBe("application/pdf")
    expect(Buffer.from(m1.uploads[0]!.bytes.slice(0, 5)).toString()).toBe("%PDF-")
    expect(m1.docs[0]).toMatchObject({ toDigits: TEL_DIGITOS, mediaId: "media-1", filename: `Documentos-${vendaAparelho}.pdf` })

    const m2 = meta()
    const ind = ok(await enviarPorWhatsApp(ctx(), { pedidoId: vendaAparelho, refs, unificado: false, telefone: "11987654321", confirmado: true }, S, m2.deps))
    expect(ind.enviados.map((e) => e.arquivo)).toEqual([`Comprovante-${vendaAparelho}.pdf`, `Garantia-${vendaAparelho}-1.pdf`, `Termo-entrega-${vendaAparelho}-1.pdf`])
    expect(m2.uploads).toHaveLength(3)

    // HUB: uma conversa do contato, mensagens de documento com a venda e sem dado sensível no texto.
    const msgs = await db.whatsAppMessage.findMany({ where: { storeId: LOJA, direction: "outbound", messageType: "document" }, orderBy: { createdAt: "asc" } })
    const daVenda = msgs.filter((x) => JSON.stringify(x.payload).includes(vendaAparelho))
    expect(daVenda.length).toBeGreaterThanOrEqual(4)
    for (const msg of daVenda) {
      const texto = `${msg.body} ${JSON.stringify(msg.payload)}`
      expect(texto).not.toContain(CPF)
      for (const i of imeis) expect(texto).not.toContain(i)
      expect(texto).not.toMatch(/https?:\/\//)
    }
    const conv = await db.whatsAppConversation.findFirstOrThrow({ where: { id: daVenda[0]!.conversationId } })
    expect(conv.lastMessagePreview).toContain(vendaAparelho)
    const envios = await listarEnvios(LOJA, vendaAparelho, S)
    expect(envios[0]!.telefoneMascarado).toBe("••••4321")
    expect(await estadoProtegido()).toBe(antes)
  })

  it("reenvio: mesmos documentos, mesmo número, registrado como reenvio; número diferente é recusado", async () => {
    const envios = await listarEnvios(LOJA, vendaAparelho, S)
    const original = envios.find((e) => e.unificado && e.via === "janela")!
    const antes = await estadoProtegido()
    const m = meta()
    expect(await enviarPorWhatsApp(ctx(), { pedidoId: vendaAparelho, refs: [], unificado: false, telefone: "(21) 99999-0000", confirmado: true, reenvioDe: original.id }, S, m.deps))
      .toMatchObject({ ok: false, code: "TELEFONE_DIVERGENTE" })
    const r = ok(await enviarPorWhatsApp(ctx(), { pedidoId: vendaAparelho, refs: [], unificado: false, telefone: "", confirmado: true, reenvioDe: original.id }, S, m.deps))
    expect(r.enviados).toHaveLength(1)
    expect(m.docs[0]!.toDigits).toBe(TEL_DIGITOS)
    const depois = await listarEnvios(LOJA, vendaAparelho, S)
    expect(depois[0]).toMatchObject({ reenvioDe: original.id, unificado: true, documentos: 3 })
    // Reenvio por id de outra venda não vale.
    expect(await enviarPorWhatsApp(ctx(), { pedidoId: vendaOutra, refs: [], unificado: false, telefone: "", confirmado: true, reenvioDe: original.id }, S, m.deps))
      .toMatchObject({ ok: false, code: "ENVIO_NAO_ENCONTRADO" })
    expect(await estadoProtegido()).toBe(antes)
  })

  it("falha da Meta: nada registrado como enviado", async () => {
    const m = meta()
    const antes = await db.whatsAppMessage.count({ where: { storeId: LOJA, direction: "outbound" } })
    const r = await enviarPorWhatsApp(ctx(), { pedidoId: vendaPendente, refs: [{ t: "comprovante" }], unificado: true, telefone: TEL_CADASTRO, confirmado: true }, S,
      { ...m.deps, enviarDocumento: async () => { throw new Error("(400) recusado") } })
    expect(r).toMatchObject({ ok: false, code: "WHATSAPP_FALHOU" })
    expect(await db.whatsAppMessage.count({ where: { storeId: LOJA, direction: "outbound" } })).toBe(antes)
  })
})
