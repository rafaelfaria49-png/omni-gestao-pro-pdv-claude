// OMNI-SAAS-001B — cadastro self-service, verificação, provisionamento e senha em PostgreSQL REAL
// e descartável. Sem ambiente = BLOQUEIO_EXPLICITO_PG (nunca skip). Prepare com
// scripts/saas/prepare-pg.mjs (baseline + legado + migrations reais + rollback + drift zero).
import { readFileSync } from "node:fs"
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest"
import bcrypt from "bcryptjs"
import { PrismaClient } from "@/generated/prisma"
import { PLANO_VENDAS_E_ESTOQUE } from "@/lib/saas/planos"
import { consumirLimite } from "@/lib/saas/rate-limit"
import { concluirTentativa, enfileirarNotificacao, limparLinksEncerrados, RETENCAO_LINK_REGISTRADO_HORAS, type ItemReivindicado } from "@/lib/saas/outbox"
import { MARCA_LABORATORIO, _reiniciarAtestacaoParaTeste, atestarBancoLaboratorio } from "./laboratorio"
import { decifrarToken, hashToken } from "@/lib/saas/tokens"
import { renderizarModelo } from "@/lib/saas/email/modelos"
import { AVISO_FISCAL_VERSAO, PRIVACIDADE_VERSAO, TERMOS_VERSAO } from "./contrato"
import {
  confirmarVerificacao as confirmarComSenha,
  consultarVerificacao,
  manutencaoCadastros,
  reenviarVerificacao,
  redefinirSenha,
  registrarCadastro,
  solicitarRedefinicao,
  ErroProvedorCaptcha,
  type Contexto,
} from "./servico"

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
const db = new PrismaClient({ datasourceUrl: url })
// Segundo pool = segunda "instância" serverless.
const db2 = new PrismaClient({ datasourceUrl: url })
const SEGREDO = "segredo-de-laboratorio-saas-001b-0123456789"
const LEGADAS = ["loja-1", "loja-2", "cliente-00000000-0000-4000-8000-000000000001"]
let ipSeq = 0
const ctx = (over: Partial<Contexto> = {}): Contexto => ({
  segredo: SEGREDO,
  ip: `10.0.${Math.floor(++ipSeq / 250)}.${ipSeq % 250}`, // origem nova por chamada: limites por IP não interferem
  verificarCaptcha: async (t) => t === "captcha-ok",
  custoBcrypt: 4,
  ...over,
})
const SENHA = "SenhaForte123"
/** Confirmação com a senha do cadastro (todos os cadastros de teste usam SENHA). */
const confirmarVerificacao = (d: PrismaClient, t: unknown, o?: Parameters<typeof confirmarComSenha>[3]) => confirmarComSenha(d, t, SENHA, o)
let emailSeq = 0
const novoEmail = (p = "dono") => `${p}.${Date.now().toString(36)}.${++emailSeq}@cliente.invalid`
let zapSeq = 0
const novoZap = () => `119${String(70_000_000 + ++zapSeq).padStart(8, "0")}`

function corpo(over: Record<string, unknown> = {}) {
  return {
    nome: "Maria Sintética da Silva", nomeLoja: "Loja Sintética", email: novoEmail(), whatsapp: novoZap(),
    senha: SENHA, confirmacaoSenha: SENHA, aceiteTermos: true, aceiteAvisoFiscal: true,
    termosVersao: TERMOS_VERSAO, privacidadeVersao: PRIVACIDADE_VERSAO, avisoFiscalVersao: AVISO_FISCAL_VERSAO,
    turnstileToken: "captcha-ok",
    ...over,
  }
}

/** Lê o token do email de verificação mais recente (outbox CIFRADA → decifra como o envio faz). */
async function tokenDoEmail(email: string, modelo = "saas.cadastro.verificacao"): Promise<string> {
  const n = await db.notificationOutbox.findFirstOrThrow({ where: { destino: email, modelo }, orderBy: { createdAt: "desc" } })
  const t = decifrarToken((n.dados as { linkCifrado?: string }).linkCifrado, SEGREDO)
  if (!t) throw new Error("token não decifrou")
  return t
}

async function cadastrar(over: Record<string, unknown> = {}) {
  const c = corpo(over)
  const r = await registrarCadastro(db, c, ctx())
  expect(r).toEqual({ ok: true, mensagem: expect.any(String) })
  return { ...c, email: String(c.email).toLowerCase(), token: await tokenDoEmail(String(c.email).toLowerCase()) }
}

async function contarTudo() {
  const [org, sub, hist, grant, loja, user, membro, audit] = await Promise.all([
    db.organization.count(), db.subscription.count(), db.subscriptionHistory.count(), db.trialGrant.count(),
    db.store.count(), db.adminUser.count(), db.organizationMember.count(), db.platformAuditLog.count(),
  ])
  return { org, sub, hist, grant, loja, user, membro, audit }
}

// O teto GLOBAL (todas as origens) é compartilhado pelo banco inteiro: cada teste começa do zero
// para que a soma dos cadastros da suíte não esbarre nele. Os limites por origem/email continuam
// valendo dentro de cada teste (origem nova por chamada via ctx()).
beforeEach(async () => {
  await db.$executeRaw`DELETE FROM "saas_rate_limits" WHERE "chave" = 'global'`
})

beforeAll(async () => {
  expect(await db.store.count({ where: { id: { in: LEGADAS }, organizationId: null } })).toBe(3)
})
afterAll(async () => {
  await db.$disconnect()
  await db2.$disconnect()
})

