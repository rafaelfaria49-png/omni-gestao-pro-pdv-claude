// @vitest-environment node
/**
 * OMNI LOYALTY · GOAL 003 · C2 — persistência REAL em PostgreSQL descartável (não é teste unitário).
 * Concorrência de resgate e de orçamento, idempotência, atomicidade/rollback, vencimento por data,
 * teto diário, estorno total/proporcional, isolamento por loja, integridade do ledger e versões.
 * Falha explícita sem banco (BLOQUEIO_EXPLICITO_PG) — nunca skip.
 */
import { afterAll, describe, expect, it } from "vitest"
import { lockMember, TX_OPTIONS } from "@/lib/loyalty/server/db"
import { adjustWallet, memberStatement, redeemFromWallet, restoreRedeem, reverseCredit } from "@/lib/loyalty/server/wallet"
import { cancelScheduled, createDraft, createProgram, deriveVersionStatuses, loadActiveContext, publishDraft, simulateDraft, updateDraft, versionInEffect } from "@/lib/loyalty/server/program"
import { currentConsents, enrollMember, setConsent, setMemberBlocked } from "@/lib/loyalty/server/members"
import { createCampaign, grantCampaignBonus, setCampaignStatus, useCoupon, usePerk, useTradeIn } from "@/lib/loyalty/server/campaigns"
import { promoteIfQualified, reviewTierIfDue } from "@/lib/loyalty/server/tiers"
import { commitSaleRedeem, serverQuote } from "@/lib/loyalty/server/quote"
import { reconcileProgram } from "@/lib/loyalty/server/reconcile"
import { PILOT_DEFAULT_RULES } from "@/lib/loyalty/contracts/rules"
import { addDays } from "@/lib/loyalty/engine/time"
import { ACTOR, REG, SUPERVISOR, exigirBancoLocal, newPrisma, remaining, settle, setupStore, uid } from "./fixtures"

exigirBancoLocal()
const prisma = newPrisma()
afterAll(async () => { await prisma.$disconnect() })

const code = (e: unknown) => (e as { code?: string })?.code

async function redeem(storeId: string, memberId: string, amount: number, key: string, base = 1_000_000, now = new Date()) {
  return prisma.$transaction(async (tx) => {
    const m = await lockMember(tx, storeId, memberId)
    return redeemFromWallet(tx, m, { idempotencyKey: key, sourceKey: key, amountCentavos: amount, baseCentavos: base, rules: PILOT_DEFAULT_RULES, programStatus: "ATIVO", rulesVersionId: null, actorUserId: ACTOR, now })
  }, TX_OPTIONS)
}

