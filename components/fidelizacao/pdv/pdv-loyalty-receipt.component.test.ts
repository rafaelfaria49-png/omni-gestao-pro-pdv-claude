// @vitest-environment jsdom
/**
 * Cenário 29 (Recibo 80 mm + reimpressão idempotente + zero tokens secretos) e
 * Painel PDV Variante A (`PdvLoyaltyPanel` — convite anônimo, membro, QUOTE_STALE, oferta OS).
 */
import { createElement } from "react"
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { buildPdvReceiptEscPos, type PdvReceiptInput } from "@/lib/escpos"
import { defaultPdvImpressaoConfig } from "@/lib/pdv-impressao-config"
import { CupomNaoFiscal, type CupomData } from "@/components/dashboard/vendas/cupom-nao-fiscal"
import { mapVendaDetalheToCupom } from "@/lib/vendas/venda-cupom-mapper"
import type { VendaDetalhe } from "@/lib/vendas/venda-detalhe-contract"
import type { PdvReceiptLoyaltySummary } from "@/lib/loyalty/contracts"
import { PdvLoyaltyPanel } from "./PdvLoyaltyPanel"

const toast = vi.hoisted(() => vi.fn())
let settings = defaultPdvImpressaoConfig()
vi.mock("@/hooks/use-toast", () => ({ useToast: () => ({ toast }) }))
vi.mock("@/lib/store-settings-provider", () => ({ useStoreSettings: () => ({ impressaoConfig: settings }) }))

const sampleLoyalty: PdvReceiptLoyaltySummary = {
  clubName: "Clube RafaCell",
  tierLabel: "Gold VIP",
  benefitUsedCentavos: 2000,
  discounts: [{ kind: "CASHBACK", centavos: 2000 }],
  expectedCashbackCentavos: 815,
  expectedPoints: 130,
  releaseDays: 7,
  availableAfterCentavos: 1250,
  showBalanceOnReceipt: true,
  portalPublicUrl: "/clube",
}

const sampleCupom: CupomData = {
  numeroPedido: "VDA-2026-0999",
  at: "2026-12-16T15:00:00Z",
  lojaNome: "RafaCell Matriz",
  lojaCnpj: "12.345.678/0001-90",
  clienteNome: "Carlos Silva",
  operador: "Caixa 01",
  itens: [{ nome: "Capinha Premium", quantidade: 1, precoUnitario: 149.7, lineTotal: 149.7 }],
  pagamentos: [{ label: "PIX", valor: 129.7 }],
  subtotal: 149.7,
  desconto: 20,
  total: 129.7,
  status: "concluida",
  loyalty: sampleLoyalty,
}

beforeEach(() => {
  settings = { ...defaultPdvImpressaoConfig(), bobinaTamanho: "80mm" }
  toast.mockClear()
})

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

