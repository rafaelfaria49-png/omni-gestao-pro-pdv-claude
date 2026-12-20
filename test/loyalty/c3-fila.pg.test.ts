// @vitest-environment node
/**
 * OMNI LOYALTY · GOAL 003 · C3 — fila de acúmulo, processamento idempotente, recuperação,
 * reprocessamento controlado, deduplicação da OS e reconciliação, em PostgreSQL REAL descartável.
 * Os hooks de venda/OS são chamados aqui como o C4 vai chamar (dentro de uma transação), sem tocar
 * o core do PDV. Falha explícita sem banco (BLOQUEIO_EXPLICITO_PG) — nunca skip.
 */
import { afterAll, describe, expect, it } from "vitest"
import { TX_OPTIONS } from "@/lib/loyalty/server/db"
import { enqueueOsAccrual, enqueueReversal, enqueueSaleAccrual, processAccrualQueue, requeueAccrual } from "@/lib/loyalty/server/accrual"
import { createCampaign, setCampaignStatus } from "@/lib/loyalty/server/campaigns"
import { reconcileProgram, runTierReviews } from "@/lib/loyalty/server/reconcile"
import { memberStatement } from "@/lib/loyalty/server/wallet"
import { addDays } from "@/lib/loyalty/engine/time"
import { ACTOR, exigirBancoLocal, newPrisma, remaining, settle, setupStore, uid, type StoreFixture } from "./fixtures"

exigirBancoLocal()
const prisma = newPrisma()
afterAll(async () => { await prisma.$disconnect() })

// Capinha R$ 100 (custo R$ 30): T0 = 5% → R$ 5,00 e 100 pontos (1 ponto por real).
const capinha = (lineIndex = 0, quantity = 1, netCentavos = 10_000) => ({ lineIndex, produtoId: `cap-${lineIndex}`, categoryCode: "capinhas_peliculas", quantity, netCentavos, costCentavos: Math.round(netCentavos * 0.3) })

async function sale(s: StoreFixture, memberId: string, o: { vendaId?: string; at?: Date; lines?: ReturnType<typeof capinha>[] } = {}) {
  const vendaId = o.vendaId ?? uid("v")
  const r = await prisma.$transaction((tx) => enqueueSaleAccrual(tx, { storeId: s.storeId, memberId, vendaId, lines: o.lines ?? [capinha()], payments: null, actor: { userId: ACTOR }, committedAt: o.at ?? new Date(), env: s.env }), TX_OPTIONS)
  return { vendaId, ...r }
}

const run = (s: StoreFixture, now = new Date(), workerId = "w1") => processAccrualQueue(prisma, { workerId, now, storeId: s.storeId, env: s.env })

