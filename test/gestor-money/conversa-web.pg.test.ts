import { randomUUID } from "node:crypto"
import type { Session } from "next-auth"
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest"
import { modulosSinteticos } from "@/test/gastos/sessao-modulos"
import { localFixtureDatasource } from "@/lib/db/datasource-policy.mjs"
import type { ConversaWebSnapshot } from "@/lib/gestor-money/conversation"

const session = vi.hoisted(() => ({ current: null as Session | null }))
const dbUrl = vi.hoisted(() => process.env.GESTOR_MONEY_REAL_PG_URL?.trim())

vi.mock("@/auth", () => ({ auth: async () => session.current }))
vi.mock("@/lib/prisma", async () => {
  if (!dbUrl) return { prisma: null, prismaEnsureConnected: async () => {} }
  const { PrismaClient } = await import("@/generated/prisma")
  const client = new PrismaClient({ datasources: { db: { url: dbUrl } }, log: [] })
  return { prisma: client, prismaEnsureConnected: () => client.$connect() }
})

import { prisma } from "@/lib/prisma"
import { GET, POST } from "@/app/api/gestor-money/assistente/conversa/route"
import { POST as cadastrarConta } from "@/app/api/gestor-money/contas/route"
import { declararDonoPessoalRls } from "@/lib/gastos/rls-contexto"

function logar(userId: string, storeId: string) {
  session.current = {
    expires: "2099-01-01T00:00:00.000Z",
    user: {
      id: userId, role: "ADMIN", name: "Usuário de teste", lojaId: storeId,
      allowedStoreIds: [storeId], storeAccess: "restricted", storeModules: modulosSinteticos([storeId]),
    },
  } as Session
}

function request(url: string, body?: unknown) {
  return new Request(url, body === undefined ? undefined : {
    method: "POST",
    headers: { "Content-Type": "application/json", "x-gestor-money-conversa": "1" },
    body: JSON.stringify(body),
  })
}

async function snapshot(response: Response): Promise<ConversaWebSnapshot> {
  const json = await response.json()
  expect(response.status, JSON.stringify(json)).toBe(200)
  expect(response.headers.get("cache-control")).toContain("no-store")
  return json.conversa
}