describe("Cenário 29 — Recibo 80 mm do Clube + reimpressão idempotente + zero tokens", () => {
  it("ESC/POS 80 mm imprime bloco do Clube sem tokens secretos e preserva neutralidade sem Clube", () => {
    const baseInput: PdvReceiptInput = {
      nomeFantasia: "RafaCell Matriz",
      cnpj: "12.345.678/0001-90",
      numeroVenda: "VDA-2026-0999",
      itens: [{ name: "Capinha Premium", quantity: 1, unitPrice: 149.7, lineTotal: 149.7 }],
      pagamentos: [{ label: "PIX", valor: 129.7 }],
      subtotal: 149.7,
      taxes: 0,
      discount: 20,
      total: 129.7,
      dataHora: "16/12/2026 12:00",
    }

    const withoutLoyalty = new TextDecoder("windows-1252").decode(buildPdvReceiptEscPos(baseInput, { maxChars: 48 }))
    expect(withoutLoyalty).not.toContain("CLUBE RAFACELL")
    expect(withoutLoyalty).not.toContain("Cashback")

    const withLoyalty = new TextDecoder("windows-1252").decode(
      buildPdvReceiptEscPos({ ...baseInput, loyalty: sampleLoyalty }, { maxChars: 48 }),
    )
    expect(withLoyalty).toContain("CLUBE RAFACELL")
    expect(withLoyalty).toContain("Nivel: Gold VIP")
    expect(withLoyalty).toContain("Beneficio usado:")
    expect(withLoyalty).toContain("20,00")
    expect(withLoyalty).toContain("Cashback previsto:")
    expect(withLoyalty).toContain("8,15")
    expect(withLoyalty).toContain("Liberacao: em 7 dia(s)")
    expect(withLoyalty).toContain("Pontos da compra: +130 pts")
    expect(withLoyalty).toContain("Saldo disponivel:")
    expect(withLoyalty).toContain("12,50")
    expect(withLoyalty).toContain("Portal: /clube")
    // Nunca contém token, código de ativação ou senha/PIN
    expect(withLoyalty).not.toMatch(/token=|code=|pin=|ativar\?/i)
  })

  it("omite saldo disponível no recibo quando showBalanceOnReceipt=false", () => {
    const out = new TextDecoder("windows-1252").decode(
      buildPdvReceiptEscPos(
        {
          nomeFantasia: "RafaCell",
          cnpj: "12.345.678/0001-90",
          itens: [{ name: "Cabo", quantity: 1, unitPrice: 50, lineTotal: 50 }],
          subtotal: 50,
          taxes: 0,
          discount: 0,
          total: 50,
          dataHora: "16/12/2026 12:00",
          loyalty: { ...sampleLoyalty, showBalanceOnReceipt: false, availableAfterCentavos: 9999 },
        },
        { maxChars: 48 },
      ),
    )
    expect(out).toContain("CLUBE RAFACELL")
    expect(out).not.toContain("Saldo disponivel")
    expect(out).not.toContain("99,99")
  })

  it("impressão e reimpressão (2ª via) enviam exatamente os mesmos bytes e nunca acionam APIs do Clube", async () => {
    const fetchMock = vi.fn(async (_url: string, _init?: RequestInit) => ({ ok: true, status: 200, json: async () => ({ ok: true }) }))
    vi.stubGlobal("fetch", fetchMock)

    render(createElement(CupomNaoFiscal, { isOpen: true, onClose: vi.fn(), data: sampleCupom }))
    expect(screen.getByTestId("cupom-loyalty-block").textContent).toContain("CLUBE RAFACELL")

    fireEvent.click(screen.getByRole("button", { name: "Enviar para térmica" }))
    await screen.findByRole("button", { name: "Imprimir 2ª via" })
    fireEvent.click(screen.getByRole("button", { name: "Imprimir 2ª via" }))

    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(2))
    expect(fetchMock.mock.calls[0]?.[0]).toBe("/api/print/raw")
    expect(fetchMock.mock.calls[1]?.[0]).toBe("/api/print/raw")
    expect(fetchMock.mock.calls[0]?.[1]?.body).toBe(fetchMock.mock.calls[1]?.[1]?.body)
  })

  it("mapVendaDetalheToCupom preserva o bloco loyalty na 2ª via do Histórico", () => {
    const detalhe: VendaDetalhe = {
      id: "VDA-2026-0999",
      dbId: "v-1",
      at: "2026-12-16T15:00:00Z",
      clienteNome: "Carlos",
      clienteId: "cli-1",
      clienteCpf: "11122233344",
      total: 129.7,
      desconto: 20,
      cashTendered: null,
      status: "concluida",
      operador: "Caixa 01",
      canceladaEm: null,
      canceladaPor: null,
      motivoCancelamento: null,
      sessaoId: null,
      observacao: null,
      correcoes: [],
      pagamentos: [{ label: "PIX", valor: 129.7 }],
      itens: [{ id: "i-1", nome: "Capinha", quantidade: 1, precoUnitario: 149.7, lineTotal: 149.7 }],
      devolucoes: [],
      loyalty: sampleLoyalty,
    }
    const mapped = mapVendaDetalheToCupom(detalhe, { nome: "RafaCell" })
    expect(mapped.loyalty).toEqual(sampleLoyalty)
  })

  it("GOAL 004 P2-1: ESC/POS preserva URL longa com ?loja= sem truncar e codifica reticências em CP1252 (0x85)", () => {
    const longUrl = "/clube?loja=cm1234567890rafacellpiloto"
    const buf = buildPdvReceiptEscPos(
      {
        nomeFantasia: "RafaCell",
        cnpj: "12.345.678/0001-90",
        itens: [{ name: "Capinha Protetora Reforcada com Anel Magnetico", quantity: 1, unitPrice: 50, lineTotal: 50 }],
        subtotal: 50,
        taxes: 0,
        discount: 0,
        total: 50,
        dataHora: "16/12/2026 12:00",
        loyalty: { ...sampleLoyalty, portalPublicUrl: longUrl },
      },
      { maxChars: 32 },
    )
    expect(Array.from(buf)).toContain(0x85)
    const out = new TextDecoder("windows-1252").decode(buf)
    expect(out.replace(/\n/g, "")).toContain(longUrl)
  })
})

