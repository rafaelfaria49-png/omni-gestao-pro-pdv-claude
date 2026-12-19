// OMNI-SAAS-003 — cobrança recorrente (provedor SINTÉTICO de laboratório) em PostgreSQL REAL e
// descartável: contratação, pagamento, webhook, conciliação, carência, cancelamento, reativação,
// suspensão, incerteza externa, concorrência e isolamento financeiro do lojista.
// Sem ambiente = BLOQUEIO_EXPLICITO_PG (nunca skip). Prepare com scripts/saas/prepare-pg.mjs.
// Nenhuma chamada sai da máquina: o provedor é `ProvedorLaboratorio` (memória do processo).
// Relógio: datas da assinatura são postas RELATIVAS ao now() do banco quando o cenário precisa
// "andar no tempo" (mesmo método do SAAS-002).
import { afterAll, beforeAll, describe, expect, it } from "vitest"
import { PrismaClient } from "@/generated/prisma"
import { CaixaOriginalFechadoError, upsertVendaInTransaction, type SalePayload } from "@/lib/ops-upsert-venda"
import { MARCA_LABORATORIO, _reiniciarAtestacaoParaTeste } from "@/lib/saas/cadastro/laboratorio"
import { aplicarCobrancaReconsultada, conciliarOrganizacao, processarEventosPendentes, registrarEvento } from "@/lib/saas/billing/conciliacao"
import { cancelarRenovacao, contratarAssinatura, type ContextoCobranca } from "@/lib/saas/billing/contratacao"
import { conciliarCobrancas } from "@/lib/saas/billing/cron-cobranca"
import { diaSaoPaulo } from "@/lib/saas/billing/datas"
import { ProvedorLaboratorio, provedorLaboratorioGlobal, type EventoSintetico } from "@/lib/saas/billing/laboratorio"
import { montarPainelAssinatura, obterCobranca, resolverOrganizacaoDaSessao } from "@/lib/saas/billing/servidor"
import { usuarioDaOfertaComercial } from "@/lib/saas/billing/stripe-legado"
import { validarEventoAsaas } from "@/lib/saas/billing/webhook"
import { estenderTeste, reativarAssinatura, suspenderAssinatura } from "@/lib/saas/assinatura-admin"
import { entitlementDaLojaNaTx, ehRecusaPorAssinatura } from "@/lib/saas/escrita-permitida"
import { materializarTransicoes } from "@/lib/saas/transicoes"
import { assertVagaUsuario, CODIGO_LIMITE_USUARIOS } from "@/lib/saas/vagas"
import { condicoesContratadas, PLANO_VENDAS_E_ESTOQUE } from "@/lib/saas/planos"

function exigirBancoLocal(): string {
  const url = (process.env.SAAS_TEST_DATABASE_URL ?? "").trim()
  if (!url) throw new Error("BLOQUEIO_EXPLICITO_PG: defina SAAS_TEST_DATABASE_URL (PostgreSQL descartável preparado).")
  if (!["127.0.0.1", "localhost", "::1"].includes(new URL(url).hostname)) throw new Error("BLOQUEIO_EXPLICITO_PG: somente loopback.")
  for (const k of ["DATABASE_URL", "DIRECT_URL"]) {
    if ((process.env[k] ?? "").trim() !== url) throw new Error(`BLOQUEIO_EXPLICITO_PG: ${k} deve ser igual a SAAS_TEST_DATABASE_URL.`)
  }
  return url
}

const url = exigirBancoLocal()
const LAB_ID = "lab-billing-003-teste-pg"
const TOKEN = "tok-webhook-laboratorio-saas-003-0123456789"
process.env.SAAS_ENTITLEMENT_ENFORCE = "on"
process.env.SAAS_COBRANCA = "on"
process.env.SAAS_COBRANCA_AMBIENTE = "laboratorio"
process.env.SAAS_LABORATORIO_ID = LAB_ID
process.env.ASAAS_WEBHOOK_TOKEN = TOKEN
delete process.env.VERCEL
delete process.env.VERCEL_ENV

const db = new PrismaClient({ datasourceUrl: url })
const db2 = new PrismaClient({ datasourceUrl: url }) // segundo pool: concorrência real entre instâncias
const H = 60 * 60 * 1000
const D = 24 * H
const sufixo = Date.now().toString(36)
const PRECO = PLANO_VENDAS_E_ESTOQUE.precoMensalCentavos
const PLATAFORMA = { adminUserId: "plataforma-qa", motivo: "teste de laboratório SAAS-003" }
let banco = ""
let comentarioAnterior: string | null = null
let seq = 0

const agoraBanco = async (): Promise<Date> => (await db.$queryRaw<{ agora: Date }[]>`SELECT now() AS agora`)[0].agora
const sub = (org: string) => db.subscription.findUniqueOrThrow({ where: { organizationId: org } })
const modo = async (storeId: string) => (await entitlementDaLojaNaTx(db, storeId))!.entitlement.modo

type Loja = { org: string; storeId: string; adminUserId: string; ctx: ContextoCobranca; agora: Date }

/** Organização + assinatura + loja(s) + ADMIN dono (OWNER). Datas relativas ao relógio do banco. */
async function criarOrg(nome: string, campos: (agora: Date) => Record<string, unknown>, lojas = 1): Promise<Loja> {
  const agora = await agoraBanco()
  const org = `org3-${nome}-${sufixo}`
  await db.organization.create({ data: { id: org, nome: `Org ${nome}`, contatoEmail: `${org}@teste.invalid`, contatoWhatsapp: "5511999990000", origem: "assistido" } })
  await db.subscription.create({ data: { organizationId: org, status: "trialing", trialStartedAt: new Date(agora.getTime() - 3 * D), ...condicoesContratadas(PLANO_VENDAS_E_ESTOQUE), ...campos(agora) } })
  const storeId = `loja3-${nome}-${sufixo}`
  for (let i = 0; i < lojas; i++) {
    await db.store.create({ data: { id: i === 0 ? storeId : `${storeId}-${i}`, name: `Loja ${nome} ${i}`, organizationId: org } })
  }
  const admin = await db.adminUser.create({
    data: { name: `dono ${nome}`, email: `dono-${nome}-${sufixo}@teste.invalid`, password: "x", role: "ADMIN", accessScope: "STORE", lojaId: storeId, adminUserStores: { create: [{ storeId }] } },
    select: { id: true },
  })
  await db.organizationMember.create({ data: { organizationId: org, adminUserId: admin.id, papel: "OWNER" } })
  return { org, storeId, adminUserId: admin.id, ctx: { organizationId: org, adminUserId: admin.id }, agora }
}

/** CPF sintético válido (dígitos verificadores calculados), único por chamada. */
function cpfSintetico(): string {
  const base = String(100000000 + ((Date.now() + ++seq * 7919) % 899999999)).slice(0, 9).split("").map(Number)
  const dv = (ns: number[]) => {
    const s = ns.reduce((a, n, i) => a + n * (ns.length + 1 - i), 0) % 11
    return s < 2 ? 0 : 11 - s
  }
  const d1 = dv(base)
  const d2 = dv([...base, d1])
  return [...base, d1, d2].join("")
}

const pedidoPix = () => ({ metodo: "pix" as const, documento: cpfSintetico(), urlBase: "http://127.0.0.1:3000" })
const pedidoCartao = () => ({ metodo: "cartao" as const, documento: cpfSintetico(), urlBase: "http://127.0.0.1:3000" })

/** Entrega um evento sintético pelo caminho durável (registro → worker). */
async function entregar(lab: ProvedorLaboratorio, ev: EventoSintetico) {
  const v = validarEventoAsaas(ev)
  if (!v.ok || "ignorar" in v) throw new Error("evento sintético inválido")
  const r = await registrarEvento(db, lab, v.evento)
  const p = await processarEventosPendentes(db, lab, { id: r.id, limite: 1 })
  return { ...r, ...p }
}

const cobrancasLab = (lab: ProvedorLaboratorio, subId: string) => [...lab.cobrancas.values()].filter((c) => c.assinaturaId === subId)

/** Snapshot (md5) das tabelas financeiras/transacionais do LOJISTA. */
const TABELAS_LOJISTA = ["vendas", "venda_itens", "contas_receber_titulos", "contas_pagar_titulos", "movimentacoes_financeiras", "sessoes_caixa", "movimentacoes_estoque", "estoque_produtos", "notas_fiscais"]
async function snapshotLojista() {
  const r: Record<string, string> = {}
  for (const t of TABELAS_LOJISTA) {
    const [l] = await db.$queryRawUnsafe<{ h: string | null; n: number }[]>(`SELECT md5(coalesce(string_agg(x::text, '|' ORDER BY x::text), '')) AS h, count(*)::int AS n FROM "${t}" x`)
    r[t] = `${l.n}:${l.h}`
  }
  return r
}

let financeiroAntes: Record<string, string> = {}

