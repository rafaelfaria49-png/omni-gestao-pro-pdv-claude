import "./g004-fixtures"
import { afterAll, afterEach, describe, expect, it, vi } from "vitest"
import { randomUUID } from "node:crypto"
import { prisma } from "@/lib/prisma"
import { GET as acessosGET, POST as acessosPOST } from "@/app/api/gestor-money/acessos/route"
import { GET as perfisGET, POST as perfisPOST } from "@/app/api/gestor-money/perfis/route"
import { GET as plataformaGET, PUT as plataformaPUT } from "@/app/api/platform/gestor-money/route"
import { gestorMoneyAtivoParaLoja, registrarLojasLiberadas } from "@/lib/gastos/ativacao"
import { carregarLojasLiberadas } from "@/lib/gestor-money/liberacao/lojas"
import type { LiberacaoDaLoja } from "@/lib/gestor-money/liberacao/servico"
import { telefoneLiberado } from "@/lib/gestor-money/liberacao/telefones"
import { reservarLeituraIa, usoIaDaPessoa } from "@/lib/gestor-money/liberacao/uso-ia"
import { CATEGORIAS_SUGERIDAS } from "@/lib/gestor-money/contracts"
import { modulosSinteticos } from "./sessao-modulos"
import { fixtureG004 } from "./g004-fixtures"

vi.mock("@/lib/config-audit/record", () => ({ recordConfigAuditFromSession: vi.fn(async () => undefined) }))

afterAll(async () => { await prisma.$disconnect() })
afterEach(() => { vi.unstubAllEnvs(); registrarLojasLiberadas([]) })

const json = async (r: Response) => await r.json() as Record<string, never> & { ok: boolean; error?: string }
const pedido = (url: string, method: string, body: unknown) => new Request(`http://localhost${url}`, { method, headers: { "content-type": "application/json" }, body: JSON.stringify(body) })

/** Loja de cliente recém-criada: um administrador, um gerente, um operador e sem o módulo Financeiro. */
async function cliente({ comAdmin = true } = {}) {
  const f = await fixtureG004(), id = `cliente-${randomUUID()}`
  vi.stubEnv("GESTOR_MONEY_PILOT_STORE_IDS", "so-a-do-dono")
  await prisma.store.create({ data: { id, name: "Cliente sintético", subscriptionPlan: "PRATA", moduleAccess: { version: 1, modules: ["home", "pdv"] } } })
  const pessoas = { dono: `${id}-dono`, gerente: `${id}-gerente`, operador: `${id}-operador` }
  await prisma.adminUser.createMany({ data: [["dono", "ADMIN"], ["gerente", "GERENTE"], ["operador", "OPERADOR"]].filter(([p]) => comAdmin || p !== "dono").map(([p, role]) => (
    { id: `${id}-${p}`, name: `Pessoa ${p}`, email: `${id}-${p}@example.invalid`, password: "synthetic-only", role: role as "ADMIN", lojaId: id })) })
  await prisma.adminUserStore.createMany({ data: Object.values(pessoas).filter(p => comAdmin || p !== pessoas.dono).map(adminUserId => ({ adminUserId, storeId: id })) })
  const plataforma = () => f.entrar({ id: f.U1, role: "SUPER_ADMIN", platformAuthority: true, storeAccess: "all", allowedStoreIds: [], storeModules: {} })
  const como = (userId: string, role = "ADMIN") => f.entrar({ id: userId, role, name: "Cliente", storeAccess: "restricted", allowedStoreIds: [id], storeModules: modulosSinteticos([id]), lojaId: id })
  const liberar = (patch: Record<string, unknown> = {}) => { plataforma(); return plataformaPUT(pedido("/api/platform/gestor-money", "PUT", { storeId: id, ativo: true, whatsapp: false, leiturasIaMes: null, ...patch })) }
  const naLista = async () => { plataforma(); return ((await json(await plataformaGET())).lojas as LiberacaoDaLoja[]).find(l => l.storeId === id)! }
  return { f, id, pessoas, como, plataforma, liberar, naLista }
}

