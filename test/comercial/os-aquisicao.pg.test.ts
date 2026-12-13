// @vitest-environment node
//
// OMNI-COMMERCIAL-ENTERPRISE-EVOLUTION-001 · VC-08a — "cliente desiste do reparo e vende o aparelho
// para a loja", em PostgreSQL REAL e descartável: OS real (`ordens_servico`) + serviço real de
// aquisição. Sem ambiente = BLOQUEIO_EXPLICITO_PG (nunca skip). Prepare com scripts/aparelhos/prepare-pg.mjs.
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

import * as apa from "@/lib/aparelhos/service"
import { aparelhoPermissionsForRole } from "@/lib/aparelhos/permissions"
import { luhnCheckDigit } from "@/lib/aparelhos/imei"
import { adquirirAparelhoDaOS } from "@/lib/comercial/os-aquisicao"

type Db = Parameters<typeof apa.listarAparelhos>[2]
const D = db as unknown as Db
const sufixo = Date.now().toString(36)
const LOJA_A = `loja-osaq-a-${sufixo}`
const LOJA_B = `loja-osaq-b-${sufixo}`
let imeiSeq = 500000
const imei = () => { const body = `3567893${String(imeiSeq++).padStart(7, "0")}`; return body + String(luhnCheckDigit(body)) }
let opSeq = 0
const op = () => `osaq_${sufixo}_${++opSeq}`

const ctx = (storeId: string, role: string, actorId = `${role}-1`): apa.AparelhoCtx => ({ storeId, actorId, actorLabel: `QA ${role}`, perms: aparelhoPermissionsForRole(role) })
const VENDEDOR_A = ctx(LOJA_A, "VENDEDOR", "vendedor-a")
const GERENTE_A = ctx(LOJA_A, "GERENTE", "gerente-a")
const TECNICO_A = ctx(LOJA_A, "TECNICO", "tecnico-a")
const ADMIN_B = ctx(LOJA_B, "ADMIN", "dono-b")

let clienteA = ""

function ok<T extends { ok: boolean }>(r: T | apa.Fail): T {
  if (!r.ok) throw new Error(`esperava ok, veio ${(r as apa.Fail).code}: ${(r as apa.Fail).message}`)
  return r as T
}

async function criarOS(storeId: string, equipamento: Record<string, unknown>, identificacao?: Record<string, unknown>) {
  const id = `os-${sufixo}-${++opSeq}`
  const codigo = `OS-2026-${String(opSeq).padStart(5, "0")}`
  const payload = {
    id, codigo, storeId, clienteId: clienteA, cliente: { id: clienteA, nome: "Cliente OS QA" }, status: "aguardando_aprovacao",
    equipamento: { id: `eq-${id}`, tipo: "Smartphone", defeitoRelatado: "Tela quebrada", ...equipamento },
    timeline: [{ id: "t1", tipo: "criacao", descricao: "OS aberta", em: "2026-11-20T12:00:00.000Z" }],
    ...(identificacao ? { provaEntradaV3: { versao: 1, criadoEm: "2026-11-20T12:00:00.000Z", identificacao } } : {}),
  }
  const row = await db.ordemServico.create({ data: { id, storeId, numero: codigo, payload: payload as Prisma.InputJsonValue, equipamento: String(equipamento.modelo ?? ""), defeito: "Tela quebrada", clienteId: clienteA } })
  return { id, codigo, payload, updatedAt: row.updatedAt }
}

const corpo = (extra: Record<string, unknown> = {}) => ({
  operationId: op(), consentimentoCliente: true, vendedorDocumento: "123.456.789-09", condicao: "usado",
  valorTotal: 350, formaPagamento: "pix", documentoOrigemTipo: "declaracao_procedencia", ...extra,
})

beforeAll(async () => {
  const caps = { version: 1, overrides: { "catalog.serializedDevices": true } }
  for (const id of [LOJA_A, LOJA_B]) {
    await db.store.create({ data: { id, name: `Loja QA ${id}`, cnpj: "00.000.000/0001-00", moduleAccess: Prisma.DbNull } })
    await db.storeSettings.create({ data: { storeId: id, printerConfig: { capabilities: caps } } })
  }
  clienteA = (await db.cliente.create({ data: { storeId: LOJA_A, name: "Cliente OS QA", document: "12345678909" } })).id
}, 60_000)