beforeAll(async () => {
  banco = (await db.$queryRaw<{ b: string }[]>`SELECT current_database()::text AS b`)[0].b
  comentarioAnterior = (await db.$queryRaw<{ c: string | null }[]>`SELECT shobj_description(d.oid, 'pg_database') AS c FROM pg_database d WHERE d.datname = current_database()`)[0].c
  await db.$executeRawUnsafe(`COMMENT ON DATABASE "${banco}" IS '${MARCA_LABORATORIO}${LAB_ID}'`)
  _reiniciarAtestacaoParaTeste()
  financeiroAntes = await snapshotLojista()
})

afterAll(async () => {
  await db.$executeRawUnsafe(comentarioAnterior ? `COMMENT ON DATABASE "${banco}" IS '${comentarioAnterior.replace(/'/g, "''")}'` : `COMMENT ON DATABASE "${banco}" IS NULL`)
  await db.$disconnect()
  await db2.$disconnect()
})

describe("ambiente de cobrança", () => {
  it("laboratório só com o banco atestado; produção literal-off; sandbox exige chave de homologação", async () => {
    const c = await obterCobranca(db)
    expect(c.ok && c.ambiente.modo).toBe("laboratorio")
    _reiniciarAtestacaoParaTeste()
    expect(await obterCobranca(db, { ...process.env, SAAS_LABORATORIO_ID: "lab-outro-identificador-x" })).toEqual({ ok: false, motivo: "laboratorio_nao_atestado" })
    _reiniciarAtestacaoParaTeste()
    expect(await obterCobranca(db, { ...process.env, SAAS_COBRANCA_AMBIENTE: "producao" })).toEqual({ ok: false, motivo: "producao_desligada" })
    expect(await obterCobranca(db, { ...process.env, SAAS_COBRANCA_AMBIENTE: "sandbox", ASAAS_API_KEY: "$aact_prod_123456789012345" })).toEqual({ ok: false, motivo: "chave_sandbox_invalida" })
    expect(await obterCobranca(db, { ...process.env, SAAS_COBRANCA: "" })).toEqual({ ok: false, motivo: "flag_desligada" })
  })
})

describe("contratação no teste (D-13: mantém os dias grátis)", () => {
  it("dia 3 do teste: Pix contratado vence no fim do teste, status segue trialing e o acesso continua pleno", async () => {
    const lab = new ProvedorLaboratorio()
    const l = await criarOrg("dia3", (a) => ({ trialEndsAt: new Date(a.getTime() + 4 * D) }))
    const r = await contratarAssinatura(db, lab, l.ctx, pedidoPix())
    expect(r).toMatchObject({ ok: true, estado: "contratada" })
    const s = await sub(l.org)
    expect(s.status).toBe("trialing")
    expect(s.metodoPagamento).toBe("pix")
    expect(s.provedor).toBe("laboratorio")
    expect(s.precoContratadoCentavos).toBe(PRECO)
    expect(s.graceEndsAt!.getTime()).toBeGreaterThan(s.trialEndsAt!.getTime())
    const [a] = [...lab.assinaturas.values()]
    expect(lab.assinaturas.size).toBe(1)
    expect(cobrancasLab(lab, a.id)[0].vencimento).toBe(diaSaoPaulo(s.trialEndsAt!))
    expect(await modo(l.storeId)).toBe("pleno")
    // A cobrança pendente foi conciliada e aparece no painel (sem custo nem efeito no lojista).
    expect(await db.billingCharge.count({ where: { organizationId: l.org, status: "pendente" } })).toBe(1)
    // Repetir a contratação não cria nada novo.
    expect(await contratarAssinatura(db, lab, l.ctx, pedidoPix())).toMatchObject({ ok: true, estado: "ja_contratada" })
    expect(lab.assinaturas.size).toBe(1)
    expect(lab.clientes.size).toBe(1)
  })

  it("cartão durante o teste é recusado (o checkout não prova que preserva o início futuro)", async () => {
    const lab = new ProvedorLaboratorio()
    const l = await criarOrg("cartaoteste", (a) => ({ trialEndsAt: new Date(a.getTime() + 2 * D) }))
    expect(await contratarAssinatura(db, lab, l.ctx, pedidoCartao())).toMatchObject({ ok: false, codigo: "CARTAO_INDISPONIVEL_COM_INICIO_FUTURO" })
    expect(lab.checkouts.size).toBe(0)
    expect((await sub(l.org)).provedorSubscriptionId).toBeNull()
  })

  it("Pix pago no teste: vira active com período a partir do fim do teste; webhook repetido não duplica efeito", async () => {
    const lab = new ProvedorLaboratorio()
    const l = await criarOrg("pagoteste", (a) => ({ trialEndsAt: new Date(a.getTime() + 2 * D) }))
    await contratarAssinatura(db, lab, l.ctx, pedidoPix())
    const s0 = await sub(l.org)
    const [cob] = cobrancasLab(lab, s0.provedorSubscriptionId!)
    const ev = lab.pagar(cob.id)
    const r1 = await entregar(lab, ev)
    expect(r1.novo).toBe(true)
    const s1 = await sub(l.org)
    expect(s1.status).toBe("active")
    expect(s1.limitedSince).toBeNull()
    expect(diaSaoPaulo(s1.currentPeriodStart!)).toBe(cob.vencimento)
    const versao = s1.version
    const r2 = await entregar(lab, ev)
    expect(r2.novo).toBe(false)
    expect((await sub(l.org)).version).toBe(versao)
    expect(await db.billingEvent.count({ where: { organizationId: l.org } })).toBe(1)
    expect(await db.notificationOutbox.count({ where: { organizationId: l.org, modelo: "cobranca_pagamento_confirmado" } })).toBe(1)
  })
})

describe("teste vencido / limitado", () => {
  it("cliente com teste vencido contrata em modo limitado: pending_payment, segue limitado até o pagamento", async () => {
    const lab = new ProvedorLaboratorio()
    const l = await criarOrg("vencido", (a) => ({ trialEndsAt: new Date(a.getTime() - 2 * D) }))
    await materializarTransicoes(db)
    expect((await sub(l.org)).status).toBe("trial_expired")
    expect(await modo(l.storeId)).not.toBe("pleno")
    expect(await contratarAssinatura(db, lab, l.ctx, pedidoPix())).toMatchObject({ ok: true })
    const s = await sub(l.org)
    expect(s.status).toBe("pending_payment")
    expect(await modo(l.storeId)).not.toBe("pleno")
    const [cob] = cobrancasLab(lab, s.provedorSubscriptionId!)
    expect(cob.vencimento).toBe(diaSaoPaulo(await agoraBanco()))
    await entregar(lab, lab.pagar(cob.id))
    const s2 = await sub(l.org)
    expect(s2.status).toBe("active")
    expect(s2.limitedSince).toBeNull()
    expect(await modo(l.storeId)).toBe("pleno")
  })

  it("cartão aprovado no checkout hospedado (sem formulário próprio): vincula a assinatura e libera", async () => {
    const lab = new ProvedorLaboratorio()
    const l = await criarOrg("cartaook", (a) => ({ trialEndsAt: new Date(a.getTime() - 2 * D), status: "trial_expired" }))
    const r = await contratarAssinatura(db, lab, l.ctx, pedidoCartao())
    expect(r).toMatchObject({ ok: true, estado: "checkout" })
    expect(r.ok && r.checkoutUrl).toMatch(/checkout-laboratorio=/)
    // Clique duplo: o mesmo checkout volta; nada novo é criado.
    const r2 = await contratarAssinatura(db, lab, l.ctx, pedidoCartao())
    expect(r2.ok && r2.checkoutUrl).toBe(r.ok && r.checkoutUrl)
    expect(lab.checkouts.size).toBe(1)
    // Retorno do navegador NÃO é prova: sem pagamento no provedor, nada muda.
    await conciliarOrganizacao(db, lab, l.org, "teste")
    expect((await sub(l.org)).status).toBe("pending_payment")
    const [checkout] = [...lab.checkouts.values()]
    await entregar(lab, lab.aprovarCheckout(checkout.id))
    const s = await sub(l.org)
    expect(s.provedorSubscriptionId).not.toBeNull()
    expect(s.status).toBe("active")
    expect(await modo(l.storeId)).toBe("pleno")
  })

  it("cartão recusado: nenhuma assinatura, segue limitado; novo checkout só depois da expiração", async () => {
    const lab = new ProvedorLaboratorio()
    const l = await criarOrg("cartaonao", (a) => ({ trialEndsAt: new Date(a.getTime() - 2 * D), status: "trial_expired" }))
    await contratarAssinatura(db, lab, l.ctx, pedidoCartao())
    const [checkout] = [...lab.checkouts.values()]
    await entregar(lab, lab.recusarCheckout(checkout.id))
    const s = await sub(l.org)
    expect(s.provedorSubscriptionId).toBeNull()
    expect(s.status).toBe("pending_payment")
    expect(await modo(l.storeId)).not.toBe("pleno")
    expect(await contratarAssinatura(db, lab, l.ctx, pedidoPix())).toMatchObject({ ok: false, codigo: "CHECKOUT_EM_ANDAMENTO" })
    // Checkout expirado (70 min) → nova geração, nova chave; Pix permitido.
    await db.$executeRaw`UPDATE "billing_operations" SET "createdAt" = now() - interval '2 hours' WHERE "organizationId" = ${l.org} AND "tipo" = 'criar_checkout'`
    expect(await contratarAssinatura(db, lab, l.ctx, pedidoPix())).toMatchObject({ ok: true, estado: "contratada" })
    expect((await sub(l.org)).geracaoCobranca).toBe(1)
  })
})