describe("cadastro válido → verificação → provisionamento atômico", () => {
  it("cria organização, loja isolada, ADMIN com a própria senha, OWNER, assinatura em teste de 7 dias pelo relógio do banco", async () => {
    const c = await cadastrar({ documento: "52998224725" })
    const pend = await db.signupRequest.findFirstOrThrow({ where: { emailNormalizado: c.email } })
    // Só hash no banco; senha em bcrypt; token nunca em texto.
    expect(pend.tokenHash).toBe(hashToken(c.token))
    expect(pend.senhaHash).toMatch(/^\$2[aby]\$/)
    const outbox = await db.notificationOutbox.findFirstOrThrow({ where: { destino: c.email } })
    expect(JSON.stringify(outbox)).not.toContain(c.token)
    expect(JSON.stringify(pend)).not.toContain(c.token)

    expect(await consultarVerificacao(db, c.token)).toEqual({ estado: "pendente", nome: c.nome, nomeLoja: c.nomeLoja, emailMascarado: expect.stringContaining("***@cliente.invalid") })
    const [{ antes }] = await db.$queryRaw<{ antes: Date }[]>`SELECT clock_timestamp() AS antes`
    const r = await confirmarVerificacao(db, c.token)
    const [{ depois }] = await db.$queryRaw<{ depois: Date }[]>`SELECT clock_timestamp() AS depois`
    expect(r).toEqual({ estado: "concluido", email: c.email, comTeste: true })

    const org = await db.organization.findFirstOrThrow({ where: { origemCadastroId: pend.id }, include: { stores: true, members: true, subscription: true, trialGrant: true } })
    expect(org).toMatchObject({ origem: "self_service", nome: c.nomeLoja, contatoEmail: c.email, documento: null })
    expect(org.stores).toHaveLength(1)
    const loja = org.stores[0]
    expect(loja.id).toMatch(/^cliente-/)
    expect(loja.moduleAccess).toEqual({ version: 1, modules: [...PLANO_VENDAS_E_ESTOQUE.modulos] })
    const user = await db.adminUser.findUniqueOrThrow({ where: { email: c.email }, include: { adminUserStores: true } })
    expect(user).toMatchObject({ role: "ADMIN", accessScope: "STORE", lojaId: loja.id, mustChangePassword: false, active: true })
    expect(user.adminUserStores.map((s) => s.storeId)).toEqual([loja.id])
    expect(await bcrypt.compare(SENHA, user.password)).toBe(true) // entra com a própria senha
    expect(org.members).toEqual([expect.objectContaining({ adminUserId: user.id, papel: "OWNER" })])
    const sub = org.subscription!
    expect(sub).toMatchObject({ status: "trialing", planoId: PLANO_VENDAS_E_ESTOQUE.id, precoContratadoCentavos: 6990, limiteUsuariosPorLoja: 2, limitedSince: null })
    expect(sub.trialStartedAt!.getTime()).toBeGreaterThanOrEqual(new Date(antes).getTime())
    expect(sub.trialStartedAt!.getTime()).toBeLessThanOrEqual(new Date(depois).getTime())
    expect(sub.trialEndsAt!.getTime() - sub.trialStartedAt!.getTime()).toBe(7 * 24 * 3600 * 1000)
    expect(await db.subscriptionHistory.findMany({ where: { subscriptionId: sub.id }, select: { de: true, para: true, ator: true } })).toEqual([{ de: null, para: "trialing", ator: "sistema" }])
    expect(org.trialGrant).toMatchObject({ emailNormalizado: c.email, documento: "52998224725", whatsappNormalizado: `55${c.whatsapp}` })
    expect(await db.platformAuditLog.count({ where: { organizationId: org.id, acao: "organizacao.criar" } })).toBe(1)
    expect(await db.notificationOutbox.count({ where: { dedupeKey: `boas-vindas:${org.id}` } })).toBe(1)
    // Configurações iniciais sem dado de outra loja e sem dado demonstrativo.
    expect(await db.storeSettings.count({ where: { storeId: loja.id } })).toBe(1)
    for (const [tabela, n] of await Promise.all([
      ["produtos", db.produto.count({ where: { storeId: loja.id } })],
      ["clientes", db.cliente.count({ where: { storeId: loja.id } })],
      ["vendas", db.venda.count({ where: { storeId: loja.id } })],
      ["caixas", db.sessaoCaixa.count({ where: { storeId: loja.id } })],
    ].map(async ([t, p]) => [t, await p] as const))) expect({ tabela, n }).toEqual({ tabela, n: 0 })
    // Cadastro fechado: sem senha guardada, token consumido.
    expect(await db.signupRequest.findUniqueOrThrow({ where: { id: pend.id } })).toMatchObject({ status: "provisionado", senhaHash: "", emailAberto: null, usadoEm: expect.any(Date) })
  })
})