describe("liberação do Gestor Money pela plataforma", () => {
  it("cria perfil, categorias e acesso do administrador; libera o Financeiro e repetir não duplica", async () => {
    const c = await cliente()
    expect(gestorMoneyAtivoParaLoja(c.id)).toBe(false)
    expect(await json(await c.liberar())).toMatchObject({ ok: true, ativo: true, financeiroLiberado: true })
    expect(await json(await c.liberar())).toMatchObject({ ok: true, financeiroLiberado: false })
    expect(gestorMoneyAtivoParaLoja(c.id)).toBe(true)
    const perfil = await prisma.financeiroPerfil.findUniqueOrThrow({ where: { storeId: c.id }, include: { membros: true, categorias: true, membrosEventos: { orderBy: { createdAt: "asc" } } } })
    expect(perfil.membros.map(m => m.adminUserId)).toEqual([c.pessoas.dono])
    expect(perfil.categorias.map(x => x.nome).sort()).toEqual([...CATEGORIAS_SUGERIDAS.EMPRESA].sort())
    expect(perfil.membrosEventos.map(e => e.acao).sort()).toEqual(["CONCEDIDO", "PROVISIONADO"])
    expect((await prisma.store.findUniqueOrThrow({ where: { id: c.id } })).moduleAccess).toEqual({ version: 1, modules: ["home", "pdv", "finance"] })
    expect(await c.naLista()).toMatchObject({ ativo: true, peloServidor: false, plano: "PRATA", teto: 1000, pessoas: 1, usadasNoMes: 0 })
    c.como(c.pessoas.dono)
    expect((await json(await perfisGET())).perfis).toMatchObject([{ tipo: "EMPRESA", storeId: c.id }])
  })

  it("suspender esconde sem apagar, e liberar de novo devolve; só a plataforma mexe", async () => {
    const c = await cliente()
    await c.liberar({ whatsapp: true })
    c.como(c.pessoas.dono)
    expect((await plataformaGET()).status).toBe(403)
    expect((await plataformaPUT(pedido("/x", "PUT", { storeId: c.id, ativo: false, whatsapp: false, leiturasIaMes: null }))).status).toBe(403)
    expect(await json(await c.liberar({ ativo: false, whatsapp: true }))).toMatchObject({ ok: true, ativo: false })
    expect(await prisma.gmLiberacao.findUnique({ where: { storeId: c.id } })).toMatchObject({ ativo: false, whatsapp: false })
    c.como(c.pessoas.dono)
    expect((await json(await perfisGET())).perfis).toEqual([])
    await c.liberar()
    c.como(c.pessoas.dono)
    expect((await json(await perfisGET())).perfis).toHaveLength(1)
  })

  it("sem administrador ou com dado errado, nada muda", async () => {
    const c = await cliente({ comAdmin: false })
    const r = await c.liberar()
    expect(r.status).toBe(409)
    expect((await json(r)).error).toContain("administrador")
    expect(await prisma.financeiroPerfil.count({ where: { storeId: c.id } })).toBe(0)
    expect(await prisma.gmLiberacao.count({ where: { storeId: c.id } })).toBe(0)
    expect((await c.liberar({ leiturasIaMes: -1 })).status).toBe(422)
    expect((await c.liberar({ storeId: "nao-existe" })).status).toBe(404)
  })

  it("loja do servidor não desliga pela tela; sem banco, vale a última lista", async () => {
    const c = await cliente()
    vi.stubEnv("GESTOR_MONEY_PILOT_STORE_IDS", c.id)
    expect(await c.naLista()).toMatchObject({ ativo: true, peloServidor: true, teto: 3000 })
    expect(await json(await c.liberar({ ativo: false }))).toMatchObject({ ativo: true })
    vi.stubEnv("GESTOR_MONEY_PILOT_STORE_IDS", "outra")
    expect(await carregarLojasLiberadas({ gmLiberacao: { findMany: async () => { throw new Error("fora") } } } as never)).toBe(false)
    expect(gestorMoneyAtivoParaLoja(c.id)).toBe(true)
  })
})