describe("idempotência externa e incerteza", () => {
  it("duplo clique / duas abas / duas instâncias ao mesmo tempo: um cliente e uma assinatura no provedor", async () => {
    const lab = new ProvedorLaboratorio()
    const l = await criarOrg("corrida", (a) => ({ trialEndsAt: new Date(a.getTime() + 3 * D) }))
    await db.organization.update({ where: { id: l.org }, data: { documento: cpfSintetico() } })
    const rs = await Promise.all([
      contratarAssinatura(db, lab, l.ctx, pedidoPix()),
      contratarAssinatura(db2, lab, l.ctx, pedidoPix()),
      contratarAssinatura(db, lab, l.ctx, pedidoPix()),
    ])
    expect(rs.filter((r) => r.ok).length).toBeGreaterThanOrEqual(1)
    for (const r of rs) if (!r.ok) expect(["EM_ANDAMENTO", "CONFLITO_VERSAO"]).toContain(r.codigo)
    expect(lab.clientes.size).toBe(1)
    expect(lab.assinaturas.size).toBe(1)
    expect(lab.chamadas.filter((c) => c.metodo === "criarAssinaturaPix" && c.efeito).length).toBe(1)
  })

  it("timeout DEPOIS do efeito (resposta perdida): a próxima tentativa concilia pela busca e não duplica", async () => {
    const lab = new ProvedorLaboratorio()
    const l = await criarOrg("timeout", (a) => ({ trialEndsAt: new Date(a.getTime() + 3 * D) }))
    lab.injetarFalha("criarAssinaturaPix", "timeout_depois")
    expect(await contratarAssinatura(db, lab, l.ctx, pedidoPix())).toMatchObject({ ok: false, codigo: "RESULTADO_DESCONHECIDO" })
    expect(lab.assinaturas.size).toBe(1)
    // Respeita o espaçamento entre conciliações (30 s) — avançado no relógio do banco.
    expect(await contratarAssinatura(db, lab, l.ctx, pedidoPix())).toMatchObject({ ok: false, codigo: "EM_ANDAMENTO" })
    await db.$executeRaw`UPDATE "billing_operations" SET "updatedAt" = now() - interval '1 minute' WHERE "organizationId" = ${l.org}`
    expect(await contratarAssinatura(db, lab, l.ctx, pedidoPix())).toMatchObject({ ok: true, estado: "contratada" })
    expect(lab.assinaturas.size).toBe(1)
    expect(lab.chamadas.filter((c) => c.metodo === "criarAssinaturaPix").length).toBe(1)
  })

  it("timeout ANTES do efeito: sem prova, nunca recria — após 3 conciliações vai para revisão e bloqueia novos efeitos", async () => {
    const lab = new ProvedorLaboratorio()
    const l = await criarOrg("semprova", (a) => ({ trialEndsAt: new Date(a.getTime() + 3 * D) }))
    lab.injetarFalha("criarAssinaturaPix", "timeout_antes")
    expect(await contratarAssinatura(db, lab, l.ctx, pedidoPix())).toMatchObject({ codigo: "RESULTADO_DESCONHECIDO" })
    for (let i = 0; i < 3; i++) {
      await db.$executeRaw`UPDATE "billing_operations" SET "updatedAt" = now() - interval '1 minute' WHERE "organizationId" = ${l.org}`
      await contratarAssinatura(db, lab, l.ctx, pedidoPix())
    }
    expect(lab.assinaturas.size).toBe(0)
    expect(lab.chamadas.filter((c) => c.metodo === "criarAssinaturaPix").length).toBe(1)
    expect(await contratarAssinatura(db, lab, l.ctx, pedidoPix())).toMatchObject({ ok: false, codigo: "COBRANCA_EM_REVISAO" })
    expect(await db.billingOperation.count({ where: { organizationId: l.org, status: "revisao" } })).toBe(1)
  })

  it("cron recupera operação de resultado desconhecido pela busca (sem criar)", async () => {
    const lab = new ProvedorLaboratorio()
    const l = await criarOrg("cronop", (a) => ({ trialEndsAt: new Date(a.getTime() + 3 * D) }))
    lab.injetarFalha("criarAssinaturaPix", "timeout_depois")
    await contratarAssinatura(db, lab, l.ctx, pedidoPix())
    await db.$executeRaw`UPDATE "billing_operations" SET "updatedAt" = now() - interval '1 minute' WHERE "organizationId" = ${l.org}`
    const r = await conciliarCobrancas(db, lab)
    expect(r.operacoes.conciliadas).toBeGreaterThanOrEqual(1)
    expect(await db.billingOperation.count({ where: { organizationId: l.org, tipo: "criar_assinatura", status: "concluida" } })).toBe(1)
    expect(lab.assinaturas.size).toBe(1)
  })
})

describe("webhook — rota real", () => {
  const chamar = async (corpo: unknown, token: string | null = TOKEN, extra: Record<string, string> = {}) => {
    const { POST } = await import("@/app/api/webhooks/billing/asaas/route")
    const headers: Record<string, string> = { "content-type": "application/json", ...extra }
    if (token !== null) headers["asaas-access-token"] = token
    const r = await POST(new Request("http://127.0.0.1/api/webhooks/billing/asaas", { method: "POST", headers, body: typeof corpo === "string" ? corpo : JSON.stringify(corpo) }))
    return { status: r.status, corpo: (await r.json()) as Record<string, unknown> }
  }

  it("sem token / token errado → 401; corpo inválido → 400; grande → 413; tipo desconhecido → 200 ignorado; desligado → 503", async () => {
    const ev = { id: "evt_x1", event: "PAYMENT_RECEIVED", payment: { id: "pay_x1" } }
    expect((await chamar(ev, null)).status).toBe(401)
    expect((await chamar(ev, `${TOKEN}x`)).status).toBe(401)
    expect((await chamar(ev, TOKEN.slice(0, -1))).status).toBe(401)
    expect((await chamar("{", TOKEN)).status).toBe(400)
    expect((await chamar({ id: "evt x", event: "PAYMENT_RECEIVED", payment: { id: "p" } })).status).toBe(400)
    expect((await chamar({ id: "e1", event: "PAYMENT_RECEIVED", payment: { id: "../x" } })).status).toBe(400)
    expect((await chamar("x".repeat(70_000))).status).toBe(413)
    expect(await chamar({ id: "evt_tr", event: "TRANSFER_DONE", transfer: { id: "t" } })).toMatchObject({ status: 200, corpo: { ignorado: "tipo_nao_tratado" } })
    const antes = process.env.SAAS_COBRANCA
    process.env.SAAS_COBRANCA = ""
    try {
      expect((await chamar(ev)).status).toBe(503)
    } finally {
      process.env.SAAS_COBRANCA = antes
    }
    expect(await db.billingEvent.count({ where: { eventoId: { in: ["evt_x1", "evt_tr"] } } })).toBe(0)
  })

  it("evento forjado com token válido: o corpo diz RECEIVED, a reconsulta diz pendente → nenhum acesso", async () => {
    const lab = provedorLaboratorioGlobal()
    const l = await criarOrg("forjado", (a) => ({ trialEndsAt: new Date(a.getTime() - D), status: "trial_expired" }))
    await contratarAssinatura(db, lab, l.ctx, pedidoPix())
    const s = await sub(l.org)
    const [cob] = cobrancasLab(lab, s.provedorSubscriptionId!)
    const r = await chamar({ id: `evt_forjado_${sufixo}`, event: "PAYMENT_RECEIVED", payment: { id: cob.id, status: "RECEIVED", value: 69.9 } })
    expect(r.status).toBe(200)
    expect((await sub(l.org)).status).toBe("pending_payment")
    // Recurso inexistente no provedor → revisão, sem efeito.
    await chamar({ id: `evt_inexistente_${sufixo}`, event: "PAYMENT_RECEIVED", payment: { id: "pay_nao_existe" } })
    expect((await db.billingEvent.findFirstOrThrow({ where: { eventoId: `evt_inexistente_${sufixo}` } })).status).toBe("revisao")
    // Pagamento real (no provedor) + webhook → ativa; repetição → duplicado.
    const ev = lab.pagar(cob.id)
    expect((await chamar(ev)).status).toBe(200)
    expect((await sub(l.org)).status).toBe("active")
    expect(await chamar(ev)).toMatchObject({ status: 200, corpo: { duplicado: true } })
  })

  it("fora de ordem: PAYMENT_CREATED/OVERDUE antigos chegando depois do pagamento não regridem o estado", async () => {
    const lab = provedorLaboratorioGlobal()
    const l = await criarOrg("ordem", (a) => ({ trialEndsAt: new Date(a.getTime() - D), status: "trial_expired" }))
    await contratarAssinatura(db, lab, l.ctx, pedidoPix())
    const s = await sub(l.org)
    const [cob] = cobrancasLab(lab, s.provedorSubscriptionId!)
    await chamar(lab.pagar(cob.id))
    const pago = await sub(l.org)
    await chamar({ id: `evt_criado_${sufixo}`, event: "PAYMENT_CREATED", payment: { id: cob.id } })
    await chamar({ id: `evt_vencido_${sufixo}`, event: "PAYMENT_OVERDUE", payment: { id: cob.id } })
    const depois = await sub(l.org)
    expect(depois.status).toBe("active")
    expect(depois.currentPeriodEnd!.getTime()).toBe(pago.currentPeriodEnd!.getTime())
  })

  it("Pix Automático: evento registrado e ignorado (gate próprio, não homologado)", async () => {
    const r = await chamar({ id: `evt_pixauto_${sufixo}`, event: "PIX_AUTOMATIC_RECURRING_AUTHORIZATION_ACTIVATED", pixAutomaticAuthorization: { id: "auth_1" } })
    expect(r.status).toBe(200)
    expect((await db.billingEvent.findFirstOrThrow({ where: { eventoId: `evt_pixauto_${sufixo}` } })).status).toBe("ignorado")
  })
})