describe("enumeração, pendente e reenvio", () => {
  it("email já cadastrado: resposta idêntica; email diferente (conta existente); nada criado", async () => {
    const antes = await contarTudo()
    const r = await registrarCadastro(db, corpo({ email: "Caixa@Legado.invalid" }), ctx())
    expect(r).toEqual({ ok: true, mensagem: expect.any(String) })
    const novo = await registrarCadastro(db, corpo(), ctx())
    expect(novo).toEqual(r) // corpo de resposta igual para existente e novo
    expect(await db.signupRequest.count({ where: { emailNormalizado: "caixa@legado.invalid" } })).toBe(0)
    expect(await db.notificationOutbox.count({ where: { destino: "caixa@legado.invalid", modelo: "saas.cadastro.conta_existente" } })).toBe(1)
    const depois = await contarTudo()
    expect(depois).toEqual(antes)
  })

  it("cadastro pendente: novo envio reaproveita o mesmo registro, troca o token (o antigo morre) e respeita o intervalo", async () => {
    const c = await cadastrar()
    const id = (await db.signupRequest.findUniqueOrThrow({ where: { emailAberto: c.email } })).id
    // Envio imediato: intervalo mínimo de 60 s → resposta igual, nada muda.
    expect(await registrarCadastro(db, corpo({ email: c.email }), ctx())).toMatchObject({ ok: true })
    expect((await db.signupRequest.findUniqueOrThrow({ where: { id } })).envios).toBe(1)
    await db.signupRequest.update({ where: { id }, data: { ultimoEnvioEm: new Date(Date.now() - 120_000) } })
    expect(await reenviarVerificacao(db, { email: c.email.toUpperCase(), turnstileToken: "captcha-ok" }, ctx())).toMatchObject({ ok: true })
    const novo = await tokenDoEmail(c.email)
    expect(novo).not.toBe(c.token)
    expect(await db.signupRequest.count({ where: { emailNormalizado: c.email } })).toBe(1)
    expect((await db.signupRequest.findUniqueOrThrow({ where: { id } })).envios).toBe(2)
    expect(await consultarVerificacao(db, c.token)).toEqual({ estado: "invalido" })
    expect(await confirmarVerificacao(db, c.token)).toEqual({ estado: "invalido" })
    expect(await confirmarVerificacao(db, novo)).toMatchObject({ estado: "concluido" })
  })

  it("pré-sequestro: reenvio por terceiro com outra senha não cria conta com a senha dele; senha errada não consome o token", async () => {
    const c = await cadastrar()
    const id = (await db.signupRequest.findUniqueOrThrow({ where: { emailAberto: c.email } })).id
    await db.signupRequest.update({ where: { id }, data: { ultimoEnvioEm: new Date(Date.now() - 120_000) } })
    // Atacante conhece só o email: reenvia o cadastro com a SENHA DELE (o link novo vai para a vítima).
    const SENHA_ATACANTE = "SenhaDoAtacante987"
    expect(await registrarCadastro(db, corpo({ email: c.email, senha: SENHA_ATACANTE, confirmacaoSenha: SENHA_ATACANTE, nomeLoja: "Loja do Atacante" }), ctx())).toMatchObject({ ok: true })
    const link = await tokenDoEmail(c.email)
    // A vítima confirma com a senha que ELA escolheu: recusado, nada criado, token intacto.
    expect(await confirmarComSenha(db, link, SENHA)).toEqual({ estado: "senha_incorreta" })
    expect(await confirmarComSenha(db, link, undefined)).toEqual({ estado: "senha_incorreta" })
    expect(await db.organization.count({ where: { origemCadastroId: id } })).toBe(0)
    expect((await db.signupRequest.findUniqueOrThrow({ where: { id } })).status).toBe("pendente")
    // Só quem sabe a senha gravada conclui — e a conta usa exatamente essa senha.
    expect(await confirmarComSenha(db, link, SENHA_ATACANTE)).toMatchObject({ estado: "concluido" })
    const user = await db.adminUser.findUniqueOrThrow({ where: { email: c.email } })
    expect(await bcrypt.compare(SENHA_ATACANTE, user.password)).toBe(true)
    // Repetir depois de concluído é idempotente (não pede senha de novo, não cria nada).
    expect(await confirmarComSenha(db, link, "qualquer")).toMatchObject({ estado: "concluido" })
  })

  it("teto de reenvios: 4 emails no total; depois a resposta é a mesma e nada é enviado", async () => {
    const c = await cadastrar()
    const id = (await db.signupRequest.findUniqueOrThrow({ where: { emailAberto: c.email } })).id
    for (let i = 0; i < 5; i++) {
      await db.signupRequest.update({ where: { id }, data: { ultimoEnvioEm: new Date(Date.now() - 120_000) } })
      expect(await reenviarVerificacao(db, { email: c.email, turnstileToken: "captcha-ok" }, ctx())).toMatchObject({ ok: true })
    }
    expect((await db.signupRequest.findUniqueOrThrow({ where: { id } })).envios).toBe(4)
    expect(await db.notificationOutbox.count({ where: { destino: c.email, modelo: "saas.cadastro.verificacao" } })).toBe(4)
  })

  it("reenvio para email inexistente: mesma resposta, nenhum email", async () => {
    const r = await reenviarVerificacao(db, { email: "ninguem@cliente.invalid", turnstileToken: "captcha-ok" }, ctx())
    expect(r).toEqual({ ok: true, mensagem: expect.any(String) })
    expect(await db.notificationOutbox.count({ where: { destino: "ninguem@cliente.invalid" } })).toBe(0)
  })

  it("dois cadastros simultâneos do MESMO email (2 pools) → um só pendente", async () => {
    const email = novoEmail("corrida")
    const rs = await Promise.all([registrarCadastro(db, corpo({ email }), ctx()), registrarCadastro(db2, corpo({ email }), ctx())])
    expect(rs.every((r) => r.ok)).toBe(true)
    expect(await db.signupRequest.count({ where: { emailNormalizado: email } })).toBe(1)
  })

  it("captcha recusado e campo-isca: nada gravado", async () => {
    const email = novoEmail("robo")
    expect(await registrarCadastro(db, corpo({ email, turnstileToken: "falso" }), ctx())).toMatchObject({ ok: false, codigo: "CAPTCHA" })
    expect(await registrarCadastro(db, corpo({ email, site: "http://spam" }), ctx())).toMatchObject({ ok: false, codigo: "INVALIDO" })
    expect(await registrarCadastro(db, corpo({ email: "x@mailinator.com" }), ctx())).toMatchObject({ ok: false, codigo: "INVALIDO" })
    expect(await db.signupRequest.count({ where: { emailNormalizado: email } })).toBe(0)
  })
})