describe("C1/C2 — programa, versões e fail-closed", () => {
  it("programa nasce desligado e nenhuma loja existente ganha linha do Clube", async () => {
    const storeId = uid("loja-legada")
    await prisma.store.create({ data: { id: storeId, name: "Loja legada" } })
    expect(await prisma.loyaltyProgram.count({ where: { storeId } })).toBe(0)
    const p = await createProgram(prisma, { storeId, name: "Clube", regulamentoVersion: REG, actorUserId: ACTOR })
    expect(p.enabled).toBe(false)
    await expect(loadActiveContext(prisma, storeId, new Date(), { LOYALTY_ENABLED_STORE_IDS: storeId })).rejects.toMatchObject({ code: "LOYALTY_DISABLED" })
  })

  it("flag fail-closed: sem allowlist ou com kill switch o contexto é negado", async () => {
    const s = await setupStore(prisma)
    await expect(loadActiveContext(prisma, s.storeId, new Date(), {})).rejects.toMatchObject({ code: "LOYALTY_DISABLED" })
    await expect(loadActiveContext(prisma, s.storeId, new Date(), { ...s.env, LOYALTY_KILL_SWITCH: "1" })).rejects.toMatchObject({ code: "LOYALTY_DISABLED" })
    await expect(loadActiveContext(prisma, s.storeId, new Date(), s.env)).resolves.toMatchObject({ version: { id: s.versionId } })
  })

  it("publicar exige simulação do MESMO checksum; editar rascunho invalida a simulação", async () => {
    const s = await setupStore(prisma)
    const d = await createDraft(prisma, { storeId: s.storeId, programId: s.programId, rules: PILOT_DEFAULT_RULES, actorUserId: ACTOR })
    const now = new Date()
    await expect(publishDraft(prisma, { storeId: s.storeId, programId: s.programId, versionId: d.id, now, effectiveFrom: addDays(now, 2), actorUserId: ACTOR })).rejects.toMatchObject({ details: { reason: "SIMULACAO_PENDENTE" } })
    await simulateDraft(prisma, { storeId: s.storeId, programId: s.programId, versionId: d.id, now, actorUserId: ACTOR })
    await updateDraft(prisma, { storeId: s.storeId, programId: s.programId, versionId: d.id, rules: { ...PILOT_DEFAULT_RULES, caps: { ...PILOT_DEFAULT_RULES.caps, pointsPerDay: 120 } } })
    await expect(publishDraft(prisma, { storeId: s.storeId, programId: s.programId, versionId: d.id, now, effectiveFrom: addDays(now, 2), actorUserId: ACTOR })).rejects.toMatchObject({ details: { reason: "SIMULACAO_PENDENTE" } })
    // O banco também recusa publicar sem simulação (CHECK), mesmo furando o serviço.
    await expect(prisma.$executeRawUnsafe(`UPDATE "loyalty_rules_versions" SET "state"='PUBLICADA', "effectiveFrom"=now(), "publishedAt"=now() WHERE "id"='${d.id}'`)).rejects.toThrow()
    await expect(publishDraft(prisma, { storeId: s.storeId, programId: s.programId, versionId: d.id, now, effectiveFrom: new Date(now.getTime() - 3_600_000), actorUserId: ACTOR })).rejects.toMatchObject({ code: "RULES_INVALID" })
  })

  it("versão publicada é imutável, só a agendada é cancelável; versão antiga continua valendo para datas antigas", async () => {
    const s = await setupStore(prisma)
    const now = new Date()
    // Rascunho v2 com cabo 7% agendado para daqui a 1h.
    const v2rules = { ...PILOT_DEFAULT_RULES, categories: PILOT_DEFAULT_RULES.categories.map((c) => c.code === "cabos" ? { ...c, ratesBp: { ...c.ratesBp, T3: 800 } } : c) }
    const d2 = await createDraft(prisma, { storeId: s.storeId, programId: s.programId, rules: v2rules, actorUserId: ACTOR })
    await simulateDraft(prisma, { storeId: s.storeId, programId: s.programId, versionId: d2.id, now, actorUserId: ACTOR })
    await publishDraft(prisma, { storeId: s.storeId, programId: s.programId, versionId: d2.id, now, effectiveFrom: new Date(now.getTime() + 3_600_000), actorUserId: ACTOR })
    expect((await versionInEffect(prisma, s.programId, new Date(now.getTime() + 60_000)))?.id).toBe(s.versionId)
    expect((await versionInEffect(prisma, s.programId, new Date(now.getTime() + 2 * 3_600_000)))?.id).toBe(d2.id)
    const statuses = deriveVersionStatuses(await prisma.loyaltyRulesVersion.findMany({ where: { programId: s.programId } }), now)
    expect(statuses.find((v) => v.id === s.versionId)?.status).toBe("VIGENTE")
    expect(statuses.find((v) => v.id === d2.id)?.status).toBe("AGENDADA")
    // Imutável: regras, checksum e apagar.
    await expect(prisma.loyaltyRulesVersion.update({ where: { id: s.versionId }, data: { checksum: "x" } })).rejects.toThrow(/LOYALTY_RULES_IMMUTABLE/)
    await expect(prisma.loyaltyRulesVersion.delete({ where: { id: s.versionId } })).rejects.toThrow(/LOYALTY_RULES_IMMUTABLE/)
    // A vigente não pode ser cancelada (nem pelo serviço nem por SQL); a agendada pode.
    await expect(cancelScheduled(prisma, { storeId: s.storeId, programId: s.programId, versionId: s.versionId, now, actorUserId: ACTOR, reason: "teste" })).rejects.toMatchObject({ code: "RULES_INVALID" })
    await expect(prisma.loyaltyRulesVersion.update({ where: { id: s.versionId }, data: { state: "CANCELADA" } })).rejects.toThrow(/LOYALTY_RULES_IMMUTABLE/)
    await cancelScheduled(prisma, { storeId: s.storeId, programId: s.programId, versionId: d2.id, now, actorUserId: ACTOR, reason: "desistimos" })
    expect((await versionInEffect(prisma, s.programId, new Date(now.getTime() + 2 * 3_600_000)))?.id).toBe(s.versionId)
    expect((await prisma.loyaltyRulesVersion.findUniqueOrThrow({ where: { id: d2.id } })).rules).toEqual(JSON.parse(JSON.stringify(v2rules)))
  })
})