describe("worker de eventos — falha depois do registro, lease e recuperação", () => {
  it("falha do provedor na reconsulta: evento fica pendente e o cron reprocessa", async () => {
    const lab = new ProvedorLaboratorio()
    const l = await criarOrg("worker", (a) => ({ trialEndsAt: new Date(a.getTime() - D), status: "trial_expired" }))
    await contratarAssinatura(db, lab, l.ctx, pedidoPix())
    const [cob] = cobrancasLab(lab, (await sub(l.org)).provedorSubscriptionId!)
    const ev = lab.pagar(cob.id)
    lab.injetarFalha("consultarCobranca", "erro_5xx")
    const r = await entregar(lab, ev)
    expect(r.reagendados).toBe(1)
    expect((await sub(l.org)).status).toBe("pending_payment")
    const e = await db.billingEvent.findFirstOrThrow({ where: { id: r.id } })
    expect(e.status).toBe("pendente")
    await db.$executeRaw`UPDATE "billing_events" SET "proximaTentativaEm" = now() - interval '1 second' WHERE "id" = ${r.id}`
    await conciliarCobrancas(db, lab)
    expect((await db.billingEvent.findFirstOrThrow({ where: { id: r.id } })).status).toBe("processado")
    expect((await sub(l.org)).status).toBe("active")
  })

  it("worker que morreu no meio (processando com lease vencido) é retomado; cerca impede o antigo de concluir", async () => {
    const lab = new ProvedorLaboratorio()
    const l = await criarOrg("lease", (a) => ({ trialEndsAt: new Date(a.getTime() - D), status: "trial_expired" }))
    await contratarAssinatura(db, lab, l.ctx, pedidoPix())
    const [cob] = cobrancasLab(lab, (await sub(l.org)).provedorSubscriptionId!)
    const ev = lab.pagar(cob.id)
    const v = validarEventoAsaas(ev)
    if (!v.ok || "ignorar" in v) throw new Error("x")
    const reg = await registrarEvento(db, lab, v.evento)
    await db.$executeRaw`UPDATE "billing_events" SET "status" = 'processando', "lockedBy" = 'worker-morto', "lockedUntil" = now() - interval '1 second', "cerca" = "cerca" + 1 WHERE "id" = ${reg.id}`
    const r = await processarEventosPendentes(db, lab, { id: reg.id, limite: 1 })
    expect(r.processados).toBe(1)
    const e = await db.billingEvent.findFirstOrThrow({ where: { id: reg.id } })
    expect(e.status).toBe("processado")
    expect(e.cerca).toBeGreaterThanOrEqual(2)
    expect((await sub(l.org)).status).toBe("active")
  })

  it("webhook perdido: pagamento no provedor sem evento é conciliado pelo cron", async () => {
    const lab = new ProvedorLaboratorio()
    const l = await criarOrg("perdido", (a) => ({ trialEndsAt: new Date(a.getTime() - D), status: "trial_expired" }))
    await contratarAssinatura(db, lab, l.ctx, pedidoPix())
    const [cob] = cobrancasLab(lab, (await sub(l.org)).provedorSubscriptionId!)
    lab.pagar(cob.id) // evento nunca entregue
    await db.$executeRaw`UPDATE "subscriptions" SET "ultimaConciliacaoEm" = now() - interval '1 hour' WHERE "organizationId" = ${l.org}`
    // A fila do cron é justa (20 organizações por rodada); num banco com outras organizações de
    // laboratório, a recuperação pode levar mais de uma rodada — o limite cobre a fila inteira.
    const [{ n }] = await db.$queryRaw<{ n: number }[]>`SELECT count(*)::int AS n FROM "subscriptions" WHERE "provedor" = 'laboratorio' AND "provedorAmbiente" = 'laboratorio' AND ("provedorSubscriptionId" IS NOT NULL OR "metodoPagamento" = 'cartao')`
    let conciliadas = 0
    for (let i = 0; i <= Math.ceil(n / 20) + 1 && (await sub(l.org)).status !== "active"; i++) {
      conciliadas += (await conciliarCobrancas(db, lab, { ate: Date.now() + 120_000 })).organizacoes.conciliadas
    }
    expect(conciliadas).toBeGreaterThanOrEqual(1)
    expect((await sub(l.org)).status).toBe("active")
    expect(await db.billingEvent.count({ where: { organizationId: l.org } })).toBe(0) // sem evento: só a conciliação
  })
})

describe("valor, pertencimento e estornos nunca liberam acesso", () => {
  async function ativa(nome: string) {
    const lab = new ProvedorLaboratorio()
    const l = await criarOrg(nome, (a) => ({ trialEndsAt: new Date(a.getTime() - D), status: "trial_expired" }))
    await contratarAssinatura(db, lab, l.ctx, pedidoPix())
    const subId = (await sub(l.org)).provedorSubscriptionId!
    return { lab, l, subId, cob: cobrancasLab(lab, subId)[0] }
  }

  it("valor divergente (inclui pagamento parcial): cobrança marcada divergente, sem acesso", async () => {
    const { lab, l, cob } = await ativa("divergente")
    lab.alterarValor(cob.id, PRECO - 100)
    await entregar(lab, lab.pagar(cob.id))
    expect((await sub(l.org)).status).toBe("pending_payment")
    expect((await db.billingCharge.findFirstOrThrow({ where: { organizationId: l.org } })).status).toBe("divergente")
    expect(await modo(l.storeId)).not.toBe("pleno")
  })

  it("cobrança de assinatura que não pertence à organização: revisão, sem efeito em nenhuma org", async () => {
    const { lab, l } = await ativa("alheia")
    const intrusa = await lab.criarAssinaturaPix({ clienteId: [...lab.clientes.values()][0].id, valorCentavos: PRECO, primeiroVencimento: diaSaoPaulo(await agoraBanco()), descricao: "x", referenciaExterna: "omni:outra:0" })
    if (!intrusa.ok) throw new Error("x")
    const [c] = cobrancasLab(lab, intrusa.valor.id)
    const r = await entregar(lab, lab.pagar(c.id))
    expect(r.revisao).toBe(1)
    expect((await sub(l.org)).status).toBe("pending_payment")
  })

  it("estorno, estorno parcial e chargeback do período atual retiram o acesso pago sem nova carência", async () => {
    for (const acao of ["estornar", "estornarParcial", "contestar"] as const) {
      const { lab, l, cob } = await ativa(`estorno-${acao}`)
      await entregar(lab, lab.pagar(cob.id))
      expect((await sub(l.org)).status).toBe("active")
      await entregar(lab, lab[acao](cob.id))
      const s = await sub(l.org)
      expect(s.status).toBe("past_due")
      expect(s.graceEndsAt!.getTime()).toBeLessThanOrEqual((await agoraBanco()).getTime())
      expect(await modo(l.storeId)).not.toBe("pleno")
    }
  })
})

