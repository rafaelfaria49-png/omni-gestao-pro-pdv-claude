/**
 * TABELA-TELAS-001 — tabela de telas em PostgreSQL descartável, com a migration real.
 * Prova: isolamento por loja, custo só para quem pode ver, concorrência, modelo repetido e reversão.
 */
import { execFileSync } from "node:child_process"
import { join } from "node:path"
import { afterAll, beforeAll, describe, expect, it } from "vitest"
import { PrismaClient } from "@/generated/prisma"
import { REGRA_SUGERIDA } from "@/lib/cadastros/telas/regra"
import { listarPainel, listarTelasPublicas, removerModelo, salvarModelo, salvarRegra, type TelasContexto } from "@/lib/cadastros/telas/servico"

const URL_BANCO = process.env.TELAS_TEST_DATABASE_URL ?? ""
const descartavel = /^postgres(ql)?:\/\/[^@]+@(127\.0\.0\.1|localhost)(:\d+)?\/[a-z0-9_]*(_ci|_qa|_teste)(\?|$)/.test(URL_BANCO)
const MIGRATION = join(process.cwd(), "prisma/migrations/20261225180000_tabela_telas")

describe("tabela de telas (PostgreSQL)", () => {
  if (!descartavel) throw new Error("BLOQUEIO_EXPLICITO_PG: defina TELAS_TEST_DATABASE_URL (PostgreSQL local descartável, banco terminado em _ci, _qa ou _teste).")
  const db = new PrismaClient({ datasources: { db: { url: URL_BANCO } } })
  const dono: TelasContexto = { storeId: "telas-1", verCusto: true, principal: { userId: "u1", displayLabel: "Dono" } }
  const balcao: TelasContexto = { ...dono, verCusto: false, principal: { userId: "u2", displayLabel: "Balcão" } }
  const outra: TelasContexto = { ...dono, storeId: "telas-2" }
  const A54 = { marca: "Samsung", modelo: "Galaxy A54", opcoes: { entrada: { custoCentavos: 11000 }, premium: { custoCentavos: 24000, precoManualCentavos: 45000 } } }

  const executar = (arquivo: string) =>
    execFileSync(process.execPath, ["node_modules/prisma/build/index.js", "db", "execute", "--schema", "prisma/schema.prisma", "--file", join(MIGRATION, arquivo)],
      { env: { ...process.env, DATABASE_URL: URL_BANCO, DIRECT_URL: URL_BANCO }, stdio: "pipe" })

  beforeAll(async () => {
    executar("down.sql")
    executar("migration.sql")
    for (const id of ["telas-1", "telas-2"]) await db.store.upsert({ where: { id }, create: { id, name: id }, update: {} })
  }, 60_000)
  afterAll(async () => { await db.$disconnect() })

  it("sem regra salva não existe preço em lugar nenhum", async () => {
    const p = await listarPainel(db, dono)
    expect(p).toMatchObject({ configurada: false, podeEditar: true, modelos: [] })
    expect(p.regra).toEqual({ config: REGRA_SUGERIDA, version: 0 })
    expect(await listarTelasPublicas(db, "telas-1")).toEqual([])
  })

  it("balcão não grava regra, preço nem remoção", async () => {
    expect((await salvarRegra(db, balcao, { config: REGRA_SUGERIDA, version: 0 })).ok).toBe(false)
    expect((await salvarModelo(db, balcao, A54)).ok).toBe(false)
    expect((await removerModelo(db, balcao, { id: "x", version: 1 })).ok).toBe(false)
    expect(await db.telasConfigLoja.count()).toBe(0)
  })

  it("dois donos salvando a primeira regra ao mesmo tempo: só um vence", async () => {
    const r = await Promise.all([salvarRegra(db, dono, { config: REGRA_SUGERIDA, version: 0 }), salvarRegra(db, dono, { config: REGRA_SUGERIDA, version: 0 })])
    expect(r.filter((x) => x.ok)).toHaveLength(1)
    expect((await salvarRegra(db, outra, { config: REGRA_SUGERIDA, version: 0 })).ok).toBe(true)
  })

  it("mesmo aparelho escrito de outro jeito não entra duas vezes; em outra loja entra", async () => {
    expect((await salvarModelo(db, dono, A54)).ok).toBe(true)
    const r = await salvarModelo(db, dono, { ...A54, marca: "samsung", modelo: "a 54" })
    expect(r).toMatchObject({ ok: false, message: expect.stringContaining("já está na tabela") })
    expect((await salvarModelo(db, outra, { ...A54, opcoes: { top: { custoCentavos: 50000 } } })).ok).toBe(true)
  })

  it("dono vê custo e sobra; balcão recebe só o que o cliente vê", async () => {
    const [a54] = (await listarPainel(db, dono)).modelos
    expect(a54.custos?.entrada).toEqual({ custoCentavos: 11000, precoManualCentavos: null, garantiaDias: null, pelaRegra: true, sobraCentavos: 19500 })
    expect(a54.custos?.premium).toEqual({ custoCentavos: 24000, precoManualCentavos: 45000, garantiaDias: null, pelaRegra: false, sobraCentavos: 20500 })
    const visto = await listarPainel(db, balcao)
    expect(visto.modelos[0].opcoes.map((o) => o.precoCentavos)).toEqual([31000, 45000])
    expect(visto.modelos[0].custos).toBeNull()
    expect(visto.regra).toBeNull()
    expect(JSON.stringify(visto)).not.toMatch(/11000|24000|19500|20500|sobraCentavos|custoCentavos|faixas/)
    expect(JSON.stringify(await listarTelasPublicas(db, "telas-1"))).not.toMatch(/custo|sobra|11000|24000/)
  })

  it("mudar a regra muda o preço calculado e respeita o preço fixado", async () => {
    const { regra } = await listarPainel(db, dono)
    const nova = { ...REGRA_SUGERIDA, faixas: REGRA_SUGERIDA.faixas.map((f, i) => (i === 0 ? { ...f, valor: 25_000 } : f)) }
    expect((await salvarRegra(db, dono, { config: nova, version: regra!.version })).ok).toBe(true)
    expect((await salvarRegra(db, dono, { config: REGRA_SUGERIDA, version: regra!.version })).ok).toBe(false)
    expect((await listarPainel(db, dono)).modelos[0].opcoes.map((o) => o.precoCentavos)).toEqual([36000, 45000])
  })

  it("promoção de garantia aparece para todos, termina sozinha e não é gravada já vencida", async () => {
    const { regra } = await listarPainel(db, dono)
    const com = (ate: string) => ({ ...regra!.config, promocao: { ate, garantias: { entrada: 365 } } })
    expect((await salvarRegra(db, dono, { config: com("2026-01-31"), version: regra!.version })).ok).toBe(false)
    expect((await salvarRegra(db, dono, { config: com("2099-01-31"), version: regra!.version })).ok).toBe(true)
    const p = await listarPainel(db, balcao)
    expect(p.promocaoAte).toBe("31/01")
    expect(p.qualidades.entrada.garantia).toBe("1 ano")
    expect(JSON.stringify(p)).not.toMatch(/custoCentavos|sobraCentavos/)
    const entrada = (await listarTelasPublicas(db, "telas-1"))[0]!.opcoes.find((o) => o.qualidade === "entrada")
    expect(entrada).toMatchObject({ garantia: "1 ano", promocao: { ate: "31/01", normal: "90 dias" } })
    // Venceu depois de gravada: volta ao normal sem ninguém mexer.
    await db.telasConfigLoja.update({ where: { storeId: "telas-1" }, data: { regra: com("2026-01-31") } })
    expect(await listarPainel(db, balcao)).toMatchObject({ promocaoAte: null, qualidades: { entrada: { garantia: "90 dias" } } })
    expect((await salvarRegra(db, dono, { config: { ...regra!.config, promocao: null }, version: regra!.version + 1 })).ok).toBe(true)
  })

  it("alteração com versão velha, ou de outra loja, não grava nem remove", async () => {
    const [m] = (await listarPainel(db, dono)).modelos
    const mudar = { id: m.id, version: m.version, marca: "Samsung", modelo: "Galaxy A54", opcoes: { entrada: { custoCentavos: 12000 } } }
    expect((await salvarModelo(db, outra, mudar)).ok).toBe(false)
    expect((await removerModelo(db, outra, { id: m.id, version: m.version })).ok).toBe(false)
    const r = await Promise.all([salvarModelo(db, dono, mudar), salvarModelo(db, dono, mudar)])
    expect(r.filter((x) => x.ok)).toHaveLength(1)
    expect((await removerModelo(db, dono, { id: m.id, version: m.version })).ok).toBe(false)
    expect((await removerModelo(db, dono, { id: m.id, version: m.version + 1 })).ok).toBe(true)
    expect((await listarPainel(db, dono)).modelos).toEqual([])
    expect((await listarPainel(db, outra)).modelos).toHaveLength(1)
  })

  it("auditoria diz quem mexeu e em quê, sem valores", async () => {
    const linhas = await db.logsAuditoria.findMany({ where: { action: { startsWith: "telas_" }, metadata: { contains: '"telas-1"' } } })
    expect(new Set(linhas.map((l) => l.action))).toEqual(new Set(["telas_regra_salva", "telas_preco_salvo", "telas_modelo_removido"]))
    expect(linhas.every((l) => l.userLabel === "Dono")).toBe(true)
    expect(JSON.stringify(linhas.map((l) => [l.detail, l.metadata]))).not.toMatch(/R\$|custo|11000|12000|24000/i)
  })

  it("tabelas novas têm proteção por linha ligada", async () => {
    const r = await db.$queryRaw<{ relname: string; relrowsecurity: boolean }[]>`
      SELECT relname::text, relrowsecurity FROM pg_class WHERE relname IN ('telas_config_loja', 'telas_precos_modelos') ORDER BY relname`
    expect(r).toEqual([{ relname: "telas_config_loja", relrowsecurity: true }, { relname: "telas_precos_modelos", relrowsecurity: true }])
  })
})