describe("token: expiração, reuso, concorrência e resposta perdida", () => {
  it("token expirado (relógio do banco) não cria nada; reenvio gera link novo que funciona", async () => {
    const c = await cadastrar()
    const id = (await db.signupRequest.findUniqueOrThrow({ where: { emailAberto: c.email } })).id
    await db.$executeRaw`UPDATE signup_requests SET "expiraEm" = clock_timestamp() - interval '1 second', "ultimoEnvioEm" = clock_timestamp() - interval '25 hours' WHERE id = ${id}`
    const antes = await contarTudo()
    expect(await confirmarVerificacao(db, c.token)).toMatchObject({ estado: "expirado" })
    expect(await contarTudo()).toEqual(antes)
    expect(await reenviarVerificacao(db, { email: c.email, turnstileToken: "captcha-ok" }, ctx())).toMatchObject({ ok: true })
    expect(await confirmarVerificacao(db, await tokenDoEmail(c.email))).toMatchObject({ estado: "concluido" })
  })

  it("token reutilizado e resposta perdida após o commit: a repetição devolve 'concluido' sem criar outra conta", async () => {
    const c = await cadastrar()
    expect(await confirmarVerificacao(db, c.token)).toMatchObject({ estado: "concluido" })
    const antes = await contarTudo()
    // O cliente não recebeu a resposta (timeout) e tenta de novo — e de novo.
    expect(await confirmarVerificacao(db, c.token)).toEqual({ estado: "concluido", email: c.email, comTeste: true })
    expect(await confirmarVerificacao(db2, c.token)).toEqual({ estado: "concluido", email: c.email, comTeste: true })
    expect(await contarTudo()).toEqual(antes)
  })

  it("dupla confirmação concorrente (10 chamadas, 2 pools) → UMA organização", async () => {
    const c = await cadastrar()
    const rs = await Promise.all(Array.from({ length: 10 }, (_, i) => confirmarVerificacao(i % 2 ? db2 : db, c.token)))
    expect(rs.every((r) => r.estado === "concluido")).toBe(true)
    expect(await db.organization.count({ where: { contatoEmail: c.email } })).toBe(1)
    expect(await db.adminUser.count({ where: { email: c.email } })).toBe(1)
    expect(await db.store.count({ where: { organization: { contatoEmail: c.email } } })).toBe(1)
  })

  it("token com formato inválido ou desconhecido", async () => {
    expect(await confirmarVerificacao(db, "abc")).toEqual({ estado: "invalido" })
    expect(await confirmarVerificacao(db, "A".repeat(43))).toEqual({ estado: "invalido" })
    expect(await consultarVerificacao(db, undefined)).toEqual({ estado: "invalido" })
  })
})

describe("falha intermediária → rollback total", () => {
  for (const etapa of ["organizacao", "loja", "membro", "assinatura", "teste", "auditoria", "outbox"] as const) {
    it(`falha na etapa "${etapa}": nada gravado, token continua válido e a retomada funciona`, async () => {
      const c = await cadastrar()
      const antes = await contarTudo()
      await expect(confirmarVerificacao(db, c.token, { aoEtapa: (e) => { if (e === etapa) throw new Error("FALHA_INJETADA") } })).rejects.toThrow("FALHA_INJETADA")
      expect(await contarTudo()).toEqual(antes)
      expect(await db.signupRequest.findUniqueOrThrow({ where: { emailAberto: c.email } })).toMatchObject({ status: "pendente", usadoEm: null, senhaHash: expect.stringMatching(/^\$2/) })
      expect(await confirmarVerificacao(db, c.token)).toMatchObject({ estado: "concluido" })
    })
  }
})

describe("TrialGrant — um teste por pessoa/empresa", () => {
  it("mesmo Gmail com pontos/+sufixo, mesmo WhatsApp ou mesmo documento → conta criada SEM teste", async () => {
    const base = `abuso${Date.now().toString(36)}`
    const a = await cadastrar({ email: `${base}@gmail.com`, documento: "11222333000181" })
    expect(await confirmarVerificacao(db, a.token)).toMatchObject({ comTeste: true })

    const porGmail = await cadastrar({ email: `${base.slice(0, 3)}.${base.slice(3)}+loja2@gmail.com` })
    expect(await confirmarVerificacao(db, porGmail.token)).toMatchObject({ estado: "concluido", comTeste: false })
    const porZap = await cadastrar({ whatsapp: `+55 ${a.whatsapp}` })
    expect(await confirmarVerificacao(db, porZap.token)).toMatchObject({ estado: "concluido", comTeste: false })
    const porDoc = await cadastrar({ documento: "11.222.333/0001-81" })
    expect(await confirmarVerificacao(db, porDoc.token)).toMatchObject({ estado: "concluido", comTeste: false })

    for (const email of [porGmail.email, porZap.email, porDoc.email]) {
      const org = await db.organization.findFirstOrThrow({ where: { contatoEmail: email }, include: { subscription: true, trialGrant: true } })
      expect(org.subscription).toMatchObject({ status: "trial_expired", trialEndsAt: null, limitedSince: expect.any(Date) })
      expect(org.trialGrant).toBeNull()
      expect(await db.subscriptionHistory.count({ where: { subscriptionId: org.subscription!.id, para: "trial_expired" } })).toBe(1)
    }
  })

  it("dois cadastros DIFERENTES com o mesmo documento confirmados ao mesmo tempo → no máximo um teste", async () => {
    const x = await cadastrar({ documento: "45723174000110" })
    const y = await cadastrar({ documento: "45723174000110" })
    const rs = await Promise.all([confirmarVerificacao(db, x.token), confirmarVerificacao(db2, y.token)])
    expect(rs.every((r) => r.estado === "concluido")).toBe(true)
    expect(rs.filter((r) => r.estado === "concluido" && r.comTeste)).toHaveLength(1)
    expect(await db.trialGrant.count({ where: { documento: "45723174000110" } })).toBe(1)
  })
})