describe("carência (D-07), vencimento, cancelamento e reativação", () => {
  async function paga(nome: string, lojas = 1) {
    const lab = new ProvedorLaboratorio()
    const l = await criarOrg(nome, (a) => ({ trialEndsAt: new Date(a.getTime() - D), status: "trial_expired" }), lojas)
    await contratarAssinatura(db, lab, l.ctx, pedidoPix())
    const subId = (await sub(l.org)).provedorSubscriptionId!
    await entregar(lab, lab.pagar(cobrancasLab(lab, subId)[0].id))
    return { lab, l, subId }
  }

  it("renovação vencida: pleno durante a carência, limitado depois; nunca cancela sozinho", async () => {
    const { lab, l, subId } = await paga("carencia")
    // Anda o relógio: o período pago terminou há 2 dias e a próxima cobrança venceu.
    await db.$executeRaw`UPDATE "subscriptions" SET "currentPeriodEnd" = now() - interval '2 days', "graceEndsAt" = now() + interval '1 day' WHERE "organizationId" = ${l.org}`
    const { cobrancaId } = lab.gerarProxima(subId)
    lab.vencer(cobrancaId)
    await conciliarOrganizacao(db, lab, l.org, "teste")
    expect((await sub(l.org)).status).toBe("past_due")
    expect(await modo(l.storeId)).toBe("pleno") // dentro da carência
    await db.$executeRaw`UPDATE "subscriptions" SET "graceEndsAt" = now() - interval '1 minute' WHERE "organizationId" = ${l.org}`
    expect(await modo(l.storeId)).not.toBe("pleno")
    await materializarTransicoes(db)
    const s = await sub(l.org)
    expect(s.status).toBe("past_due")
    expect(s.canceledAt).toBeNull()
    // Pagamento atrasado regulariza e limpa limitedSince.
    await entregar(lab, lab.pagar(cobrancaId))
    const s2 = await sub(l.org)
    expect(s2.status).toBe("active")
    expect(s2.limitedSince).toBeNull()
    expect(await modo(l.storeId)).toBe("pleno")
  })

  it("active sem pagamento depois da carência é materializado em past_due pelo cron", async () => {
    const { l } = await paga("materializa")
    await db.$executeRaw`UPDATE "subscriptions" SET "graceEndsAt" = now() - interval '1 minute', "currentPeriodEnd" = now() - interval '4 days' WHERE "organizationId" = ${l.org}`
    await materializarTransicoes(db)
    expect((await sub(l.org)).status).toBe("past_due")
  })

  it("cancelar renovação: acesso até o fim do período pago, sem apagar dados; depois limitado; reativar no período não cobra de novo", async () => {
    const { lab, l, subId } = await paga("cancela")
    const pago = await sub(l.org)
    expect(await cancelarRenovacao(db, lab, l.ctx)).toMatchObject({ ok: true, estado: "cancelada" })
    expect(lab.assinaturas.get(subId)!.removida).toBe(true)
    const s = await sub(l.org)
    expect(s.status).toBe("canceled")
    expect(s.cancelAtPeriodEnd).toBe(true)
    expect(s.provedorSubscriptionId).toBeNull()
    expect(s.currentPeriodEnd!.getTime()).toBe(pago.currentPeriodEnd!.getTime())
    expect(await modo(l.storeId)).toBe("pleno")
    expect(await cancelarRenovacao(db, lab, l.ctx)).toMatchObject({ ok: true, estado: "ja_cancelada" })
    expect(await db.notificationOutbox.count({ where: { organizationId: l.org, modelo: "cobranca_cancelamento", canal: "interno" } })).toBe(1)
    // Reativação dentro do período: nova assinatura começa no fim do período pago.
    expect(await contratarAssinatura(db, lab, l.ctx, pedidoPix())).toMatchObject({ ok: true, estado: "contratada" })
    const r = await sub(l.org)
    expect(r.status).toBe("active")
    expect(r.cancelAtPeriodEnd).toBe(false)
    const nova = cobrancasLab(lab, r.provedorSubscriptionId!)
    expect(nova).toHaveLength(1)
    expect(nova[0].vencimento).toBe(diaSaoPaulo(pago.currentPeriodEnd!))
    expect(await db.notificationOutbox.count({ where: { organizationId: l.org, modelo: "cobranca_reativacao" } })).toBe(1)
  })

  it("cancelada com período vencido: limitada; nova contratação cobra hoje (pending_payment)", async () => {
    const { lab, l } = await paga("cancelavencida")
    await cancelarRenovacao(db, lab, l.ctx)
    await db.$executeRaw`UPDATE "subscriptions" SET "currentPeriodEnd" = now() - interval '1 hour' WHERE "organizationId" = ${l.org}`
    expect(await modo(l.storeId)).not.toBe("pleno")
    await contratarAssinatura(db, lab, l.ctx, pedidoPix())
    expect((await sub(l.org)).status).toBe("pending_payment")
  })

  it("cancelamento com DELETE de resultado incerto: reconsulta antes de concluir", async () => {
    const { lab, l, subId } = await paga("cancelaincerto")
    lab.injetarFalha("cancelarAssinatura", "timeout_depois")
    expect(await cancelarRenovacao(db, lab, l.ctx)).toMatchObject({ ok: true, estado: "cancelada" })
    expect(lab.assinaturas.get(subId)!.removida).toBe(true)
  })

  it("preço por loja (D-03): 2 lojas = 2 × mensalidade, resolvido no servidor", async () => {
    const lab = new ProvedorLaboratorio()
    const l = await criarOrg("duaslojas", (a) => ({ trialEndsAt: new Date(a.getTime() + D) }), 2)
    await contratarAssinatura(db, lab, l.ctx, pedidoPix())
    expect((await sub(l.org)).precoContratadoCentavos).toBe(2 * PRECO)
    expect([...lab.assinaturas.values()][0].valorCentavos).toBe(2 * PRECO)
  })
})

describe("suspensão administrativa tem precedência", () => {
  it("suspender assinatura paga; pagamento durante a suspensão não levanta; reativação recalcula sem novo teste", async () => {
    const lab = new ProvedorLaboratorio()
    const l = await criarOrg("suspensa", (a) => ({ trialEndsAt: new Date(a.getTime() - D), status: "trial_expired" }))
    await contratarAssinatura(db, lab, l.ctx, pedidoPix())
    const subId = (await sub(l.org)).provedorSubscriptionId!
    await entregar(lab, lab.pagar(cobrancasLab(lab, subId)[0].id))
    await db.$transaction((tx) => suspenderAssinatura(tx, l.org, "limitado", PLATAFORMA))
    const s = await sub(l.org)
    expect(s.status).toBe("suspended")
    expect(s.statusAntesSuspensao).toBe("active")
    const fimAntes = s.currentPeriodEnd!
    const { cobrancaId } = lab.gerarProxima(subId)
    await entregar(lab, lab.pagar(cobrancaId))
    const s2 = await sub(l.org)
    expect(s2.status).toBe("suspended")
    expect(s2.statusAntesSuspensao).toBe("active")
    expect(s2.currentPeriodEnd!.getTime()).toBeGreaterThan(fimAntes.getTime()) // evento preservado
    expect(await modo(l.storeId)).not.toBe("pleno")
    await db.$transaction((tx) => reativarAssinatura(tx, l.org, PLATAFORMA))
    const s3 = await sub(l.org)
    expect(s3.status).toBe("active")
    expect(s3.limitedSince).toBeNull()
    expect(s3.statusAntesSuspensao).toBeNull()
    expect(s3.trialEndsAt!.getTime()).toBe(s.trialEndsAt!.getTime())
    expect(await modo(l.storeId)).toBe("pleno")
  })

  it("contratar durante a suspensão: o efeito vai para statusAntesSuspensao", async () => {
    const lab = new ProvedorLaboratorio()
    const l = await criarOrg("suspcontrata", (a) => ({ trialEndsAt: new Date(a.getTime() + 2 * D) }))
    await db.$transaction((tx) => suspenderAssinatura(tx, l.org, "limitado", PLATAFORMA))
    expect(await contratarAssinatura(db, lab, l.ctx, pedidoPix())).toMatchObject({ ok: true })
    const s = await sub(l.org)
    expect(s.status).toBe("suspended")
    expect(s.statusAntesSuspensao).toBe("trialing")
    expect(s.provedorSubscriptionId).not.toBeNull()
  })
})

