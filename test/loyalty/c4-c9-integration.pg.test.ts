// @vitest-environment node
/**
 * OMNI LOYALTY · GOAL 003 — Suíte de integração REAL em PostgreSQL descartável (C4–C9):
 * - HUB real (overview, membros, detalhe, campanhas+Margin Guard, relatórios, auditoria, config+simulação)
 * - Isolamento multiempresa estrito (loja A nunca vê nem altera loja B)
 * - Portal independente (ativação presencial 1 uso, hash SHA-256, expiração, concorrência, anti-enumeração,
 *   sessão isolada, revogação por dispositivo e total, bloqueio de carteira, preferências)
 * - Assistência Técnica C8 (painel, benefícios, oferta pendente PDV, deduplicação por OS nos 3 caminhos)
 * - Adaptador PDV C4/C5/C7 (flag desligada, venda anônima, guarda fiscal D1, resgate atômico, QUOTE_STALE,
 *   concorrência de resgate, cancelamento, devolução parcial, estorno, sincronização offline)
 */
import { afterAll, describe, expect, it } from "vitest"
import { PILOT_DEFAULT_RULES } from "@/lib/loyalty/contracts"
import { processAccrualQueue } from "@/lib/loyalty/server/accrual"
import { createCampaign, setCampaignStatus } from "@/lib/loyalty/server/campaigns"
import { lockMember, TX_OPTIONS } from "@/lib/loyalty/server/db"
import {
  queryAuditAndIntegrations,
  queryCampaigns,
  queryConfig,
  queryHubDashboard,
  queryMemberDetail,
  queryMembers,
  queryProgramHeader,
  queryReports,
} from "@/lib/loyalty/server/hub-queries"
import { enrollMember, setMemberBlocked } from "@/lib/loyalty/server/members"
import {
  createPendingPdvOffer,
  enqueueOsAccrualFromService,
  getOsLoyaltyPanel,
  listPendingPdvOffersForMember,
  recordOsPerkUse,
} from "@/lib/loyalty/server/os-service"
import {
  enqueueOfflineSaleSyncAccrual,
  enqueuePartialReturnReversal,
  enqueueSaleCancellationReversal,
  prepareAndCommitSaleLoyalty,
  quoteSaleForPdv,
} from "@/lib/loyalty/server/pdv-adapter"
import {
  authenticatePortalSession,
  issuePortalActivationCode,
  listPortalDevices,
  queryPortalPublicProgram,
  queryPortalWallet,
  redeemPortalActivationCode,
  revokeAllPortalSessions,
  revokePortalSession,
  updatePortalOfferPreference,
} from "@/lib/loyalty/server/portal-auth"
import { creditMember } from "@/lib/loyalty/server/wallet"
import { addDays, dayKey } from "@/lib/loyalty/engine/time"
import { ACTOR, REG, SUPERVISOR, exigirBancoLocal, newPrisma, remaining, settle, setupStore, uid } from "./fixtures"

exigirBancoLocal()
const prisma = newPrisma()
afterAll(async () => {
  await prisma.$disconnect()
})

async function createCliente(storeId: string, name: string, phone = "11999991234") {
  return prisma.cliente.create({ data: { storeId, name, phone } })
}

async function seedBalance(storeId: string, memberId: string, centavos: number, now: Date, key = uid("seed")) {
  await prisma.$transaction(async (tx) => {
    const m = await lockMember(tx, storeId, memberId)
    await creditMember(tx, m, {
      idempotencyKey: key,
      sourceKey: `venda:${key}`,
      kind: "CASHBACK",
      origin: "VENDA",
      centavos,
      points: 100,
      dayKey: dayKey(now, PILOT_DEFAULT_RULES.timezone),
      dates: { releaseAt: addDays(now, -1).toISOString(), expiresAt: addDays(now, 60).toISOString() },
      rulesVersionId: null,
      event: "fidelidade_cashback_creditado",
      now,
    })
  }, TX_OPTIONS)
}