describe("isolamento entre organizações", () => {
  it("duas contas self-service: lojas, usuários e vínculos separados; nenhuma toca as lojas legadas", async () => {
    const a = await cadastrar({ nomeLoja: "Loja A Sintética" })
    const b = await cadastrar({ nomeLoja: "Loja B Sintética" })
    await confirmarVerificacao(db, a.token)
    await confirmarVerificacao(db, b.token)
    const ua = await db.adminUser.findUniqueOrThrow({ where: { email: a.email }, include: { adminUserStores: true, organizationMemberships: true } })
    const ub = await db.adminUser.findUniqueOrThrow({ where: { email: b.email }, include: { adminUserStores: true, organizationMemberships: true } })
    expect(ua.lojaId).not.toBe(ub.lojaId)
    expect(ua.adminUserStores.map((s) => s.storeId)).toEqual([ua.lojaId])
    expect(ub.adminUserStores.map((s) => s.storeId)).toEqual([ub.lojaId])
    expect(ua.organizationMemberships[0].organizationId).not.toBe(ub.organizationMemberships[0].organizationId)
    const lojaA = await db.store.findUniqueOrThrow({ where: { id: ua.lojaId! } })
    expect(lojaA.organizationId).toBe(ua.organizationMemberships[0].organizationId)
    expect(await db.adminUserStore.count({ where: { storeId: { in: LEGADAS }, adminUserId: { in: [ua.id, ub.id] } } })).toBe(0)
    expect(await db.store.count({ where: { id: { in: LEGADAS }, organizationId: null } })).toBe(3)
  })
})

describe("email virou conta entre o cadastro e a verificação (provisionamento assistido)", () => {
  it("verificação não cria nada e marca 'falhou'; o assistido segue com troca obrigatória de senha", async () => {
    const c = await cadastrar()
    // Simula o assistido criando a conta com o mesmo email (mesmo núcleo, senha temporária).
    const { criarLojaEAdministrador } = await import("@/lib/auth/provision-core")
    const assistido = await db.$transaction((tx) => criarLojaEAdministrador(tx, {
      storeName: "Assistida", name: "Pessoa", email: c.email, branch: "padaria", modules: ["home", "pdv"], passwordHash: "$2a$04$x", mustChangePassword: true,
    }))
    expect(assistido.user).toMatchObject({ mustChangePassword: true, role: "ADMIN", accessScope: "STORE" })
    expect((await db.store.findUniqueOrThrow({ where: { id: assistido.store.id } })).organizationId).toBeNull()
    const antes = await contarTudo()
    expect(await confirmarVerificacao(db, c.token)).toEqual({ estado: "nao_concluido", motivo: "email_ja_cadastrado" })
    expect(await contarTudo()).toEqual(antes)
    expect(await db.signupRequest.findFirstOrThrow({ where: { emailNormalizado: c.email } })).toMatchObject({ status: "falhou", senhaHash: "" })
    expect(await db.notificationOutbox.count({ where: { destino: c.email, modelo: "saas.cadastro.nao_concluido" } })).toBe(1)
  })
})

describe("recuperação e redefinição de senha + revogação de sessões", () => {
  it("fluxo completo: token só em hash, 1 h, uso único; sessionVersion++ e admin_sessions revogadas", async () => {
    const c = await cadastrar()
    await confirmarVerificacao(db, c.token)
    const u = await db.adminUser.findUniqueOrThrow({ where: { email: c.email } })
    await db.adminSession.createMany({ data: [
      { id: `s-${u.id}-1`.padEnd(40, "x"), userId: u.id, expiresAt: new Date(Date.now() + 86_400_000) },
      { id: `s-${u.id}-2`.padEnd(40, "x"), userId: u.id, expiresAt: new Date(Date.now() + 86_400_000) },
    ] })

    expect(await solicitarRedefinicao(db, { email: c.email, turnstileToken: "captcha-ok" }, ctx())).toEqual({ ok: true, mensagem: expect.any(String) })
    const t1 = await tokenDoEmail(c.email, "saas.senha.redefinir")
    const linha = await db.passwordResetToken.findUniqueOrThrow({ where: { tokenHash: hashToken(t1) } })
    expect(linha.expiraEm.getTime() - linha.createdAt.getTime()).toBe(60 * 60_000)
    // Pedir de novo invalida o link anterior.
    expect(await solicitarRedefinicao(db, { email: c.email, turnstileToken: "captcha-ok" }, ctx())).toMatchObject({ ok: true })
    const t2 = await tokenDoEmail(c.email, "saas.senha.redefinir")
    expect(t2).not.toBe(t1)
    const NOVA = "NovaSenhaForte456"
    expect(await redefinirSenha(db, { token: t1, senha: NOVA, confirmacaoSenha: NOVA }, ctx())).toMatchObject({ ok: false, codigo: "TOKEN_INVALIDO" })
    expect(await redefinirSenha(db, { token: t2, senha: NOVA, confirmacaoSenha: "outra" }, ctx())).toMatchObject({ ok: false, codigo: "INVALIDO" })

    expect(await redefinirSenha(db, { token: t2, senha: NOVA, confirmacaoSenha: NOVA }, ctx())).toEqual({ ok: true })
    const depois = await db.adminUser.findUniqueOrThrow({ where: { id: u.id } })
    expect(depois.sessionVersion).toBe(u.sessionVersion + 1) // todo JWT anterior cai no callback jwt
    expect(await bcrypt.compare(NOVA, depois.password)).toBe(true)
    expect(await bcrypt.compare(SENHA, depois.password)).toBe(false)
    expect(await db.adminSession.count({ where: { userId: u.id, revokedAt: null } })).toBe(0)
    expect(await db.adminSession.count({ where: { userId: u.id, revokedReason: "password_reset" } })).toBe(2)
    // Uso único.
    expect(await redefinirSenha(db, { token: t2, senha: "OutraSenha7890", confirmacaoSenha: "OutraSenha7890" }, ctx())).toMatchObject({ ok: false, codigo: "TOKEN_INVALIDO" })
    expect(await db.notificationOutbox.count({ where: { destino: c.email, modelo: "saas.senha.alterada" } })).toBe(1)
    const outbox = await db.notificationOutbox.findMany({ where: { destino: c.email } })
    for (const t of [t1, t2]) expect(JSON.stringify(outbox)).not.toContain(t)
  })

  it("token de senha expirado é recusado", async () => {
    const c = await cadastrar()
    await confirmarVerificacao(db, c.token)
    await solicitarRedefinicao(db, { email: c.email, turnstileToken: "captcha-ok" }, ctx())
    const t = await tokenDoEmail(c.email, "saas.senha.redefinir")
    await db.$executeRaw`UPDATE password_reset_tokens SET "expiraEm" = clock_timestamp() - interval '1 second', "createdAt" = clock_timestamp() - interval '2 hours' WHERE "tokenHash" = ${hashToken(t)}`
    expect(await redefinirSenha(db, { token: t, senha: "NovaSenhaForte456", confirmacaoSenha: "NovaSenhaForte456" }, ctx())).toMatchObject({ ok: false, codigo: "TOKEN_INVALIDO" })
  })

  it("sem enumeração: email inexistente, legado e de plataforma recebem a mesma resposta e nenhum link", async () => {
    const respostas = await Promise.all(["ninguem@cliente.invalid", "caixa@legado.invalid", "owner@legado.invalid"].map((email) =>
      solicitarRedefinicao(db, { email, turnstileToken: "captcha-ok" }, ctx())))
    expect(new Set(respostas.map((r) => JSON.stringify(r))).size).toBe(1)
    expect(respostas[0]).toMatchObject({ ok: true })
    expect(await db.passwordResetToken.count({ where: { adminUser: { email: { in: ["caixa@legado.invalid", "owner@legado.invalid"] } } } })).toBe(0)
  })
})

