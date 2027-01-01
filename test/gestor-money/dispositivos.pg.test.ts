/**
 * GM-CONEXOES-ANDROID-001 — Central de Conexões contra PostgreSQL descartável, pelas rotas reais.
 * Runtime NÃO dono e NOBYPASSRLS (mesmo papel do CI do Gestor Money). Dados 100% sintéticos.
 */
import { randomUUID } from "node:crypto"
import type { Session } from "next-auth"
import { NextRequest } from "next/server"
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest"
import { modulosSinteticos } from "@/test/gastos/sessao-modulos"
import { localFixtureDatasource } from "@/lib/db/datasource-policy.mjs"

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
import { GET as conexoesGET } from "@/app/api/gestor-money/conexoes/route"
import { POST as pareamentoPOST, DELETE as pareamentoDELETE } from "@/app/api/gestor-money/conexoes/pareamento/route"
import { DELETE as dispositivoDELETE } from "@/app/api/gestor-money/conexoes/dispositivos/[dispositivoId]/route"
import { GET as capturasGET } from "@/app/api/gestor-money/conexoes/capturas/route"
import { POST as capturaDecidir } from "@/app/api/gestor-money/conexoes/capturas/[capturaId]/route"
import { POST as parearPOST } from "@/app/api/gestor-money/dispositivo/parear/route"
import { GET as sessaoGET, DELETE as sessaoDELETE } from "@/app/api/gestor-money/dispositivo/sessao/route"
import { PUT as permissoesPUT } from "@/app/api/gestor-money/dispositivo/permissoes/route"
import { POST as capturasPOST } from "@/app/api/gestor-money/dispositivo/capturas/route"
import { GET as lembretesGET } from "@/app/api/gestor-money/dispositivo/lembretes/route"
import { chaveIdempotenciaCaptura } from "@/lib/gestor-money/dispositivos/captura"
import { diaSaoPaulo } from "@/lib/gastos/operacao-schema"
import { somarDiasCivis } from "@/lib/gastos/recorrencias-regra"
import { declararDonoPessoalRls } from "@/lib/gastos/rls-contexto"

/** Usuário sintético com perfil Pessoal (a central exige ao menos um perfil autorizado). */
async function criarUsuario(u: string) {
  await prisma.adminUser.create({ data: { id: u, email: `${u}@example.invalid`, password: "sintetico", role: "ADMIN" } })
  await prisma.$transaction(async (tx) => {
    await declararDonoPessoalRls(tx, u)
    await tx.financeiroPerfil.create({ data: { tipo: "PESSOAL", ownerAdminUserId: u } })
  })
}

/** Título a receber real no perfil Pessoal de `u` (o mesmo formato que gravarTituloFinanceiro grava). */
async function tituloPessoal(u: string): Promise<string> {
  return prisma.$transaction(async (tx) => {
    await declararDonoPessoalRls(tx, u)
    const perfil = await tx.financeiroPerfil.findFirstOrThrow({ where: { ownerAdminUserId: u }, select: { id: true } })
    const t = await tx.contaReceberTitulo.create({ data: { perfilId: perfil.id, identidadePessoal: `gastos:pessoal:${perfil.id}:${randomUUID()}`, descricao: "Pix sintético",
      valor: 150, valorCentavos: "15000", precisaoStatus: "CENTAVOS", vencimento: "2026-12-20", vencimentoEm: new Date("2026-12-20T00:00:00Z") } })
    return t.id
  })
}

const BASE = "http://localhost/api/gestor-money"
let seq = 0
function ipNovo() {
  return `10.0.${Math.floor(++seq / 250)}.${seq % 250}`
}

function logar(userId: string | null, storeId = "loja-x") {
  session.current = userId
    ? ({
        expires: "2099-01-01T00:00:00.000Z",
        user: { id: userId, role: "ADMIN", name: "Usuário sintético", lojaId: storeId, allowedStoreIds: [storeId],
          storeAccess: "restricted", storeModules: modulosSinteticos([storeId]) },
      } as Session)
    : null
}