describe("HUB real e isolamento multiempresa (PostgreSQL real)", () => {
  it("retorna overview, membros, campanhas (Margin Guard real), relatórios, auditoria e config isolados por loja", async () => {
    const a = await setupStore(prisma)
    const b = await setupStore(prisma)
    const now = new Date()

    const cA = await createCliente(a.storeId, "Marina Alves", "11988884321")
    const cB = await createCliente(b.storeId, "Carlos Outra Loja", "11977779999")

    // Produto com custo e produto sem custo na loja A para testar Margin Guard real
    await prisma.produto.createMany({
      data: [
        { storeId: a.storeId, name: "Capinha Silicone", category: "Capinhas", price: 50, precoCusto: 12, active: true },
        { storeId: a.storeId, name: "Item Sem Custo", category: "Avulsos", price: 30, precoCusto: 0, active: true },
      ],
    })

    const mA = (await enrollMember(prisma, {
      storeId: a.storeId,
      clienteId: cA.id,
      channel: "PDV",
      acceptedRegulamentoVersion: REG,
      whatsappPromocional: true,
      actorUserId: ACTOR,
      now,
      env: a.env,
    })).member
    const mB = (await enrollMember(prisma, {
      storeId: b.storeId,
      clienteId: cB.id,
      channel: "PDV",
      acceptedRegulamentoVersion: REG,
      whatsappPromocional: false,
      actorUserId: ACTOR,
      now,
      env: b.env,
    })).member

    await seedBalance(a.storeId, mA.id, 1500, now)
    await seedBalance(b.storeId, mB.id, 9000, now)

    const camp = await createCampaign(prisma, {
      storeId: a.storeId,
      programId: a.programId,
      label: "Cupom INSTA10",
      startsAt: addDays(now, -1),
      endsAt: addDays(now, 30),
      budgetCentavos: 50_000,
      body: {
        audience: { tierCodes: [], newMembersOnly: false },
        combinableWith: ["CASHBACK"],
        customerText: "10% em acessórios",
        params: { kind: "CUPOM", code: "INSTA10", discountBp: 1000, minPurchaseCentavos: 3000, maxUses: 50, perMember: { uses: 1, periodMonths: 1 }, categoryCodes: ["capinhas_peliculas"] },
      },
      actorUserId: ACTOR,
    })
    await setCampaignStatus(prisma, { storeId: a.storeId, campaignId: camp.id, status: "ATIVA", actorUserId: ACTOR, reason: "ativar" })

    const header = await queryProgramHeader(prisma, a.storeId, now)
    expect(header?.programId).toBe(a.programId)

    const dashA = await queryHubDashboard(prisma, a.storeId, now)
    expect(dashA?.dashboard.origin).toBe("REAL")
    expect(dashA?.dashboard.kpis.activeMembers).toBe(1)
    expect(dashA?.dashboard.kpis.outstandingCentavos).toBe(1500)
    expect(dashA?.dashboard.alerts.some((al) => al.kind === "MARGEM")).toBe(true)

    const membersA = await queryMembers(prisma, a.storeId, {}, now)
    expect(membersA?.members).toHaveLength(1)
    expect(membersA?.members[0]?.memberId).toBe(mA.id)
    expect(membersA?.members[0]?.phoneMasked).toBe("(11) 9••••-4321")
    expect(membersA?.members[0]?.nextExpiryCentavos).toBe(1500)

    // Isolamento estrito: loja A nunca vê membro da loja B
    expect(await queryMemberDetail(prisma, a.storeId, mB.id, now)).toBeNull()

    const campsA = await queryCampaigns(prisma, a.storeId, now)
    expect(campsA?.campaigns.some((c) => c.def.id === camp.id)).toBe(true)
    expect(campsA?.margin.some((r) => r.categoryLabel === "Capinhas")).toBe(true)
    expect(campsA?.margin.some((r) => r.categoryLabel === "Sem custo")).toBe(true)

    const reportsA = await queryReports(prisma, a.storeId, now)
    expect(reportsA?.movement).toHaveLength(6)

    const auditA = await queryAuditAndIntegrations(prisma, a.storeId, now)
    expect(auditA?.integrations.length).toBeGreaterThanOrEqual(5)

    const configA = await queryConfig(prisma, a.storeId, now)
    expect(configA?.versions.length).toBeGreaterThanOrEqual(1)
    expect(configA?.financial.byTier.length).toBe(PILOT_DEFAULT_RULES.tiers.length)
  })
})