afterAll(async () => { await db.$disconnect() })

describe("VC-08a — aquisição a partir da OS", () => {
  it("pré-preenche da OS, cria aquisição AGUARDANDO aprovação, vincula a OS e não toca na OS", async () => {
    const IMEI = imei()
    const os = await criarOS(LOJA_A, { marca: "Samsung", modelo: "A54" }, { imei: IMEI, modelo: "Galaxy A54", cor: "Preto" })
    const body = corpo()
    const r = ok(await adquirirAparelhoDaOS(VENDEDOR_A, os.id, body, D))
    expect(r).toMatchObject({ identificacao: "imei", identificacaoPendente: false, os: { id: os.id, codigo: os.codigo }, aquisicao: { status: "aguardando_aprovacao" } })
    const aq = await db.aparelhoAquisicao.findUniqueOrThrow({ where: { id: r.aquisicao.id }, include: { aparelhos: true } })
    expect(aq).toMatchObject({ storeId: LOJA_A, tipo: "compra_cliente", clienteId: clienteA, valorTotal: 350, pagamentoStatus: "pendente" })
    expect(aq.observacoes).toContain(os.codigo)
    expect(aq.observacoes).toContain(os.id)
    expect(aq.vendedorDocMascarado).toBe("***.456.789-**")
    expect(aq.vendedorDocHash).toBeTruthy()
    expect(aq.aparelhos).toHaveLength(1)
    // Sem transferência automática: propriedade continua aguardando a aprovação.
    expect(aq.aparelhos[0]).toMatchObject({ imei1: IMEI, marca: "Samsung", modelo: "Galaxy A54", cor: "Preto", status: "em_avaliacao", propriedade: "aguardando_aquisicao" })
    const ev = await db.aparelhoEvento.findFirstOrThrow({ where: { storeId: LOJA_A, tipo: "os_aquisicao", aparelhoId: aq.aparelhos[0].id } })
    expect(ev.dados).toMatchObject({ osId: os.id, osCodigo: os.codigo, aquisicaoId: aq.id, consentimentoCliente: true, identificacao: "imei" })
    expect(JSON.stringify(ev.dados)).not.toContain("12345678909")
    // OS intacta (payload, timeline e updatedAt).
    const osDepois = await db.ordemServico.findUniqueOrThrow({ where: { id: os.id } })
    expect(osDepois.payload).toEqual(os.payload)
    expect(osDepois.updatedAt.getTime()).toBe(os.updatedAt.getTime())

    // Replay do mesmo operationId: mesma aquisição, nada novo.
    const n = await db.aparelhoAquisicao.count({ where: { storeId: LOJA_A } })
    const replay = ok(await adquirirAparelhoDaOS(VENDEDOR_A, os.id, body, D))
    expect(replay).toMatchObject({ replay: true, aquisicao: { id: aq.id }, aparelho: { id: aq.aparelhos[0].id } })
    expect(await db.aparelhoAquisicao.count({ where: { storeId: LOJA_A } })).toBe(n)
    // Mesmo operationId com outros dados é recusado.
    expect(await adquirirAparelhoDaOS(VENDEDOR_A, os.id, { ...body, valorTotal: 999 }, D)).toMatchObject({ ok: false, code: "OPERACAO_REUTILIZADA" })
    // Outra tentativa para a MESMA OS com aquisição pendente: recusada.
    expect(await adquirirAparelhoDaOS(VENDEDOR_A, os.id, corpo(), D)).toMatchObject({ ok: false, status: 409, code: "OS_AQUISICAO_EXISTENTE" })

    // Aprovação segue o fluxo EXISTENTE (outro papel): só então a propriedade passa à loja.
    ok(await apa.decidirAquisicao(GERENTE_A, aq.id, { decisao: "aprovar" }, D))
    expect((await db.aparelhoFisico.findUniqueOrThrow({ where: { id: aq.aparelhos[0].id } })).propriedade).toBe("loja")
    expect(await adquirirAparelhoDaOS(VENDEDOR_A, os.id, corpo(), D)).toMatchObject({ ok: false, code: "OS_AQUISICAO_EXISTENTE" })
  })

  it("aquisição recusada libera nova tentativa para a mesma OS", async () => {
    const os = await criarOS(LOJA_A, { marca: "Motorola", modelo: "G84", numeroSerie: imei() })
    const r1 = ok(await adquirirAparelhoDaOS(VENDEDOR_A, os.id, corpo(), D))
    ok(await apa.decidirAquisicao(GERENTE_A, r1.aquisicao.id, { decisao: "recusar", motivo: "Valor não acordado" }, D))
    const r2 = ok(await adquirirAparelhoDaOS(VENDEDOR_A, os.id, corpo({ valorTotal: 300 }), D))
    expect(r2.aquisicao.id).not.toBe(r1.aquisicao.id)
    expect(r2.identificacao).toBe("imei")
  })

  it("OS sem identificador → identificação pendente; a unidade nunca é liberada para venda", async () => {
    const os = await criarOS(LOJA_A, { marca: "Xiaomi", modelo: "Redmi Note 12" })
    const r = ok(await adquirirAparelhoDaOS(VENDEDOR_A, os.id, corpo(), D))
    expect(r).toMatchObject({ identificacao: "nenhuma", identificacaoPendente: true })
    const u = await db.aparelhoFisico.findUniqueOrThrow({ where: { id: r.aparelho.id } })
    expect(u).toMatchObject({ imei1: null, serial: null })
    ok(await apa.decidirAquisicao(GERENTE_A, r.aquisicao.id, { decisao: "aprovar" }, D))
    expect((await apa.liberarParaVenda(GERENTE_A, r.aparelho.id, D)).ok).toBe(false)
  })

  it("falha no meio da criação desfaz tudo (sem aquisição órfã nem vínculo)", async () => {
    const IMEI = imei()
    ok(await apa.cadastrarAparelho(GERENTE_A, { marca: "Apple", modelo: "iPhone 11", condicao: "usado", imei1: IMEI, custoAquisicao: 10, precoVenda: 0 }, D))
    const os = await criarOS(LOJA_A, { marca: "Apple", modelo: "iPhone 11" }, { imei: IMEI })
    const antes = { aq: await db.aparelhoAquisicao.count({ where: { storeId: LOJA_A } }), ev: await db.aparelhoEvento.count({ where: { storeId: LOJA_A, tipo: "os_aquisicao" } }) }
    expect(await adquirirAparelhoDaOS(VENDEDOR_A, os.id, corpo(), D)).toMatchObject({ ok: false, code: "IMEI_DUPLICADO" })
    expect(await db.aparelhoAquisicao.count({ where: { storeId: LOJA_A } })).toBe(antes.aq)
    expect(await db.aparelhoEvento.count({ where: { storeId: LOJA_A, tipo: "os_aquisicao" } })).toBe(antes.ev)
  })

  it("recusas: consentimento, documento, permissão, outra loja e OS inexistente", async () => {
    const os = await criarOS(LOJA_A, { marca: "LG", modelo: "K62", numeroSerie: imei() })
    expect(await adquirirAparelhoDaOS(VENDEDOR_A, os.id, corpo({ consentimentoCliente: false }), D)).toMatchObject({ code: "CONSENTIMENTO_OBRIGATORIO" })
    expect(await adquirirAparelhoDaOS(VENDEDOR_A, os.id, corpo({ vendedorDocumento: "" }), D)).toMatchObject({ code: "DOCUMENTO_VENDEDOR" })
    expect(await adquirirAparelhoDaOS(VENDEDOR_A, os.id, corpo({ operationId: "x" }), D)).toMatchObject({ code: "OPERACAO_INVALIDA" })
    expect(await adquirirAparelhoDaOS(TECNICO_A, os.id, corpo(), D)).toMatchObject({ status: 403, code: "SEM_PERMISSAO" })
    expect(await adquirirAparelhoDaOS(ADMIN_B, os.id, corpo(), D)).toMatchObject({ status: 404, code: "OS_NAO_ENCONTRADA" })
    expect(await adquirirAparelhoDaOS(VENDEDOR_A, "os-inexistente", corpo(), D)).toMatchObject({ status: 404, code: "OS_NAO_ENCONTRADA" })
    expect(await db.aparelhoAquisicao.count({ where: { storeId: LOJA_B } })).toBe(0)
  })
})