function req(url: string, init?: { method?: string; body?: unknown; token?: string; ip?: string }) {
  const headers: Record<string, string> = { "x-forwarded-for": init?.ip ?? ipNovo() }
  if (init?.body !== undefined) headers["content-type"] = "application/json"
  // Como o app envia (cabeçalho próprio + basic auth do ambiente no Authorization); Bearer fica no teste unitário.
  if (init?.token) {
    headers["x-gm-dispositivo"] = init.token
    headers.authorization = "Basic c3RhZ2luZzpzZW5oYQ=="
  }
  return new NextRequest(url, { method: init?.method ?? "GET", headers,
    body: init?.body === undefined ? undefined : JSON.stringify(init.body) })
}

const params = <K extends string>(k: K, v: string) => ({ params: Promise.resolve({ [k]: v } as Record<K, string>) })

async function json(res: Response) {
  return { status: res.status, body: await res.json(), cache: res.headers.get("cache-control") }
}

async function gerarCodigo(userId: string): Promise<string> {
  logar(userId)
  const r = await json(await pareamentoPOST())
  expect(r.status, JSON.stringify(r.body)).toBe(201)
  expect(r.cache).toContain("no-store")
  return r.body.codigo as string
}

async function parear(codigo: string, nome = "Galaxy S22", idAparelho?: unknown) {
  return json(await parearPOST(req(`${BASE}/dispositivo/parear`, { method: "POST",
    body: { codigo, nome, plataforma: "android", modelo: "SM-S901E", appVersao: "1.0.0", idAparelho } })))
}

function captura(over: Partial<{ tipo: string; valorCentavos: number; postTime: number; ocorridoEm: string; descricao: string }> = {}) {
  const tipo = over.tipo ?? "PIX_ENVIADO"
  const valorCentavos = over.valorCentavos ?? 15000
  const postTime = over.postTime ?? Date.now() - 60_000
  return {
    chave: chaveIdempotenciaCaptura({ appPacote: "com.nu.production", postTimeMs: postTime, tipo: tipo as "PIX_ENVIADO", valorCentavos }),
    appPacote: "com.nu.production",
    instituicao: "Nubank",
    tipo,
    valorCentavos,
    ocorridoEm: over.ocorridoEm ?? new Date(postTime).toISOString(),
    descricao: over.descricao ?? "Supermercado Central",
  }
}

/** Conta a pagar em aberto no perfil Pessoal de `u`, vencendo daqui a `dias`. */
async function contaAPagar(u: string, dias: number) {
  const vencimento = somarDiasCivis(diaSaoPaulo(new Date()), dias)
  await prisma.$transaction(async (tx) => {
    await declararDonoPessoalRls(tx, u)
    const perfil = await tx.financeiroPerfil.findFirstOrThrow({ where: { ownerAdminUserId: u }, select: { id: true } })
    await tx.contaPagarTitulo.create({ data: { perfilId: perfil.id, identidadePessoal: `gastos:pessoal:${perfil.id}:${randomUUID()}`, descricao: "Aluguel sigiloso",
      valor: 1500, valorCentavos: "150000", precisaoStatus: "CENTAVOS", vencimento, vencimentoEm: new Date(`${vencimento}T00:00:00Z`) } })
  })
}