describe("autorização, troca de administrador, vagas e isolamento", () => {
  const sessao = (id: string, role: string, lojas: string[], extra: Record<string, unknown> = {}) =>
    ({ user: { id, role, allowedStoreIds: lojas, mustChangePassword: false, platformAuthority: false, ...extra }, expires: "" }) as never

  it("ADMIN+OWNER/BILLING gerencia; funcionário e ADMIN sem papel só veem; outra loja/org recusada", async () => {
    const a = await criarOrg("authA", (x) => ({ trialEndsAt: new Date(x.getTime() + D) }))
    const b = await criarOrg("authB", (x) => ({ trialEndsAt: new Date(x.getTime() + D) }))
    const dono = await resolverOrganizacaoDaSessao(db, sessao(a.adminUserId, "ADMIN", [a.storeId]), a.storeId)
    expect(dono).toMatchObject({ ok: true, organizationId: a.org, podeGerenciar: true })
    const func = await db.adminUser.create({ data: { name: "f", email: `f-${sufixo}@teste.invalid`, password: "x", role: "OPERADOR", accessScope: "STORE", lojaId: a.storeId }, select: { id: true } })
    expect(await resolverOrganizacaoDaSessao(db, sessao(func.id, "OPERADOR", [a.storeId]), a.storeId)).toMatchObject({ ok: true, podeGerenciar: false })
    const adminSemPapel = await db.adminUser.create({ data: { name: "g", email: `g-${sufixo}@teste.invalid`, password: "x", role: "ADMIN", accessScope: "STORE", lojaId: a.storeId }, select: { id: true } })
    expect(await resolverOrganizacaoDaSessao(db, sessao(adminSemPapel.id, "ADMIN", [a.storeId]), a.storeId)).toMatchObject({ ok: true, podeGerenciar: false })
    // Loja de outra organização: fora da sessão.
    expect(await resolverOrganizacaoDaSessao(db, sessao(a.adminUserId, "ADMIN", [a.storeId]), b.storeId)).toMatchObject({ ok: false, codigo: "LOJA_NAO_PERMITIDA" })
    expect(await resolverOrganizacaoDaSessao(db, sessao(a.adminUserId, "ADMIN", [a.storeId], { mustChangePassword: true }), a.storeId)).toMatchObject({ ok: false })
    expect(await resolverOrganizacaoDaSessao(db, sessao("p", "SUPER_ADMIN", [a.storeId], { platformAuthority: true }), a.storeId)).toMatchObject({ ok: false, codigo: "PLATAFORMA" })
    expect(await resolverOrganizacaoDaSessao(db, sessao(a.adminUserId, "ADMIN", ["loja-1"]), "loja-1")).toMatchObject({ ok: false, codigo: "SEM_ASSINATURA_COMERCIAL" })
  })

  it("troca de administrador não duplica, não cancela nem transfere a assinatura", async () => {
    const lab = new ProvedorLaboratorio()
    const l = await criarOrg("trocaadmin", (x) => ({ trialEndsAt: new Date(x.getTime() + D) }))
    await contratarAssinatura(db, lab, l.ctx, pedidoPix())
    const antes = await sub(l.org)
    const novo = await db.adminUser.create({ data: { name: "novo", email: `novo-${sufixo}@teste.invalid`, password: "x", role: "ADMIN", accessScope: "STORE", lojaId: l.storeId }, select: { id: true } })
    await db.organizationMember.create({ data: { organizationId: l.org, adminUserId: novo.id, papel: "BILLING" } })
    await db.organizationMember.deleteMany({ where: { organizationId: l.org, adminUserId: l.adminUserId } })
    expect(await contratarAssinatura(db, lab, { organizationId: l.org, adminUserId: novo.id }, pedidoPix())).toMatchObject({ ok: true, estado: "ja_contratada" })
    const depois = await sub(l.org)
    expect(depois.provedorSubscriptionId).toBe(antes.provedorSubscriptionId)
    expect(depois.provedorCustomerId).toBe(antes.provedorCustomerId)
    expect(lab.assinaturas.size).toBe(1)
  })

  it("vagas contratadas = 2 por loja (proteção concorrente do SAAS-002 reaproveitada); nenhum usuário é desativado", async () => {
    const lab = new ProvedorLaboratorio()
    const l = await criarOrg("vagas", (x) => ({ trialEndsAt: new Date(x.getTime() - D), status: "trial_expired" }))
    await contratarAssinatura(db, lab, l.ctx, pedidoPix())
    await entregar(lab, lab.pagar(cobrancasLab(lab, (await sub(l.org)).provedorSubscriptionId!)[0].id))
    expect((await sub(l.org)).limiteUsuariosPorLoja).toBe(2)
    await db.adminUser.create({ data: { name: "f2", email: `f2-${sufixo}@teste.invalid`, password: "x", role: "OPERADOR", accessScope: "STORE", lojaId: l.storeId, adminUserStores: { create: [{ storeId: l.storeId }] } } })
    let codigo: string | null = null
    try {
      await db.$transaction((tx) => assertVagaUsuario(tx, [l.storeId]))
    } catch (e) {
      codigo = ehRecusaPorAssinatura(e) ? e.codigo : String(e)
    }
    expect(codigo).toBe(CODIGO_LIMITE_USUARIOS)
    expect(await db.adminUser.count({ where: { lojaId: l.storeId, active: true } })).toBe(2)
  })

  it("isolamento multi-organização: pagar/cancelar A não toca B", async () => {
    const lab = new ProvedorLaboratorio()
    const a = await criarOrg("isoA", (x) => ({ trialEndsAt: new Date(x.getTime() - D), status: "trial_expired" }))
    const b = await criarOrg("isoB", (x) => ({ trialEndsAt: new Date(x.getTime() - D), status: "trial_expired" }))
    await contratarAssinatura(db, lab, a.ctx, pedidoPix())
    await contratarAssinatura(db, lab, b.ctx, pedidoPix())
    const vb = (await sub(b.org)).version
    await entregar(lab, lab.pagar(cobrancasLab(lab, (await sub(a.org)).provedorSubscriptionId!)[0].id))
    await cancelarRenovacao(db, lab, a.ctx)
    expect((await sub(b.org)).version).toBe(vb)
    expect((await sub(b.org)).status).toBe("pending_payment")
    // Painel de A não mostra nada de B.
    const ctxA = await resolverOrganizacaoDaSessao(db, sessao(a.adminUserId, "ADMIN", [a.storeId]), a.storeId)
    if (!ctxA.ok) throw new Error("x")
    const painel = await montarPainelAssinatura(db, ctxA, { ok: true, ambiente: { modo: "laboratorio", webhookToken: TOKEN }, adaptador: lab })
    const idsB = (await db.billingCharge.findMany({ where: { organizationId: b.org }, select: { id: true } })).map((c) => c.id)
    expect(painel!.cobrancas.some((c) => idsB.includes(c.id))).toBe(false)
    expect(painel!.cobrancas.every((c) => c.sintetica)).toBe(true)
    expect(painel!.ambiente.modo).toBe("laboratorio")
  })

  it("Stripe legado: membro de organização comercial é contido; usuário legado não", async () => {
    const l = await criarOrg("stripe", (x) => ({ trialEndsAt: new Date(x.getTime() + D) }))
    expect(await usuarioDaOfertaComercial(db, l.adminUserId, [])).toBe(true)
    const func = await db.adminUser.create({ data: { name: "fs", email: `fs-${sufixo}@teste.invalid`, password: "x", role: "OPERADOR", accessScope: "STORE", lojaId: l.storeId }, select: { id: true } })
    expect(await usuarioDaOfertaComercial(db, func.id, [])).toBe(true)
    const legado = await db.adminUser.create({ data: { name: "leg", email: `leg-${sufixo}@teste.invalid`, password: "x", role: "ADMIN", accessScope: "STORE", lojaId: "loja-1" }, select: { id: true } })
    expect(await usuarioDaOfertaComercial(db, legado.id, ["loja-1"])).toBe(false)
  })
})

describe("R-06: venda pendente de caixa FECHADO dentro da janela", () => {
  it("recusa vira CAIXA_ORIGINAL_FECHADO (leva ao retroativo); fora da janela continua recusa de assinatura; nada é gravado", async () => {
    const l = await criarOrg("r06", (a) => ({ trialEndsAt: new Date(a.getTime() - 3 * H), status: "trial_expired" }))
    const produto = await db.produto.create({ data: { storeId: l.storeId, name: `Produto r06 ${sufixo}`, sku: `SKU-r06-${sufixo}`, stock: 50, price: 10 } })
    const s = await db.sessaoCaixa.create({ data: { storeId: l.storeId, operador: "Caixa QA", abertaEm: new Date(l.agora.getTime() - 5 * H), status: "FECHADA", fechadaEm: new Date() } })
    const venda = (id: string) => ({
      id, at: new Date().toISOString(), total: 10, sessaoId: s.id, paymentBreakdown: { dinheiro: 10 },
      lines: [{ inventoryId: produto.id, produtoId: produto.id, name: "Produto QA", quantity: 1, unitPrice: 10, lineTotal: 10 }],
    }) as SalePayload
    const gravar = (sale: SalePayload, opts: Record<string, unknown>) =>
      db.$transaction((tx) => upsertVendaInTransaction(tx, l.storeId, sale, "Operador QA", { enforceStock: false, requireCaixaSession: true, ...opts }), { timeout: 30_000 })
    const v = venda(`VDA-SAAS003-${sufixo}-1`)
    await expect(gravar(v, {})).rejects.toBeInstanceOf(CaixaOriginalFechadoError)
    expect(await db.venda.count({ where: { storeId: l.storeId } })).toBe(0)
    // Caminho de recuperação: retroativo explícito entra.
    expect((await gravar(v, { allowClosedOriginalSession: true })).replayed).toBe(false)
    // Fora da janela (sessão aberta 31 h antes, teste vencido há 30 h): recusa de assinatura, não retroativo.
    await db.subscription.update({ where: { organizationId: l.org }, data: { trialEndsAt: new Date(l.agora.getTime() - 30 * H) } })
    await db.sessaoCaixa.update({ where: { id: s.id }, data: { abertaEm: new Date(l.agora.getTime() - 31 * H) } })
    let erro: unknown = null
    try {
      await gravar(venda(`VDA-SAAS003-${sufixo}-2`), {})
    } catch (e) {
      erro = e
    }
    expect(ehRecusaPorAssinatura(erro)).toBe(true)
  })
})