describe("C2 — adesão, consentimento e isolamento por loja", () => {
  it("adesão idempotente e concorrente: um membro só, consentimentos versionados e append-only", async () => {
    const s = await setupStore(prisma)
    const clienteId = await s.newCliente()
    const args = { storeId: s.storeId, clienteId, channel: "PDV" as const, acceptedRegulamentoVersion: REG, whatsappPromocional: true, actorUserId: ACTOR, now: new Date(), env: s.env }
    const rs = await settle(Array.from({ length: 6 }, () => enrollMember(prisma, args)))
    expect(rs.errors).toEqual([])
    expect(new Set(rs.ok.map((r) => r.member.id)).size).toBe(1)
    expect(rs.ok.filter((r) => r.created).length).toBe(1)
    const memberId = rs.ok[0].member.id
    expect(await prisma.loyaltyConsent.count({ where: { memberId } })).toBe(2)
    await setConsent(prisma, { storeId: s.storeId, memberId, kind: "WHATSAPP_PROMOCIONAL", granted: false, textVersion: REG, channel: "PORTAL", actorUserId: null, now: new Date(Date.now() + 1000) })
    const cur = await currentConsents(prisma, s.storeId, memberId)
    expect(cur.find((c) => c.kind === "WHATSAPP_PROMOCIONAL")?.granted).toBe(false)
    expect(await prisma.loyaltyConsent.count({ where: { memberId } })).toBe(3)
    await expect(prisma.loyaltyConsent.updateMany({ where: { memberId }, data: { granted: true } })).rejects.toThrow(/LOYALTY_APPEND_ONLY/)
    await expect(enrollMember(prisma, { ...args, clienteId: await s.newCliente(), acceptedRegulamentoVersion: "REG-VELHO" })).rejects.toMatchObject({ code: "CONSENT_REQUIRED" })
  })

  it("isolamento: cliente, membro e lote de outra loja são recusados (serviço, FK composta e gatilho)", async () => {
    const a = await setupStore(prisma)
    const b = await setupStore(prisma)
    const ma = await a.newMember()
    const clienteB = await b.newCliente()
    await expect(enrollMember(prisma, { storeId: a.storeId, clienteId: clienteB, channel: "PDV", acceptedRegulamentoVersion: REG, whatsappPromocional: false, actorUserId: ACTOR, now: new Date(), env: a.env })).rejects.toMatchObject({ code: "MEMBER_NOT_FOUND" })
    await expect(prisma.$transaction((tx) => lockMember(tx, b.storeId, ma.id))).rejects.toMatchObject({ code: "MEMBER_NOT_FOUND" })
    await expect(memberStatement(prisma, b.storeId, ma.id, new Date())).rejects.toMatchObject({ code: "MEMBER_NOT_FOUND" })
    // FK composta: lote "da loja B" apontando para membro da loja A não entra.
    await expect(prisma.loyaltyLot.create({ data: { storeId: b.storeId, programId: b.programId, memberId: ma.id, kind: "CASHBACK", origin: "VENDA", sourceKey: uid("x"), amountCentavos: 100, remainingCentavos: 100, releaseAt: new Date(), expiresAt: addDays(new Date(), 1) } })).rejects.toThrow()
    // Gatilho: membro da loja A com cliente da loja B não entra nem por SQL direto.
    await expect(prisma.$executeRawUnsafe(`INSERT INTO "loyalty_members" ("id","storeId","programId","clienteId","tierCode","enrolledVia","referralCode","updatedAt") VALUES ('${uid("m")}','${a.storeId}','${a.programId}','${clienteB}','T0','PDV','ZZZZ9999',now())`)).rejects.toThrow(/LOYALTY_STORE_MISMATCH/)
  })
})

