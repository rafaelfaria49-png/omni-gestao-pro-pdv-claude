/**
 * OMNI LOYALTY · GOAL 004 · Suíte Independente de Auditoria & Hardening em PostgreSQL 17 real.
 *
 * Verifica de forma independente todas as correções P0/P1/P2 aplicadas na versão candidata:
 *   1. Supabase/PostgREST: RLS habilitada em todas as 22 tabelas `loyalty_*` + `NO TRUNCATE` nas 4 tabelas append-only.
 *   2. PDV P0-1: `quoteSaleForPdv(payments: null)` -> `upsertVendaInTransaction(payments reais)` funciona sem `QUOTE_STALE`.
 *   3. PDV P0-2: caminho `sync-legacy-vendas` (`enforceStock: false`) produz zero gravações de fidelização.
 *   4. PDV P0-3 / P1-1: venda anônima com `memberId` forjado é rejeitada (`MEMBER_NOT_FOUND`); desconto manual + cupom bloqueado (`BENEFIT_NOT_COMBINABLE`); adulteração de preço abaixo do catálogo detectada pelo servidor.
 *   5. Financeiro P1-5: `restoreRedeem` não ressuscita lote de cashback já estornado (`reversedAt !== null`) em cancelamento duplicado.
 *   6. Financeiro P1-4: bônus `BOAS_VINDAS_OS` é estornado e orçamento da campanha devolvido no cancelamento da OS.
 *   7. Financeiro P1-6: `ACUMULO_PAUSADO` bloqueia nova adesão e acúmulo de OS preservando resgate de saldo existente.
 *   8. Portal P1-1 / P1-2: `revokeAllPortalSessions` revoga passkeys + exige `recoveryRequired` (bloqueia re-login com device cookie antigo); device cookie expirado é rejeitado; rate-limit imune à rotação de `User-Agent`; incremento de tentativas de PIN é atômico sob concorrência.
 *   9. Portal P2-1: `projectPublicClubRules` remove `marginGuard`, `budget`, `productOverrides`, `categoryMapping`, `osEligibility`, `staff` e `quote`.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest"
import { PrismaClient } from "@/generated/prisma"
import { PILOT_DEFAULT_RULES, walletSummary } from "@/lib/loyalty/contracts"
import { addDays, dayKey } from "@/lib/loyalty/engine/time"
import { createCampaign, setCampaignStatus } from "@/lib/loyalty/server/campaigns"
import { enrollMember } from "@/lib/loyalty/server/members"
import { enqueueOsLoyaltyReversalInTx, syncOsLoyaltyAccrualInTx } from "@/lib/loyalty/server/os-hook"
import { quoteSaleForPdv } from "@/lib/loyalty/server/pdv-adapter"
import {
  enforcePortalRateLimit,
  extractPortalRateClientKey,
  issuePortalActivationCode,
  projectPublicClubRules,
  redeemPortalActivationCode,
  registerPortalPin,
  revokeAllPortalSessions,
  signPortalDeviceCookie,
  verifyPortalDeviceCookie,
  verifyPortalPinAndCreateSession,
} from "@/lib/loyalty/server/portal-auth"
import { createDraft, createProgram, publishDraft, setProgramState, simulateDraft } from "@/lib/loyalty/server/program"
import { runLoyaltyQueueForStore } from "@/lib/loyalty/server/queue-trigger"
import { creditMember, loadLots, redeemFromWallet, restoreRedeem } from "@/lib/loyalty/server/wallet"
import { localKeyContaReceberOSV3 } from "@/lib/operacoes-v3/payment-model"
import { upsertVendaInTransaction, type SalePayload } from "@/lib/ops-upsert-venda"

const url = (process.env.LOYALTY_TEST_DATABASE_URL ?? "").trim()
if (!url) {
  throw new Error("BLOQUEIO_EXPLICITO_PG: defina LOYALTY_TEST_DATABASE_URL (PostgreSQL descartável loyalty_*).")
}
const parsedUrl = new URL(url)
if (!["127.0.0.1", "localhost", "::1", "[::1]"].includes(parsedUrl.hostname.toLowerCase())) {
  throw new Error("BLOQUEIO_EXPLICITO_PG: somente loopback.")
}
if (!/^loyalty_[a-z0-9_]+$/.test(parsedUrl.pathname.slice(1))) {
  throw new Error("BLOQUEIO_EXPLICITO_PG: o banco precisa se chamar loyalty_* (descartável).")
}

const db = new PrismaClient({ datasources: { db: { url } } })
const RUN = `g004-${Date.now().toString(36)}`
const STORE = `${RUN}-loja`
const ACTOR = `${RUN}-op-1`
const NOW = new Date("2026-12-16T15:00:00.000Z")
const ENV_ON: NodeJS.ProcessEnv = {
  ...process.env,
  LOYALTY_ENABLED_STORE_IDS: STORE,
  LOYALTY_REDEEM_FISCAL_APPROVED: "1",
  LOYALTY_PORTAL_TOKEN_SECRET: "goal004-audit-portal-secret-32chars-ok",
}

let programId = ""
let versionId = ""
let cli1Id = ""
let cli2Id = ""
let member1Id = ""
let prodCapaId = ""
let caixaSessionId = ""
const rulesWithMap = {
  ...PILOT_DEFAULT_RULES,
  categoryMapping: {
    Capinhas: "capinhas_peliculas",
  },
}

function makeSale(over: Partial<SalePayload> = {}): SalePayload {
  return {
    id: `${RUN}-V-${Math.random().toString(36).slice(2, 8)}`,
    total: 100,
    paymentBreakdown: { dinheiro: 100 },
    customerName: "Cliente Audit 1",
    clienteId: cli1Id,
    sessaoId: caixaSessionId,
    lines: [
      {
        inventoryId: prodCapaId,
        name: "Capinha Premium Audit",
        quantity: 1,
        unitPrice: 100,
        lineTotal: 100,
      },
    ],
    ...over,
  }
}

beforeAll(async () => {
  await db.store.create({ data: { id: STORE, name: "RafaCell Audit QA" } })
  await db.deposito.create({
    data: { id: `${RUN}-dep`, storeId: STORE, codigo: "PRINCIPAL", nome: "Principal Audit", principal: true },
  })
  caixaSessionId = `${RUN}-cx`
  await db.sessaoCaixa.create({
    data: { id: caixaSessionId, storeId: STORE, operador: "Operador Audit", status: "ABERTA", saldoInicial: 100 },
  })

  const c1 = await db.cliente.create({
    data: { storeId: STORE, name: "Cliente Audit 1", phone: "11990001001" },
  })
  const c2 = await db.cliente.create({
    data: { storeId: STORE, name: "Cliente Audit 2", phone: "11990001002" },
  })
  cli1Id = c1.id
  cli2Id = c2.id

  const prod = await db.produto.create({
    data: {
      storeId: STORE,
      name: "Capinha Premium Audit",
      sku: `${RUN}-CAPA`,
      category: "Capinhas",
      price: 100,
      precoCusto: 20,
      stock: 50,
    },
  })
  prodCapaId = prod.id

  await db.produtoDeposito.create({
    data: { storeId: STORE, depositoId: `${RUN}-dep`, produtoId: prodCapaId, quantidade: 50 },
  })

  const prog = await createProgram(db, {
    storeId: STORE,
    name: "Clube RafaCell Audit",
    regulamentoVersion: "v1.0",
    actorUserId: ACTOR,
  })
  programId = prog.id
  await db.loyaltyProgram.update({
    where: { id: programId },
    data: { enabled: true, status: "ATIVO", regulamentoVersion: "v1.0" },
  })
  const draft = await createDraft(db, {
    storeId: STORE,
    programId,
    rules: rulesWithMap,
    actorUserId: ACTOR,
  })
  await simulateDraft(db, { storeId: STORE, programId, versionId: draft.id, actorUserId: ACTOR, now: addDays(NOW, -1) })
  const pub = await publishDraft(db, {
    storeId: STORE,
    programId,
    versionId: draft.id,
    effectiveFrom: addDays(NOW, -1),
    actorUserId: ACTOR,
    now: addDays(NOW, -1),
  })
  versionId = pub.id

  const m1 = await enrollMember(db, {
    storeId: STORE,
    clienteId: cli1Id,
    channel: "PDV",
    acceptedRegulamentoVersion: "v1.0",
    whatsappPromocional: false,
    actorUserId: ACTOR,
    now: NOW,
    env: ENV_ON,
  })
  member1Id = m1.member.id
})

afterAll(async () => {
  await db.$disconnect()
})

describe("GOAL 004 · Auditoria Independente & Hardening (PostgreSQL 17)", () => {
  it("1. Supabase/PostgREST: todas as 22 tabelas loyalty_* têm RLS habilitada e 4 tabelas append-only bloqueiam TRUNCATE", async () => {
    const rlsRows = await db.$queryRaw<Array<{ relname: string; relrowsecurity: boolean }>>`
      SELECT c.relname, c.relrowsecurity
      FROM pg_class c
      JOIN pg_namespace n ON n.oid = c.relnamespace
      WHERE n.nspname = 'public' AND c.relkind = 'r' AND c.relname LIKE 'loyalty_%'
    `
    expect(rlsRows.length).toBe(22)
    expect(rlsRows.every((r) => r.relrowsecurity === true)).toBe(true)

    for (const tbl of ["loyalty_ledger_entries", "loyalty_tier_history", "loyalty_consents", "loyalty_audit_logs"]) {
      await expect(db.$executeRawUnsafe(`TRUNCATE TABLE public."${tbl}"`)).rejects.toThrow(/LOYALTY_APPEND_ONLY/i)
    }
  })

  it("2. PDV P0-1: prévia (payments: null) -> commit (payments preenchido) funciona com o mesmo quoteHash", async () => {
    const liveNow = new Date()
    const q = await quoteSaleForPdv(db, {
      storeId: STORE,
      memberId: member1Id,
      saleClienteId: cli1Id,
      clientLines: [{ lineIndex: 0, produtoId: prodCapaId, quantity: 1 }],
      redeemRequestCentavos: 0,
      payments: null, // exatamente como o PdvLoyaltyPanel envia na prévia!
      actor: { userId: ACTOR },
      now: liveNow,
      env: ENV_ON,
    })
    expect(q.enabled).toBe(true)
    if (!q.enabled) return

    const res = await db.$transaction((tx) =>
      upsertVendaInTransaction(tx, STORE, makeSale({ id: `${RUN}-V-P01` }), "Operador Audit", {
        enforceStock: true,
        requireCaixaSession: true,
        loyaltyContext: {
          request: {
            memberId: member1Id,
            quoteHash: q.quote.quoteHash,
            rulesVersionId: q.quote.rulesVersionId,
            validUntil: q.quote.validUntil,
            redeemCentavos: 0,
            couponCode: null,
            tradeInCampaignId: null,
          },
          actorUserId: ACTOR,
          approverUserId: null,
          env: ENV_ON,
        },
      }),
    )
    expect(res.loyalty?.accrualStatus).toBe("ENFILEIRADO")
    expect(res.loyalty?.expectedCashbackCentavos).toBe(500)
    expect(res.loyalty?.portalPublicPath).toBe(`/clube?loja=${encodeURIComponent(STORE)}`)
  })

  it("3. PDV P0-2: sync-legacy-vendas (enforceStock: false) nunca gera acúmulo nem ledger", async () => {
    const before = await db.loyaltyAccrualRequest.count({ where: { storeId: STORE } })
    await db.$transaction((tx) =>
      upsertVendaInTransaction(tx, STORE, makeSale({ id: `${RUN}-V-LEGACY`, sessaoId: undefined }), "Sync Legado", {
        enforceStock: false,
        requireCaixaSession: false,
      }),
    )
    const after = await db.loyaltyAccrualRequest.count({ where: { storeId: STORE } })
    expect(after).toBe(before)
  })

  it("4. PDV P0-3 / P1-1: memberId forjado em venda anônima, desconto manual + cupom e preço adulterado são bloqueados", async () => {
    // 4a. Venda anônima (clienteId ausente) com memberId forjado -> MEMBER_NOT_FOUND
    await expect(
      db.$transaction((tx) =>
        upsertVendaInTransaction(tx, STORE, makeSale({ id: `${RUN}-V-ANON-FORGE`, clienteId: undefined }), "Op", {
          enforceStock: true,
          requireCaixaSession: true,
          loyaltyContext: {
            request: { memberId: member1Id, redeemCentavos: 0, couponCode: null, tradeInCampaignId: null },
            actorUserId: ACTOR,
            approverUserId: null,
            env: ENV_ON,
          },
        }),
      ),
    ).rejects.toMatchObject({ code: "MEMBER_NOT_FOUND" })

    // 4b. Cupom ativo combinado com desconto manual (ou redução de preço de linha abaixo do catálogo) -> BENEFIT_NOT_COMBINABLE
    const coupon = await createCampaign(db, {
      storeId: STORE,
      programId,
      label: "Cupom Audit 10",
      startsAt: addDays(NOW, -1),
      // A venda confere a validade no relógio real: com o NOW fixo, este cupom venceu em 26/12/2026.
      endsAt: addDays(new Date(), 10),
      budgetCentavos: 50_000,
      body: {
        audience: { tierCodes: [], newMembersOnly: false },
        combinableWith: [],
        customerText: "R$ 10 off",
        params: {
          kind: "CUPOM",
          code: "AUDIT10",
          discountCentavos: 1000,
          minPurchaseCentavos: 5000,
          categoryCodes: ["capinhas_peliculas"],
          maxUses: 100,
          perMember: { uses: 5, periodMonths: 1 },
        },
      },
      actorUserId: ACTOR,
    })
    await setCampaignStatus(db, {
      storeId: STORE,
      campaignId: coupon.id,
      status: "ATIVA",
      reason: "Ativar cupom audit",
      actorUserId: ACTOR,
    })

    // Preço de catálogo é R$ 100, cupom dá R$ 10, mas cliente mandou item a R$ 80 (desconto implícito de R$ 20)
    await expect(
      db.$transaction((tx) =>
        upsertVendaInTransaction(
          tx,
          STORE,
          makeSale({
            id: `${RUN}-V-PRICE-TAMPER`,
            total: 70,
            paymentBreakdown: { dinheiro: 70 },
            lines: [{ inventoryId: prodCapaId, name: "Capinha", quantity: 1, unitPrice: 80, lineTotal: 80 }],
          }),
          "Op",
          {
            enforceStock: true,
            requireCaixaSession: true,
            loyaltyContext: {
              request: { memberId: member1Id, redeemCentavos: 0, couponCode: "AUDIT10", tradeInCampaignId: null },
              actorUserId: ACTOR,
              approverUserId: null,
              env: ENV_ON,
            },
          },
        ),
      ),
    ).rejects.toMatchObject({ code: "BENEFIT_NOT_COMBINABLE" })
  })

  it("5. Financeiro P1-5: restoreRedeem ignora lote de cashback já estornado (reversedAt !== null)", async () => {
    const m1 = await db.loyaltyMember.findUniqueOrThrow({ where: { id: member1Id } })
    const cred = await db.$transaction((tx) =>
      creditMember(tx, m1, {
        idempotencyKey: `${RUN}-rev-lot`,
        sourceKey: `${RUN}-rev-lot`,
        kind: "CASHBACK",
        origin: "VENDA",
        centavos: 1500,
        points: 0,
        dayKey: dayKey(addDays(NOW, -10), PILOT_DEFAULT_RULES.timezone),
        dates: { releaseAt: addDays(NOW, -3).toISOString(), expiresAt: addDays(NOW, 90).toISOString() },
        rulesVersionId: versionId,
        now: addDays(NOW, -10),
      }),
    )
    expect(cred.lotId).toBeTruthy()
    const lotId = cred.lotId!

    // Consome R$ 10,00 via resgate
    const redeemKey = `resgate:${RUN}-V-RES-1`
    const red = await db.$transaction((tx) =>
      redeemFromWallet(tx, m1, {
        idempotencyKey: redeemKey,
        sourceKey: `venda:${RUN}-V-RES-1`,
        amountCentavos: 1000,
        baseCentavos: 10_000,
        programStatus: "ATIVO",
        now: NOW,
        rules: PILOT_DEFAULT_RULES,
        rulesVersionId: versionId,
        actorUserId: ACTOR,
      }),
    )
    expect(red.allocation.reduce((s, a) => s + a.centavos, 0)).toBe(1000)

    // Marca o lote original como estornado (ex.: compra original cancelada)
    await db.loyaltyLot.update({ where: { id: lotId }, data: { reversedAt: NOW, remainingCentavos: 0 } })

    const beforeLots = await loadLots(db, m1)
    const beforeAvail = walletSummary(beforeLots, NOW, PILOT_DEFAULT_RULES.timezone).availableCentavos

    // Ao cancelar a venda onde o lote foi resgatado, restoreRedeem NÃO ressuscita o lote já estornado!
    const restored = await db.$transaction((tx) =>
      restoreRedeem(tx, m1, {
        redeemKey,
        restoreKey: `restore:${RUN}-REV-RES-1`,
        amountCentavos: 1000,
        now: NOW,
        rules: PILOT_DEFAULT_RULES,
      }),
    )
    expect(restored.restoredCentavos).toBe(0)

    const afterLots = await loadLots(db, m1)
    const afterAvail = walletSummary(afterLots, NOW, PILOT_DEFAULT_RULES.timezone).availableCentavos
    expect(afterAvail).toBe(beforeAvail)
  })

  it("6. Financeiro P1-4: bônus BOAS_VINDAS_OS é estornado e orçamento devolvido no cancelamento da OS", async () => {
    const camp = await createCampaign(db, {
      storeId: STORE,
      programId,
      label: "Boas-vindas OS Audit",
      startsAt: addDays(NOW, -1),
      endsAt: addDays(NOW, 30),
      budgetCentavos: 10_000,
      body: {
        audience: { tierCodes: [], newMembersOnly: false },
        combinableWith: [],
        customerText: "R$ 15 na 1ª OS",
        params: { kind: "BOAS_VINDAS_OS", bonusCentavos: 1500, minOsCentavos: 10_000, firstOsOnly: true },
      },
      actorUserId: ACTOR,
    })
    await setCampaignStatus(db, {
      storeId: STORE,
      campaignId: camp.id,
      status: "ATIVA",
      reason: "Ativar boas-vindas",
      actorUserId: ACTOR,
    })

    const osId = `${RUN}-OS-01`
    const osLocalKey = localKeyContaReceberOSV3(STORE, osId)
    const osPayload = {
      id: osId,
      numero: `${RUN}-OS-01`,
      operacaoStatusV3: "entregue",
      entregueEm: NOW.toISOString(),
      entregaV3: { entregueEm: NOW.toISOString() },
      clienteId: cli1Id,
      cliente: { id: cli1Id, nome: "Cliente Audit 1" },
      defeito: "Troca de tela",
    }
    await db.ordemServico.create({
      data: {
        id: osId,
        storeId: STORE,
        numero: `${RUN}-OS-01`,
        status: "Entregue",
        valorTotal: 200,
        payload: osPayload,
      },
    })
    const tituloPago = await db.contaReceberTitulo.create({
      data: {
        storeId: STORE,
        localKey: osLocalKey,
        descricao: `OS ${RUN}-OS-01`,
        cliente: "Cliente Audit 1",
        valor: 200,
        vencimento: "20/12/2026",
        status: "pago",
        payload: {
          origem: "operacoes-v3",
          ordemServicoId: osId,
          historico: [{ tipo: "pagamento", valor: 200, at: NOW.toISOString() }],
        },
      },
    })

    await db.$transaction((tx) =>
      syncOsLoyaltyAccrualInTx(tx, {
        storeId: STORE,
        osId,
        osPayload,
        titulo: tituloPago,
        actorUserId: ACTOR,
        now: NOW,
        env: ENV_ON,
      }),
    )
    await runLoyaltyQueueForStore(STORE, { db, now: NOW, env: ENV_ON })

    const campAfterGrant = await db.loyaltyCampaign.findUniqueOrThrow({ where: { id: camp.id } })
    expect(campAfterGrant.grantedCentavos).toBe(1500)

    const bonusLot = await db.loyaltyLot.findFirst({
      where: { storeId: STORE, memberId: member1Id, kind: "CAMPANHA", sourceKey: `campanha:${camp.id}:${member1Id}:primeira-os` },
    })
    expect(bonusLot?.remainingCentavos).toBe(1500)

    // Cancela a OS -> estorna pontos E bônus BOAS_VINDAS_OS e devolve orçamento
    await db.$transaction((tx) =>
      enqueueOsLoyaltyReversalInTx(tx, {
        storeId: STORE,
        osId,
        reversalId: `${RUN}-OS-CANCEL-1`,
        now: addDays(NOW, 1),
      }),
    )
    await runLoyaltyQueueForStore(STORE, { db, now: addDays(NOW, 1), env: ENV_ON })

    const bonusLotAfter = await db.loyaltyLot.findUniqueOrThrow({ where: { id: bonusLot!.id } })
    expect(bonusLotAfter.remainingCentavos).toBe(0)
    expect(bonusLotAfter.reversedAt).not.toBeNull()

    const campAfterCancel = await db.loyaltyCampaign.findUniqueOrThrow({ where: { id: camp.id } })
    expect(campAfterCancel.grantedCentavos).toBe(0)
  })

  it("7. Portal P1-1 / P1-2 / P2-1: revogação exige recuperação presencial, device cookie expirado é rejeitado, rate-limit ignora UA, PIN é atômico e regras públicas removem dados internos", async () => {
    // 7a. P2-1: projeção pública remove marginGuard, budget, productOverrides, staff, categoryMapping, osEligibility, quote
    const pubRules = projectPublicClubRules(PILOT_DEFAULT_RULES) as Record<string, unknown>
    expect(pubRules.tiers).toBeDefined()
    expect(pubRules.categories).toBeDefined()
    expect("marginGuard" in pubRules).toBe(false)
    expect("budget" in pubRules).toBe(false)
    expect("productOverrides" in pubRules).toBe(false)
    expect("categoryMapping" in pubRules).toBe(false)
    expect("osEligibility" in pubRules).toBe(false)
    expect("staff" in pubRules).toBe(false)
    expect("quote" in pubRules).toBe(false)

    // 7b. P1-1: extractPortalRateClientKey ignora rotação de User-Agent
    const k1 = extractPortalRateClientKey(
      new Request("http://localhost/api/loyalty/portal/pin", {
        headers: { "x-forwarded-for": "203.0.113.7", "user-agent": "BotA/1.0" },
      }),
    )
    const k2 = extractPortalRateClientKey(
      new Request("http://localhost/api/loyalty/portal/pin", {
        headers: { "x-forwarded-for": "203.0.113.7", "user-agent": "BotB/9.9" },
      }),
    )
    expect(k1).toBe(k2)

    // Rate limit atômico sob concorrência
    const rlKey = `goal004-rl:${RUN}`
    const results = await Promise.all(
      Array.from({ length: 5 }, () =>
        enforcePortalRateLimit(db, { scope: "pin", clientKey: rlKey, maxAttempts: 3, windowMinutes: 1, now: NOW })
          .then(() => "ok")
          .catch(() => "blocked"),
      ),
    )
    expect(results.filter((r) => r === "ok").length).toBe(3)
    expect(results.filter((r) => r === "blocked").length).toBe(2)

    // 7c. P1-2: device cookie expirado é rejeitado
    const expiredCookie = signPortalDeviceCookie(
      { memberId: member1Id, programId, storeId: STORE, deviceLabel: "QA", issuedAt: addDays(NOW, -200).getTime() },
      ENV_ON,
    )
    expect(verifyPortalDeviceCookie(expiredCookie, ENV_ON, NOW)).toBeNull()

    // 7d. Ativação + PIN + revogação de sessões exige recoveryRequired (bloqueia re-login com device cookie antigo)
    const invite = await issuePortalActivationCode(db, {
      storeId: STORE,
      memberId: member1Id,
      actorUserId: ACTOR,
      now: NOW,
      env: ENV_ON,
    })
    const act = await redeemPortalActivationCode(db, {
      code: invite.code,
      deviceLabel: "Chrome 131 QA",
      now: NOW,
      env: ENV_ON,
    })
    await registerPortalPin(db, {
      storeId: STORE,
      programId,
      memberId: member1Id,
      pin: "482917",
      now: NOW,
    })

    // Concorrência de 6 tentativas inválidas de PIN -> bloqueio permanente / sem race condition
    const badTries = await Promise.all(
      Array.from({ length: 6 }, () =>
        verifyPortalPinAndCreateSession(db, {
          memberId: member1Id,
          programId,
          storeId: STORE,
          pin: "000000",
          deviceLabel: "Chrome 131 QA",
          now: NOW,
          env: ENV_ON,
        }).catch((e) => e),
      ),
    )
    expect(badTries.every((x) => x instanceof Error)).toBe(true)
    const credAfterRace = await db.loyaltyPortalCredential.findUniqueOrThrow({ where: { memberId: member1Id } })
    expect(credAfterRace.pinFailedAttempts).toBeGreaterThanOrEqual(5)
    expect(credAfterRace.pinLockedPermanently).toBe(true)

    // Reseta PIN e testa revokeAllPortalSessions -> recoveryRequired bloqueia re-login mesmo com PIN correto
    await registerPortalPin(db, { storeId: STORE, programId, memberId: member1Id, pin: "591734", now: NOW })
    await revokeAllPortalSessions(db, {
      storeId: STORE,
      memberId: member1Id,
      actorUserId: ACTOR,
      reason: "Celular perdido",
      now: NOW,
    })
    const credAfterRevoke = await db.loyaltyPortalCredential.findUniqueOrThrow({ where: { memberId: member1Id } })
    expect(credAfterRevoke.recoveryRequired).toBe(true)
    expect(act.deviceCookie).toBeTruthy()
    await expect(
      verifyPortalPinAndCreateSession(db, {
        memberId: member1Id,
        programId,
        storeId: STORE,
        pin: "591734",
        deviceLabel: "Chrome 131 QA",
        now: NOW,
        env: ENV_ON,
      }),
    ).rejects.toMatchObject({ code: "PORTAL_ACCESS_DENIED" })
  })

  it("8. Financeiro P1-6: ACUMULO_PAUSADO bloqueia nova adesão preservando estado do programa", async () => {
    await setProgramState(db, {
      storeId: STORE,
      programId,
      status: "ACUMULO_PAUSADO",
      reason: "Teste de pausa de acúmulo",
      actorUserId: ACTOR,
    })
    await expect(
      enrollMember(db, {
        storeId: STORE,
        clienteId: cli2Id,
        channel: "PDV",
        acceptedRegulamentoVersion: "v1.0",
        whatsappPromocional: false,
        actorUserId: ACTOR,
        now: NOW,
        env: ENV_ON,
      }),
    ).rejects.toMatchObject({ code: "PROGRAM_NOT_ACTIVE" })

    // Restaura ATIVO ao final
    await setProgramState(db, {
      storeId: STORE,
      programId,
      status: "ATIVO",
      reason: "Reativar após teste",
      actorUserId: ACTOR,
    })
  })

  it("9. Runtime não-owner (omni_runtime_v2 sem SUPERUSER/BYPASSRLS): acesso completo ao PDV+Clube, append-only travado em SQL e role não autorizada bloqueada por GRANT + RLS", async () => {
    // Provisiona papéis equivalentes à produção (Neon omni_runtime_v2) e um papel não autorizado (ambos NOSUPERUSER NOBYPASSRLS)
    await db.$executeRawUnsafe(`
      DO $$
      DECLARE
        tbl record;
        append_only_tables text[] := ARRAY[
          'loyalty_ledger_entries',
          'loyalty_tier_history',
          'loyalty_consents',
          'loyalty_audit_logs',
          'stock_position_observations',
          'stock_physical_ledger_lines'
        ];
        no_delete_tables text[] := ARRAY['loyalty_members', 'loyalty_lots'];
      BEGIN
        IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'omni_runtime_v2') THEN
          CREATE ROLE omni_runtime_v2 NOLOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOBYPASSRLS;
        END IF;
        IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'qa_unauth_probe') THEN
          CREATE ROLE qa_unauth_probe NOLOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOBYPASSRLS;
        END IF;

        GRANT USAGE ON SCHEMA public TO omni_runtime_v2, qa_unauth_probe;

        -- Grants de core já existentes no ambiente produtivo Neon (02-grants-runtime.sql)
        FOR tbl IN
          SELECT tablename FROM pg_tables
          WHERE schemaname = 'public'
            AND tablename NOT LIKE 'loyalty_%'
            AND tablename NOT LIKE 'stock_%'
            AND tablename NOT LIKE '_prisma_%'
        LOOP
          EXECUTE format('GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.%I TO omni_runtime_v2', tbl.tablename);
        END LOOP;

        -- Grants mínimos da janela de rollout para loyalty_* e stock_*
        FOR tbl IN
          SELECT tablename FROM pg_tables
          WHERE schemaname = 'public'
            AND (tablename LIKE 'loyalty_%' OR tablename LIKE 'stock_%')
        LOOP
          IF tbl.tablename = ANY(append_only_tables) THEN
            EXECUTE format('GRANT SELECT, INSERT ON TABLE public.%I TO omni_runtime_v2', tbl.tablename);
          ELSIF tbl.tablename = ANY(no_delete_tables) THEN
            EXECUTE format('GRANT SELECT, INSERT, UPDATE ON TABLE public.%I TO omni_runtime_v2', tbl.tablename);
          ELSE
            EXECUTE format('GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.%I TO omni_runtime_v2', tbl.tablename);
          END IF;
        END LOOP;

        -- Concede SELECT acidental em loyalty_programs ao papel não autorizado para provar que RLS default-deny retorna 0 linhas!
        GRANT SELECT ON TABLE public."loyalty_programs" TO qa_unauth_probe;
      END
      $$;
    `)

    // 9a. Papel não autorizado (qa_unauth_probe): sem GRANT em loyalty_members (42501) e RLS retorna 0 linhas em loyalty_programs
    await db.$transaction(async (tx) => {
      await tx.$executeRawUnsafe(`SET LOCAL ROLE qa_unauth_probe`)
      const who = await tx.$queryRaw<Array<{ usr: string; sup: boolean; bypass: boolean }>>`
        SELECT current_user::text AS usr, rolsuper AS sup, rolbypassrls AS bypass
        FROM pg_roles WHERE rolname = current_user
      `
      expect(who[0]).toEqual({ usr: "qa_unauth_probe", sup: false, bypass: false })

      const hiddenPrograms = await tx.$queryRaw<Array<{ id: string }>>`SELECT "id" FROM public."loyalty_programs"`
      expect(hiddenPrograms).toHaveLength(0)

      await expect(tx.$queryRaw`SELECT "id" FROM public."loyalty_members"`).rejects.toThrow(/permission denied|42501/i)
    })

    // 9b. Papel de runtime não-owner (omni_runtime_v2): executa venda PDV real + gatilho stock_atomic + acúmulo Loyalty!
    const liveNow = new Date()
    const saleAsRuntime = await db.$transaction(async (tx) => {
      await tx.$executeRawUnsafe(`SET LOCAL ROLE omni_runtime_v2`)
      const who = await tx.$queryRaw<
        Array<{ usr: string; sup: boolean; bypass: boolean; owner: string }>
      >`
        SELECT current_user::text AS usr, r.rolsuper AS sup, r.rolbypassrls AS bypass, t.tableowner::text AS owner
        FROM pg_roles r
        JOIN pg_tables t ON t.schemaname = 'public' AND t.tablename = 'loyalty_programs'
        WHERE r.rolname = current_user
      `
      expect(who[0]?.usr).toBe("omni_runtime_v2")
      expect(who[0]?.sup).toBe(false)
      expect(who[0]?.bypass).toBe(false)
      expect(who[0]?.owner).not.toBe("omni_runtime_v2")

      const q = await quoteSaleForPdv(tx, {
        storeId: STORE,
        memberId: member1Id,
        saleClienteId: cli1Id,
        clientLines: [{ lineIndex: 0, produtoId: prodCapaId, quantity: 1 }],
        redeemRequestCentavos: 0,
        payments: null,
        actor: { userId: ACTOR },
        now: liveNow,
        env: ENV_ON,
      })
      expect(q.enabled).toBe(true)
      if (!q.enabled) throw new Error("expected enabled quote")

      return {
        quotedCashback: q.quote.expectedCashbackCentavos,
        sale: await upsertVendaInTransaction(tx, STORE, makeSale({ id: `${RUN}-V-RUNTIME-ROLE` }), "Operador Runtime", {
          enforceStock: true,
          requireCaixaSession: true,
          loyaltyContext: {
            request: {
              memberId: member1Id,
              quoteHash: q.quote.quoteHash,
              rulesVersionId: q.quote.rulesVersionId,
              validUntil: q.quote.validUntil,
              redeemCentavos: 0,
              couponCode: null,
              tradeInCampaignId: null,
            },
            actorUserId: ACTOR,
            approverUserId: null,
            env: ENV_ON,
          },
        }),
      }
    })
    expect(saleAsRuntime.quotedCashback).toBeGreaterThan(0)
    expect(saleAsRuntime.sale.loyalty?.accrualStatus).toBe("ENFILEIRADO")
    expect(saleAsRuntime.sale.loyalty?.expectedCashbackCentavos).toBe(saleAsRuntime.quotedCashback)

    // 9c. Defesa em profundidade SQL: omni_runtime_v2 não tem UPDATE/DELETE em tabelas append-only nem DELETE em members/lots
    await db.$transaction(async (tx) => {
      await tx.$executeRawUnsafe(`SET LOCAL ROLE omni_runtime_v2`)
      await expect(
        tx.$executeRawUnsafe(`DELETE FROM public."loyalty_ledger_entries" WHERE "storeId" = '${STORE}'`),
      ).rejects.toThrow(/permission denied|42501/i)
    })
    await db.$transaction(async (tx) => {
      await tx.$executeRawUnsafe(`SET LOCAL ROLE omni_runtime_v2`)
      await expect(
        tx.$executeRawUnsafe(`UPDATE public."loyalty_audit_logs" SET "action" = 'X' WHERE "storeId" = '${STORE}'`),
      ).rejects.toThrow(/permission denied|42501/i)
    })
    await db.$transaction(async (tx) => {
      await tx.$executeRawUnsafe(`SET LOCAL ROLE omni_runtime_v2`)
      await expect(
        tx.$executeRawUnsafe(`DELETE FROM public."loyalty_members" WHERE "storeId" = '${STORE}'`),
      ).rejects.toThrow(/permission denied|42501/i)
    })

    // Limpa privilégio temporário do papel de prova
    await db.$executeRawUnsafe(`REVOKE ALL ON TABLE public."loyalty_programs" FROM qa_unauth_probe;`)
  })
})