describe("revisão independente — correções (P1/P2)", () => {
  const sessaoDono = (l: Loja) => ({ user: { id: l.adminUserId, role: "ADMIN", allowedStoreIds: [l.storeId], mustChangePassword: false, platformAuthority: false }, expires: "" }) as never
  const vencida = (nome: string) => criarOrg(nome, (a) => ({ trialEndsAt: new Date(a.getTime() - D), status: "trial_expired" }))
  const envelhecer = (org: string) => db.$executeRaw`UPDATE "billing_operations" SET "updatedAt" = now() - interval '1 minute' WHERE "organizationId" = ${org}`
  async function paga(nome: string) {
    const lab = new ProvedorLaboratorio()
    const l = await vencida(nome)
    await contratarAssinatura(db, lab, l.ctx, pedidoPix())
    const subId = (await sub(l.org)).provedorSubscriptionId!
    const cob = cobrancasLab(lab, subId)[0]
    await entregar(lab, lab.pagar(cob.id))
    return { lab, l, subId, cob }
  }

  it("P1-1: estorno conciliado de novo não reaplica a revogação nem empurra limitedSince", async () => {
    const { lab, l, cob } = await paga("rev-estorno")
    await entregar(lab, lab.estornar(cob.id))
    const s1 = await sub(l.org)
    expect(s1.status).toBe("past_due")
    expect(s1.limitedSince).not.toBeNull()
    const hist = await db.subscriptionHistory.count({ where: { subscriptionId: s1.id } })
    for (let i = 0; i < 3; i++) await conciliarOrganizacao(db, lab, l.org, "teste")
    const s2 = await sub(l.org)
    expect(s2.limitedSince!.getTime()).toBe(s1.limitedSince!.getTime())
    expect(s2.version).toBe(s1.version)
    expect(await db.subscriptionHistory.count({ where: { subscriptionId: s1.id } })).toBe(hist)
  })

  it("P1-2: Pix incerto bloqueia o cartão da mesma geração (nunca duas recorrências)", async () => {
    const lab = new ProvedorLaboratorio()
    const l = await vencida("rev-pixcartao")
    lab.injetarFalha("criarAssinaturaPix", "timeout_depois")
    expect(await contratarAssinatura(db, lab, l.ctx, pedidoPix())).toMatchObject({ ok: false, codigo: "RESULTADO_DESCONHECIDO" })
    expect(await contratarAssinatura(db, lab, l.ctx, pedidoCartao())).toMatchObject({ ok: false, codigo: "CONTRATACAO_PIX_EM_ANDAMENTO" })
    expect(lab.checkouts.size).toBe(0)
    // Mesmo depois de o Pix concluir sem vínculo (resposta perdida), o cartão continua recusado.
    await envelhecer(l.org)
    await conciliarCobrancas(db, lab)
    const s = await sub(l.org)
    expect(s.provedorSubscriptionId).toBe([...lab.assinaturas.keys()][0]) // o cron VINCULA o que conciliou
    expect(await contratarAssinatura(db, lab, l.ctx, pedidoCartao())).toMatchObject({ ok: true, estado: "ja_contratada" })
    expect(lab.checkouts.size).toBe(0)
    expect(lab.assinaturas.size).toBe(1)
  })

  it("P1-2: Pix e cartão ao mesmo tempo (duas instâncias): uma única operação de contrato, um único efeito", async () => {
    const lab = new ProvedorLaboratorio()
    const l = await vencida("rev-corrida-mod")
    await db.organization.update({ where: { id: l.org }, data: { documento: cpfSintetico() } })
    const rs = await Promise.all([
      contratarAssinatura(db, lab, l.ctx, pedidoPix()),
      contratarAssinatura(db2, lab, l.ctx, pedidoCartao()),
      contratarAssinatura(db, lab, l.ctx, pedidoCartao()),
      contratarAssinatura(db2, lab, l.ctx, pedidoPix()),
    ])
    expect(rs.some((r) => r.ok)).toBe(true)
    expect(lab.assinaturas.size + lab.checkouts.size).toBe(1)
    expect(await db.billingOperation.count({ where: { organizationId: l.org, chave: { startsWith: "contrato:" } } })).toBe(1)
  })

  it("P2-3: assinatura conciliada que não confere com o contrato vai para revisão e nunca é vinculada", async () => {
    const lab = new ProvedorLaboratorio()
    const l = await vencida("rev-divergente")
    lab.injetarFalha("criarAssinaturaPix", "timeout_depois")
    await contratarAssinatura(db, lab, l.ctx, pedidoPix())
    const [a] = [...lab.assinaturas.values()]
    a.valorCentavos = PRECO + 1
    await envelhecer(l.org)
    expect(await contratarAssinatura(db, lab, l.ctx, pedidoPix())).toMatchObject({ ok: false, codigo: "COBRANCA_EM_REVISAO" })
    expect((await sub(l.org)).provedorSubscriptionId).toBeNull()
    expect(await db.billingOperation.count({ where: { organizationId: l.org, tipo: "criar_assinatura", status: "revisao" } })).toBe(1)
    // Fora das provas de propriedade: cobrança desta assinatura não é atribuída à organização.
    const r = await entregar(lab, lab.pagar(cobrancasLab(lab, a.id)[0].id))
    expect(r.revisao).toBe(1)
    expect((await sub(l.org)).status).toBe("trial_expired")
    expect(await contratarAssinatura(db, lab, l.ctx, pedidoPix())).toMatchObject({ ok: false, codigo: "COBRANCA_EM_REVISAO" })
  })

  it("P1-3: cancelamento sem prova — a tela mantém o Cancelar e o cron retoma até concluir", async () => {
    const { lab, l, subId } = await paga("rev-cancela")
    lab.injetarFalha("cancelarAssinatura", "timeout_antes")
    lab.injetarFalha("consultarAssinatura", "erro_5xx")
    expect(await cancelarRenovacao(db, lab, l.ctx)).toMatchObject({ ok: false, codigo: "RESULTADO_DESCONHECIDO" })
    expect(await db.billingOperation.count({ where: { organizationId: l.org, tipo: "cancelar_assinatura", status: "desconhecida" } })).toBe(1)
    const ctx = await resolverOrganizacaoDaSessao(db, sessaoDono(l), l.storeId)
    if (!ctx.ok) throw new Error("x")
    const painel = await montarPainelAssinatura(db, ctx, { ok: true, ambiente: { modo: "laboratorio", webhookToken: TOKEN }, adaptador: lab })
    expect(painel!.acoes.cancelar).toBe(true)
    expect(painel!.acoes.contratar).toBe(false)
    await envelhecer(l.org)
    await conciliarCobrancas(db, lab)
    const s = await sub(l.org)
    expect(s.status).toBe("canceled")
    expect(s.provedorSubscriptionId).toBeNull()
    expect(s.currentPeriodEnd!.getTime()).toBeGreaterThan((await agoraBanco()).getTime())
    expect(lab.assinaturas.get(subId)!.removida).toBe(true)
  })

  it("P1-3: checkout de resultado incerto (sem busca) vai para revisão depois da validade, sem recriar", async () => {
    const lab = new ProvedorLaboratorio()
    const l = await vencida("rev-checkout")
    lab.injetarFalha("criarCheckoutCartao", "timeout_antes")
    expect(await contratarAssinatura(db, lab, l.ctx, pedidoCartao())).toMatchObject({ ok: false, codigo: "RESULTADO_DESCONHECIDO" })
    await envelhecer(l.org)
    await conciliarCobrancas(db, lab)
    expect(await db.billingOperation.count({ where: { organizationId: l.org, status: "desconhecida" } })).toBe(1) // ainda dentro da validade
    await db.$executeRaw`UPDATE "billing_operations" SET "createdAt" = now() - interval '2 hours', "updatedAt" = now() - interval '1 minute' WHERE "organizationId" = ${l.org}`
    await conciliarCobrancas(db, lab)
    expect(await db.billingOperation.count({ where: { organizationId: l.org, tipo: "criar_checkout", status: "revisao" } })).toBe(1)
    expect(lab.chamadas.filter((c) => c.metodo === "criarCheckoutCartao").length).toBe(1)
    expect(await contratarAssinatura(db, lab, l.ctx, pedidoPix())).toMatchObject({ ok: false, codigo: "COBRANCA_EM_REVISAO" })
  })

  it("P2-1: snapshot reconsultado antes de outro (worker lento) não regride a cobrança nem devolve acesso", async () => {
    const { lab, l, cob } = await paga("rev-obsoleto")
    const pagaAntiga = { ...lab.cobrancas.get(cob.id)! }
    await entregar(lab, lab.estornar(cob.id))
    expect((await sub(l.org)).status).toBe("past_due")
    const r = await aplicarCobrancaReconsultada(db, lab, l.org, pagaAntiga, { ator: "teste" })
    expect(r.efeito).toBeNull()
    expect(r.revisao).toBe("status_regrediu_no_provedor") // sem efeito, mas visível à equipe
    expect((await db.billingCharge.findFirstOrThrow({ where: { provedorChargeId: cob.id } })).status).toBe("estornada")
    expect((await sub(l.org)).status).toBe("past_due")
    // Inverso: "vencida" antiga depois de "paga" não rebaixa a cobrança paga.
    const p2 = await paga("rev-obsoleto2")
    await aplicarCobrancaReconsultada(db, p2.lab, p2.l.org, { ...p2.lab.cobrancas.get(p2.cob.id)!, status: "vencida", statusProvedor: "OVERDUE", pagoEm: null }, { ator: "teste" })
    expect((await db.billingCharge.findFirstOrThrow({ where: { provedorChargeId: p2.cob.id } })).status).toBe("paga")
    expect((await sub(p2.l.org)).status).toBe("active")
  })

  it("P2-4: pagar a cobrança mais nova com a anterior em aberto não pula o mês; a tela mostra a mais antiga", async () => {
    const { lab, l, subId } = await paga("rev-ordem")
    const fimPago = (await sub(l.org)).currentPeriodEnd!
    const n = lab.gerarProxima(subId).cobrancaId
    const n1 = lab.gerarProxima(subId).cobrancaId
    await conciliarOrganizacao(db, lab, l.org, "teste")
    const ctx = await resolverOrganizacaoDaSessao(db, sessaoDono(l), l.storeId)
    if (!ctx.ok) throw new Error("x")
    const painel = await montarPainelAssinatura(db, ctx, { ok: true, ambiente: { modo: "laboratorio", webhookToken: TOKEN }, adaptador: lab })
    const idN = (await db.billingCharge.findFirstOrThrow({ where: { provedorChargeId: n } })).id
    expect(painel!.proximaCobranca!.id).toBe(idN)
    const r = await entregar(lab, lab.pagar(n1))
    expect(r.revisao).toBe(1)
    expect((await sub(l.org)).currentPeriodEnd!.getTime()).toBe(fimPago.getTime())
    // Paga a anterior: aplica a dela; a conciliação seguinte aplica a mais nova (nada se perde).
    await entregar(lab, lab.pagar(n))
    await conciliarOrganizacao(db, lab, l.org, "teste")
    const s = await sub(l.org)
    const [fimN1] = (await db.billingCharge.findMany({ where: { provedorChargeId: n1 }, select: { periodoFim: true } })).map((c) => c.periodoFim)
    expect(fimN1).not.toBeNull()
    expect(s.currentPeriodEnd!.getTime()).toBe(fimN1!.getTime())
    expect(s.status).toBe("active")
  })

  it("P2-2: organização que não progride não trava o cron (toda tentativa é registrada)", async () => {
    const lab = new ProvedorLaboratorio()
    const l = await vencida("rev-fila")
    await db.$executeRaw`UPDATE "subscriptions" SET "provedor" = 'laboratorio', "provedorAmbiente" = 'laboratorio', "metodoPagamento" = 'cartao' WHERE "organizationId" = ${l.org}`
    const [{ n }] = await db.$queryRaw<{ n: number }[]>`SELECT count(*)::int AS n FROM "subscriptions" WHERE "provedor" = 'laboratorio' AND "provedorAmbiente" = 'laboratorio' AND ("provedorSubscriptionId" IS NOT NULL OR "metodoPagamento" = 'cartao')`
    let rodadas = 0
    while ((await sub(l.org)).ultimaConciliacaoEm === null && rodadas <= Math.ceil(n / 20) + 1) {
      await conciliarCobrancas(db, lab, { ate: Date.now() + 120_000 })
      rodadas += 1
    }
    expect((await sub(l.org)).ultimaConciliacaoEm).not.toBeNull()
  })

  it("P2-A (re-revisão): geração superada durante a chamada ao provedor — nada é vinculado, operação em revisão", async () => {
    class Lento extends ProvedorLaboratorio {
      gate: Promise<void> = Promise.resolve()
      async criarAssinaturaPix(d: Parameters<ProvedorLaboratorio["criarAssinaturaPix"]>[0]) {
        await this.gate
        return super.criarAssinaturaPix(d)
      }
    }
    const lab = new Lento()
    const l = await vencida("rev-geracao")
    let soltar!: () => void
    lab.gate = new Promise((r) => { soltar = r })
    const pix = contratarAssinatura(db, lab, l.ctx, pedidoPix())
    for (let i = 0; i < 100 && (await db.billingOperation.count({ where: { organizationId: l.org, tipo: "criar_assinatura", status: "executando" } })) === 0; i++) await new Promise((r) => setTimeout(r, 50))
    // Outra modalidade abriu a geração seguinte enquanto o Pix falava com o provedor.
    await db.$executeRaw`UPDATE "subscriptions" SET "geracaoCobranca" = "geracaoCobranca" + 1 WHERE "organizationId" = ${l.org}`
    soltar()
    expect(await pix).toMatchObject({ ok: false, codigo: "COBRANCA_EM_REVISAO" })
    expect((await sub(l.org)).provedorSubscriptionId).toBeNull()
    expect(await db.billingOperation.count({ where: { organizationId: l.org, tipo: "criar_assinatura", status: "revisao" } })).toBe(1)
  })

  it("cron: cancelamento incerto que não se aplica mais à assinatura vinculada vai para revisão (não trava a fila)", async () => {
    const { lab, l } = await paga("rev-cancela-orfao")
    lab.injetarFalha("cancelarAssinatura", "timeout_antes")
    lab.injetarFalha("consultarAssinatura", "erro_5xx")
    await cancelarRenovacao(db, lab, l.ctx)
    await db.$executeRaw`UPDATE "subscriptions" SET "provedorSubscriptionId" = NULL WHERE "organizationId" = ${l.org}`
    await envelhecer(l.org)
    await conciliarCobrancas(db, lab)
    expect(await db.billingOperation.count({ where: { organizationId: l.org, tipo: "cancelar_assinatura", status: "revisao" } })).toBe(1)
  })

  it("nits: cartão no último dia do teste é recusado; teste já contratado não pode ser estendido", async () => {
    const lab = new ProvedorLaboratorio()
    const l = await criarOrg("rev-ultimodia", (a) => ({ trialEndsAt: new Date(a.getTime() + 2 * H) }))
    expect(await contratarAssinatura(db, lab, l.ctx, pedidoCartao())).toMatchObject({ ok: false, codigo: "CARTAO_INDISPONIVEL_COM_INICIO_FUTURO" })
    const t = await criarOrg("rev-estende", (a) => ({ trialEndsAt: new Date(a.getTime() + 3 * D) }))
    await contratarAssinatura(db, lab, t.ctx, pedidoPix())
    await expect(db.$transaction((tx) => estenderTeste(tx, t.org, 2, PLATAFORMA))).rejects.toMatchObject({ codigo: "TESTE_JA_CONTRATADO" })
  })
})