describe("C2 — carteira: idempotência, atomicidade e concorrência de resgate", () => {
  it("crédito idempotente; mesma chave com outro valor = IDEMPOTENCY_CONFLICT", async () => {
    const s = await setupStore(prisma)
    const m = await s.newMember()
    const key = await s.credit(m.id, 1_000)
    await s.credit(m.id, 1_000, { key })
    expect(await remaining(prisma, m.id)).toBe(1_000)
    await expect(s.credit(m.id, 1_500, { key })).rejects.toMatchObject({ code: "IDEMPOTENCY_CONFLICT" })
    expect(await prisma.loyaltyLedgerEntry.count({ where: { memberId: m.id } })).toBe(1)
    expect(await prisma.loyaltyEvent.count({ where: { memberId: m.id, event: "fidelidade_cashback_creditado" } })).toBe(1)
  })

  it("rollback: falha depois do crédito não deixa lote, lançamento nem evento", async () => {
    const s = await setupStore(prisma)
    const m = await s.newMember()
    const key = uid("venda")
    await expect(prisma.$transaction(async (tx) => {
      const lm = await lockMember(tx, s.storeId, m.id)
      const { creditMember } = await import("@/lib/loyalty/server/wallet")
      await creditMember(tx, lm, { idempotencyKey: key, sourceKey: key, kind: "CASHBACK", origin: "VENDA", centavos: 500, points: 10, dayKey: "2026-12-13", dates: { releaseAt: new Date().toISOString(), expiresAt: addDays(new Date(), 30).toISOString() }, rulesVersionId: s.versionId, now: new Date() })
      throw new Error("falha simulada depois do crédito")
    }, TX_OPTIONS)).rejects.toThrow("falha simulada")
    expect(await prisma.loyaltyLot.count({ where: { memberId: m.id } })).toBe(0)
    expect(await prisma.loyaltyLedgerEntry.count({ where: { memberId: m.id } })).toBe(0)
    expect(await prisma.loyaltyEvent.count({ where: { memberId: m.id, event: "fidelidade_cashback_creditado" } })).toBe(0)
  })

  it("resgates concorrentes nunca deixam saldo negativo nem gastam duas vezes", async () => {
    const s = await setupStore(prisma)
    const m = await s.newMember()
    await s.credit(m.id, 600)
    await s.credit(m.id, 400, { expiresAt: addDays(new Date(), 5) })
    const rs = await settle(Array.from({ length: 8 }, (_, i) => redeem(s.storeId, m.id, 600, `resgate:${m.id}:${i}`)))
    expect(rs.ok.length).toBe(1)
    expect(rs.errors.map(code).every((c) => c === "INSUFFICIENT_BALANCE")).toBe(true)
    expect(await remaining(prisma, m.id)).toBe(400)
    // FEFO: o lote que vence antes (400) saiu primeiro.
    const lots = await prisma.loyaltyLot.findMany({ where: { memberId: m.id }, orderBy: { expiresAt: "asc" } })
    expect(lots.map((l) => l.remainingCentavos)).toEqual([0, 400])
    // Mesma chave em paralelo: um lançamento só, todos recebem o mesmo resultado.
    const same = await settle(Array.from({ length: 5 }, () => redeem(s.storeId, m.id, 100, `resgate:${m.id}:mesmo`)))
    expect(same.errors).toEqual([])
    expect(await prisma.loyaltyLedgerEntry.count({ where: { memberId: m.id, kind: "RESGATE" } })).toBe(2)
    expect(await remaining(prisma, m.id)).toBe(300)
    expect((await reconcileProgram(prisma, { storeId: s.storeId, now: new Date() })).issues.filter((i) => i.severity === "CRITICO")).toEqual([])
  })

  it("tetos: 25% no saldo normal, 50% combinado com campanha; commit do PDV recusa quote velho", async () => {
    const s = await setupStore(prisma)
    const m = await s.newMember()
    await s.credit(m.id, 5_000)
    await expect(redeem(s.storeId, m.id, 2_600, uid("r"), 10_000)).rejects.toMatchObject({ code: "REDEEM_CAP_EXCEEDED" })
    const lines = [{ lineIndex: 0, produtoId: "p1", categoryCode: "capinhas_peliculas", quantity: 1, netCentavos: 10_000, costCentavos: 3_000 }]
    const q = await serverQuote(prisma, { storeId: s.storeId, memberId: m.id, lines, redeemRequestCentavos: 2_500, payments: null, actor: { userId: ACTOR }, now: new Date(), env: s.env })
    expect(q.redeem.maxCentavos).toBe(2_500)
    // Outro caixa gasta o saldo antes do commit: o máximo cai e o commit recusa (QUOTE_STALE), sem ajustar em silêncio.
    await redeem(s.storeId, m.id, 4_000, uid("r"), 1_000_000)
    await expect(prisma.$transaction((tx) => commitSaleRedeem(tx, { storeId: s.storeId, memberId: m.id, clientSaleId: uid("cs"), lines, payments: null, actor: { userId: ACTOR }, now: new Date(), env: s.env, shown: { validUntil: q.validUntil, appliedCentavos: 2_500 } }), TX_OPTIONS)).rejects.toMatchObject({ code: "QUOTE_STALE" })
    expect(await remaining(prisma, m.id)).toBe(1_000)
    const ok = await prisma.$transaction((tx) => commitSaleRedeem(tx, { storeId: s.storeId, memberId: m.id, clientSaleId: uid("cs"), lines, payments: null, actor: { userId: ACTOR }, now: new Date(), env: s.env, shown: { validUntil: q.validUntil, appliedCentavos: 1_000 } }), TX_OPTIONS)
    expect(ok.redeemKey).toMatch(/^resgate:/)
    expect(await remaining(prisma, m.id)).toBe(0)
  })

  it("vencimento por data (sem job): pendente não usa, vencido não usa, extrato mostra", async () => {
    const s = await setupStore(prisma)
    const m = await s.newMember()
    const now = new Date()
    await s.credit(m.id, 700, { releaseAt: addDays(now, -40), expiresAt: addDays(now, -1) })
    await s.credit(m.id, 300, { releaseAt: addDays(now, 3), expiresAt: addDays(now, 93) })
    await expect(redeem(s.storeId, m.id, 100, uid("r"))).rejects.toMatchObject({ code: "INSUFFICIENT_BALANCE" })
    const st = await memberStatement(prisma, s.storeId, m.id, now)
    expect(st.wallet.availableCentavos).toBe(0)
    expect(st.wallet.pendingCentavos).toBe(300)
    expect(st.expiredCentavos).toBe(700)
    // Quatro dias depois o pendente libera — sem nenhum job.
    expect((await memberStatement(prisma, s.storeId, m.id, addDays(now, 4))).wallet.availableCentavos).toBe(300)
  })
})