describe("acessos da equipe e perfil pessoal", () => {
  it("administrador dá e tira acesso; operador sem Financeiro e última pessoa são recusados", async () => {
    const c = await cliente()
    await c.liberar()
    const mudar = (adminUserId: string, acesso: boolean) => acessosPOST(pedido("/api/gestor-money/acessos", "POST", { storeId: c.id, adminUserId, acesso }))
    const ver = async () => await acessosGET(new Request(`http://localhost/api/gestor-money/acessos?storeId=${c.id}`))
    c.como(c.pessoas.dono)
    const pessoas = (await json(await ver())).pessoas as Array<{ id: string; temAcesso: boolean; voce: boolean }>
    expect(pessoas.find(p => p.id === c.pessoas.dono)).toMatchObject({ temAcesso: true, voce: true })
    expect(pessoas.find(p => p.id === c.pessoas.gerente)).toMatchObject({ temAcesso: false })
    expect((await json(await mudar(c.pessoas.dono, false))).error).toContain("última pessoa")
    expect((await mudar(c.pessoas.operador, true)).ok).toBe(pessoas.some(p => p.id === c.pessoas.operador))
    expect(await json(await mudar(c.pessoas.gerente, true))).toMatchObject({ ok: true })
    expect((await mudar(c.f.U2, true)).ok).toBe(false)
    c.como(c.pessoas.gerente, "GERENTE")
    expect((await json(await perfisGET())).perfis).toHaveLength(1)
    expect((await ver()).status).toBe(403)
    expect((await mudar(c.pessoas.dono, false)).ok).toBe(false)
    c.como(c.pessoas.dono)
    expect(await json(await mudar(c.pessoas.gerente, false))).toMatchObject({ ok: true })
    c.como(c.pessoas.gerente, "GERENTE")
    expect((await json(await perfisGET())).perfis).toEqual([])
  })

  it("cada pessoa cria o próprio perfil pessoal, uma vez só, e quem não é de loja liberada não cria", async () => {
    const c = await cliente()
    c.como(c.pessoas.dono)
    expect((await perfisPOST()).status).toBe(403)
    await c.liberar()
    c.como(c.pessoas.dono)
    const [a, b] = await Promise.all([perfisPOST(), perfisPOST()])
    expect([a.status, b.status]).toEqual([200, 200])
    expect((await json(await perfisGET())).perfis).toMatchObject([{ tipo: "PESSOAL" }, { tipo: "EMPRESA" }])
    const perfil = await prisma.financeiroPerfil.findUniqueOrThrow({ where: { ownerAdminUserId: c.pessoas.dono }, include: { categorias: true } })
    expect(perfil.categorias).toHaveLength(CATEGORIAS_SUGERIDAS.PESSOAL.length)
    c.como(c.pessoas.gerente, "GERENTE")
    expect((await perfisPOST()).status).toBe(403)
    c.f.entrar(null)
    expect((await perfisPOST()).status).toBe(401)
  })
})

describe("teto mensal de leituras de IA", () => {
  it("pedidos ao mesmo tempo nunca passam do teto, e cada mês começa do zero", async () => {
    const c = await cliente()
    await c.liberar({ leiturasIaMes: 5 })
    const agora = new Date("2027-01-31T23:30:00-03:00"), fevereiro = new Date("2027-02-01T00:30:00-03:00")
    const feitas = await Promise.all(Array.from({ length: 12 }, (_, i) => reservarLeituraIa(prisma, c.pessoas.dono, (["textos", "audios", "arquivos"] as const)[i % 3], agora)))
    expect(feitas.filter(Boolean)).toHaveLength(5)
    expect(await usoIaDaPessoa(prisma, c.pessoas.dono, agora)).toEqual({ mes: "2027-01", usadas: 5, teto: 5 })
    expect(await reservarLeituraIa(prisma, c.pessoas.dono, "textos", fevereiro)).toBe(true)
    await c.liberar({ leiturasIaMes: 0 })
    expect(await reservarLeituraIa(prisma, c.pessoas.dono, "textos", fevereiro)).toBe(false)
  })

  it("quem não tem acesso ou é de loja suspensa não gasta IA", async () => {
    const c = await cliente()
    await c.liberar()
    expect(await reservarLeituraIa(prisma, c.pessoas.gerente, "textos")).toBe(false)
    expect(await reservarLeituraIa(prisma, c.pessoas.dono, "textos")).toBe(true)
    await c.liberar({ ativo: false })
    expect(await reservarLeituraIa(prisma, c.pessoas.dono, "textos")).toBe(false)
  })
})

describe("telefones do assistente no WhatsApp", () => {
  it("só entra quem pediu o código e é de loja com o WhatsApp liberado", async () => {
    const c = await cliente(), n = String(Date.now()).slice(-8), telefone = `+55149${n}`
    vi.stubEnv("GESTOR_MONEY_WHATSAPP_REMETENTES", "+5514999990000")
    const pode = (agora?: Date) => telefoneLiberado(prisma, process.env, telefone, agora)
    await c.liberar({ whatsapp: true })
    expect(await pode()).toBe(false)
    await prisma.gmAssistDesafio.create({ data: { id: randomUUID(), adminUserId: c.pessoas.dono, telefoneE164: telefone, codigoSalt: "0".repeat(32), codigoHash: "0".repeat(64), pendenteUsuario: c.pessoas.dono,
      consentimentoVersao: "teste", expiraEm: new Date(Date.now() + 600_000) } })
    expect(await pode()).toBe(true)
    expect(await pode(new Date(Date.now() + 25 * 60 * 60_000))).toBe(false)
    await c.liberar({ whatsapp: false })
    expect(await pode()).toBe(false)
    await c.liberar({ ativo: false })
    expect(await pode()).toBe(false)
    expect(await telefoneLiberado(prisma, process.env, "+5514999990000")).toBe(true)
  })
})