describe("C7 — PdvLoyaltyPanel (Variante A)", () => {
  it("exibe convite discreto em venda anônima e alerta QUOTE_STALE travando pagamento", async () => {
    const fetchMock = vi.fn(async (url: string) => {
      if (url.includes("/api/loyalty/pdv/context")) {
        if (url.includes("clienteId=")) {
          return {
            ok: true,
            json: async () => ({
              enabled: true,
              clubName: "Clube RafaCell",
              regulamentoVersion: "v1.0",
              fiscalRedeemAllowed: true,
              member: {
                id: "m-1",
                clienteId: "c-1",
                status: "ATIVO",
                tierCode: "gold",
                tierLabel: "Gold VIP",
                tierIndex: 2,
                availableCentavos: 2497,
                pendingCentavos: 500,
                nextExpiry: null,
              },
              pendingOffers: [],
              tradeInCampaigns: [],
              hasCoupons: true,
            }),
          }
        }
        return {
          ok: true,
          json: async () => ({
            enabled: true,
            clubName: "Clube RafaCell",
            regulamentoVersion: "v1.0",
            fiscalRedeemAllowed: false,
            member: null,
            pendingOffers: [],
            tradeInCampaigns: [],
            hasCoupons: false,
          }),
        }
      }
      return {
        ok: true,
        json: async () => ({
          enabled: true,
          fiscalRedeemAllowed: true,
          quote: {
            programId: "p-1",
            rulesVersionId: "v-1",
            memberId: "m-1",
            tierCode: "gold",
            wallet: {
              availableCentavos: 2497,
              availableCashbackCentavos: 2497,
              availableCampaignCentavos: 0,
              pendingCentavos: 500,
              nextRelease: null,
              nextExpiry: null,
            },
            redeem: {
              baseCentavos: 14970,
              maxCentavos: 2497,
              maxCashbackCentavos: 2497,
              maxCampaignCentavos: 0,
              appliedCentavos: 0,
              allocation: [],
            },
            lines: [],
            discounts: [],
            totalBeforeCentavos: 14970,
            totalToPayCentavos: 14970,
            expectedCashbackCentavos: 815,
            expectedPointsBeforeCap: 150,
            expectedPoints: 150,
            expectedRelease: null,
            issuedAt: "2026-12-16T15:00:00Z",
            validUntil: "2026-12-16T15:05:00Z",
            quoteHash: "hash-1",
          },
        }),
      }
    })
    vi.stubGlobal("fetch", fetchMock)
    const onSelectionChange = vi.fn()

    // 1. Venda anônima -> convite discreto
    const view = render(
      createElement(PdvLoyaltyPanel, {
        storeId: "loja-1",
        clienteId: null,
        customerName: "",
        cartLines: [],
        onSelectionChange,
      }),
    )
    expect(await screen.findByTestId("pdv-loyalty-anonymous")).toBeDefined()

    // 2. Membro identificado + QUOTE_STALE -> exibe alerta assertivo e sinaliza bloqueio de pagamento
    view.rerender(
      createElement(PdvLoyaltyPanel, {
        storeId: "loja-1",
        clienteId: "c-1",
        customerName: "Carlos",
        cartLines: [{ lineIndex: 0, produtoId: "prod-1", quantity: 1, netCentavos: 14970 }],
        staleErrorCode: "QUOTE_STALE",
        onSelectionChange,
      }),
    )
    expect(await screen.findByTestId("pdv-loyalty-stale-alert")).toBeDefined()
    await waitFor(() => {
      expect(onSelectionChange).toHaveBeenCalledWith(expect.objectContaining({ quoteStaleBlocked: true }))
    })
  })
})