describe("limite de taxa persistente e concorrente", () => {
  it("30 consumos simultâneos em 2 pools com limite 5 → exatamente 5 permitidos", async () => {
    const chave = `k-${Date.now()}`
    const rs = await Promise.all(Array.from({ length: 30 }, (_, i) => consumirLimite(i % 2 ? db2 : db, { escopo: "teste:corrida", chave, limite: 5, janelaSegundos: 3600 })))
    expect(rs.filter((r) => r.permitido)).toHaveLength(5)
    expect(new Set(rs.map((r) => r.contagem)).size).toBe(30)
  })

  it("cadastro: 6º pedido da mesma origem na hora → LIMITE, sem gravar", async () => {
    const mesmoIp = ctx({ ip: "203.0.113.77" })
    const rs = []
    for (let i = 0; i < 6; i++) rs.push(await registrarCadastro(db, corpo(), { ...mesmoIp }))
    expect(rs.slice(0, 5).every((r) => r.ok)).toBe(true)
    expect(rs[5]).toMatchObject({ ok: false, codigo: "LIMITE" })
  })

  it("limite por email é silencioso (mesma resposta) e para de enviar", async () => {
    const email = novoEmail("bomba")
    const c0 = await cadastrar({ email })
    const id = (await db.signupRequest.findUniqueOrThrow({ where: { emailAberto: c0.email } })).id
    for (let i = 0; i < 6; i++) {
      await db.signupRequest.update({ where: { id }, data: { ultimoEnvioEm: new Date(Date.now() - 120_000) } })
      expect(await registrarCadastro(db, corpo({ email }), ctx())).toMatchObject({ ok: true })
    }
    expect(await db.notificationOutbox.count({ where: { destino: c0.email, modelo: "saas.cadastro.verificacao" } })).toBeLessThanOrEqual(4)
  })
})

describe("manutenção (cron)", () => {
  it("pendente vencido vira expirado (libera email, apaga hash); expirado antigo é apagado; provisionado nunca", async () => {
    const c = await cadastrar()
    const id = (await db.signupRequest.findUniqueOrThrow({ where: { emailAberto: c.email } })).id
    await db.$executeRaw`UPDATE signup_requests SET "expiraEm" = clock_timestamp() - interval '1 second' WHERE id = ${id}`
    const r1 = await manutencaoCadastros(db)
    expect(r1.cadastrosExpirados).toBeGreaterThanOrEqual(1)
    expect(await db.signupRequest.findUniqueOrThrow({ where: { id } })).toMatchObject({ status: "expirado", emailAberto: null, senhaHash: "" })
    await db.$executeRaw`UPDATE signup_requests SET "updatedAt" = clock_timestamp() - interval '8 days' WHERE id = ${id} OR status = 'provisionado'`
    await manutencaoCadastros(db)
    expect(await db.signupRequest.count({ where: { id } })).toBe(0)
    expect(await db.signupRequest.count({ where: { status: "provisionado" } })).toBeGreaterThan(0)
  })
})