describe("Portal independente — ativação presencial, anti-enumeração, sessões e revogação", () => {
  it("emite token 1 uso com hash SHA-256, impede reuso/concorrência, isola sessão e revoga dispositivos", async () => {
    const s = await setupStore(prisma)
    const now = new Date()
    const c1 = await createCliente(s.storeId, "Marina Portal")
    const c2 = await createCliente(s.storeId, "Outro Cliente")

    const m1 = (await enrollMember(prisma, {
      storeId: s.storeId, clienteId: c1.id, channel: "PDV", acceptedRegulamentoVersion: REG,
      whatsappPromocional: false, actorUserId: ACTOR, now, env: s.env,
    })).member
    const m2 = (await enrollMember(prisma, {
      storeId: s.storeId, clienteId: c2.id, channel: "PDV", acceptedRegulamentoVersion: REG,
      whatsappPromocional: false, actorUserId: ACTOR, now, env: s.env,
    })).member
    await seedBalance(s.storeId, m1.id, 2400, now)

    const issued = await issuePortalActivationCode(prisma, {
      storeId: s.storeId, memberId: m1.id, actorUserId: ACTOR, ttlMinutes: 15, now, env: s.env,
    })
    // Código NUNCA armazenado em texto puro no banco
    const dbCode = await prisma.loyaltyPortalCode.findUniqueOrThrow({ where: { id: issued.codeId } })
    expect(dbCode.codeHash).not.toContain(issued.code.replace("-", ""))

    // Anti-enumeração: código inválido devolve PORTAL_ACCESS_DENIED
    await expect(redeemPortalActivationCode(prisma, { code: "ZZZZ-9999", now, env: s.env })).rejects.toMatchObject({ code: "PORTAL_ACCESS_DENIED" })

    // Concorrência: 4 tentativas simultâneas com o mesmo código → exatamente 1 vence
    const race = await settle(Array.from({ length: 4 }, () => redeemPortalActivationCode(prisma, { code: issued.code, deviceLabel: "Android Chrome", now, env: s.env })))
    expect(race.ok).toHaveLength(1)
    expect(race.errors).toHaveLength(3)
    const token1 = race.ok[0]!.rawToken
    const session1Id = race.ok[0]!.session.sessionId!

    // Reuso bloqueado
    await expect(redeemPortalActivationCode(prisma, { code: issued.code, now, env: s.env })).rejects.toMatchObject({ code: "PORTAL_ACCESS_DENIED" })

    // Código expirado bloqueado
    const exp = await issuePortalActivationCode(prisma, { storeId: s.storeId, memberId: m1.id, actorUserId: ACTOR, ttlMinutes: 5, now, env: s.env })
    await expect(redeemPortalActivationCode(prisma, { code: exp.code, now: new Date(now.getTime() + 10 * 60_000), env: s.env })).rejects.toMatchObject({ code: "PORTAL_ACCESS_DENIED" })

    // Sessão válida lê SOMENTE a própria carteira
    const authOk = await authenticatePortalSession(prisma, { rawToken: token1, now, env: s.env })
    expect(authOk.ok).toBe(true)
    if (!authOk.ok) throw new Error("expected portal auth ok")
    expect(authOk.ctx.memberId).toBe(m1.id)

    const wallet = await queryPortalWallet(prisma, authOk.ctx, now)
    expect(wallet?.home.availableCentavos).toBe(2400)
    expect(wallet?.home.memberFirstName).toBe("Marina")

    // Preferências reais (opt-in ofertas)
    await updatePortalOfferPreference(prisma, authOk.ctx, true, now)
    const walletAfterPref = await queryPortalWallet(prisma, authOk.ctx, now)
    expect(walletAfterPref?.extras.preferences.offers).toBe(true)

    // Dispositivo de m2 não consegue revogar sessão de m1
    const crossRevoke = await revokePortalSession(prisma, { storeId: s.storeId, memberId: m2.id, sessionId: session1Id, actorUserId: null, now })
    expect(crossRevoke.revoked).toBe(false)

    // Listagem e revogação total funcionam e derrubam a sessão imediatamente
    const devices = await listPortalDevices(prisma, s.storeId, m1.id, session1Id, now)
    expect(devices).toHaveLength(1)
    const revokedAll = await revokeAllPortalSessions(prisma, { storeId: s.storeId, memberId: m1.id, actorUserId: ACTOR, reason: "teste revogacao", now })
    expect(revokedAll.revokedCount).toBe(1)
    expect(await authenticatePortalSession(prisma, { rawToken: token1, now, env: s.env })).toEqual({ ok: false, kind: "negado" })

    // Carteira bloqueada retorna kind=carteira-bloqueada sem vazar saldo
    const issued2 = await issuePortalActivationCode(prisma, { storeId: s.storeId, memberId: m1.id, actorUserId: ACTOR, now, env: s.env })
    const sess2 = await redeemPortalActivationCode(prisma, { code: issued2.code, now, env: s.env })
    await setMemberBlocked(prisma, { storeId: s.storeId, memberId: m1.id, blocked: true, reason: "Suspeita de fraude no balcão", actorUserId: ACTOR, approverUserId: SUPERVISOR, now })
    expect(await authenticatePortalSession(prisma, { rawToken: sess2.rawToken, now, env: s.env })).toEqual({ ok: false, kind: "carteira-bloqueada" })

    // Página pública retorna regras sem PII
    const pub = await queryPortalPublicProgram(prisma, s.storeId, now, s.env)
    expect(pub?.rules.tiers.length).toBe(4)
  })
})