describe.skipIf(!dbUrl)("conversa web com PostgreSQL descartável", () => {
  beforeAll(async () => {
    localFixtureDatasource(dbUrl!)
    const [role] = await prisma.$queryRaw<Array<{ seguro: boolean }>>`
      SELECT NOT rolsuper AND NOT rolbypassrls AS seguro FROM pg_roles WHERE rolname = current_user`
    expect(role.seguro).toBe(true)
    vi.stubEnv("GESTOR_MONEY_ENABLED", "true")
    vi.stubEnv("GESTOR_MONEY_WHATSAPP_GESTAO", "desligado")
  })

  afterAll(async () => {
    vi.unstubAllEnvs()
    await prisma.$disconnect()
  })

  it("confirma a revisão corrente uma vez, isola o histórico e revalida acesso da empresa", { timeout: 30_000 }, async () => {
    const id = randomUUID()
    const loja = await prisma.store.create({ data: { id: `gm-web-${id}`, name: "Loja teste conversa" } })
    const [ana, bia] = [`ana-${id}`, `bia-${id}`]
    await prisma.adminUser.createMany({
      data: [ana, bia].map(userId => ({ id: userId, email: `${userId}@example.invalid`, password: "sintetico", role: "ADMIN", lojaId: loja.id })),
    })
    await prisma.adminUserStore.createMany({ data: [ana, bia].map(userId => ({ adminUserId: userId, storeId: loja.id })) })
    const empresa = await prisma.financeiroPerfil.create({ data: { tipo: "EMPRESA", storeId: loja.id } })
    await prisma.perfilMembro.createMany({
      data: [ana, bia].map(userId => ({ perfilId: empresa.id, storeId: loja.id, adminUserId: userId })),
    })
    const pessoal = await prisma.$transaction(async tx => {
      await declararDonoPessoalRls(tx, ana)
      return tx.financeiroPerfil.create({ data: { tipo: "PESSOAL", ownerAdminUserId: ana } })
    })
    const base = "http://localhost/api/gestor-money/assistente/conversa"
    const pessoalUrl = `${base}?tipo=PESSOAL&perfilId=${pessoal.id}`
    const empresaUrl = `${base}?tipo=EMPRESA&perfilId=${empresa.id}&storeId=${loja.id}`
    const contarMovimentos = () => prisma.$transaction(async tx => {
      await declararDonoPessoalRls(tx, ana)
      return tx.movimentacaoFinanceira.count({ where: { perfilId: pessoal.id, storeId: null } })
    })
    expect((await GET(request(pessoalUrl))).status).toBe(401)
    logar(ana, loja.id)
    const conta = await cadastrarConta(request("http://localhost/api/gestor-money/contas", {
      seletor: { tipo: "PESSOAL", perfilId: pessoal.id },
      payload: { nome: "Nubank", tipo: "banco", saldoInicialCentavos: "50000" },
    }))
    expect(conta.status, await conta.text()).toBe(201)

    const entradaInicial = {
      tipo: "texto", id: randomUUID(), texto: "Gasto pessoal: gastei 42 reais no mercado no Pix no Nubank",
    }
    const recebidos = await Promise.all([
      POST(request(pessoalUrl, entradaInicial)),
      POST(request(pessoalUrl, entradaInicial)),
    ])
    const [primeiro, repetido] = await Promise.all(recebidos.map(snapshot))
    expect(primeiro.rascunho?.confirmacao).toBeDefined()
    expect(repetido.rascunho?.confirmacao).toEqual(primeiro.rascunho?.confirmacao)
    expect(repetido.historico.filter(t => t.id === entradaInicial.id)).toHaveLength(1)
    const semBotao = await snapshot(await POST(request(pessoalUrl, { tipo: "texto", id: randomUUID(), texto: "sim" })))
    expect(semBotao.historico.at(-1)?.resposta.join(" ")).toMatch(/toque no botão Confirmar/i)
    expect(await contarMovimentos()).toBe(0)

    const corrigido = await snapshot(await POST(request(pessoalUrl, { tipo: "texto", id: randomUUID(), texto: "O valor é R$ 45,00" })))
    expect(corrigido.rascunho?.valorCentavos).toBe("4500")
    const desatualizado = await snapshot(await POST(request(pessoalUrl, {
      tipo: "confirmar", id: randomUUID(), ...primeiro.rascunho?.confirmacao,
    })))
    expect(desatualizado.historico.at(-1)?.resposta.join(" ")).toMatch(/versão anterior/i)
    expect(await contarMovimentos()).toBe(0)

    const confirmar = { tipo: "confirmar", id: randomUUID(), ...desatualizado.rascunho?.confirmacao }
    expect((await snapshot(await POST(request(pessoalUrl, confirmar)))).atualizouFinanceiro).toBe(true)
    expect((await snapshot(await POST(request(pessoalUrl, confirmar)))).atualizouFinanceiro).toBe(true)
    expect(await contarMovimentos()).toBe(1)
    expect((await snapshot(await GET(request(pessoalUrl)))).historico.filter(t => t.id === confirmar.id)).toHaveLength(1)
    expect((await snapshot(await GET(request(empresaUrl)))).historico).toEqual([])

    await snapshot(await POST(request(empresaUrl, { tipo: "texto", id: randomUUID(), texto: "qual meu saldo?" })))
    logar(bia, loja.id)
    expect((await GET(request(pessoalUrl))).status).toBe(403)
    expect((await snapshot(await GET(request(empresaUrl)))).historico).toEqual([])
    const [rls] = await prisma.$queryRaw<Array<{ total: bigint }>>`
      SELECT count(*) AS total FROM "gm_assist_web_conversas" WHERE "perfilId" = ${empresa.id}`
    expect(rls.total).toBe(BigInt(0))
    logar(ana, loja.id)

    // Da aba Pessoal dá para lançar na Empresa dizendo "da loja"; grava só no perfil dito e só após confirmar.
    const contaLoja = await cadastrarConta(request("http://localhost/api/gestor-money/contas", {
      seletor: { tipo: "EMPRESA", perfilId: empresa.id, storeId: loja.id },
      payload: { nome: "Caixa Loja", tipo: "caixa", saldoInicialCentavos: "50000" },
    }))
    expect(contaLoja.status, await contaLoja.text()).toBe(201)
    const contarLoja = () => prisma.movimentacaoFinanceira.count({ where: { storeId: loja.id, valorCentavos: "12000" } })
    const daLoja = await snapshot(await POST(request(pessoalUrl, { tipo: "texto", id: randomUUID(), texto: "paguei 120 de luz da loja no pix" })))
    expect(daLoja.historico.at(-1)?.cartao?.linhas).toContainEqual({ rotulo: "Perfil", valor: "Empresa · Loja teste conversa" })
    expect(daLoja.rascunho?.confirmacao).toBeDefined()
    expect(await contarLoja()).toBe(0)
    expect((await snapshot(await POST(request(pessoalUrl, {
      tipo: "confirmar", id: randomUUID(), ...daLoja.rascunho?.confirmacao,
    })))).atualizouFinanceiro).toBe(true)
    expect(await contarLoja()).toBe(1)
    expect(await contarMovimentos()).toBe(1)

    const pendente = await snapshot(await POST(request(pessoalUrl, { tipo: "texto", id: randomUUID(), texto: "paguei 130 de luz da loja no pix" })))
    await prisma.perfilMembro.updateMany({
      where: { perfilId: empresa.id, adminUserId: ana }, data: { revogadoEm: new Date() },
    })
    // Vínculo revogado com proposta aberta: a aba Pessoal continua, mas nada mais entra na Empresa.
    const negado = await snapshot(await POST(request(pessoalUrl, { tipo: "confirmar", id: randomUUID(), ...pendente.rascunho?.confirmacao })))
    expect(negado.atualizouFinanceiro).toBe(false)
    expect(await prisma.movimentacaoFinanceira.count({ where: { storeId: loja.id, valorCentavos: "13000" } })).toBe(0)
    expect((await GET(request(empresaUrl))).status).toBe(403)
    expect((await POST(request(empresaUrl, confirmar))).status).toBe(403)
  })
})