describe("integridade e rollback", () => {
  it("CHECKs recusam estados incoerentes", async () => {
    const base = { emailNormalizado: "chk@cliente.invalid", chaveTesteEmail: "chk@cliente.invalid", nome: "N", nomeLoja: "L", whatsapp: "11999990000", tokenHash: `h-${Date.now()}`, expiraEm: new Date(Date.now() + 1e6), termosVersao: "t", privacidadeVersao: "p", avisoFiscalVersao: "f", consentimentoEm: new Date(), ipHash: "i" }
    await expect(db.signupRequest.create({ data: { ...base, senhaHash: "x", status: "pendente" } })).rejects.toThrow() // pendente sem emailAberto
    await expect(db.signupRequest.create({ data: { ...base, senhaHash: "x", status: "expirado" } })).rejects.toThrow() // hash fora de pendente
    await expect(db.signupRequest.create({ data: { ...base, senhaHash: "", status: "provisionado" } })).rejects.toThrow() // sem usadoEm
    await expect(db.signupRequest.create({ data: { ...base, senhaHash: "x", status: "pendente", emailAberto: base.emailNormalizado, envios: 5 } })).rejects.toThrow()
    await expect(db.organization.create({ data: { nome: "S", contatoEmail: "s@x.invalid", contatoWhatsapp: "1", origem: "self_service" } })).rejects.toThrow()
  })

  it("down.sql recusa o rollback quando já existe organização self-service (nada é desfeito)", async () => {
    const sql = readFileSync("prisma/migrations/20261213120000_saas_cadastro_self_service/down.sql", "utf8")
    await expect(db.$executeRawUnsafe(sql.split(/;\r?\nALTER TABLE/)[0] + ";")).rejects.toThrow(/ROLLBACK_RECUSADO/)
    expect(await db.$queryRaw<{ t: string | null }[]>`SELECT to_regclass('public.signup_requests')::text AS t`).toEqual([{ t: "signup_requests" }])
  })
})

describe("email renderizado (sem token no banco, link no fragmento)", () => {
  it("o link só existe na renderização, com #t= e o token correto", async () => {
    const c = await cadastrar()
    const n = await db.notificationOutbox.findFirstOrThrow({ where: { destino: c.email, modelo: "saas.cadastro.verificacao" } })
    const r = renderizarModelo(n.modelo, n.dados, { AUTH_SECRET: SEGREDO, SAAS_APP_URL: "https://app.exemplo.invalid" })
    expect(r?.texto).toContain(`https://app.exemplo.invalid/cadastro/verificar#t=${c.token}`)
    expect(renderizarModelo(n.modelo, n.dados, { AUTH_SECRET: "outro-segredo-qualquer-123456", SAAS_APP_URL: "https://app.exemplo.invalid" })).toBeNull()
  })
})

// ─────────── SAAS-001B-FINAL-CI-SECURITY-CLOSURE-002 ───────────

const somaGlobal = async (escopo: string) =>
  Number((await db.$queryRaw<{ n: number }[]>`SELECT coalesce(sum(contagem), 0)::int AS n FROM saas_rate_limits WHERE escopo = ${escopo} AND chave = 'global'`)[0].n)

describe("R-03: o teto GLOBAL só é consumido por quem passou no limite por IP e no captcha", () => {
  it("IP já bloqueado não gasta o teto global, nem chama o captcha", async () => {
    const ip = `198.51.100.${(Date.now() % 200) + 1}`
    let captchas = 0
    const c = ctx({ ip, verificarCaptcha: async (t) => { captchas++; return t === "captcha-ok" } })
    for (let i = 0; i < 25; i++) await registrarCadastro(db, corpo(), c)
    expect(captchas).toBe(5)
    expect(await somaGlobal("cadastro:global")).toBe(5)
  })

  it("captcha recusado (origens novas) não gasta o teto global", async () => {
    for (let i = 0; i < 40; i++) expect(await registrarCadastro(db, corpo({ turnstileToken: "robo" }), ctx())).toMatchObject({ codigo: "CAPTCHA" })
    expect(await somaGlobal("cadastro:global")).toBe(0)
    // E o cadastro legítimo segue aberto.
    expect(await registrarCadastro(db, corpo(), ctx())).toMatchObject({ ok: true })
  })

  it("recuperação e reenvio seguem a mesma ordem", async () => {
    for (let i = 0; i < 10; i++) await solicitarRedefinicao(db, { email: novoEmail(), turnstileToken: "robo" }, ctx())
    for (let i = 0; i < 10; i++) await reenviarVerificacao(db, { email: novoEmail(), turnstileToken: "robo" }, ctx())
    expect(await somaGlobal("senha:global")).toBe(0)
    expect(await somaGlobal("reenvio:global")).toBe(0)
  })

  it("redefinição com token que não existe: TOKEN_INVALIDO sem gastar o teto global", async () => {
    await db.$executeRaw`DELETE FROM saas_rate_limits WHERE escopo = 'redefinir:global'`
    for (let i = 0; i < 30; i++) {
      const r = await redefinirSenha(db, { token: "A".repeat(42) + String(i % 10), senha: "NovaSenhaForte123", confirmacaoSenha: "NovaSenhaForte123" }, ctx())
      expect(r).toMatchObject({ ok: false, codigo: "TOKEN_INVALIDO" })
    }
    expect(await somaGlobal("redefinir:global")).toBe(0)
  })
})

describe("captcha: falha do PROVEDOR", () => {
  it("vira INDISPONIVEL (503) e nada é gravado", async () => {
    const c = corpo()
    const r = await registrarCadastro(db, c, ctx({ verificarCaptcha: async () => { throw new ErroProvedorCaptcha() } }))
    expect(r).toMatchObject({ ok: false, codigo: "INDISPONIVEL" })
    expect(await db.signupRequest.count({ where: { emailNormalizado: String(c.email).toLowerCase() } })).toBe(0)
  })
})