describe("C2 — estornos, restauração e ajuste", () => {
  it("estorno total: sai do lote da venda, depois do disponível, o resto é PERDA_ABSORVIDA", async () => {
    const s = await setupStore(prisma)
    const m = await s.newMember()
    const venda = await s.credit(m.id, 1_000, { points: 50 })
    await s.credit(m.id, 200)
    await redeem(s.storeId, m.id, 1_000, uid("r"))
    expect(await remaining(prisma, m.id)).toBe(200)
    const rev = await prisma.$transaction(async (tx) => reverseCredit(tx, await lockMember(tx, s.storeId, m.id), { originalKey: venda, reversalKey: `cancelamento:${venda}`, amountCentavos: 1_000, points: 50, timezone: "America/Sao_Paulo", now: new Date() }), TX_OPTIONS)
    expect(rev.reversedCentavos + rev.lossCentavos).toBe(1_000)
    expect(await remaining(prisma, m.id)).toBe(0)
    expect(rev.lossCentavos).toBe(800)
    expect(await prisma.loyaltyLedgerEntry.count({ where: { memberId: m.id, kind: "PERDA_ABSORVIDA" } })).toBe(1)
    // Repetir o mesmo estorno não estorna de novo; um segundo estorno não passa do creditado.
    await prisma.$transaction(async (tx) => reverseCredit(tx, await lockMember(tx, s.storeId, m.id), { originalKey: venda, reversalKey: `cancelamento:${venda}`, amountCentavos: 1_000, points: 50, timezone: "America/Sao_Paulo", now: new Date() }), TX_OPTIONS)
    const again = await prisma.$transaction(async (tx) => reverseCredit(tx, await lockMember(tx, s.storeId, m.id), { originalKey: venda, reversalKey: `devolucao:${venda}:2`, amountCentavos: 1_000, points: 50, timezone: "America/Sao_Paulo", now: new Date() }), TX_OPTIONS)
    expect(again.noop).toBe(true)
    expect((await reconcileProgram(prisma, { storeId: s.storeId, now: new Date() })).issues.filter((i) => i.severity === "CRITICO")).toEqual([])
  })

  it("estorno proporcional: devoluções parciais somam no máximo o creditado", async () => {
    const s = await setupStore(prisma)
    const m = await s.newMember()
    const venda = await s.credit(m.id, 900, { points: 30 })
    const rv = (key: string, amount: number, pts: number) => prisma.$transaction(async (tx) => reverseCredit(tx, await lockMember(tx, s.storeId, m.id), { originalKey: venda, reversalKey: key, amountCentavos: amount, points: pts, timezone: "America/Sao_Paulo", now: new Date() }), TX_OPTIONS)
    expect((await rv("devolucao:a", 300, 10)).reversedCentavos).toBe(300)
    expect((await rv("devolucao:b", 300, 10)).reversedCentavos).toBe(300)
    expect((await rv("devolucao:c", 500, 20)).reversedCentavos).toBe(300)
    expect(await remaining(prisma, m.id)).toBe(0)
    const pts = await prisma.loyaltyLedgerEntry.aggregate({ where: { memberId: m.id }, _sum: { points: true } })
    expect(pts._sum.points).toBe(0)
    expect((await prisma.loyaltyLot.findFirstOrThrow({ where: { memberId: m.id, sourceKey: venda } })).reversedAt).not.toBeNull()
  })

  it("restauração do resgate: no lote original ou em lote novo de 30 dias perto do vencimento", async () => {
    const s = await setupStore(prisma)
    const m = await s.newMember()
    const now = new Date()
    await s.credit(m.id, 500, { expiresAt: addDays(now, 60) })
    await s.credit(m.id, 500, { expiresAt: addDays(now, 5) })
    const rk = `resgate:${uid("cs")}`
    await redeem(s.storeId, m.id, 800, rk)
    const restore = (key: string, amount: number) => prisma.$transaction(async (tx) => restoreRedeem(tx, await lockMember(tx, s.storeId, m.id), { redeemKey: rk, restoreKey: key, amountCentavos: amount, rules: PILOT_DEFAULT_RULES, now }), TX_OPTIONS)
    expect((await restore("devolucao:1:restaura", 1_000)).restoredCentavos).toBe(800)
    expect((await restore("devolucao:2:restaura", 1_000)).noop).toBe(true)
    expect(await remaining(prisma, m.id)).toBe(1_000)
    const novo = await prisma.loyaltyLot.findFirstOrThrow({ where: { memberId: m.id, origin: "RESTAURACAO" } })
    expect(novo.amountCentavos).toBe(500)
    expect(Math.round((novo.expiresAt.getTime() - now.getTime()) / 86_400_000)).toBe(30)
    expect((await reconcileProgram(prisma, { storeId: s.storeId, now })).issues.filter((i) => i.severity === "CRITICO")).toEqual([])
  })

  it("ajuste manual exige outro supervisor e motivo; funcionário nunca para a própria carteira", async () => {
    const s = await setupStore(prisma)
    const m = await s.newMember({ staffUserId: "qa-func-1" })
    const adj = (o: { actor: string; approver: string | null; reason?: string; c?: number }) => prisma.$transaction(async (tx) => adjustWallet(tx, await lockMember(tx, s.storeId, m.id), { adjustKey: `ajuste:${uid("a")}`, centavos: o.c ?? 300, reason: o.reason ?? "compensação de atendimento", actorUserId: o.actor, approverUserId: o.approver, rules: PILOT_DEFAULT_RULES, rulesVersionId: s.versionId, now: new Date() }), TX_OPTIONS)
    await expect(adj({ actor: ACTOR, approver: null })).rejects.toMatchObject({ code: "SUPERVISOR_REQUIRED" })
    await expect(adj({ actor: ACTOR, approver: ACTOR })).rejects.toMatchObject({ code: "SUPERVISOR_REQUIRED" })
    await expect(adj({ actor: ACTOR, approver: SUPERVISOR, reason: "x" })).rejects.toMatchObject({ code: "SUPERVISOR_REQUIRED" })
    await expect(adj({ actor: "qa-func-1", approver: SUPERVISOR })).resolves.toBeTruthy()
    await expect(adj({ actor: ACTOR, approver: "qa-func-1" })).rejects.toMatchObject({ code: "SELF_BENEFIT_FORBIDDEN" })
    await expect(adj({ actor: ACTOR, approver: SUPERVISOR, c: -5_000 })).rejects.toMatchObject({ code: "INSUFFICIENT_BALANCE" })
    expect(await remaining(prisma, m.id)).toBe(300)
    expect(await prisma.loyaltyAuditLog.count({ where: { programId: s.programId, action: "AJUSTE_MANUAL" } })).toBe(1)
    // O banco recusa AJUSTE sem aprovador mesmo por SQL direto (CHECK).
    await expect(prisma.loyaltyLedgerEntry.create({ data: { storeId: s.storeId, programId: s.programId, memberId: m.id, kind: "AJUSTE", centavos: 0, points: 5, dayKey: "2026-12-13", idempotencyKey: uid("aj"), payloadHash: "x", sourceKey: "x", lotAllocations: [], actorUserId: ACTOR, reason: "motivo longo" } })).rejects.toThrow()
  })

  it("bloqueio da carteira impede resgate e exige aprovador", async () => {
    const s = await setupStore(prisma)
    const m = await s.newMember()
    await s.credit(m.id, 500)
    await expect(setMemberBlocked(prisma, { storeId: s.storeId, memberId: m.id, blocked: true, reason: "suspeita de fraude", actorUserId: ACTOR, approverUserId: null, now: new Date() })).rejects.toMatchObject({ code: "SUPERVISOR_REQUIRED" })
    await setMemberBlocked(prisma, { storeId: s.storeId, memberId: m.id, blocked: true, reason: "suspeita de fraude", actorUserId: ACTOR, approverUserId: SUPERVISOR, now: new Date() })
    await expect(redeem(s.storeId, m.id, 100, uid("r"))).rejects.toMatchObject({ code: "MEMBER_BLOCKED" })
  })
})

