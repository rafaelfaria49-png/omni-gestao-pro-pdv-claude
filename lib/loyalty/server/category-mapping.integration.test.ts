/**
 * Categoria nova no Clube contra PostgreSQL REAL: publica uma versão igual à vigente com o nome
 * a mais, leva o nome para o rascunho e a versão agendada, e duas pessoas ao mesmo tempo não se atropelam.
 *
 * Pulado por padrão. Só roda em banco DESCARTÁVEL na própria máquina:
 *   CLUBE_CATEGORIAS_IT=1 DATABASE_URL=postgresql://…@127.0.0.1:55486/… \
 *     npx vitest run lib/loyalty/server/category-mapping.integration.test.ts
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest"

import { prisma } from "@/lib/prisma"
import { grupoDoNome } from "../category-groups"
import { PILOT_DEFAULT_RULES, type LoyaltyRulesV1 } from "../contracts/rules"
import { lerClubeDasCategorias, ligarCategoriasAoClube } from "./category-mapping"
import { createDraft, createProgram, deriveVersionStatuses, publishDraft, setProgramState, simulateDraft, versionInEffect } from "./program"

const URL_BANCO = process.env.DATABASE_URL ?? ""
const LIGADO = process.env.CLUBE_CATEGORIAS_IT === "1" && URL_BANCO.includes("127.0.0.1") && !/neon\.tech|supabase\.(co|com)|:6543/.test(URL_BANCO)

// Versão publicada não pode ser apagada (gatilho): cada execução usa uma loja própria.
const LOJA = `clube-cat-${Date.now().toString(36)}`
const env = { LOYALTY_ENABLED_STORE_IDS: LOJA }
const [g1, g2] = PILOT_DEFAULT_RULES.categories
const rules: LoyaltyRulesV1 = { ...PILOT_DEFAULT_RULES, categoryMapping: { Antiga: g1.code } }
const base = { storeId: LOJA, programId: "", actorUserId: "u-1" }
const ligar = (ligacoes: { nome: string; grupo: string }[]) => ligarCategoriasAoClube(prisma, { storeId: LOJA, ligacoes, actorUserId: "u-1", env })
const vigente = async (at = new Date()) => (await versionInEffect(prisma, base.programId, at))!.rules
const mapa = async (at?: Date) => (await vigente(at)).categoryMapping

async function publicar(regras: LoyaltyRulesV1, effectiveFrom?: Date) {
  const now = new Date()
  const { id: versionId } = await createDraft(prisma, { ...base, rules: regras })
  await simulateDraft(prisma, { ...base, versionId, now })
  await publishDraft(prisma, { ...base, versionId, effectiveFrom, now })
}

describe.skipIf(!LIGADO)("categoria do estoque no Clube, no PostgreSQL", () => {
  beforeAll(async () => {
    await prisma.store.create({ data: { id: LOJA, name: "Loja sintética do Clube" } })
    base.programId = (await createProgram(prisma, { storeId: LOJA, name: "Clube QA", regulamentoVersion: "REG-QA", actorUserId: "u-1" })).id
    await setProgramState(prisma, { ...base, enabled: true, reason: "teste" })
    await publicar(rules)
  })
  afterAll(async () => { await prisma.$disconnect() })

  it("sem a loja na lista do Clube não há o que perguntar", async () => {
    expect(await lerClubeDasCategorias(prisma, LOJA, true, {})).toBeNull()
    expect(await lerClubeDasCategorias(prisma, "outra-loja", true, env)).toBeNull()
    expect(grupoDoNome((await lerClubeDasCategorias(prisma, LOJA, true, env))!, "ANTIGA")?.code).toBe(g1.code)
  })

  it("acrescenta o nome e não mexe em mais nada das regras", async () => {
    await ligar([{ nome: "Películas", grupo: g2.code }])
    const { categoryMapping, ...resto } = await vigente()
    const { categoryMapping: _antes, ...restoAntes } = rules
    expect(categoryMapping).toEqual({ Antiga: g1.code, "Películas": g2.code })
    expect(resto).toEqual(JSON.parse(JSON.stringify(restoAntes)))
  })

  it("nome que já está lá não publica versão nova nem troca de grupo", async () => {
    const antes = await prisma.loyaltyRulesVersion.count({ where: { storeId: LOJA } })
    await ligar([{ nome: "películas", grupo: g1.code }])
    expect(await prisma.loyaltyRulesVersion.count({ where: { storeId: LOJA } })).toBe(antes)
    await expect(ligar([{ nome: "Nova", grupo: "nao_existe" }])).rejects.toMatchObject({ code: "RULES_INVALID" })
    expect(await mapa()).toEqual({ Antiga: g1.code, "Películas": g2.code })
  })

  it("leva o nome para o rascunho e para a versão agendada, mantendo a data", async () => {
    const dia = new Date(Date.now() + 7 * 86_400_000)
    const agendadas: LoyaltyRulesV1 = { ...(await vigente()), quote: { ttlMinutes: 7 } }
    await publicar(agendadas, dia)
    const rascunho = await createDraft(prisma, { ...base, rules: { ...agendadas, quote: { ttlMinutes: 9 } } })
    await ligar([{ nome: "Tripés", grupo: g2.code }])

    expect((await vigente()).quote.ttlMinutes).toBe(rules.quote.ttlMinutes)
    expect(await mapa()).toMatchObject({ "Tripés": g2.code })
    const depois = await vigente(new Date(dia.getTime() + 1_000))
    expect(depois.quote.ttlMinutes).toBe(7)
    expect(depois.categoryMapping).toMatchObject({ Antiga: g1.code, "Tripés": g2.code })
    const salvo = await prisma.loyaltyRulesVersion.findUniqueOrThrow({ where: { id: rascunho.id } })
    expect(salvo).toMatchObject({ state: "RASCUNHO", simulatedChecksum: null })
    expect(salvo.rules).toMatchObject({ quote: { ttlMinutes: 9 }, categoryMapping: { "Tripés": g2.code } })
    const situacao = deriveVersionStatuses(await prisma.loyaltyRulesVersion.findMany({ where: { storeId: LOJA } }), new Date())
    expect(situacao.filter((v) => v.status === "AGENDADA").map((v) => v.effectiveFrom)).toEqual([dia.toISOString()])
  })

  it("duas pessoas ao mesmo tempo: os dois nomes ficam", async () => {
    await Promise.all([ligar([{ nome: "Pessoa A", grupo: g1.code }]), ligar([{ nome: "Pessoa B", grupo: g2.code }])])
    expect(await mapa()).toMatchObject({ Antiga: g1.code, "Pessoa A": g1.code, "Pessoa B": g2.code })
    expect(await prisma.loyaltyAuditLog.count({ where: { storeId: LOJA, action: "CATEGORIAS_LIGADAS" } })).toBe(4)
  })
})