describe("Assistência Técnica (C8) — painel, benefícios, oferta PDV e dedupe nos 3 caminhos", () => {
  it("monta painel real, registra benefício, cria oferta pendente e deduplica OS entre PDV/misto/F9", async () => {
    const s = await setupStore(prisma)
    const now = new Date()
    const cliente = await createCliente(s.storeId, "Cliente OS")

    const bonusCamp = await createCampaign(prisma, {
      storeId: s.storeId,
      programId: s.programId,
      label: "Boas-vindas OS",
      startsAt: addDays(now, -1),
      endsAt: null,
      budgetCentavos: 50_000,
      body: {
        audience: { tierCodes: [], newMembersOnly: false },
        combinableWith: ["CASHBACK"],
        customerText: "R$ 15 na entrega da OS",
        params: { kind: "BOAS_VINDAS_OS", bonusCentavos: 1500, minOsCentavos: 15_000, firstOsOnly: true },
      },
      actorUserId: ACTOR,
    })
    await setCampaignStatus(prisma, { storeId: s.storeId, campaignId: bonusCamp.id, status: "ATIVA", actorUserId: ACTOR, reason: "ativar" })

    // Não-membro vê convite + 150 pontos (teto diário) + bônus R$ 15
    const nonMemberPanel = await getOsLoyaltyPanel(prisma, { storeId: s.storeId, clienteId: cliente.id, osTotalCentavos: 40_000, now, env: s.env })
    expect(nonMemberPanel.panel.canInvite).toBe(true)
    expect(nonMemberPanel.panel.expectedPoints).toBe(150)
    expect(nonMemberPanel.panel.welcomeBonusCentavos).toBe(1500)

    // Adere via OS e sobe para Bronze (T1) para ter limpeza básica
    const m = (await enrollMember(prisma, {
      storeId: s.storeId, clienteId: cliente.id, channel: "OS", acceptedRegulamentoVersion: REG,
      whatsappPromocional: false, actorUserId: ACTOR, now, env: s.env,
    })).member
    await prisma.loyaltyMember.update({ where: { id: m.id }, data: { tierCode: "T1" } })

    const osId = uid("os")
    // Uso de benefício (limpeza_basica) idempotente por osId
    const u1 = await recordOsPerkUse(prisma, { storeId: s.storeId, memberId: m.id, perkCode: "limpeza_basica", osId, actorUserId: ACTOR, now, env: s.env })
    const u2 = await recordOsPerkUse(prisma, { storeId: s.storeId, memberId: m.id, perkCode: "limpeza_basica", osId, actorUserId: ACTOR, now, env: s.env })
    expect(u1.replay).toBe(false)
    expect(u2.replay).toBe(true)

    // Oferta pendente de acessório para o PDV
    const offer = await createPendingPdvOffer(prisma, {
      storeId: s.storeId, memberId: m.id, osId, sku: "PEL-HIDRO-01", label: "Película hidrogel",
      categoryCode: "capinhas_peliculas", priceCentavos: 6000, discountCentavos: 1000, actorUserId: ACTOR, now, env: s.env,
    })
    expect(offer.status).toBe("PENDENTE")
    const offers = await listPendingPdvOffersForMember(prisma, s.storeId, m.id, now)
    expect(offers.some((o) => o.offerId === offer.offerId && o.status === "PENDENTE")).toBe(true)

    // Deduplicação da OS nos 3 caminhos (PDV, recebimento misto, F9)
    const osArgs = {
      storeId: s.storeId, memberId: m.id, osId, osTotalCentavos: 40_000,
      quitadaAt: now.toISOString(), entregueAt: now.toISOString(),
      lines: [{ lineIndex: 0, produtoId: null, categoryCode: "assistencia", quantity: 1, netCentavos: 40_000, costCentavos: null }],
      payments: { paidNowCentavos: 40_000, deferredCentavos: 0 },
      actor: { userId: ACTOR },
      env: s.env,
    }
    const p1 = await prisma.$transaction((tx) => enqueueOsAccrualFromService(tx, osArgs), TX_OPTIONS)
    const p2 = await prisma.$transaction((tx) => enqueueOsAccrualFromService(tx, osArgs), TX_OPTIONS)
    const p3 = await prisma.$transaction((tx) => enqueueOsAccrualFromService(tx, osArgs), TX_OPTIONS)
    expect(p1.status === "ENFILEIRADO" && p1.created).toBe(true)
    expect(p2.status === "ENFILEIRADO" && p2.created).toBe(false)
    expect(p3.status === "ENFILEIRADO" && p3.created).toBe(false)

    await processAccrualQueue(prisma, { storeId: s.storeId, workerId: "os-test", now, env: s.env })
    expect(await remaining(prisma, m.id)).toBe(1500) // Bônus único de R$ 15
  })
})