describe("C2 — integridade do ledger (append-only)", () => {
  it("UPDATE, DELETE e TRUNCATE do ledger são recusados; lote só muda o saldo", async () => {
    const s = await setupStore(prisma)
    const m = await s.newMember()
    await s.credit(m.id, 400)
    await expect(prisma.loyaltyLedgerEntry.updateMany({ where: { memberId: m.id }, data: { centavos: 999 } })).rejects.toThrow(/LOYALTY_APPEND_ONLY/)
    await expect(prisma.loyaltyLedgerEntry.deleteMany({ where: { memberId: m.id } })).rejects.toThrow(/LOYALTY_APPEND_ONLY/)
    await expect(prisma.$executeRawUnsafe(`TRUNCATE "loyalty_ledger_entries"`)).rejects.toThrow()
    await expect(prisma.loyaltyLot.updateMany({ where: { memberId: m.id }, data: { amountCentavos: 999 } })).rejects.toThrow(/LOYALTY_LOT_IMMUTABLE/)
    await expect(prisma.loyaltyLot.deleteMany({ where: { memberId: m.id } })).rejects.toThrow(/LOYALTY_APPEND_ONLY/)
    await expect(prisma.loyaltyLot.updateMany({ where: { memberId: m.id }, data: { remainingCentavos: -1 } })).rejects.toThrow()
    await expect(prisma.loyaltyMember.delete({ where: { id: m.id } })).rejects.toThrow(/LOYALTY_APPEND_ONLY/)
    await expect(prisma.loyaltyTierHistory.deleteMany({ where: { memberId: m.id } })).rejects.toThrow(/LOYALTY_APPEND_ONLY/)
  })

  it("reconciliador acusa lote adulterado e resolve o alerta quando corrigido", async () => {
    const s = await setupStore(prisma)
    const m = await s.newMember()
    await s.credit(m.id, 400)
    const lot = await prisma.loyaltyLot.findFirstOrThrow({ where: { memberId: m.id } })
    await prisma.loyaltyLot.update({ where: { id: lot.id }, data: { remainingCentavos: 350 } })
    const r1 = await reconcileProgram(prisma, { storeId: s.storeId, now: new Date() })
    expect(r1.status).toBe("COM_PROBLEMAS")
    expect(r1.issues.some((i) => i.kind === "LOTE_DIVERGENTE" && i.details.lotId === lot.id)).toBe(true)
    expect(await prisma.loyaltyAlert.count({ where: { programId: s.programId, kind: "LOTE_DIVERGENTE", resolvedAt: null } })).toBe(1)
    await reconcileProgram(prisma, { storeId: s.storeId, now: new Date() })
    expect(await prisma.loyaltyAlert.count({ where: { programId: s.programId, kind: "LOTE_DIVERGENTE" } })).toBe(1)
    await prisma.loyaltyLot.update({ where: { id: lot.id }, data: { remainingCentavos: 400 } })
    const r3 = await reconcileProgram(prisma, { storeId: s.storeId, now: new Date() })
    expect(r3.issues.some((i) => i.kind === "LOTE_DIVERGENTE")).toBe(false)
    expect(await prisma.loyaltyAlert.count({ where: { programId: s.programId, kind: "LOTE_DIVERGENTE", resolvedAt: null } })).toBe(0)
  })
})

