/**
 * O sistema da loja entrando no banco com login NÃO dono (`omni_loja_app`, que trabalha como `omni_runtime_v2`).
 *
 * Banco com as migrations reais e o alcance que o `omni_runtime_v2` tem em produção; login criado pelo MESMO script do
 * roteiro (docs/deploy/selfhost/LOJA_LOGIN_RESTRITO.md). Prova: não ignora RLS, não altera estrutura, alcança tudo que o
 * código usa, enxerga Clube, posição de estoque e tabela de telas, e não enxerga o financeiro PESSOAL sem o dono declarado.
 *
 * Tabela nova sem GRANT ao `omni_runtime_v2` reprova aqui. A correção é dar o GRANT na migration dela.
 * Roda no grupo `loja` de scripts/ci/run-gestor-money-pg-suites.mjs; sem as URLs, pula (nunca usa .env).
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest"
import { PrismaClient } from "@/generated/prisma"
import { mapear } from "@/scripts/ci/loja-runtime/mapa-tabelas.mjs"
import { conferir, criarLogin, DE_OUTRO_LOGIN } from "@/scripts/selfhost/loja-login-banco.mjs"
import { IDENTIDADE_CERTA, SQL_IDENTIDADE, SQL_LINHAS, SQL_MIGRATIONS } from "@/scripts/selfhost/loja-login-servidor.mjs"

const URL_DONO = process.env.LOJA_RUNTIME_OWNER_URL ?? "", URL_LOJA = process.env.DATABASE_URL ?? ""
const seguro = (raw: string) => { try { const u = new URL(raw); return u.hostname === "127.0.0.1" && u.pathname === "/loja_runtime_ci" } catch { return false } }
const ABORTAR = "abortar de propósito"

describe.skipIf(!URL_DONO)("sistema da loja com login não dono (PostgreSQL real)", () => {
  const L = "lr-loja", DONO_PESSOAL = "lr-pessoa"
  let dono: PrismaClient, loja: PrismaClient, soHerda: PrismaClient
  const texto = async (db: Pick<PrismaClient, "$queryRawUnsafe">, sql: string) =>
    (await db.$queryRawUnsafe<Record<string, unknown>[]>(sql)).map((r) => String(Object.values(r)[0]))

  beforeAll(async () => {
    if (!seguro(URL_DONO) || !seguro(URL_LOJA) || new URL(URL_LOJA).username !== "omni_loja_app") throw new Error("Só no banco descartável loja_runtime_ci.")
    const abrir = (url: string) => new PrismaClient({ datasources: { db: { url } }, log: [] })
    dono = abrir(URL_DONO); loja = abrir(URL_LOJA)
    // O jeito mais simples (só herdar), que NÃO serve: fica aqui para provar por quê.
    await dono.$executeRawUnsafe("DO $$ BEGIN CREATE ROLE lr_so_herda LOGIN INHERIT NOBYPASSRLS; EXCEPTION WHEN duplicate_object THEN NULL; END $$")
    await dono.$executeRawUnsafe("GRANT omni_runtime_v2 TO lr_so_herda WITH INHERIT TRUE")
    const u = new URL(URL_LOJA); u.username = "lr_so_herda"; soHerda = abrir(String(u))

    await dono.store.upsert({ where: { id: L }, create: { id: L, name: "Loja sintética" }, update: {} })
    await dono.adminUser.upsert({ where: { id: DONO_PESSOAL }, update: {},
      create: { id: DONO_PESSOAL, email: "lr-pessoa@example.invalid", password: "synthetic-only", role: "ADMIN", lojaId: L } })
    await dono.financeiroPerfil.upsert({ where: { id: "lr-pessoal" }, create: { id: "lr-pessoal", tipo: "PESSOAL", ownerAdminUserId: DONO_PESSOAL }, update: {} })
    for (const [id, dados] of [["lr-conta-loja", { storeId: L }], ["lr-conta-pessoal", { perfilId: "lr-pessoal" }]] as const) {
      await dono.carteiraFinanceira.upsert({ where: { id }, create: { id, nome: id, tipo: "banco", ...dados }, update: {} })
    }
    await dono.telasConfigLoja.upsert({ where: { storeId: L }, create: { storeId: L, regra: {} }, update: {} })
    await dono.loyaltyProgram.upsert({ where: { storeId: L }, create: { storeId: L, name: "Clube sintético" }, update: {} })
  }, 60_000)
  afterAll(async () => { await Promise.all([dono, loja, soHerda].map((c) => c?.$disconnect())) })

  it("entra como omni_runtime_v2, sem ignorar RLS, e continua assim depois de qualquer limpeza de sessão", async () => {
    expect(await texto(loja, SQL_IDENTIDADE)).toEqual([IDENTIDADE_CERTA])
    for (const limpar of ["RESET ALL", "RESET ROLE", "DISCARD ALL"]) {
      await loja.$executeRawUnsafe(limpar)
      // Texto diferente a cada volta: DISCARD ALL apaga também os comandos que o Prisma já tinha preparado.
      expect(await texto(loja, `SELECT current_user::text AS "${limpar}"`)).toEqual(["omni_runtime_v2"])
    }
  })

  it("não altera estrutura, não vira dono e não apaga o histórico do Clube", async () => {
    for (const proibido of ["CREATE TABLE public.lr_x (id int)", "ALTER TABLE vendas ADD COLUMN lr_x int", "ALTER TABLE vendas DISABLE ROW LEVEL SECURITY",
      `SET ROLE ${new URL(URL_DONO).username}`, "TRUNCATE loyalty_ledger_entries", "DELETE FROM loyalty_ledger_entries", "UPDATE loyalty_audit_logs SET id=id"]) {
      await expect(loja.$executeRawUnsafe(proibido), proibido).rejects.toThrow(/permission denied|must be owner/)
    }
  })

  it("alcança todas as tabelas, com as operações que o código usa em cada uma", async () => {
    const usos = mapear().usos
    expect(usos.size).toBeGreaterThan(150)
    expect(await conferir(dono, usos)).toMatchObject({ pendencias: [], login: { ok: true } })
    // Exceção que deixou de ser exceção não pode ficar escondida na lista.
    const lidas = await texto(dono, `SELECT relname::text FROM pg_class WHERE relnamespace='public'::regnamespace
      AND relname = ANY (ARRAY['${DE_OUTRO_LOGIN.join("','")}']) AND has_table_privilege('omni_runtime_v2', oid, 'SELECT')`)
    expect(lidas).toEqual([])
  }, 60_000)

  it("a conferência acusa tabela nova sem GRANT, operação que falta e política que esqueceu o papel", async () => {
    const usos = new Map([["lr_ok", new Map([["SELECT", new Set<string>()], ["UPDATE", new Set<string>()]])]])
    await expect(dono.$transaction(async (tx) => {
      await tx.$executeRawUnsafe("CREATE TABLE lr_esquecida (id int)")
      await tx.$executeRawUnsafe("CREATE TABLE lr_ok (id int)")
      await tx.$executeRawUnsafe("GRANT SELECT ON lr_ok TO omni_runtime_v2")
      await tx.$executeRawUnsafe("CREATE TABLE lr_vazia (id int)")
      await tx.$executeRawUnsafe("ALTER TABLE lr_vazia ENABLE ROW LEVEL SECURITY")
      await tx.$executeRawUnsafe("CREATE POLICY p ON lr_vazia USING (current_user = 'preview_runtime')")
      await tx.$executeRawUnsafe("GRANT SELECT ON lr_vazia TO omni_runtime_v2")
      expect((await conferir(tx, usos)).pendencias).toEqual(["SEM_LEITURA lr_esquecida", "SEM_PERMISSAO lr_ok:UPDATE", "POLITICA_ESCONDE lr_vazia"])
      throw new Error(ABORTAR)
    })).rejects.toThrow(ABORTAR)
  })

  it("não troca a senha de um login que já existe sem pedido explícito", async () => {
    await expect(criarLogin(dono, URL_DONO)).rejects.toThrow("LOGIN_JA_EXISTE")
  })

  it("enxerga e grava Clube e tabela de telas; quem só herda o papel vê vazio, sem erro", async () => {
    expect(await loja.loyaltyProgram.count({ where: { storeId: L } })).toBe(1)
    expect((await loja.telasConfigLoja.update({ where: { storeId: L }, data: { version: { increment: 1 } } })).storeId).toBe(L)
    expect(await soHerda.loyaltyProgram.count()).toBe(0)
    expect(await soHerda.telasConfigLoja.count()).toBe(0)
    expect(await soHerda.store.count()).toBeGreaterThan(0)
  })

  it("vê tudo que é da loja igual ao dono do banco; o PESSOAL só com o dono do perfil declarado", async () => {
    const [doDono, daLoja] = [await texto(dono, SQL_LINHAS), await texto(loja, SQL_LINHAS)]
    expect(doDono).toContain("loyalty_programs 1")
    expect(doDono.length).toBeGreaterThan(40)
    expect(daLoja).toEqual(doDono)

    const pessoal = { where: { id: "lr-conta-pessoal" } }
    expect(await dono.carteiraFinanceira.count(pessoal)).toBe(1)
    expect(await loja.carteiraFinanceira.count(pessoal)).toBe(0)
    expect(await loja.financeiroPerfil.count({ where: { tipo: "PESSOAL" } })).toBe(0)
  })

  it("a trava de schema do omni-deploy lê o histórico de migrations com esse login; o sistema, não", async () => {
    const partes = SQL_MIGRATIONS.split(";").map((s) => s.trim()).filter((s) => !/^(BEGIN|COMMIT|$)/.test(s))
    const linhas = await loja.$transaction(async (tx) => {
      await tx.$executeRawUnsafe(partes[0])
      return texto(tx, partes[1])
    })
    expect(linhas).toEqual(["1"])
    await expect(loja.$queryRawUnsafe("SELECT 1 FROM _prisma_migrations")).rejects.toThrow(/permission denied/)
  })
})