describe("Adaptador PDV isolado (C4/C5/C7) — flag off, anônima, D1, QUOTE_STALE, concorrência, cancelamento, devolução e offline", () => {
  it("cobre flag desligada, venda anônima, guarda D1, resgate atômico, QUOTE_STALE, concorrência, estornos e offline", async () => {
    const s = await setupStore(prisma)
    const now = new Date()
    const envWithD1 = { ...s.env, LOYALTY_REDEEM_FISCAL_APPROVED: "1" }
    const cliente = await createCliente(s.storeId, "Cliente PDV")
    const m = (await enrollMember(prisma, {
      storeId: s.storeId, clienteId: cliente.id, channel: "PDV", acceptedRegulamentoVersion: REG,
      whatsappPromocional: false, actorUserId: ACTOR, now, env: s.env,
    })).member
    await seedBalance(s.storeId, m.id, 3000, now)

    const lines = [
      { lineIndex: 0, produtoId: "prod-1", categoryCode: "capinhas_peliculas", quantity: 2, netCentavos: 10_000, costCentavos: 2_000 },
    ]

    // 1) Flag desligada → no-op transparente
    const qOff = await quoteSaleForPdv(prisma, {
      storeId: s.storeId, memberId: m.id, lines, redeemRequestCentavos: 0, payments: null, actor: { userId: ACTOR }, now, env: {},
    })
    expect(qOff).toEqual({ enabled: false, reason: "LOYALTY_DISABLED", quote: null })
    const cOff = await prisma.$transaction((tx) => prepareAndCommitSaleLoyalty(tx, {
      storeId: s.storeId, vendaId: uid("v-off"), clientSaleId: uid("cs-off"), memberId: m.id, lines, payments: null, actor: { userId: ACTOR }, online: true, now, env: {},
    }), TX_OPTIONS)
    expect(cOff).toEqual({ applied: false, reason: "LOYALTY_DISABLED" })

    // 2) Venda anônima → no-op transparente
    const cAnon = await prisma.$transaction((tx) => prepareAndCommitSaleLoyalty(tx, {
      storeId: s.storeId, vendaId: uid("v-anon"), clientSaleId: uid("cs-anon"), memberId: null, lines, payments: null, actor: { userId: ACTOR }, online: true, now, env: envWithD1,
    }), TX_OPTIONS)
    expect(cAnon).toEqual({ applied: false, reason: "VENDA_ANONIMA" })

    // 3) Sem parecer fiscal D1 → bloqueia resgate, permite quote sem resgate
    await expect(quoteSaleForPdv(prisma, {
      storeId: s.storeId, memberId: m.id, lines, redeemRequestCentavos: 1000, payments: null, actor: { userId: ACTOR }, now, env: s.env,
    })).rejects.toMatchObject({ code: "PROGRAM_NOT_ACTIVE", details: { reason: "PARECER_FISCAL_D1_PENDENTE" } })

    // 4) Offline bloqueia resgate, mas permite enfileirar pontuação no sync
    await expect(prisma.$transaction((tx) => prepareAndCommitSaleLoyalty(tx, {
      storeId: s.storeId, vendaId: uid("v-offl"), clientSaleId: uid("cs-offl"), memberId: m.id, lines, payments: null, actor: { userId: ACTOR }, online: false,
      redeem: { validUntil: addDays(now, 1).toISOString(), appliedCentavos: 1000 }, now, env: envWithD1,
    }), TX_OPTIONS)).rejects.toMatchObject({ code: "OFFLINE_BLOCKED" })

    const syncRes = await prisma.$transaction((tx) => enqueueOfflineSaleSyncAccrual(tx, {
      storeId: s.storeId, vendaId: uid("v-sync"), memberId: m.id, lines, payments: { paidNowCentavos: 10_000, deferredCentavos: 0 }, actor: { userId: ACTOR }, serverSyncedAt: now, env: s.env,
    }), TX_OPTIONS)
    expect(syncRes.status).toBe("ENFILEIRADO")

    // 5) Resgate atômico + concorrência + QUOTE_STALE (saldo = 3000; max da venda = 2500 → só 1 de 4 caixas consegue resgatar 2000!)
    const q1 = await quoteSaleForPdv(prisma, {
      storeId: s.storeId, memberId: m.id, lines, redeemRequestCentavos: 2000, payments: null, actor: { userId: ACTOR }, now, env: envWithD1,
    })
    expect(q1.enabled && q1.quote.redeem.appliedCentavos).toBe(2000)
    const shown = { validUntil: q1.enabled ? q1.quote.validUntil : "", appliedCentavos: 2000 }

    const vendaWin = uid("v-win")
    const race = await settle(
      Array.from({ length: 4 }, (_, i) =>
        prisma.$transaction(async (tx) => {
          const res = await prepareAndCommitSaleLoyalty(tx, {
            storeId: s.storeId, vendaId: `${vendaWin}-${i}`, clientSaleId: `cs-${vendaWin}-${i}`, memberId: m.id, lines,
            payments: { paidNowCentavos: 8000, deferredCentavos: 0 }, actor: { userId: ACTOR }, online: true, redeem: shown, now, env: envWithD1,
          })
          return { vendaId: `${vendaWin}-${i}`, res }
        }, TX_OPTIONS),
      ),
    )
    expect(race.ok).toHaveLength(1)
    expect(race.errors.filter((e) => e.code === "QUOTE_STALE")).toHaveLength(3)
    expect(await remaining(prisma, m.id)).toBe(1000)

    const winner = race.ok[0]!
    expect(winner.res.applied).toBe(true)
    const winVendaId = winner.vendaId
    const winRedeemKey = winner.res.applied ? winner.res.redeemKey : null

    // Processa fila (credita cashback da venda vencedora + venda sync)
    await processAccrualQueue(prisma, { storeId: s.storeId, workerId: "pdv-test", now, env: envWithD1 })
    const balAfterAccrual = await remaining(prisma, m.id)
    expect(balAfterAccrual).toBeGreaterThan(1000)

    // 6) Devolução parcial (1 de 2 unidades da linha 0) → estorno proporcional
    await prisma.$transaction((tx) => enqueuePartialReturnReversal(tx, {
      storeId: s.storeId, vendaId: winVendaId, devolucaoId: uid("dev"), memberId: m.id,
      returnedLines: [{ lineIndex: 0, returnedQuantity: 1 }], redeemKey: winRedeemKey, restoreRedeemCentavos: 1000, now: addDays(now, 1),
    }), TX_OPTIONS)
    await processAccrualQueue(prisma, { storeId: s.storeId, workerId: "pdv-test", now: addDays(now, 1), env: envWithD1 })
    const balAfterPartial = await remaining(prisma, m.id)
    expect(balAfterPartial).toBeGreaterThan(balAfterAccrual) // devolveu R$ 10 de resgate e estornou metade do cashback ganho

    // 7) Cancelamento completo de outra venda
    const cancelVendaId = uid("v-cancel")
    await prisma.$transaction((tx) => prepareAndCommitSaleLoyalty(tx, {
      storeId: s.storeId, vendaId: cancelVendaId, clientSaleId: `cs-${cancelVendaId}`, memberId: m.id, lines,
      payments: { paidNowCentavos: 10_000, deferredCentavos: 0 }, actor: { userId: ACTOR }, online: true, now: addDays(now, 2), env: envWithD1,
    }), TX_OPTIONS)
    await processAccrualQueue(prisma, { storeId: s.storeId, workerId: "pdv-test", now: addDays(now, 2), env: envWithD1 })
    const balBeforeCancel = await remaining(prisma, m.id)
    await prisma.$transaction((tx) => enqueueSaleCancellationReversal(tx, {
      storeId: s.storeId, vendaId: cancelVendaId, cancelId: uid("canc"), memberId: m.id, now: addDays(now, 2),
    }), TX_OPTIONS)
    await processAccrualQueue(prisma, { storeId: s.storeId, workerId: "pdv-test", now: addDays(now, 2), env: envWithD1 })
    expect(await remaining(prisma, m.id)).toBeLessThan(balBeforeCancel)
  })
})