describe("C2 — campanhas: orçamento concorrente, cupom, troca e benefícios do nível", () => {
  const body = (params: unknown, audience = { tierCodes: [] as string[], newMembersOnly: false }) => ({ audience, combinableWith: [], customerText: "Campanha QA", params })

  it("orçamento sob concorrência nunca estoura e a campanha esgota sozinha", async () => {
    const s = await setupStore(prisma)
    const now = new Date()
    const c = await createCampaign(prisma, { storeId: s.storeId, programId: s.programId, label: "Boas-vindas", startsAt: addDays(now, -1), endsAt: null, budgetCentavos: 1_000, body: body({ kind: "BOAS_VINDAS_OS", bonusCentavos: 300, minOsCentavos: 0, firstOsOnly: true }), actorUserId: ACTOR })
    await setCampaignStatus(prisma, { storeId: s.storeId, campaignId: c.id, status: "ATIVA", actorUserId: ACTOR, reason: "lançamento" })
    const members = await Promise.all(Array.from({ length: 10 }, () => s.newMember()))
    const rs = await settle(members.map((m) => prisma.$transaction(async (tx) => {
      const lm = await lockMember(tx, s.storeId, m.id)
      const row = await tx.loyaltyCampaign.findUniqueOrThrow({ where: { id: c.id } })
      return grantCampaignBonus(tx, lm, { campaign: row, centavos: 300, periodKey: "primeira-os", effectiveAt: now, origin: "OS", rules: PILOT_DEFAULT_RULES, rulesVersionId: s.versionId, now })
    }, TX_OPTIONS)))
    expect(rs.ok.length).toBe(3)
    expect(rs.errors.map(code).every((x) => x === "CAMPAIGN_BUDGET_EXHAUSTED")).toBe(true)
    const after = await prisma.loyaltyCampaign.findUniqueOrThrow({ where: { id: c.id } })
    expect(after.grantedCentavos).toBe(900)
    expect(await prisma.loyaltyLot.count({ where: { programId: s.programId, kind: "CAMPANHA" } })).toBe(3)
    // O banco recusa estourar o orçamento mesmo por SQL direto (CHECK granted ≤ budget).
    await expect(prisma.loyaltyCampaign.update({ where: { id: c.id }, data: { grantedCentavos: 1_200 } })).rejects.toThrow()
  })

  it("cupom: limite de usos concorrente, limite por membro e idempotência por venda", async () => {
    const s = await setupStore(prisma)
    const now = new Date()
    const couponCode = `IG${Math.floor(Math.random() * 1e6)}`
    const c = await createCampaign(prisma, { storeId: s.storeId, programId: s.programId, label: "Instagram", startsAt: addDays(now, -1), endsAt: addDays(now, 10), budgetCentavos: 100_000, body: body({ kind: "CUPOM", code: couponCode, discountCentavos: 500, minPurchaseCentavos: 2_000, maxUses: 3, perMember: { uses: 1, periodMonths: 1 }, categoryCodes: [] }), actorUserId: ACTOR })
    await setCampaignStatus(prisma, { storeId: s.storeId, campaignId: c.id, status: "ATIVA", actorUserId: ACTOR, reason: "lançamento" })
    const members = await Promise.all(Array.from({ length: 7 }, () => s.newMember()))
    const rs = await settle(members.map((m) => useCoupon(prisma, { storeId: s.storeId, programId: s.programId, code: couponCode, memberId: m.id, purchaseCentavos: 5_000, saleKey: uid("venda"), actorUserId: ACTOR, now })))
    expect(rs.ok.length).toBe(3)
    expect(rs.errors.map(code).every((x) => x === "COUPON_EXHAUSTED")).toBe(true)
    const row = await prisma.loyaltyCampaign.findUniqueOrThrow({ where: { id: c.id } })
    expect([row.uses, row.status]).toEqual([3, "ESGOTADA"])
    const winner = rs.ok[0]
    const use = await prisma.loyaltyBenefitUse.findUniqueOrThrow({ where: { id: winner.useId } })
    const replay = await useCoupon(prisma, { storeId: s.storeId, programId: s.programId, code: couponCode, memberId: use.memberId, purchaseCentavos: 5_000, saleKey: use.sourceKey, actorUserId: ACTOR, now })
    expect(replay).toMatchObject({ replay: true, useId: winner.useId })
  })

  it("troca de capinha por membro e benefícios do nível com limite de uso", async () => {
    const s = await setupStore(prisma)
    const now = new Date()
    const c = await createCampaign(prisma, { storeId: s.storeId, programId: s.programId, label: "Troca", startsAt: addDays(now, -1), endsAt: null, budgetCentavos: 10_000, body: body({ kind: "TROCA_CAPINHA", discountCentavos: 1_000, categoryCodes: ["capinhas_peliculas"], perMember: { uses: 1, periodMonths: 6 } }), actorUserId: ACTOR })
    await setCampaignStatus(prisma, { storeId: s.storeId, campaignId: c.id, status: "ATIVA", actorUserId: ACTOR, reason: "lançamento" })
    const m = await s.newMember()
    await useTradeIn(prisma, { storeId: s.storeId, campaignId: c.id, memberId: m.id, saleKey: uid("venda"), actorUserId: ACTOR, now })
    await expect(useTradeIn(prisma, { storeId: s.storeId, campaignId: c.id, memberId: m.id, saleKey: uid("venda"), actorUserId: ACTOR, now })).rejects.toMatchObject({ code: "ALREADY_CLAIMED" })
    // Benefício do nível: T0 não tem limpeza; promovido a T1 ganha 1 por ano.
    await expect(usePerk(prisma, { storeId: s.storeId, memberId: m.id, perkCode: "limpeza_basica", usoId: "os-1", centavos: 0, rules: PILOT_DEFAULT_RULES, actorUserId: ACTOR, now })).rejects.toMatchObject({ code: "COUPON_INVALID" })
    await prisma.loyaltyMember.update({ where: { id: m.id }, data: { tierCode: "T1" } })
    await usePerk(prisma, { storeId: s.storeId, memberId: m.id, perkCode: "limpeza_basica", usoId: "os-1", centavos: 0, rules: PILOT_DEFAULT_RULES, actorUserId: ACTOR, now })
    await usePerk(prisma, { storeId: s.storeId, memberId: m.id, perkCode: "limpeza_basica", usoId: "os-1", centavos: 0, rules: PILOT_DEFAULT_RULES, actorUserId: ACTOR, now })
    await expect(usePerk(prisma, { storeId: s.storeId, memberId: m.id, perkCode: "limpeza_basica", usoId: "os-2", centavos: 0, rules: PILOT_DEFAULT_RULES, actorUserId: ACTOR, now })).rejects.toMatchObject({ code: "ALREADY_CLAIMED" })
  })
})

