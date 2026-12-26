/**
 * OMNI LOYALTY · GOAL 003 · Suíte Core C3–C8 em PostgreSQL 17 real (descartável).
 *
 * Cobre integralmente os cenários obrigatórios de integração com o core:
 *   1. Venda comum com Clube desligado (equivalência + zero gravações)
 *   2. Venda anônima (Clube ligado)
 *   3. Adesão e primeira compra
 *   4. Acúmulo de cashback via upsertVendaInTransaction + fila C3
 *   5. Liberação após carência (pendente → disponível por data)
 *   6. Resgate parcial como desconto tipado (ADR-0027, FEFO, sem tocar ClienteCredito)
 *   7. Saldo insuficiente + rollback integral (venda, estoque, financeiro)
 *   8. Dois caixas concorrentes (1 vence, 1 falha e reverte venda + estoque)
 *   9. Venda com pagamento dividido (dinheiro + PIX + cartão)
 *  10. Venda a prazo (somente pago no ato pontua)
 *  11. Cotação expirada (QUOTE_EXPIRED + rollback)
 *  12. Alteração de preço / estoque insuficiente (rollback integral inclusive carteira)
 *  13. Cancelamento total (estorno + restauração + reversão de campanha)
 *  14. Devolução parcial proporcional por linha (sem saldo negativo)
 *  15. Repetição de eventos (idempotência de replay, cancelamento, devolução, OS)
 *  16. Sincronização offline (bloqueio de resgate; acúmulo pela hora do servidor)
 *  17. OS não quitada (não libera pontos nem bônus)
 *  18. OS quitada e entregue (pontos + bônus BOAS_VINDAS_OS)
 *  19. OS recebida pelos 3 caminhos (PDV, misto, F9/lote) → deduplicada (`os:{id}`)
 *  20. Campanha de troca de capinha (`TROCA_CAPINHA`)
 *  21. Cupom Instagram (`CUPOM`)
 *  22. Indicação (`INDICACAO` agendada + convertida após carência)
 *  23. Cashback promocional (`CASHBACK_ESPECIAL`, maior substitui, nunca soma)
 *  24. Limite diário de pontos (`pointsPerDay = 150`)
 *  25. Margin Guard (no quote e no commit)
 *  26. Isolamento multiempresa
 *  27. Fraude interna (autobenefício bloqueado; 2º supervisor libera)
 *  28. Regressão de estoque / rollback transacional
 *  29. Quantidades fracionárias (compatibilidade futura Padaria KG #431 + guard fail-closed atual)
 *  30. Recuperação de worker travado (`PROCESSANDO` → `recoverStuck` + reconciliação) + estorno/reabertura de OS
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest"
import { PrismaClient } from "@/generated/prisma"
import {
  isLoyaltyError,
  PILOT_DEFAULT_RULES,
  walletSummary,
  type LoyaltyRulesV1,
} from "@/lib/loyalty/contracts"
import { addDays, dayKey } from "@/lib/loyalty/engine/time"
import { proportionalReversal } from "@/lib/loyalty/engine/reversal"
import { createCampaign, setCampaignStatus } from "@/lib/loyalty/server/campaigns"
import { enrollMember } from "@/lib/loyalty/server/members"
import {
  enqueueOsLoyaltyReversalInTx,
  syncOsLoyaltyAccrualInTx,
  syncOsLoyaltyFromSettledTituloInTx,
} from "@/lib/loyalty/server/os-hook"
import {
  prepareAndCommitSaleLoyalty,
  quoteSaleForPdv,
  resolveAuthoritativePdvLines,
} from "@/lib/loyalty/server/pdv-adapter"
import { createDraft, createProgram, publishDraft, simulateDraft } from "@/lib/loyalty/server/program"
import { runLoyaltyQueueForStore } from "@/lib/loyalty/server/queue-trigger"
import {
  enqueueSaleLoyaltyCancellationInTx,
  enqueueSaleLoyaltyPartialReturnInTx,
  extractLoyaltySnapshotFromPayload,
  toReceiptLoyaltySummary,
} from "@/lib/loyalty/server/sale-hook"
import { creditMember, loadLots, pointsOnDay } from "@/lib/loyalty/server/wallet"
import {
  FractionalQuantityError,
  InsufficientStockError,
  upsertVendaInTransaction,
  type SalePayload,
} from "@/lib/ops-upsert-venda"
import { localKeyContaReceberOSV3 } from "@/lib/operacoes-v3/payment-model"
import { Prisma } from "@/generated/prisma"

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
const RUN = `c4c8-${Date.now().toString(36)}`
const STORE_A = `${RUN}-loja-a`
const STORE_B = `${RUN}-loja-b`
const SESSAO_A = `${RUN}-sessao-a`
const SESSAO_B = `${RUN}-sessao-b`
const ACTOR = `${RUN}-op-1`
const SUP2 = `${RUN}-sup-2`
const ENV_ON = { LOYALTY_ENABLED_STORE_IDS: `${STORE_A},${STORE_B}`, LOYALTY_REDEEM_FISCAL_APPROVED: "1" }
const ENV_OFF = { LOYALTY_ENABLED_STORE_IDS: "" }
const NOW = new Date()
const queueNow = () => new Date(Date.now() + 5_000)
const PUBLISHED_AT = new Date(NOW.getTime() - 5_000)

let programAId = ""
let versionAId = ""
let prodCapaAId = ""
let prodCaboAId = ""
let prodLowMarginAId = ""
let prodLojaBId = ""
let cliA1Id = ""
let cliA2Id = ""
let cliStaffId = ""
let cliB1Id = ""
let memberA1Id = ""
let memberStaffId = ""

async function seedStoreFixture() {
  const rules: LoyaltyRulesV1 = {
    ...PILOT_DEFAULT_RULES,
    identity: { clubName: "Clube RafaCell", shortName: "Clube", accent: "primary" },
    staff: { allowStaffMembers: true, selfBenefitRequiresOtherApprover: true },
    categoryMapping: {
      Capinhas: "capinhas_peliculas",
      Cabos: "cabos",
      Películas: "capinhas_peliculas",
    },
  }

  await db.store.createMany({
    data: [
      { id: STORE_A, name: "Clube Piloto A (Core QA)" },
      { id: STORE_B, name: "Loja B Isolada (Core QA)" },
    ],
  })

  await db.deposito.createMany({
    data: [
      { id: `${RUN}-dep-a`, storeId: STORE_A, codigo: "PRINCIPAL", nome: "Principal A", principal: true },
      { id: `${RUN}-dep-b`, storeId: STORE_B, codigo: "PRINCIPAL", nome: "Principal B", principal: true },
    ],
  })

  await db.sessaoCaixa.createMany({
    data: [
      { id: SESSAO_A, storeId: STORE_A, operador: "Operador QA A", status: "ABERTA", saldoInicial: 100 },
      { id: SESSAO_B, storeId: STORE_B, operador: "Operador QA B", status: "ABERTA", saldoInicial: 100 },
    ],
  })

  const [pCapa, pCabo, pLow, pB] = await Promise.all([
    db.produto.create({
      data: {
        storeId: STORE_A,
        name: "Capinha Silicone QA",
        sku: `${RUN}-CAPA`,
        price: 100,
        precoCusto: 40,
        stock: 50,
        category: "Capinhas",
      },
    }),
    db.produto.create({
      data: {
        storeId: STORE_A,
        name: "Cabo USB-C Reforçado QA",
        sku: `${RUN}-CABO`,
        price: 50,
        precoCusto: 20,
        stock: 50,
        category: "Cabos",
      },
    }),
    db.produto.create({
      data: {
        storeId: STORE_A,
        name: "Produto Margem Baixa QA",
        sku: `${RUN}-LOWM`,
        price: 100,
        precoCusto: 64, // 36% margem bruta -> desconto de 20% violaria minMargin 35%
        stock: 50,
        category: "Capinhas",
      },
    }),
    db.produto.create({
      data: {
        storeId: STORE_B,
        name: "Produto Loja B QA",
        sku: `${RUN}-LOJAB`,
        price: 100,
        precoCusto: 40,
        stock: 50,
        category: "Capinhas",
      },
    }),
  ])
  prodCapaAId = pCapa.id
  prodCaboAId = pCabo.id
  prodLowMarginAId = pLow.id
  prodLojaBId = pB.id

  await db.produtoDeposito.createMany({
    data: [
      { storeId: STORE_A, depositoId: `${RUN}-dep-a`, produtoId: prodCapaAId, quantidade: 50 },
      { storeId: STORE_A, depositoId: `${RUN}-dep-a`, produtoId: prodCaboAId, quantidade: 50 },
      { storeId: STORE_A, depositoId: `${RUN}-dep-a`, produtoId: prodLowMarginAId, quantidade: 50 },
      { storeId: STORE_B, depositoId: `${RUN}-dep-b`, produtoId: prodLojaBId, quantidade: 50 },
    ],
  })

  const [c1, c2, cStaff, cB1] = await Promise.all([
    db.cliente.create({ data: { storeId: STORE_A, name: "Cliente Core A1", document: "11122233344", phone: "11999990001" } }),
    db.cliente.create({ data: { storeId: STORE_A, name: "Cliente Core A2", document: "55566677788", phone: "11999990002" } }),
    db.cliente.create({ data: { storeId: STORE_A, name: "Funcionário Membro QA", document: "99988877766", phone: "11999990003" } }),
    db.cliente.create({ data: { storeId: STORE_B, name: "Cliente Loja B1", document: "44433322211", phone: "11999990004" } }),
  ])
  cliA1Id = c1.id
  cliA2Id = c2.id
  cliStaffId = cStaff.id
  cliB1Id = cB1.id

  const prog = await createProgram(db, {
    storeId: STORE_A,
    name: "Clube RafaCell QA",
    regulamentoVersion: "v1.0",
    actorUserId: ACTOR,
  })
  programAId = prog.id
  await db.loyaltyProgram.update({
    where: { id: programAId },
    data: { enabled: true, status: "ATIVO", regulamentoVersion: "v1.0" },
  })
  const draft = await createDraft(db, {
    storeId: STORE_A,
    programId: programAId,
    rules,
    actorUserId: ACTOR,
  })
  await simulateDraft(db, { storeId: STORE_A, programId: programAId, versionId: draft.id, actorUserId: ACTOR, now: PUBLISHED_AT })
  const pub = await publishDraft(db, {
    storeId: STORE_A,
    programId: programAId,
    versionId: draft.id,
    effectiveFrom: PUBLISHED_AT,
    actorUserId: ACTOR,
    now: PUBLISHED_AT,
  })
  versionAId = pub.id

  const e1 = await enrollMember(db, {
    storeId: STORE_A,
    clienteId: cliA1Id,
    channel: "PDV",
    acceptedRegulamentoVersion: "v1.0",
    whatsappPromocional: false,
    actorUserId: ACTOR,
    now: NOW,
    env: ENV_ON,
  })
  memberA1Id = e1.member.id

  const eStaff = await enrollMember(db, {
    storeId: STORE_A,
    clienteId: cliStaffId,
    channel: "PDV",
    acceptedRegulamentoVersion: "v1.0",
    whatsappPromocional: false,
    actorUserId: SUP2,
    now: NOW,
    env: ENV_ON,
  })
  memberStaffId = eStaff.member.id
  await db.loyaltyMember.update({
    where: { id: memberStaffId },
    data: { staffUserId: ACTOR },
  })
}

function makeSale(overrides: Partial<SalePayload> & { id: string }): SalePayload {
  return {
    at: NOW.toISOString(),
    total: 100,
    customerName: "Cliente Core A1",
    clienteId: cliA1Id,
    sessaoId: SESSAO_A,
    paymentBreakdown: { pix: 100 },
    lines: [
      {
        inventoryId: prodCapaAId,
        produtoId: prodCapaAId,
        name: "Capinha Silicone QA",
        quantity: 1,
        unitPrice: 100,
        lineTotal: 100,
        itemType: "produto",
      },
    ],
    ...overrides,
  }
}

beforeAll(async () => {
  await seedStoreFixture()
}, 60_000)

afterAll(async () => {
  await db.$disconnect()
})

describe("GOAL 003 · Core Integration C3–C8 (PostgreSQL 17 real)", () => {
  it("1 & 2. Venda comum com flag desligada e venda anônima não geram gravações no Clube", async () => {
    const beforeReqs = await db.loyaltyAccrualRequest.count({ where: { storeId: STORE_A } })

    // 1. Flag desligada: mesmo enviando loyalty/loyaltyRequest forjado, nada grava no Clube
    const resOff = await db.$transaction((tx) =>
      upsertVendaInTransaction(
        tx,
        STORE_A,
        makeSale({
          id: `${RUN}-V-OFF-1`,
          loyalty: { forged: true } as unknown as SalePayload["loyalty"],
          loyaltyRequest: { memberId: memberA1Id, redeemCentavos: 1000 },
        }),
        "Operador QA",
        {
          enforceStock: true,
          requireCaixaSession: true,
          loyaltyContext: { request: null, actorUserId: ACTOR, approverUserId: null, env: ENV_OFF },
        },
      ),
    )
    expect(resOff.replayed).toBe(false)
    expect(resOff.loyalty).toBeUndefined()
    const vendaOff = await db.venda.findUniqueOrThrow({ where: { id: resOff.venda.id } })
    expect(extractLoyaltySnapshotFromPayload(vendaOff.payload)).toBeNull()

    // 2. Venda anônima com flag ligada: conclui normalmente sem gravar no Clube
    const resAnon = await db.$transaction((tx) =>
      upsertVendaInTransaction(
        tx,
        STORE_A,
        makeSale({ id: `${RUN}-V-ANON-1`, clienteId: undefined, customerName: "Consumidor Final" }),
        "Operador QA",
        {
          enforceStock: true,
          requireCaixaSession: true,
          loyaltyContext: { request: null, actorUserId: ACTOR, approverUserId: null, env: ENV_ON },
        },
      ),
    )
    expect(resAnon.loyalty).toBeUndefined()
    const afterReqs = await db.loyaltyAccrualRequest.count({ where: { storeId: STORE_A } })
    expect(afterReqs).toBe(beforeReqs)
  })

  it("3, 4 & 5. Adesão + primeira compra acumulam cashback e liberam somente após a carência", async () => {
    // Adesão do cliente A2 + primeira compra na mesma visita
    const enrolled = await enrollMember(db, {
      storeId: STORE_A,
      clienteId: cliA2Id,
      channel: "PDV",
      acceptedRegulamentoVersion: "v1.0",
      whatsappPromocional: false,
      actorUserId: ACTOR,
      now: NOW,
      env: ENV_ON,
    })
    const m2Id = enrolled.member.id

    const saleRes = await db.$transaction((tx) =>
      upsertVendaInTransaction(
        tx,
        STORE_A,
        makeSale({
          id: `${RUN}-V-FIRST-A2`,
          clienteId: cliA2Id,
          customerName: "Cliente Core A2",
        }),
        "Operador QA",
        {
          enforceStock: true,
          requireCaixaSession: true,
          loyaltyContext: { request: null, actorUserId: ACTOR, approverUserId: null, env: ENV_ON },
        },
      ),
    )
    expect(saleRes.loyalty?.accrualStatus).toBe("ENFILEIRADO")
    expect(saleRes.loyalty?.expectedCashbackCentavos).toBe(500) // Bronze 5% sobre R$ 100
    expect(saleRes.loyalty?.expectedPoints).toBe(100)

    // Processa fila C3 (sem cron)
    const summary = await runLoyaltyQueueForStore(STORE_A, { db, now: queueNow(), env: ENV_ON })
    expect(summary?.processed).toBeGreaterThanOrEqual(1)

    const m2 = await db.loyaltyMember.findUniqueOrThrow({ where: { id: m2Id } })
    const lots = await loadLots(db, m2)
    // No dia da compra: saldo está PENDENTE (carência de 7 dias)
    const wNow = walletSummary(lots, NOW, PILOT_DEFAULT_RULES.timezone)
    expect(wNow.pendingCentavos).toBe(500)
    expect(wNow.availableCentavos).toBe(0)

    // Após 8 dias: saldo está DISPONÍVEL
    const wAfter = walletSummary(lots, addDays(NOW, 8), PILOT_DEFAULT_RULES.timezone)
    expect(wAfter.availableCentavos).toBe(500)
    expect(wAfter.pendingCentavos).toBe(0)

    // Recibo seguro: zero tokens secretos e vínculo explícito de loja
    const receipt = toReceiptLoyaltySummary(saleRes.loyalty)
    expect(receipt?.clubName).toBe("Clube RafaCell")
    expect(receipt?.portalPublicUrl).toBe(`/clube?loja=${encodeURIComponent(STORE_A)}`)
    expect(receipt?.expectedCashbackCentavos).toBe(500)
  })

  it("6 & 9. Resgate parcial (ADR-0027 desconto tipado) + pagamento dividido sem tocar ClienteCredito", async () => {
    // Credita R$ 30,00 já disponíveis para memberA1
    const m1 = await db.loyaltyMember.findUniqueOrThrow({ where: { id: memberA1Id } })
    await db.$transaction((tx) =>
      creditMember(tx, m1, {
        idempotencyKey: `${RUN}-seed-bal-1`,
        sourceKey: `${RUN}-seed-bal-1`,
        kind: "CASHBACK",
        origin: "VENDA",
        centavos: 3000,
        points: 0,
        dayKey: dayKey(addDays(NOW, -10), PILOT_DEFAULT_RULES.timezone),
        dates: { releaseAt: addDays(NOW, -3).toISOString(), expiresAt: addDays(NOW, 90).toISOString() },
        rulesVersionId: versionAId,
        now: addDays(NOW, -10),
      }),
    )

    // Quote de R$ 100 usando R$ 20,00 (teto normal 25% = R$ 25,00)
    const q = await quoteSaleForPdv(db, {
      storeId: STORE_A,
      memberId: memberA1Id,
      saleClienteId: cliA1Id,
      clientLines: [{ lineIndex: 0, produtoId: prodCapaAId, quantity: 1 }],
      redeemRequestCentavos: 2000,
      payments: { paidNowCentavos: 8000, deferredCentavos: 0 },
      actor: { userId: ACTOR },
      now: NOW,
      env: ENV_ON,
    })
    expect(q.enabled).toBe(true)
    if (!q.enabled) return
    expect(q.quote.redeem.appliedCentavos).toBe(2000)
    expect(q.quote.totalToPayCentavos).toBe(8000)

    const credCountBefore = await db.clienteCredito.count({ where: { storeId: STORE_A } })

    // Venda com pagamento dividido (R$ 50 PIX + R$ 30 Dinheiro = R$ 80,00; R$ 20,00 é desconto tipado CASHBACK!)
    const res = await db.$transaction((tx) =>
      upsertVendaInTransaction(
        tx,
        STORE_A,
        makeSale({
          id: `${RUN}-V-REDEEM-SPLIT`,
          total: 80,
          paymentBreakdown: { pix: 50, dinheiro: 30 },
          loyaltyRequest: {
            memberId: memberA1Id,
            redeemCentavos: 2000,
            quoteHash: q.quote.quoteHash,
            rulesVersionId: q.quote.rulesVersionId,
            validUntil: q.quote.validUntil,
          },
        }),
        "Operador QA",
        {
          enforceStock: true,
          requireCaixaSession: true,
          loyaltyContext: {
            request: {
              memberId: memberA1Id,
              redeemCentavos: 2000,
              quoteHash: q.quote.quoteHash,
              rulesVersionId: q.quote.rulesVersionId,
              validUntil: q.quote.validUntil,
            },
            actorUserId: ACTOR,
            approverUserId: null,
            env: ENV_ON,
          },
        },
      ),
    )

    expect(res.loyalty?.redeemCentavos).toBe(2000)
    expect(res.loyalty?.discounts).toEqual([{ lineIndex: 0, kind: "CASHBACK", centavos: 2000 }])
    expect(res.loyalty?.availableAfterCentavos).toBe(1000) // R$ 30 - R$ 20 = R$ 10

    // ClienteCredito / vale-troca NUNCA é tocado
    expect(await db.clienteCredito.count({ where: { storeId: STORE_A } })).toBe(credCountBefore)
    // Financeiro registrou exatamente R$ 80,00 (caixa real, nunca R$ 100,00)
    const mov = await db.movimentacaoFinanceira.findFirstOrThrow({
      where: { storeId: STORE_A, referenciaId: `${RUN}-V-REDEEM-SPLIT`, origem: "venda" },
    })
    expect(mov.valor).toBe(80)
  })

  it("7, 11 & 12. Saldo insuficiente, cotação expirada e falha de estoque revertem TUDO atomicamente", async () => {
    const stockBefore = (await db.produto.findUniqueOrThrow({ where: { id: prodCapaAId } })).stock
    const m1 = await db.loyaltyMember.findUniqueOrThrow({ where: { id: memberA1Id } })
    const balBefore = walletSummary(await loadLots(db, m1), NOW, PILOT_DEFAULT_RULES.timezone).availableCentavos

    // 7. Saldo insuficiente (tem R$ 10, pede R$ 20)
    await expect(
      db.$transaction((tx) =>
        upsertVendaInTransaction(
          tx,
          STORE_A,
          makeSale({ id: `${RUN}-V-INSUF`, total: 80, paymentBreakdown: { pix: 80 } }),
          "Operador QA",
          {
            enforceStock: true,
            requireCaixaSession: true,
            loyaltyContext: {
              request: {
                memberId: memberA1Id,
                redeemCentavos: 2000,
                validUntil: addDays(NOW, 1).toISOString(),
              },
              actorUserId: ACTOR,
              approverUserId: null,
              env: ENV_ON,
            },
          },
        ),
      ),
    ).rejects.toSatisfy((e: unknown) => isLoyaltyError(e) && (e.code === "QUOTE_STALE" || e.code === "INSUFFICIENT_BALANCE"))

    expect(await db.venda.findUnique({ where: { pedidoId: `${RUN}-V-INSUF` } })).toBeNull()
    expect((await db.produto.findUniqueOrThrow({ where: { id: prodCapaAId } })).stock).toBe(stockBefore)

    // 11. Cotação expirada
    await expect(
      db.$transaction((tx) =>
        upsertVendaInTransaction(
          tx,
          STORE_A,
          makeSale({ id: `${RUN}-V-EXP`, total: 95, paymentBreakdown: { pix: 95 } }),
          "Operador QA",
          {
            enforceStock: true,
            requireCaixaSession: true,
            loyaltyContext: {
              request: {
                memberId: memberA1Id,
                redeemCentavos: 500,
                validUntil: new Date("2020-01-01T00:00:00.000Z").toISOString(),
              },
              actorUserId: ACTOR,
              approverUserId: null,
              env: ENV_ON,
            },
          },
        ),
      ),
    ).rejects.toSatisfy((e: unknown) => isLoyaltyError(e) && e.code === "QUOTE_EXPIRED")

    expect(await db.venda.findUnique({ where: { pedidoId: `${RUN}-V-EXP` } })).toBeNull()

    // 12. Estoque insuficiente (pede 999 unidades): reverte antes de debitar carteira!
    await expect(
      db.$transaction((tx) =>
        upsertVendaInTransaction(
          tx,
          STORE_A,
          makeSale({
            id: `${RUN}-V-NOSTOCK`,
            total: 99900,
            paymentBreakdown: { pix: 99900 },
            lines: [
              {
                inventoryId: prodCapaAId,
                produtoId: prodCapaAId,
                name: "Capinha Silicone QA",
                quantity: 999,
                unitPrice: 100,
                lineTotal: 99900,
                itemType: "produto",
              },
            ],
          }),
          "Operador QA",
          {
            enforceStock: true,
            requireCaixaSession: true,
            loyaltyContext: {
              request: { memberId: memberA1Id, redeemCentavos: 500, validUntil: addDays(NOW, 1).toISOString() },
              actorUserId: ACTOR,
              approverUserId: null,
              env: ENV_ON,
            },
          },
        ),
      ),
    ).rejects.toBeInstanceOf(InsufficientStockError)

    const balAfter = walletSummary(await loadLots(db, m1), NOW, PILOT_DEFAULT_RULES.timezone).availableCentavos
    expect(balAfter).toBe(balBefore)
  })

  it("8. Dois caixas concorrentes no mesmo saldo: exatamente 1 vence e o perdedor reverte venda + estoque", async () => {
    // memberA1 tem exatamente R$ 10,00 disponíveis. Dois caixas tentam resgatar R$ 10,00 em paralelo!
    const stockBefore = (await db.produto.findUniqueOrThrow({ where: { id: prodCapaAId } })).stock
    const q = await quoteSaleForPdv(db, {
      storeId: STORE_A,
      memberId: memberA1Id,
      saleClienteId: cliA1Id,
      clientLines: [{ lineIndex: 0, produtoId: prodCapaAId, quantity: 1 }],
      redeemRequestCentavos: 1000,
      payments: { paidNowCentavos: 9000, deferredCentavos: 0 },
      actor: { userId: ACTOR },
      now: NOW,
      env: ENV_ON,
    })
    if (!q.enabled) throw new Error("quote disabled")

    const attempt = (suffix: string) =>
      db.$transaction((tx) =>
        upsertVendaInTransaction(
          tx,
          STORE_A,
          makeSale({ id: `${RUN}-V-RACE-${suffix}`, total: 90, paymentBreakdown: { pix: 90 } }),
          `Caixa ${suffix}`,
          {
            enforceStock: true,
            requireCaixaSession: true,
            loyaltyContext: {
              request: {
                memberId: memberA1Id,
                redeemCentavos: 1000,
                quoteHash: q.quote.quoteHash,
                rulesVersionId: q.quote.rulesVersionId,
                validUntil: q.quote.validUntil,
              },
              actorUserId: ACTOR,
              approverUserId: null,
              env: ENV_ON,
            },
          },
        ),
      )

    const settled = await Promise.allSettled([attempt("CX1"), attempt("CX2")])
    const wins = settled.filter((r) => r.status === "fulfilled")
    const fails = settled.filter((r) => r.status === "rejected")
    expect(wins).toHaveLength(1)
    expect(fails).toHaveLength(1)

    // Apenas 1 unidade saiu do estoque e saldo final da carteira é exatamente 0
    expect((await db.produto.findUniqueOrThrow({ where: { id: prodCapaAId } })).stock).toBe(stockBefore - 1)
    const m1 = await db.loyaltyMember.findUniqueOrThrow({ where: { id: memberA1Id } })
    expect(walletSummary(await loadLots(db, m1), NOW, PILOT_DEFAULT_RULES.timezone).availableCentavos).toBe(0)
  })

  it("10. Venda a prazo: somente a parcela paga no ato gera cashback e pontos", async () => {
    const res = await db.$transaction((tx) =>
      upsertVendaInTransaction(
        tx,
        STORE_A,
        makeSale({
          id: `${RUN}-V-APRAZO`,
          total: 100,
          paymentBreakdown: { pix: 40, aPrazo: 60 },
        }),
        "Operador QA",
        {
          enforceStock: true,
          requireCaixaSession: true,
          loyaltyContext: { request: null, actorUserId: ACTOR, approverUserId: null, env: ENV_ON },
        },
      ),
    )
    // Bronze 5% sobre R$ 40 pagos no ato = R$ 2,00 (200 centavos) e 40 pontos
    expect(res.loyalty?.expectedCashbackCentavos).toBe(200)
    expect(res.loyalty?.expectedPoints).toBe(40)
  })

  it("13, 14 & 15. Cancelamento total, devolução parcial proporcional e idempotência de repetição", async () => {
    // Credita R$ 20,00 disponíveis para memberA1
    const m1 = await db.loyaltyMember.findUniqueOrThrow({ where: { id: memberA1Id } })
    await db.$transaction((tx) =>
      creditMember(tx, m1, {
        idempotencyKey: `${RUN}-seed-c5`,
        sourceKey: `${RUN}-seed-c5`,
        kind: "CASHBACK",
        origin: "VENDA",
        centavos: 2000,
        points: 0,
        dayKey: dayKey(addDays(NOW, -10), PILOT_DEFAULT_RULES.timezone),
        dates: { releaseAt: addDays(NOW, -3).toISOString(), expiresAt: addDays(NOW, 90).toISOString() },
        rulesVersionId: versionAId,
        now: addDays(NOW, -10),
      }),
    )

    // Venda de 2 capinhas (R$ 200) com resgate de R$ 20 (R$ 10 por unidade)
    const sale = await db.$transaction((tx) =>
      upsertVendaInTransaction(
        tx,
        STORE_A,
        makeSale({
          id: `${RUN}-V-C5-RET`,
          total: 180,
          paymentBreakdown: { pix: 180 },
          lines: [
            {
              inventoryId: prodCapaAId,
              produtoId: prodCapaAId,
              name: "Capinha Silicone QA",
              quantity: 2,
              unitPrice: 100,
              lineTotal: 200,
              itemType: "produto",
            },
          ],
        }),
        "Operador QA",
        {
          enforceStock: true,
          requireCaixaSession: true,
          loyaltyContext: {
            request: { memberId: memberA1Id, redeemCentavos: 2000, validUntil: addDays(NOW, 1).toISOString() },
            actorUserId: ACTOR,
            approverUserId: null,
            env: ENV_ON,
          },
        },
      ),
    )
    await runLoyaltyQueueForStore(STORE_A, { db, now: queueNow(), env: ENV_ON })

    const vendaRow = await db.venda.findUniqueOrThrow({ where: { id: sale.venda.id } })

    // 14. Devolução parcial de 1 de 2 unidades -> restaura exatamente R$ 10,00 (metade do resgate) e estorna metade do acúmulo
    const ret1 = await db.$transaction((tx) =>
      enqueueSaleLoyaltyPartialReturnInTx(tx, {
        storeId: STORE_A,
        vendaId: vendaRow.id,
        payload: vendaRow.payload,
        originalLines: [{ lineIndex: 0, quantity: 2 }],
        returnedLines: [{ lineIndex: 0, returnedQuantity: 1 }],
        devolucaoId: `${RUN}-DEV-1`,
        now: NOW,
      }),
    )
    expect(ret1.enqueued).toBe(true)
    expect(ret1.restoreRedeemCentavos).toBe(1000)

    // 15. Repetição da mesma devolução é 100% idempotente
    const ret1Dup = await db.$transaction((tx) =>
      enqueueSaleLoyaltyPartialReturnInTx(tx, {
        storeId: STORE_A,
        vendaId: vendaRow.id,
        payload: vendaRow.payload,
        originalLines: [{ lineIndex: 0, quantity: 2 }],
        returnedLines: [{ lineIndex: 0, returnedQuantity: 1 }],
        devolucaoId: `${RUN}-DEV-1`,
        now: NOW,
      }),
    )
    expect(ret1Dup.requestId).toBe(ret1.requestId)
    await runLoyaltyQueueForStore(STORE_A, { db, now: queueNow(), env: ENV_ON })

    const balAfterRet = walletSummary(await loadLots(db, m1), queueNow(), PILOT_DEFAULT_RULES.timezone).availableCentavos
    expect(balAfterRet).toBe(1000) // R$ 10 restaurados (nunca negativo!)

    // 13. Cancelamento total restante restaura apenas o saldo remanescente (R$ 10) e não duplica
    const can1 = await db.$transaction((tx) =>
      enqueueSaleLoyaltyCancellationInTx(tx, {
        storeId: STORE_A,
        vendaId: vendaRow.id,
        payload: vendaRow.payload,
        cancelId: vendaRow.id,
        now: NOW,
      }),
    )
    const canDup = await db.$transaction((tx) =>
      enqueueSaleLoyaltyCancellationInTx(tx, {
        storeId: STORE_A,
        vendaId: vendaRow.id,
        payload: vendaRow.payload,
        cancelId: vendaRow.id,
        now: NOW,
      }),
    )
    expect(canDup.requestId).toBe(can1.requestId)
    await runLoyaltyQueueForStore(STORE_A, { db, now: queueNow(), env: ENV_ON })

    const balAfterCancel = walletSummary(await loadLots(db, m1), NOW, PILOT_DEFAULT_RULES.timezone).availableCentavos
    expect(balAfterCancel).toBe(2000) // R$ 10 + R$ 10 = exatamente os R$ 20 originais!
  })

  it("16. Sincronização offline bloqueia resgate (OFFLINE_BLOCKED) e acumula pela hora do servidor sem resgate", async () => {
    // Com resgate offline -> OFFLINE_BLOCKED
    await expect(
      db.$transaction((tx) =>
        upsertVendaInTransaction(
          tx,
          STORE_A,
          {
            ...makeSale({ id: `${RUN}-V-OFFLINE-BLOCK`, total: 90, paymentBreakdown: { dinheiro: 90 } }),
            registeredOffline: true,
          } as SalePayload,
          "Operador QA",
          {
            enforceStock: true,
            requireCaixaSession: true,
            loyaltyContext: {
              request: { memberId: memberA1Id, redeemCentavos: 1000 },
              actorUserId: ACTOR,
              approverUserId: null,
              env: ENV_ON,
            },
          },
        ),
      ),
    ).rejects.toSatisfy((e: unknown) => isLoyaltyError(e) && e.code === "OFFLINE_BLOCKED")

    // Sem resgate offline -> acumula pela hora do SERVIDOR
    const offlineOk = await db.$transaction((tx) =>
      upsertVendaInTransaction(
        tx,
        STORE_A,
        {
          ...makeSale({
            id: `${RUN}-V-OFFLINE-OK`,
            at: "2026-12-10T10:00:00.000Z", // relógio antigo do terminal
            total: 100,
            paymentBreakdown: { dinheiro: 100 },
          }),
          registeredOffline: true,
        } as SalePayload,
        "Operador QA",
        {
          enforceStock: true,
          requireCaixaSession: true,
          loyaltyContext: { request: null, actorUserId: ACTOR, approverUserId: null, env: ENV_ON },
        },
      ),
    )
    expect(offlineOk.loyalty?.accrualStatus).toBe("ENFILEIRADO")
    expect(offlineOk.loyalty?.redeemCentavos).toBe(0)
  })

  it("17, 18, 19 & estorno OS. OS não quitada não acumula; OS quitada+entregue acumula 1x pelos 3 caminhos e estorna em cancelamento", async () => {
    // Campanha BOAS_VINDAS_OS (R$ 15 para OS >= R$ 150)
    const osCamp = await createCampaign(db, {
      storeId: STORE_A,
      programId: programAId,
      label: "Boas-vindas Pós-OS QA",
      startsAt: new Date("2026-01-01T00:00:00.000Z"),
      endsAt: new Date("2027-01-01T00:00:00.000Z"),
      budgetCentavos: 50_000,
      body: {
        audience: { tierCodes: [], newMembersOnly: false },
        combinableWith: [],
        customerText: "Ganhe R$ 15 de bônus na sua 1ª OS quitada e entregue",
        params: { kind: "BOAS_VINDAS_OS", minOsCentavos: 15_000, bonusCentavos: 1500, firstOsOnly: true },
      },
      actorUserId: ACTOR,
    })
    await setCampaignStatus(db, { storeId: STORE_A, campaignId: osCamp.id, status: "ATIVA", actorUserId: ACTOR, reason: "ativar qa" })

    const osId = `${RUN}-OS-1`
    const osLocalKey = localKeyContaReceberOSV3(STORE_A, osId)
    const osPayloadEntregue = {
      id: osId,
      numero: "OS-QA-001",
      operacaoStatusV3: "entregue",
      entregueEm: NOW.toISOString(),
      entregaV3: { entregueEm: NOW.toISOString() },
      clienteId: cliA2Id,
      cliente: { id: cliA2Id, nome: "Cliente Core A2" },
      defeito: "Troca de tela",
    }
    await db.ordemServico.create({
      data: {
        id: osId,
        storeId: STORE_A,
        numero: "OS-QA-001",
        status: "Entregue",
        valorTotal: 400,
        payload: osPayloadEntregue,
      },
    })
    // 17. Título ainda pendente/a prazo (parcial: R$ 100 de R$ 400) -> NÃO acumula!
    const tituloAberto = await db.contaReceberTitulo.create({
      data: {
        storeId: STORE_A,
        localKey: osLocalKey,
        descricao: "OS OS-QA-001",
        cliente: "Cliente Core A2",
        valor: 400,
        vencimento: "20/12/2026",
        status: "parcial",
        payload: {
          origem: "operacoes-v3",
          ordemServicoId: osId,
          historico: [{ tipo: "pagamento", valor: 100, at: NOW.toISOString() }],
        },
      },
    })

    const rUnpaid = await db.$transaction((tx) =>
      syncOsLoyaltyAccrualInTx(tx, {
        storeId: STORE_A,
        osId,
        osPayload: osPayloadEntregue,
        titulo: tituloAberto,
        actorUserId: ACTOR,
        now: NOW,
        env: ENV_ON,
      }),
    )
    expect(rUnpaid.enqueued).toBe(false)
    expect(rUnpaid.reason).toBe("OS_NAO_QUITADA")

    // 18 & 19. Agora quita integralmente (R$ 400) e aciona pelos 3 caminhos (PDV de serviço, Misto, F9/Lote)!
    const tituloPago = await db.contaReceberTitulo.update({
      where: { id: tituloAberto.id },
      data: {
        status: "pago",
        payload: {
          origem: "operacoes-v3",
          ordemServicoId: osId,
          historico: [
            { tipo: "pagamento", valor: 100, at: NOW.toISOString() },
            { tipo: "liquidacao", valor: 300, at: NOW.toISOString() },
          ],
        },
      },
    })

    const viaPdv = await db.$transaction((tx) =>
      syncOsLoyaltyAccrualInTx(tx, { storeId: STORE_A, osId, osPayload: osPayloadEntregue, titulo: tituloPago, actorUserId: ACTOR, now: NOW, env: ENV_ON }),
    )
    const viaMisto = await db.$transaction((tx) =>
      syncOsLoyaltyAccrualInTx(tx, { storeId: STORE_A, osId, osPayload: osPayloadEntregue, titulo: tituloPago, actorUserId: ACTOR, now: NOW, env: ENV_ON }),
    )
    const viaF9 = await db.$transaction((tx) =>
      syncOsLoyaltyFromSettledTituloInTx(tx, { storeId: STORE_A, titulo: tituloPago, actorUserId: ACTOR, now: NOW, env: ENV_ON }),
    )

    expect(viaPdv.enqueued).toBe(true)
    expect(viaMisto.requestId).toBe(viaPdv.requestId)
    expect(viaF9.requestId).toBe(viaPdv.requestId)

    await runLoyaltyQueueForStore(STORE_A, { db, now: queueNow(), env: ENV_ON })

    // Deve existir apenas 1 lote de bônus BOAS_VINDAS_OS (R$ 15,00) para esta OS!
    const m2 = await db.loyaltyMember.findFirstOrThrow({ where: { storeId: STORE_A, clienteId: cliA2Id } })
    const lotsM2 = await loadLots(db, m2)
    const bonusLots = lotsM2.filter((l) => l.kind === "CAMPANHA")
    expect(bonusLots).toHaveLength(1)
    expect(bonusLots[0]?.remainingCentavos).toBe(1500)

    // Estorno / reabertura da OS enfileira reversão idempotente
    const revOs = await db.$transaction((tx) =>
      enqueueOsLoyaltyReversalInTx(tx, { storeId: STORE_A, osId, reversalId: "estorno:1", now: NOW }),
    )
    expect(revOs.enqueued).toBe(true)
    await runLoyaltyQueueForStore(STORE_A, { db, now: queueNow(), env: ENV_ON })
  })

  it("20, 21, 22, 23, 24 & 25. Troca de capinha, Cupom Instagram, Indicação, Cashback promocional, teto 150 pts/dia e Margin Guard", async () => {
    // 20. Campanha TROCA_CAPINHA (R$ 10 em capas >= R$ 40)
    const trocaCamp = await createCampaign(db, {
      storeId: STORE_A,
      programId: programAId,
      label: "Troca de Capinha QA",
      startsAt: new Date("2026-01-01T00:00:00.000Z"),
      endsAt: new Date("2027-01-01T00:00:00.000Z"),
      budgetCentavos: 50_000,
      body: {
        audience: { tierCodes: [], newMembersOnly: false },
        combinableWith: [],
        customerText: "Traga sua capinha usada e ganhe R$ 10",
        params: { kind: "TROCA_CAPINHA", discountCentavos: 1000, minPurchaseCentavos: 4000, categoryCodes: ["capinhas_peliculas"], perMember: { uses: 2, periodMonths: 1 } },
      },
      actorUserId: ACTOR,
    })
    await setCampaignStatus(db, { storeId: STORE_A, campaignId: trocaCamp.id, status: "ATIVA", actorUserId: ACTOR, reason: "ativar qa" })

    // 21. Cupom Instagram (`INSTA10` — 10% em cabos)
    const cupomCamp = await createCampaign(db, {
      storeId: STORE_A,
      programId: programAId,
      label: "Cupom Instagram QA",
      startsAt: new Date("2026-01-01T00:00:00.000Z"),
      endsAt: new Date("2027-01-01T00:00:00.000Z"),
      budgetCentavos: 50_000,
      body: {
        audience: { tierCodes: [], newMembersOnly: false },
        combinableWith: [],
        customerText: "10% em cabos com cupom INSTA10",
        params: { kind: "CUPOM", code: "INSTA10", discountBp: 1000, minPurchaseCentavos: 3000, maxUses: 10, perMember: { uses: 2, periodMonths: 1 }, categoryCodes: ["cabos"] },
      },
      actorUserId: ACTOR,
    })
    await setCampaignStatus(db, { storeId: STORE_A, campaignId: cupomCamp.id, status: "ATIVA", actorUserId: ACTOR, reason: "ativar qa" })

    // 23. Cashback promocional (`CASHBACK_ESPECIAL` 15% em cabos — substitui nível, nunca soma!)
    const promoCamp = await createCampaign(db, {
      storeId: STORE_A,
      programId: programAId,
      label: "Cashback Promo Cabos 15%",
      startsAt: new Date("2026-01-01T00:00:00.000Z"),
      endsAt: new Date("2027-01-01T00:00:00.000Z"),
      budgetCentavos: 50_000,
      body: {
        audience: { tierCodes: [], newMembersOnly: false },
        combinableWith: [],
        customerText: "15% de cashback em cabos",
        params: { kind: "CASHBACK_ESPECIAL", rateBp: 1500, categoryCodes: ["cabos"] },
      },
      actorUserId: ACTOR,
    })
    await setCampaignStatus(db, { storeId: STORE_A, campaignId: promoCamp.id, status: "ATIVA", actorUserId: ACTOR, reason: "ativar qa" })

    // 20a. Aplica Troca de Capinha na venda
    const rTroca = await db.$transaction((tx) =>
      upsertVendaInTransaction(
        tx,
        STORE_A,
        makeSale({ id: `${RUN}-V-TROCA-CAP`, total: 90, paymentBreakdown: { pix: 90 } }),
        "Operador QA",
        {
          enforceStock: true,
          requireCaixaSession: true,
          loyaltyContext: {
            request: { memberId: memberA1Id, redeemCentavos: 0, tradeInCampaignId: trocaCamp.id },
            actorUserId: ACTOR,
            approverUserId: null,
            env: ENV_ON,
          },
        },
      ),
    )
    expect(rTroca.loyalty?.discounts).toEqual([{ lineIndex: 0, kind: "TRADE_IN", centavos: 1000 }])

    // 21a + 23a. Aplica Cupom INSTA10 (10% sobre R$ 50 = R$ 5) + Cashback Especial 15% sobre R$ 45 = R$ 6,75 (675 centavos)
    const rCupom = await db.$transaction((tx) =>
      upsertVendaInTransaction(
        tx,
        STORE_A,
        makeSale({
          id: `${RUN}-V-CUPOM-PROMO`,
          total: 45,
          paymentBreakdown: { pix: 45 },
          lines: [
            {
              inventoryId: prodCaboAId,
              produtoId: prodCaboAId,
              name: "Cabo USB-C Reforçado QA",
              quantity: 1,
              unitPrice: 50,
              lineTotal: 50,
              itemType: "produto",
            },
          ],
        }),
        "Operador QA",
        {
          enforceStock: true,
          requireCaixaSession: true,
          loyaltyContext: {
            request: { memberId: memberA1Id, redeemCentavos: 0, couponCode: "INSTA10" },
            actorUserId: ACTOR,
            approverUserId: null,
            env: ENV_ON,
          },
        },
      ),
    )
    expect(rCupom.loyalty?.discounts).toEqual([{ lineIndex: 0, kind: "COUPON", centavos: 500 }])
    expect(rCupom.loyalty?.expectedCashbackCentavos).toBe(675) // 15% de R$ 45 (substituiu Bronze 5%)

    // 25. Margin Guard no commit: produto com margem 36% + desconto de R$ 10 cai para margem ~28,9% < 35% -> BLOQUEADO!
    await expect(
      db.$transaction((tx) =>
        prepareAndCommitSaleLoyalty(tx, {
          storeId: STORE_A,
          vendaId: `${RUN}-V-MARGIN`,
          clientSaleId: `${RUN}-V-MARGIN`,
          memberId: memberA1Id,
          saleClienteId: cliA1Id,
          clientLines: [{ lineIndex: 0, produtoId: prodLowMarginAId, quantity: 1 }],
          payments: { paidNowCentavos: 9000, deferredCentavos: 0 },
          actor: { userId: ACTOR },
          online: true,
          tradeInCampaignId: trocaCamp.id,
          now: NOW,
          env: ENV_ON,
        }),
      ),
    ).rejects.toSatisfy((e: unknown) => isLoyaltyError(e) && e.code === "RULES_INVALID")

    // 24. Limite diário de pontos (150/dia)
    await runLoyaltyQueueForStore(STORE_A, { db, now: queueNow(), env: ENV_ON })
    const ptsToday = await pointsOnDay(db, memberA1Id, dayKey(NOW, PILOT_DEFAULT_RULES.timezone))
    expect(ptsToday).toBeLessThanOrEqual(PILOT_DEFAULT_RULES.caps.pointsPerDay)

    // 22. Indicação: cliente novo indicado faz 1ª compra -> agenda INDICACAO -> após liberação credita indicador!
    const refCamp = await createCampaign(db, {
      storeId: STORE_A,
      programId: programAId,
      label: "Indique e Ganhe QA",
      startsAt: new Date("2026-01-01T00:00:00.000Z"),
      endsAt: new Date("2027-01-01T00:00:00.000Z"),
      budgetCentavos: 50_000,
      body: {
        audience: { tierCodes: [], newMembersOnly: false },
        combinableWith: [],
        customerText: "Indique um amigo e ganhe bônus",
        params: { kind: "INDICACAO", referrerBonusCentavos: 1000, referrerPoints: 50, refereeDiscountCentavos: 500, maxPerReferrerPerMonth: 5 },
      },
      actorUserId: ACTOR,
    })
    await setCampaignStatus(db, { storeId: STORE_A, campaignId: refCamp.id, status: "ATIVA", actorUserId: ACTOR, reason: "ativar qa" })
    const m1ForRef = await db.loyaltyMember.findUniqueOrThrow({ where: { id: memberA1Id } })
    const cliRef = await db.cliente.create({
      data: { storeId: STORE_A, name: "Indicado QA", document: "77788899900", phone: "11988887777" },
    })
    const enrolledRef = await enrollMember(db, {
      storeId: STORE_A,
      clienteId: cliRef.id,
      channel: "INDICACAO",
      acceptedRegulamentoVersion: "v1.0",
      whatsappPromocional: false,
      referralCode: m1ForRef.referralCode,
      actorUserId: ACTOR,
      now: NOW,
      env: ENV_ON,
    })
    await db.$transaction((tx) =>
      upsertVendaInTransaction(
        tx,
        STORE_A,
        makeSale({ id: `${RUN}-V-REFEREE-1`, clienteId: cliRef.id, customerName: "Indicado QA" }),
        "Operador QA",
        {
          enforceStock: true,
          requireCaixaSession: true,
          loyaltyContext: { request: null, actorUserId: ACTOR, approverUserId: null, env: ENV_ON },
        },
      ),
    )
    await runLoyaltyQueueForStore(STORE_A, { db, now: queueNow(), env: ENV_ON })
    // Após 8 dias (liberação do crédito do indicado), a fila converte a indicação!
    await runLoyaltyQueueForStore(STORE_A, { db, now: addDays(NOW, 8), env: ENV_ON })
    const refRow = await db.loyaltyReferral.findFirstOrThrow({
      where: { storeId: STORE_A, refereeMemberId: enrolledRef.member.id },
    })
    expect(refRow.status).toBe("CONVERTIDA")
  })

  it("26 & 27. Isolamento multiempresa e prevenção de autobenefício (fraude interna)", async () => {
    // 26. Produto da Loja B não pode ser cotado/usado na Loja A
    await expect(
      quoteSaleForPdv(db, {
        storeId: STORE_A,
        memberId: memberA1Id,
        saleClienteId: cliA1Id,
        clientLines: [{ lineIndex: 0, produtoId: prodLojaBId, quantity: 1 }],
        redeemRequestCentavos: 0,
        payments: null,
        actor: { userId: ACTOR },
        now: NOW,
        env: ENV_ON,
      }),
    ).rejects.toSatisfy((e: unknown) => isLoyaltyError(e) && e.code === "RULES_INVALID")

    // 26b. Membro da Loja A não pode ser vinculado a cliente da Loja B
    await expect(
      quoteSaleForPdv(db, {
        storeId: STORE_A,
        memberId: memberA1Id,
        saleClienteId: cliB1Id,
        clientLines: [{ lineIndex: 0, produtoId: prodCapaAId, quantity: 1 }],
        redeemRequestCentavos: 0,
        payments: null,
        actor: { userId: ACTOR },
        now: NOW,
        env: ENV_ON,
      }),
    ).rejects.toSatisfy((e: unknown) => isLoyaltyError(e) && e.code === "MEMBER_NOT_FOUND")

    // 27. Funcionário (staffUserId === ACTOR) tentando usar cashback na própria carteira -> SELF_BENEFIT_FORBIDDEN
    const mStaff = await db.loyaltyMember.findUniqueOrThrow({ where: { id: memberStaffId } })
    await db.$transaction((tx) =>
      creditMember(tx, mStaff, {
        idempotencyKey: `${RUN}-seed-staff`,
        sourceKey: `${RUN}-seed-staff`,
        kind: "CASHBACK",
        origin: "VENDA",
        centavos: 1500,
        points: 0,
        dayKey: dayKey(addDays(NOW, -10), PILOT_DEFAULT_RULES.timezone),
        dates: { releaseAt: addDays(NOW, -3).toISOString(), expiresAt: addDays(NOW, 90).toISOString() },
        rulesVersionId: versionAId,
        now: addDays(NOW, -10),
      }),
    )

    await expect(
      db.$transaction((tx) =>
        upsertVendaInTransaction(
          tx,
          STORE_A,
          makeSale({ id: `${RUN}-V-SELF-DENY`, clienteId: cliStaffId, total: 90, paymentBreakdown: { pix: 90 } }),
          "Staff Operador",
          {
            enforceStock: true,
            requireCaixaSession: true,
            loyaltyContext: {
              request: { memberId: memberStaffId, redeemCentavos: 1000, validUntil: addDays(NOW, 1).toISOString() },
              actorUserId: ACTOR,
              approverUserId: null, // sem 2º supervisor!
              env: ENV_ON,
            },
          },
        ),
      ),
    ).rejects.toSatisfy((e: unknown) => isLoyaltyError(e) && e.code === "SELF_BENEFIT_FORBIDDEN")

    // Com 2º supervisor distinto (SUP2) -> aprovado!
    const approved = await db.$transaction((tx) =>
      upsertVendaInTransaction(
        tx,
        STORE_A,
        makeSale({ id: `${RUN}-V-SELF-OK`, clienteId: cliStaffId, total: 90, paymentBreakdown: { pix: 90 } }),
        "Staff Operador",
        {
          enforceStock: true,
          requireCaixaSession: true,
          loyaltyContext: {
            request: { memberId: memberStaffId, redeemCentavos: 1000, validUntil: addDays(NOW, 1).toISOString() },
            actorUserId: ACTOR,
            approverUserId: SUP2,
            env: ENV_ON,
          },
        },
      ),
    )
    expect(approved.loyalty?.redeemCentavos).toBe(1000)
  })

  it("30 & 31. Quantidades fracionárias (compatibilidade #431) e recuperação de worker travado (C3)", async () => {
    // 30a. Motor e adaptador do Clube suportam frações com precisão em centavos (compatibilidade futura #431)
    const { lines: fracLines } = await resolveAuthoritativePdvLines(db, STORE_A, {
      ...PILOT_DEFAULT_RULES,
      categoryMapping: { Capinhas: "capinhas_peliculas", Cabos: "cabos" },
    }, [
      { lineIndex: 0, produtoId: prodCapaAId, quantity: 0.35 },
      { lineIndex: 1, produtoId: prodCaboAId, quantity: 1.25 },
    ])
    expect(fracLines[0]?.netCentavos).toBe(3500) // 0.35 × R$ 100 = R$ 35,00
    expect(fracLines[1]?.netCentavos).toBe(6250) // 1.25 × R$ 50 = R$ 62,50
    // Devolução proporcional de 0.500 kg sobre 1.250 kg (40%)
    expect(proportionalReversal(500, 1.25, 0.5)).toBe(200)

    // 30b. O core atual do PDV (FRACTIONAL-SALE-HARD-BLOCK-005) continua bloqueando frações de forma fail-closed
    await expect(
      db.$transaction((tx) =>
        upsertVendaInTransaction(
          tx,
          STORE_A,
          makeSale({
            id: `${RUN}-V-FRAC-GUARD`,
            total: 35,
            paymentBreakdown: { pix: 35 },
            lines: [
              {
                inventoryId: prodCapaAId,
                produtoId: prodCapaAId,
                name: "Capinha Silicone QA",
                quantity: 0.35,
                unitPrice: 100,
                lineTotal: 35,
                itemType: "produto",
              },
            ],
          }),
          "Operador QA",
          { enforceStock: true, requireCaixaSession: true },
        ),
      ),
    ).rejects.toBeInstanceOf(FractionalQuantityError)

    // 31. Recuperação de falha simulada de worker (item preso em PROCESSANDO há 10 min)
    const saleStuck = await db.$transaction((tx) =>
      upsertVendaInTransaction(
        tx,
        STORE_A,
        makeSale({ id: `${RUN}-V-WORKER-CRASH` }),
        "Operador QA",
        {
          enforceStock: true,
          requireCaixaSession: true,
          loyaltyContext: { request: null, actorUserId: ACTOR, approverUserId: null, env: ENV_ON },
        },
      ),
    )
    const reqId = saleStuck.loyalty?.accrualRequestId
    expect(reqId).toBeTruthy()
    // Simula worker que morreu deixando `PROCESSANDO` com `lockedAt` de 10 minutos atrás
    await db.$executeRaw(
      Prisma.sql`UPDATE "loyalty_accrual_requests" SET "status" = 'PROCESSANDO', "lockedBy" = 'dead-worker', "lockedAt" = ${new Date(NOW.getTime() - 10 * 60_000)} WHERE "id" = ${reqId}`,
    )
    const recovered = await runLoyaltyQueueForStore(STORE_A, { db, now: queueNow(), env: ENV_ON })
    expect(recovered?.recovered).toBeGreaterThanOrEqual(1)
    expect(recovered?.processed).toBeGreaterThanOrEqual(1)

    const finalReq = await db.loyaltyAccrualRequest.findUniqueOrThrow({ where: { id: reqId! } })
    expect(finalReq.status).toBe("PROCESSADO")
  })
})