describe("R-04: ciclo de vida do token CIFRADO na outbox", () => {
  async function linha(modelo = "saas.cadastro.verificacao") {
    const dedupeKey = `r04:${Date.now()}:${Math.random().toString(36).slice(2)}`
    const { id } = await enfileirarNotificacao(db, { dedupeKey, canal: "email", modelo, destino: novoEmail("r04"), dados: { nome: "N", nomeLoja: "L", linkCifrado: "v1.a.b.c" } })
    // Reivindicação controlada só desta linha (não mexe nas outras da suíte).
    await db.$executeRaw`UPDATE notification_outbox SET status = 'enviando', "lockedBy" = 'w-r04', "lockedUntil" = now() + interval '2 minutes', tentativas = 1, "primeiraTentativaEm" = now() WHERE id = ${id}`
    const item: ItemReivindicado = { id, canal: "email", modelo, destino: "x", dados: {}, dedupeKey, tentativas: 1, maxTentativas: 5, organizationId: null }
    return item
  }
  const dados = async (id: string) => (await db.notificationOutbox.findUniqueOrThrow({ where: { id } })).dados as Record<string, unknown>

  it("enviado de verdade: o link some na MESMA gravação do desfecho; os outros dados ficam", async () => {
    const it1 = await linha()
    expect(await concluirTentativa(db, it1, "w-r04", { ok: true, provedor: "teste", mensagemId: "m", enviadoDeVerdade: true })).toBe("enviado")
    expect(await dados(it1.id)).toEqual({ nome: "N", nomeLoja: "L" })
  })

  it("falha permanente: o link some", async () => {
    const it1 = await linha()
    expect(await concluirTentativa(db, it1, "w-r04", { ok: false, tipo: "permanente", codigo: "destino_invalido" })).toBe("falhou")
    expect(await dados(it1.id)).not.toHaveProperty("linkCifrado")
  })

  it("resultado DESCONHECIDO reagendado: o link FICA (repetição idempotente com a mesma chave)", async () => {
    const it1 = await linha()
    expect(await concluirTentativa(db, it1, "w-r04", { ok: false, tipo: "desconhecido", codigo: "timeout" })).toBe("reagendado")
    expect(await dados(it1.id)).toHaveProperty("linkCifrado", "v1.a.b.c")
    // Fora da janela de idempotência o cron encerra como desconhecido — e aí o link some.
    await db.$executeRaw`UPDATE notification_outbox SET "primeiraTentativaEm" = now() - interval '24 hours' WHERE id = ${it1.id}`
    await db.$executeRaw`UPDATE notification_outbox SET status = 'pendente' WHERE id = ${it1.id}`
    const { encerrarResultadosDesconhecidos } = await import("@/lib/saas/outbox")
    expect(await encerrarResultadosDesconhecidos(db)).toBeGreaterThanOrEqual(1)
    expect(await db.notificationOutbox.findUniqueOrThrow({ where: { id: it1.id } })).toMatchObject({ status: "falhou" })
    expect(await dados(it1.id)).not.toHaveProperty("linkCifrado")
  })

  it("modo registro: o link fica até o fim da validade máxima e então o cron apaga", async () => {
    const it1 = await linha()
    expect(await concluirTentativa(db, it1, "w-r04", { ok: true, provedor: "registro", mensagemId: "m", enviadoDeVerdade: false })).toBe("registrado")
    await limparLinksEncerrados(db)
    expect(await dados(it1.id)).toHaveProperty("linkCifrado")
    await db.$executeRaw`UPDATE notification_outbox SET "updatedAt" = now() - make_interval(hours => ${RETENCAO_LINK_REGISTRADO_HORAS + 1}::int) WHERE id = ${it1.id}`
    expect(await limparLinksEncerrados(db)).toBeGreaterThanOrEqual(1)
    expect(await dados(it1.id)).toEqual({ nome: "N", nomeLoja: "L" })
  })

  it("pendente nunca perde o link na limpeza", async () => {
    const { id } = await enfileirarNotificacao(db, { dedupeKey: `r04p:${Date.now()}`, canal: "email", modelo: "saas.senha.redefinir", destino: novoEmail("r04"), dados: { linkCifrado: "v1.x.y.z" } })
    await limparLinksEncerrados(db)
    expect(await dados(id)).toEqual({ linkCifrado: "v1.x.y.z" })
  })
})

describe("laboratório: marca lida DENTRO da conexão real", () => {
  it("só atesta com a marca exata do banco; sem marca ou outra identidade → recusa", async () => {
    const [{ banco }] = await db.$queryRaw<{ banco: string }[]>`SELECT current_database()::text AS banco`
    expect(banco).toMatch(/^saas_[a-z0-9_]+$/)
    const id = "lab-pg-" + Date.now().toString(36).padStart(12, "0")
    const env = { SAAS_CADASTRO_LABORATORIO: "on", SAAS_LABORATORIO_ID: id, DATABASE_URL: url, DIRECT_URL: url }
    const anterior = (await db.$queryRaw<{ m: string | null }[]>`SELECT shobj_description(oid, 'pg_database') AS m FROM pg_database WHERE datname = current_database()`)[0].m
    try {
      _reiniciarAtestacaoParaTeste()
      await db.$executeRawUnsafe(`COMMENT ON DATABASE "${banco}" IS NULL`)
      expect(await atestarBancoLaboratorio(db, env)).toBe(false)
      await db.$executeRawUnsafe(`COMMENT ON DATABASE "${banco}" IS '${MARCA_LABORATORIO}lab-outro-identificador-x'`)
      expect(await atestarBancoLaboratorio(db, env)).toBe(false)
      await db.$executeRawUnsafe(`COMMENT ON DATABASE "${banco}" IS '${MARCA_LABORATORIO}${id}'`)
      expect(await atestarBancoLaboratorio(db, env)).toBe(true)
      _reiniciarAtestacaoParaTeste()
      expect(await atestarBancoLaboratorio(db, { ...env, VERCEL: "1" })).toBe(false)
    } finally {
      _reiniciarAtestacaoParaTeste()
      await db.$executeRawUnsafe(anterior ? `COMMENT ON DATABASE "${banco}" IS '${anterior.replace(/'/g, "''")}'` : `COMMENT ON DATABASE "${banco}" IS NULL`)
    }
  })
})