describe("C2 — níveis: promoção, renovação e rebaixamento por data", () => {
  it("promove quando a janela qualifica; no vencimento renova ou cai no máximo um nível", async () => {
    const s = await setupStore(prisma)
    const m = await s.newMember()
    const t0 = new Date("2026-01-10T15:00:00Z")
    await s.credit(m.id, 100, { points: 120, at: t0 })
    const promoted = await prisma.$transaction(async (tx) => promoteIfQualified(tx, await lockMember(tx, s.storeId, m.id), PILOT_DEFAULT_RULES, t0, "venda:p1", s.versionId), TX_OPTIONS)
    expect(promoted).toBe("T1")
    await prisma.$transaction(async (tx) => promoteIfQualified(tx, await lockMember(tx, s.storeId, m.id), PILOT_DEFAULT_RULES, t0, "venda:p1", s.versionId), TX_OPTIONS)
    expect(await prisma.loyaltyTierHistory.count({ where: { memberId: m.id, reason: "PROMOCAO" } })).toBe(1)
    // 12 meses depois sem compras na janela: cai para T0 (no máximo 1 nível por revisão).
    const later = new Date("2027-01-11T15:00:00Z")
    const change = await prisma.$transaction(async (tx) => reviewTierIfDue(tx, await lockMember(tx, s.storeId, m.id), PILOT_DEFAULT_RULES, later, s.versionId), TX_OPTIONS)
    expect(change).toMatchObject({ from: "T1", to: "T0", reason: "REBAIXAMENTO" })
    const again = await prisma.$transaction(async (tx) => reviewTierIfDue(tx, await lockMember(tx, s.storeId, m.id), PILOT_DEFAULT_RULES, later, s.versionId), TX_OPTIONS)
    expect(again).toBeNull()
  })
})