describe("separação financeira (§14)", () => {
  it("a mensalidade é receita da plataforma: nenhuma tabela financeira/transacional do lojista mudou fora do cenário R-06", async () => {
    const depois = await snapshotLojista()
    // O único cenário que grava venda é o R-06 (de propósito, pelo motor real). Fora dele, idêntico.
    expect(await db.venda.count({ where: { storeId: `loja3-r06-${sufixo}` } })).toBe(1)
    for (const t of ["contas_receber_titulos", "contas_pagar_titulos", "notas_fiscais"]) expect(depois[t]).toBe(financeiroAntes[t])
    // Nenhuma cobrança da plataforma gerou título, movimento ou caixa no lojista.
    const lojas = (await db.store.findMany({ where: { organizationId: { startsWith: "org3-", endsWith: `-${sufixo}` } }, select: { id: true } })).map((s) => s.id)
    const r06Loja = `loja3-r06-${sufixo}`
    const outras = lojas.filter((id) => id !== r06Loja)
    expect(lojas.length).toBeGreaterThan(20)
    expect(await db.contaReceberTitulo.count({ where: { storeId: { in: lojas } } })).toBe(0)
    // A venda R-06 em dinheiro gera a entrada de caixa dela (motor real); nenhuma outra loja tem movimento.
    expect(await db.movimentacaoFinanceira.count({ where: { storeId: { in: outras } } })).toBe(0)
    expect(await db.movimentacaoFinanceira.count({ where: { storeId: r06Loja, origem: { not: "venda" } } })).toBe(0)
    expect(await db.venda.count({ where: { storeId: { in: outras } } })).toBe(0)
    expect(await db.sessaoCaixa.count({ where: { storeId: { in: outras } } })).toBe(0)
    const cobrancas = await db.billingCharge.count({ where: { organizationId: { startsWith: "org3-" } } })
    expect(cobrancas).toBeGreaterThan(5)
    expect(await db.billingCharge.count({ where: { organizationId: { startsWith: "org3-" }, provedor: { not: "laboratorio" } } })).toBe(0)
  })

  it("cobranças e eventos não podem ser apagados (gatilho)", async () => {
    await expect(db.$executeRaw`DELETE FROM "billing_charges" WHERE "organizationId" LIKE 'org3-%'`).rejects.toThrow()
    await expect(db.$executeRaw`DELETE FROM "billing_events"`).rejects.toThrow()
  })
})