describe("C3 — fila de acúmulo", () => {
  it("venda enfileira no commit e o processador credita uma vez só (idempotente)", async () => {
    const s = await setupStore(prisma)
    const m = await s.newMember()
    const at = new Date()
    const v = await sale(s, m.id, { at })
    expect(v.status).toBe("ENFILEIRADO")
    // Mesmo documento de novo (reenvio do mesmo commit): não duplica o pedido nem acusa divergência.
    const again = await sale(s, m.id, { vendaId: v.vendaId, at })
    expect(again).toMatchObject({ status: "ENFILEIRADO", created: false, divergent: false })
    // Mesmo documento com dados diferentes: vale o primeiro e fica um alerta para conferência.
    const other = await sale(s, m.id, { vendaId: v.vendaId, at, lines: [capinha(0, 2, 20_000)] })
    expect(other).toMatchObject({ created: false, divergent: true })
    expect(await prisma.loyaltyAlert.count({ where: { programId: s.programId, kind: "PEDIDO_DIVERGENTE" } })).toBe(1)
    const r1 = await run(s)
    expect(r1.processed).toBe(1)
    expect((await run(s)).claimed).toBe(0)
    const lot = await prisma.loyaltyLot.findFirstOrThrow({ where: { memberId: m.id } })
    expect(lot.amountCentavos).toBe(500)
    const entry = await prisma.loyaltyLedgerEntry.findFirstOrThrow({ where: { memberId: m.id, kind: "CREDITO" } })
    expect(entry.points).toBe(100)
    // Carência de 7 dias: pendente hoje, disponível depois.
    const st = await memberStatement(prisma, s.storeId, m.id, new Date())
    expect([st.wallet.pendingCentavos, st.wallet.availableCentavos]).toEqual([500, 0])
    expect((await memberStatement(prisma, s.storeId, m.id, addDays(new Date(), 8))).wallet.availableCentavos).toBe(500)
  })

  it("OS por três caminhos (PDV, misto, F9) = um pedido e um crédito; data efetiva = maior entre quitação e entrega", async () => {
    // Programa vigente desde ontem: a OS quitada/entregue hoje cedo já está coberta.
    const s = await setupStore(prisma, { now: addDays(new Date(), -1) })
    const m = await s.newMember()
    const osId = uid("os")
    const quitadaAt = new Date(Date.now() - 3 * 3600_000).toISOString()
    const entregueAt = new Date(Date.now() - 3600_000).toISOString()
    const lines = [{ lineIndex: 0, produtoId: null, categoryCode: "assistencia", quantity: 1, netCentavos: 30_000, costCentavos: 10_000 }]
    const call = () => prisma.$transaction((tx) => enqueueOsAccrual(tx, { storeId: s.storeId, memberId: m.id, osId, quitadaAt, entregueAt, lines, payments: null, osTotalCentavos: 30_000, actor: { userId: ACTOR }, env: s.env }), TX_OPTIONS)
    const rs = await settle([call(), call(), call()])
    expect(rs.errors).toEqual([])
    expect(rs.ok.filter((r) => "created" in r && r.created).length).toBe(1)
    expect(await prisma.loyaltyAccrualRequest.count({ where: { storeId: s.storeId, sourceKey: `os:${osId}` } })).toBe(1)
    const req = await prisma.loyaltyAccrualRequest.findFirstOrThrow({ where: { storeId: s.storeId, sourceKey: `os:${osId}` } })
    expect((req.payload as { effectiveAt: string }).effectiveAt).toBe(entregueAt)
    await run(s)
    // Assistência: 0% de cashback, 0,5 ponto por real → 150 pontos (teto diário 150).
    const e = await prisma.loyaltyLedgerEntry.findFirstOrThrow({ where: { memberId: m.id, kind: "CREDITO" } })
    expect([e.centavos, e.points]).toEqual([0, 150])
    // OS não quitada e entregue não acumula.
    const nao = await prisma.$transaction((tx) => enqueueOsAccrual(tx, { storeId: s.storeId, memberId: m.id, osId: uid("os"), quitadaAt, entregueAt: null, lines, payments: null, osTotalCentavos: 30_000, actor: { userId: ACTOR }, env: s.env }), TX_OPTIONS)
    expect(nao.status).toBe("NAO_ELEGIVEL")
  })

  it("teto diário de pontos pelo dia civil do programa (23:50 e 00:10 são dias diferentes)", async () => {
    const s = await setupStore(prisma, { now: new Date("2026-03-01T12:00:00Z") })
    const m = await s.newMember()
    // America/Sao_Paulo (UTC−3): 23:50 de 10/03 = 02:50Z de 11/03; 00:10 de 11/03 = 03:10Z.
    const a = new Date("2026-03-11T02:50:00Z"), b = new Date("2026-03-11T03:10:00Z"), c = new Date("2026-03-11T15:00:00Z")
    for (const at of [a, b, c]) await sale(s, m.id, { at, lines: [capinha(0, 1, 12_000)] })
    await run(s, new Date("2026-03-11T16:00:00Z"))
    const entries = await prisma.loyaltyLedgerEntry.findMany({ where: { memberId: m.id, kind: "CREDITO" }, orderBy: { dayKey: "asc" } })
    const byDay = entries.reduce<Record<string, number>>((acc, e) => ({ ...acc, [e.dayKey]: (acc[e.dayKey] ?? 0) + e.points }), {})
    expect(byDay).toEqual({ "2026-03-10": 120, "2026-03-11": 150 })
    expect(entries.every((e) => e.centavos === 600)).toBe(true)
  })

  it("processadores em paralelo nunca aplicam o mesmo pedido duas vezes", async () => {
    const s = await setupStore(prisma)
    const members = await Promise.all(Array.from({ length: 4 }, () => s.newMember()))
    for (const m of members) for (let i = 0; i < 3; i++) await sale(s, m.id)
    const rs = await Promise.all(["w1", "w2", "w3", "w4"].map((w) => processAccrualQueue(prisma, { workerId: w, storeId: s.storeId, env: s.env, limit: 5 })))
    expect(rs.reduce((t, r) => t + r.processed, 0)).toBe(12)
    expect(await prisma.loyaltyLedgerEntry.count({ where: { programId: s.programId, kind: "CREDITO" } })).toBe(12)
    expect(await prisma.loyaltyAccrualRequest.count({ where: { programId: s.programId, status: "PROCESSADO" } })).toBe(12)
  })

  it("cancelamento antes do processamento: o acúmulo nunca acontece; depois: estorno total", async () => {
    const s = await setupStore(prisma)
    const m = await s.newMember()
    const v1 = await sale(s, m.id)
    await prisma.$transaction((tx) => enqueueReversal(tx, { storeId: s.storeId, kind: "CANCELAMENTO", reversalSourceKey: `cancelamento:${v1.vendaId}`, payload: { memberId: m.id, originalSourceKey: `venda:${v1.vendaId}` }, now: new Date() }), TX_OPTIONS)
    // O cancelamento pode ser reivindicado antes da venda; o resultado tem de ser o mesmo.
    await prisma.loyaltyAccrualRequest.updateMany({ where: { storeId: s.storeId, sourceKey: `cancelamento:${v1.vendaId}` }, data: { availableAt: new Date(Date.now() - 60_000) } })
    await run(s)
    await run(s)
    const orig = await prisma.loyaltyAccrualRequest.findFirstOrThrow({ where: { storeId: s.storeId, sourceKey: `venda:${v1.vendaId}` } })
    expect(orig.status).toBe("IGNORADO")
    expect(await remaining(prisma, m.id)).toBe(0)
    expect(await prisma.loyaltyLedgerEntry.count({ where: { memberId: m.id } })).toBe(0)

    const v2 = await sale(s, m.id)
    await run(s)
    expect(await remaining(prisma, m.id)).toBe(500)
    await prisma.$transaction((tx) => enqueueReversal(tx, { storeId: s.storeId, kind: "CANCELAMENTO", reversalSourceKey: `cancelamento:${v2.vendaId}`, payload: { memberId: m.id, originalSourceKey: `venda:${v2.vendaId}` }, now: new Date() }), TX_OPTIONS)
    await run(s)
    expect(await remaining(prisma, m.id)).toBe(0)
    const pts = await prisma.loyaltyLedgerEntry.aggregate({ where: { memberId: m.id }, _sum: { points: true } })
    expect(pts._sum.points).toBe(0)
  })

  it("devolução parcial estorna proporcionalmente; devolução antes do acúmulo espera (não perde)", async () => {
    const s = await setupStore(prisma)
    const m = await s.newMember()
    const v = await sale(s, m.id, { lines: [capinha(0, 3, 30_000)] })
    const dev = () => prisma.$transaction((tx) => enqueueReversal(tx, { storeId: s.storeId, kind: "DEVOLUCAO", reversalSourceKey: `devolucao:${v.vendaId}:1`, payload: { memberId: m.id, originalSourceKey: `venda:${v.vendaId}`, lines: [{ lineIndex: 0, returnedQuantity: 1 }] }, now: new Date() }), TX_OPTIONS)
    await dev()
    await prisma.loyaltyAccrualRequest.updateMany({ where: { storeId: s.storeId, sourceKey: `devolucao:${v.vendaId}:1` }, data: { availableAt: new Date(Date.now() - 60_000) } })
    // Só a devolução é reivindicada primeiro: ela volta como ERRO (ORIGINAL_PENDENTE) e tenta de novo depois.
    await processAccrualQueue(prisma, { workerId: "w1", storeId: s.storeId, env: s.env, limit: 1 })
    const devReq = await prisma.loyaltyAccrualRequest.findFirstOrThrow({ where: { storeId: s.storeId, sourceKey: `devolucao:${v.vendaId}:1` } })
    expect([devReq.status, devReq.lastError]).toEqual(["ERRO", "ORIGINAL_PENDENTE"])
    await run(s)
    await run(s, new Date(Date.now() + 10 * 60_000))
    // 3 capinhas de R$ 100 → R$ 15,00 e 150 pontos (300 antes do teto diário); devolveu 1 → estorna R$ 5,00 e 50 pontos.
    expect(await remaining(prisma, m.id)).toBe(1_000)
    const pts = await prisma.loyaltyLedgerEntry.aggregate({ where: { memberId: m.id }, _sum: { points: true } })
    expect(pts._sum.points).toBe(100)
  })

  it("PROCESSANDO parado volta para a fila; erro tenta de novo com espera; reprocessar é auditado", async () => {
    const s = await setupStore(prisma)
    const m = await s.newMember()
    const v = await sale(s, m.id)
    // Worker morreu no meio: pedido preso em PROCESSANDO há 10 minutos.
    await prisma.loyaltyAccrualRequest.updateMany({ where: { storeId: s.storeId, sourceKey: `venda:${v.vendaId}` }, data: { status: "PROCESSANDO", lockedAt: new Date(Date.now() - 10 * 60_000), lockedBy: "morto", attempts: 1 } })
    const r = await run(s)
    expect([r.recovered, r.processed]).toEqual([1, 1])
    expect(await remaining(prisma, m.id)).toBe(500)

    // Membro bloqueado: o pedido é IGNORADO (registrado), e o reprocessamento controlado é auditado.
    const v2 = await sale(s, m.id)
    await prisma.loyaltyMember.update({ where: { id: m.id }, data: { status: "BLOQUEADO" } })
    await run(s)
    const req = await prisma.loyaltyAccrualRequest.findFirstOrThrow({ where: { storeId: s.storeId, sourceKey: `venda:${v2.vendaId}` } })
    expect(req.status).toBe("IGNORADO")
    await prisma.loyaltyMember.update({ where: { id: m.id }, data: { status: "ATIVO" } })
    await expect(requeueAccrual(prisma, { storeId: s.storeId, requestId: req.id, actorUserId: ACTOR, reason: "x", now: new Date() })).rejects.toMatchObject({ code: "SUPERVISOR_REQUIRED" })
    await requeueAccrual(prisma, { storeId: s.storeId, requestId: req.id, actorUserId: ACTOR, reason: "membro desbloqueado", now: new Date() })
    await run(s)
    // Já promovido a T1 pela 1ª venda (100 pontos): a 2ª venda acumula 10% = R$ 10,00.
    expect(await remaining(prisma, m.id)).toBe(1_500)
    expect(await prisma.loyaltyAuditLog.count({ where: { programId: s.programId, action: "REPROCESSAR_PEDIDO" } })).toBe(1)
  })

  it("kill switch adia sem gastar tentativa; versão vigente NO COMMIT vale mesmo publicada outra depois", async () => {
    const s = await setupStore(prisma)
    const m = await s.newMember()
    const v = await sale(s, m.id)
    const deferred = await processAccrualQueue(prisma, { workerId: "w1", storeId: s.storeId, env: { ...s.env, LOYALTY_KILL_SWITCH: "1" } })
    expect(deferred.deferred).toBe(1)
    const req = await prisma.loyaltyAccrualRequest.findFirstOrThrow({ where: { storeId: s.storeId, sourceKey: `venda:${v.vendaId}` } })
    expect([req.status, req.attempts]).toEqual(["PENDENTE", 0])
    expect((req.payload as { rulesVersionId: string }).rulesVersionId).toBe(s.versionId)
    await run(s, new Date(Date.now() + 20 * 60_000))
    expect((await prisma.loyaltyLot.findFirstOrThrow({ where: { memberId: m.id } })).rulesVersionId).toBe(s.versionId)
  })

  it("cashback especial consome orçamento da campanha; sem orçamento a linha volta à taxa do nível", async () => {
    const s = await setupStore(prisma)
    const now = new Date()
    const c = await createCampaign(prisma, { storeId: s.storeId, programId: s.programId, label: "Capinha 15%", startsAt: addDays(now, -1), endsAt: null, budgetCentavos: 1_200, body: { audience: { tierCodes: [], newMembersOnly: false }, combinableWith: [], customerText: "Capinhas em dobro", params: { kind: "CASHBACK_ESPECIAL", rateBp: 1500, categoryCodes: ["capinhas_peliculas"] } }, actorUserId: ACTOR })
    await setCampaignStatus(prisma, { storeId: s.storeId, campaignId: c.id, status: "ATIVA", actorUserId: ACTOR, reason: "lançamento" })
    const m = await s.newMember()
    await sale(s, m.id)
    await sale(s, m.id)
    await run(s)
    // 1ª venda: 15% = R$ 15 (extra de R$ 10 reservado). 2ª: extra de R$ 10 não cabe (R$ 2 restantes) → 5%.
    const lots = await prisma.loyaltyLot.findMany({ where: { memberId: m.id }, orderBy: { createdAt: "asc" } })
    expect(lots.map((l) => l.amountCentavos).sort()).toEqual([1_500, 500].sort())
    expect((await prisma.loyaltyCampaign.findUniqueOrThrow({ where: { id: c.id } })).grantedCentavos).toBe(1_000)
  })

  it("bônus pós-assistência na entrega da OS e indicação convertida só após a liberação da 1ª compra", async () => {
    const s = await setupStore(prisma)
    const now = new Date()
    const welcome = await createCampaign(prisma, { storeId: s.storeId, programId: s.programId, label: "Pós-assistência", startsAt: addDays(now, -1), endsAt: null, budgetCentavos: 10_000, body: { audience: { tierCodes: [], newMembersOnly: false }, combinableWith: [], customerText: "R$ 10 na próxima", params: { kind: "BOAS_VINDAS_OS", bonusCentavos: 1_000, minOsCentavos: 5_000, firstOsOnly: true } }, actorUserId: ACTOR })
    const indica = await createCampaign(prisma, { storeId: s.storeId, programId: s.programId, label: "Indique", startsAt: addDays(now, -1), endsAt: null, budgetCentavos: 10_000, body: { audience: { tierCodes: [], newMembersOnly: false }, combinableWith: [], customerText: "Indique e ganhe", params: { kind: "INDICACAO", referrerBonusCentavos: 1_500, referrerPoints: 20, refereeDiscountCentavos: 1_000, maxPerReferrerPerMonth: 3 } }, actorUserId: ACTOR })
    for (const c of [welcome, indica]) await setCampaignStatus(prisma, { storeId: s.storeId, campaignId: c.id, status: "ATIVA", actorUserId: ACTOR, reason: "lançamento" })

    const referrer = await s.newMember({ phone: "11911112222" })
    const fraud = await s.newMember({ phone: "(11) 91111-2222", referralCode: referrer.referralCode })
    expect((await prisma.loyaltyReferral.findFirstOrThrow({ where: { refereeMemberId: fraud.id } })).status).toBe("BLOQUEADA_FRAUDE")
    const friend = await s.newMember({ phone: "11933334444", referralCode: referrer.referralCode })
    expect((await prisma.loyaltyReferral.findFirstOrThrow({ where: { refereeMemberId: friend.id } })).status).toBe("ADERIU")

    // OS do amigo, quitada e entregue: bônus pós-assistência (libera na entrega) + agenda a indicação.
    const osId = uid("os")
    const at = new Date().toISOString()
    await prisma.$transaction((tx) => enqueueOsAccrual(tx, { storeId: s.storeId, memberId: friend.id, osId, quitadaAt: at, entregueAt: at, lines: [{ lineIndex: 0, produtoId: null, categoryCode: "assistencia", quantity: 1, netCentavos: 20_000, costCentavos: 5_000 }], payments: null, osTotalCentavos: 20_000, actor: { userId: ACTOR }, env: s.env }), TX_OPTIONS)
    await run(s)
    expect((await memberStatement(prisma, s.storeId, friend.id, new Date())).wallet.availableCentavos).toBe(1_000)
    expect((await prisma.loyaltyReferral.findFirstOrThrow({ where: { refereeMemberId: friend.id } })).status).toBe("COMPRA_PENDENTE")
    // OS de assistência libera em 0 dia (osBonus): a indicação já pode converter.
    await run(s, new Date(Date.now() + 60_000))
    const ref = await prisma.loyaltyReferral.findFirstOrThrow({ where: { refereeMemberId: friend.id } })
    expect(ref.status).toBe("CONVERTIDA")
    expect((await prisma.loyaltyLot.findFirstOrThrow({ where: { memberId: referrer.id } })).amountCentavos).toBe(1_500)
    expect((await prisma.loyaltyCampaign.findUniqueOrThrow({ where: { id: indica.id } })).grantedCentavos).toBe(1_500)
  })

  it("reconciliação limpa depois de um ciclo completo; revisão de nível por data roda sem cron", async () => {
    const s = await setupStore(prisma)
    const m = await s.newMember()
    for (let i = 0; i < 2; i++) await sale(s, m.id)
    await run(s)
    const r = await reconcileProgram(prisma, { storeId: s.storeId, now: new Date() })
    expect(r.status).toBe("OK")
    expect(r.checked.entries).toBe(2)
    expect((await prisma.loyaltyMember.findUniqueOrThrow({ where: { id: m.id } })).tierCode).toBe("T1")
    expect((await runTierReviews(prisma, { storeId: s.storeId, now: addDays(new Date(), 400) })).reviewed).toBe(1)
    expect((await prisma.loyaltyMember.findUniqueOrThrow({ where: { id: m.id } })).tierCode).toBe("T0")
    expect(await prisma.loyaltyEvent.count({ where: { memberId: m.id, event: "fidelidade_nivel_rebaixado" } })).toBe(1)
  })
})