describe.skipIf(!dbUrl)("Central de Conexões com PostgreSQL descartável", () => {
  const id = randomUUID().slice(0, 8)
  const ana = `gm-disp-ana-${id}`
  const bia = `gm-disp-bia-${id}`

  beforeAll(async () => {
    localFixtureDatasource(dbUrl!)
    const [role] = await prisma.$queryRaw<Array<{ seguro: boolean }>>`
      SELECT NOT rolsuper AND NOT rolbypassrls AS seguro FROM pg_roles WHERE rolname = current_user`
    expect(role.seguro).toBe(true)
    await criarUsuario(ana)
    await criarUsuario(bia)
  })

  beforeEach(() => {
    vi.stubEnv("GESTOR_MONEY_ENABLED", "true")
    vi.stubEnv("GESTOR_MONEY_DISPOSITIVOS", "ligado")
  })

  afterAll(async () => {
    vi.unstubAllEnvs()
    await prisma.$disconnect()
  })

  it("desligado responde 404 em todas as rotas, com ou sem sessão", async () => {
    vi.stubEnv("GESTOR_MONEY_DISPOSITIVOS", "")
    logar(ana)
    expect((await conexoesGET()).status).toBe(404)
    expect((await pareamentoPOST()).status).toBe(404)
    expect((await parearPOST(req(`${BASE}/dispositivo/parear`, { method: "POST", body: { codigo: "AAAAAAAA" } }))).status).toBe(404)
    vi.stubEnv("GESTOR_MONEY_DISPOSITIVOS", "ligado")
    vi.stubEnv("GESTOR_MONEY_ENABLED", "false")
    expect((await conexoesGET()).status).toBe(404)
  })

  it("sem sessão web: 401; sem token de aparelho: 401", async () => {
    logar(null)
    expect((await conexoesGET()).status).toBe(401)
    expect((await pareamentoPOST()).status).toBe(401)
    expect((await sessaoGET(req(`${BASE}/dispositivo/sessao`))).status).toBe(401)
    expect((await sessaoGET(req(`${BASE}/dispositivo/sessao`, { token: "gmd_" + "a".repeat(43) }))).status).toBe(401)
  })

  it("sessão sem nenhum perfil do Gestor Money não abre a central (403)", async () => {
    const u = `gm-disp-semperfil-${id}`
    await prisma.adminUser.create({ data: { id: u, email: `${u}@example.invalid`, password: "x", role: "ADMIN" } })
    logar(u)
    expect((await conexoesGET()).status).toBe(403)
    expect((await pareamentoPOST()).status).toBe(403)
  })

  it("aviso diário: só as contas da pessoa, sem nome nem valor, e para quando o celular é desconectado", async () => {
    const [caio, dora] = [`gm-disp-caio-${id}`, `gm-disp-dora-${id}`]
    await criarUsuario(caio); await criarUsuario(dora)
    const token = (await parear(await gerarCodigo(caio))).body.token as string
    const ler = async (t?: string) => json(await lembretesGET(req(`${BASE}/dispositivo/lembretes`, { token: t })))
    await contaAPagar(dora, 0)
    await contaAPagar(caio, 12)
    expect(await ler(token)).toMatchObject({ status: 200, body: { ok: true, lembrete: null } })
    await contaAPagar(caio, -2); await contaAPagar(caio, 1)
    const r = await ler(token)
    expect(r.body.lembrete).toEqual({ titulo: "2 contas para pagar", texto: "1 atrasada e 1 vence amanhã" })
    expect(r.cache).toContain("no-store")
    expect(JSON.stringify(r.body)).not.toMatch(/sigiloso|1500|1\.500/)
    expect((await ler()).status).toBe(401)
    await sessaoDELETE(req(`${BASE}/dispositivo/sessao`, { method: "DELETE", token }))
    expect((await ler(token)).status).toBe(401)
  })

  it("pareia uma única vez, guarda só hashes e o token autentica o aparelho", async () => {
    const codigo = await gerarCodigo(ana)
    const p = await parear(codigo)
    expect(p.status, JSON.stringify(p.body)).toBe(201)
    const token = p.body.token as string
    expect(token).toMatch(/^gmd_/)

    // Uso único: o mesmo código não serve de novo (nem com outra grafia).
    const again = await parear(codigo.toLowerCase())
    expect(again.status).toBe(400)

    // Nada de segredo em claro no banco.
    const [vazou] = await prisma.$queryRaw<Array<{ n: bigint }>>`
      SELECT count(*)::bigint AS n FROM gm_dispositivos WHERE "tokenHash" = ${token} OR "tokenHash" LIKE 'gmd_%'`
    expect(Number(vazou.n)).toBe(0)
    const [cod] = await prisma.$queryRaw<Array<{ n: bigint }>>`
      SELECT count(*)::bigint AS n FROM gm_dispositivo_pareamentos WHERE "codigoHash" LIKE ${"%" + codigo.replace("-", "") + "%"}`
    expect(Number(cod.n)).toBe(0)

    const s = await json(await sessaoGET(req(`${BASE}/dispositivo/sessao`, { token })))
    expect(s.status).toBe(200)
    expect(s.body.nome).toBe("Galaxy S22")
  })

  it("código expirado recusa e é marcado; código cancelado não pareia", async () => {
    const codigo = await gerarCodigo(ana)
    await prisma.gmDispositivoPareamento.updateMany({ where: { pendenteUsuario: ana }, data: { expiraEm: new Date(Date.now() - 1000) } })
    expect((await parear(codigo)).status).toBe(410)
    const c2 = await gerarCodigo(ana)
    logar(ana)
    expect((await pareamentoDELETE()).status).toBe(200)
    expect((await parear(c2)).status).toBe(400)
  })

  it("um código aberto por usuário: gerar outro invalida o anterior", async () => {
    const c1 = await gerarCodigo(bia)
    const c2 = await gerarCodigo(bia)
    expect((await parear(c1)).status).toBe(400)
    expect((await parear(c2)).status).toBe(201)
  })

  it("limita códigos por hora e tentativas por IP", async () => {
    const u = `gm-disp-lim-${id}`
    await criarUsuario(u)
    for (let i = 0; i < 6; i++) await gerarCodigo(u)
    logar(u)
    expect((await pareamentoPOST()).status).toBe(429)

    const ip = "203.0.113.77"
    const codes: number[] = []
    for (let i = 0; i < 11; i++) {
      codes.push((await parearPOST(req(`${BASE}/dispositivo/parear`, { method: "POST", ip, body: { codigo: "ZZZZZZZZ" } }))).status)
    }
    expect(codes.slice(0, 10).every((c) => c === 400)).toBe(true)
    expect(codes[10]).toBe(429)
  })

  it("capturas: idempotentes, sanitizadas, marcam possível duplicata e ficam isoladas por usuário", async () => {
    const token = (await parear(await gerarCodigo(ana), "Celular capturas")).body.token as string
    // Só as desta usuária: outros testes de banco rodam ao mesmo tempo e também lançam.
    const dela = { where: { autorAdminUserId: ana } }
    const opsAntes = await prisma.financeiroOperacao.count(dela)
    const t0 = Date.now() - 5 * 60_000
    const a = captura({ postTime: t0, descricao: "Seu código é 123456" })
    const b = captura({ postTime: t0 + 60_000, tipo: "COMPRA_CARTAO" }) // mesmo valor e direção, 1 min depois
    const ruim = { ...captura({ postTime: t0 + 1 }), texto: "Pix enviado para Maria" }

    const r1 = await json(await capturasPOST(req(`${BASE}/dispositivo/capturas`, { method: "POST", token, body: { itens: [a, b, ruim] } })))
    expect(r1.status, JSON.stringify(r1.body)).toBe(200)
    expect(r1.body.resultados.map((x: { estado: string }) => x.estado)).toEqual(["CRIADA", "CRIADA", "RECUSADA"])

    // Reenvio após queda de rede: nada novo.
    const r2 = await json(await capturasPOST(req(`${BASE}/dispositivo/capturas`, { method: "POST", token, body: { itens: [a, b] } })))
    expect(r2.body.resultados.map((x: { estado: string }) => x.estado)).toEqual(["JA_RECEBIDA", "JA_RECEBIDA"])
    expect(r2.body.criadas).toBe(0)

    logar(ana)
    const lista = await json(await capturasGET(req(`${BASE}/conexoes/capturas?estado=PENDENTE`)))
    expect(lista.status).toBe(200)
    const doCelular = lista.body.itens.filter((i: { dispositivoNome: string }) => i.dispositivoNome === "Celular capturas")
    expect(doCelular).toHaveLength(2)
    const pix = doCelular.find((i: { tipo: string }) => i.tipo === "PIX_ENVIADO")
    const cartao = doCelular.find((i: { tipo: string }) => i.tipo === "COMPRA_CARTAO")
    expect(pix.descricao).toBeNull() // termo sensível descartado no servidor
    expect(pix.direcao).toBe("SAIDA")
    expect(pix.valorCentavos).toBe("15000")
    expect(cartao.possivelDuplicataDe).toBe(pix.id)

    // Outro usuário não vê nem decide.
    logar(bia)
    const daBia = await json(await capturasGET(req(`${BASE}/conexoes/capturas?estado=PENDENTE`)))
    expect(daBia.body.itens.some((i: { id: string }) => i.id === pix.id)).toBe(false)
    expect((await capturaDecidir(req(`${BASE}/conexoes/capturas/${pix.id}`, { method: "POST", body: { acao: "REJEITAR" } }),
      params("capturaId", pix.id))).status).toBe(404)

    // Dono confirma (ligando a um lançamento REAL dele) e rejeita; segunda decisão = 409.
    logar(ana)
    const confirmar = (capturaId: string, operacaoRef: string) => capturaDecidir(req(`${BASE}/conexoes/capturas/${capturaId}`,
      { method: "POST", body: { acao: "CONFIRMAR", operacaoRef } }), params("capturaId", capturaId))
    const daAna = await tituloPessoal(ana)
    const outroDaBia = await tituloPessoal(bia)
    // Referência inexistente ou de outro usuário: recusada, captura segue pendente.
    expect((await json(await confirmar(pix.id, "op-sintetica-1"))).body.code).toBe("operacao_invalida")
    expect((await json(await confirmar(pix.id, outroDaBia))).body.code).toBe("operacao_invalida")
    const ok = await json(await confirmar(pix.id, daAna))
    expect(ok.status).toBe(200)
    expect(ok.body.estado).toBe("CONFIRMADA")
    // O mesmo lançamento não confirma uma segunda captura.
    const dup = await json(await confirmar(cartao.id, daAna))
    expect(dup.status).toBe(409)
    expect(dup.body.code).toBe("operacao_ja_vinculada")
    expect((await capturaDecidir(req(`${BASE}/conexoes/capturas/${pix.id}`, { method: "POST", body: { acao: "REJEITAR" } }),
      params("capturaId", pix.id))).status).toBe(409)
    const rej = await json(await capturaDecidir(req(`${BASE}/conexoes/capturas/${cartao.id}`, { method: "POST",
      body: { acao: "REJEITAR" } }), params("capturaId", cartao.id)))
    expect(rej.body.estado).toBe("REJEITADA")

    // Nenhum lançamento financeiro nasce deste fluxo (a confirmação só referencia a operação).
    expect(await prisma.financeiroOperacao.count(dela)).toBe(opsAntes)
  })

  it("permissões informadas aparecem na central; revogar corta o token na hora", async () => {
    const p = await parear(await gerarCodigo(ana), "Celular revogável")
    const token = p.body.token as string
    const dispositivoId = p.body.dispositivoId as string
    expect((await permissoesPUT(req(`${BASE}/dispositivo/permissoes`, { method: "PUT", token,
      body: { notificacoes: true, apps: ["com.nu.production", "br.com.intermedium"] } }))).status).toBe(200)

    logar(ana)
    const c = await json(await conexoesGET())
    const d = c.body.dispositivos.find((x: { id: string }) => x.id === dispositivoId)
    expect(d.permissoes).toEqual({ notificacoes: true, apps: ["br.com.intermedium", "com.nu.production"] })
    expect(JSON.stringify(c.body)).not.toContain("tokenHash")
    expect(c.body.eventos.some((e: { tipo: string }) => e.tipo === "PAREADO")).toBe(true)

    // Outro usuário não revoga aparelho alheio.
    logar(bia)
    expect((await dispositivoDELETE(req(`${BASE}/conexoes/dispositivos/${dispositivoId}`, { method: "DELETE" }),
      params("dispositivoId", dispositivoId))).status).toBe(404)
    expect((await sessaoGET(req(`${BASE}/dispositivo/sessao`, { token }))).status).toBe(200)

    logar(ana)
    expect((await dispositivoDELETE(req(`${BASE}/conexoes/dispositivos/${dispositivoId}`, { method: "DELETE" }),
      params("dispositivoId", dispositivoId))).status).toBe(200)
    expect((await sessaoGET(req(`${BASE}/dispositivo/sessao`, { token }))).status).toBe(401)
    expect((await capturasPOST(req(`${BASE}/dispositivo/capturas`, { method: "POST", token,
      body: { itens: [captura({ postTime: Date.now() - 1000 })] } }))).status).toBe(401)
  })

  it("o próprio celular pode se desconectar; conta desativada derruba o aparelho", async () => {
    const t1 = (await parear(await gerarCodigo(bia), "Celular sai sozinho")).body.token as string
    expect((await sessaoDELETE(req(`${BASE}/dispositivo/sessao`, { method: "DELETE", token: t1 }))).status).toBe(200)
    expect((await sessaoGET(req(`${BASE}/dispositivo/sessao`, { token: t1 }))).status).toBe(401)

    const u = `gm-disp-inativo-${id}`
    await criarUsuario(u)
    const t2 = (await parear(await gerarCodigo(u), "Celular de conta desativada")).body.token as string
    await prisma.adminUser.update({ where: { id: u }, data: { active: false } })
    expect((await sessaoGET(req(`${BASE}/dispositivo/sessao`, { token: t2 }))).status).toBe(401)
    const d = await prisma.gmDispositivo.findFirst({ where: { adminUserId: u } })
    expect(d?.estado).toBe("REVOGADO")
    expect(d?.revogacaoMotivo).toBe("CONTA_INATIVA")
  })
  it("reinstalação no mesmo celular substitui o registro antigo; não alcança outro usuário nem outro celular", async () => {
    // Usuários próprios: o limite é de 6 códigos por hora por usuário.
    const ra = `gm-disp-reinst-a-${id}`
    const rb = `gm-disp-reinst-b-${id}`
    await criarUsuario(ra)
    await criarUsuario(rb)
    const s22 = "a".repeat(64)
    const outro = "b".repeat(64)
    const u1 = (await parear(await gerarCodigo(ra), "S22 antes", s22)).body
    const u2 = (await parear(await gerarCodigo(ra), "Outro celular", outro)).body
    const b1 = (await parear(await gerarCodigo(rb), "S22 da Bia", s22)).body
    const semId = (await parear(await gerarCodigo(ra), "Sem identificador")).body
    const lixo = (await parear(await gerarCodigo(ra), "Id malformado", "ANDROID_ID_BRUTO")).body

    // Reinstalou o app no mesmo S22 e pareou de novo.
    const novoS22 = await parear(await gerarCodigo(ra), "S22 depois", s22)
    expect(novoS22.status).toBe(201)

    const estado = async (dispId: string) => prisma.gmDispositivo.findUnique({ where: { id: dispId },
      select: { estado: true, revogacaoMotivo: true, aparelhoHash: true } })
    const antigo = await estado(u1.dispositivoId as string)
    expect(antigo?.estado).toBe("REVOGADO")
    expect(antigo?.revogacaoMotivo).toBe("SUBSTITUIDO")
    expect((await sessaoGET(req(`${BASE}/dispositivo/sessao`, { token: u1.token as string }))).status).toBe(401)
    expect((await sessaoGET(req(`${BASE}/dispositivo/sessao`, { token: novoS22.body.token as string }))).status).toBe(200)

    // Outro celular da Ana, o mesmo S22 na conta da Bia e pareamentos sem id válido continuam ativos.
    for (const d of [u2, b1, semId, lixo]) expect((await estado(d.dispositivoId as string))?.estado).toBe("ATIVO")
    expect((await estado(semId.dispositivoId as string))?.aparelhoHash).toBeNull()
    expect((await estado(lixo.dispositivoId as string))?.aparelhoHash).toBeNull()

    // O banco guarda só o hash por usuário: o identificador enviado não aparece, e Ana ≠ Bia.
    const hAna = (await estado(novoS22.body.dispositivoId as string))?.aparelhoHash
    const hBia = (await estado(b1.dispositivoId as string))?.aparelhoHash
    expect(hAna).toMatch(/^[0-9a-f]{64}$/)
    expect(hAna).not.toBe(s22)
    expect(hAna).not.toBe(hBia)

    logar(ra)
    const c = await json(await conexoesGET())
    expect(JSON.stringify(c.body)).not.toContain("aparelhoHash")
    expect(c.body.eventos.some((e: { tipo: string; detalhe: string | null }) => e.tipo === "REVOGADO" && e.detalhe === "SUBSTITUIDO")).toBe(true)
  })

})
